"""Local library indexes. No operation here moves or removes a Demo file."""
import asyncio
import json
import logging
from pathlib import Path

import aiosqlite

from ...demo_library_hub import demo_library_hub

logger = logging.getLogger(__name__)


async def initialize_tables(conn):
    for statement in (
        """CREATE TABLE IF NOT EXISTS demo_folders(
           id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE)""",
        """CREATE TABLE IF NOT EXISTS demo_folder_members(
           folder_id INTEGER NOT NULL, demo_id INTEGER NOT NULL, PRIMARY KEY(folder_id, demo_id))""",
        "CREATE INDEX IF NOT EXISTS idx_demo_folder_member ON demo_folder_members(demo_id)",
        "CREATE TABLE IF NOT EXISTS demo_round_highlights(demo_id INTEGER PRIMARY KEY, entries TEXT NOT NULL)",
        """CREATE TRIGGER IF NOT EXISTS cleanup_demo_organization AFTER DELETE ON demo_files
           BEGIN DELETE FROM demo_folder_members WHERE demo_id=OLD.id;
                 DELETE FROM demo_round_highlights WHERE demo_id=OLD.id; END""",
    ):
        await conn.execute(statement)
    for table, columns in (
        ("demo_files", {"library_pinned": "INTEGER NOT NULL DEFAULT 0",
                        "library_hidden": "INTEGER NOT NULL DEFAULT 0",
                        "library_code": "TEXT NOT NULL DEFAULT ''"}),
        ("demo_folders", {"hidden": "INTEGER NOT NULL DEFAULT 0",
                          "is_default": "INTEGER NOT NULL DEFAULT 0"}),
    ):
        existing = {r[1] for r in await conn.execute_fetchall(f"PRAGMA table_info({table})")}
        for name, definition in columns.items():
            if name not in existing:
                await conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
    await _ensure_default_folder(conn)


DEFAULT_FOLDER_NAME = "默认收藏夹"


async def _ensure_default_folder(conn) -> int:
    rows = await conn.execute_fetchall(
        "SELECT id FROM demo_folders WHERE is_default=1 ORDER BY id LIMIT 1"
    )
    if rows:
        return int(rows[0][0])
    by_name = await conn.execute_fetchall(
        "SELECT id FROM demo_folders WHERE name=? LIMIT 1", (DEFAULT_FOLDER_NAME,)
    )
    if by_name:
        folder_id = int(by_name[0][0])
        await conn.execute("UPDATE demo_folders SET is_default=1 WHERE id=?", (folder_id,))
        return folder_id
    cursor = await conn.execute(
        "INSERT INTO demo_folders(name, hidden, is_default) VALUES (?, 0, 1)",
        (DEFAULT_FOLDER_NAME,),
    )
    return int(cursor.lastrowid)


async def backfill_highlights(db):
    from ...demo_parse_isolation import inspect_demo_isolated

    async with aiosqlite.connect(db.db_path) as conn:
        rows = await conn.execute_fetchall(
            """SELECT id, path, cached_path FROM demo_files d
               WHERE status IN ('loaded','done','parsing')
               AND NOT EXISTS (SELECT 1 FROM demo_round_highlights h WHERE h.demo_id=d.id)
               ORDER BY id DESC""")
    for demo_id, path, cached in rows:
        source = cached if cached and Path(cached).is_file() else path
        if not Path(source).is_file():
            continue
        try:
            result = await asyncio.to_thread(inspect_demo_isolated, source)
            hits = result["match_meta"].get("round_highlights")
            if hits is None:
                continue
            async with aiosqlite.connect(db.db_path) as conn:
                await conn.execute(
                    "INSERT OR IGNORE INTO demo_round_highlights SELECT id, ? FROM demo_files WHERE id=? AND path=?",
                    (json.dumps(hits), demo_id, path))
                await conn.commit()
            await demo_library_hub.notify("round_highlights")
        except Exception:
            logger.exception("Could not index highlights for Demo %s", demo_id)


async def folder_list(db, demo_ids):
    async with aiosqlite.connect(db.db_path) as conn:
        default_id = await _ensure_default_folder(conn)
        await conn.commit()
        conn.row_factory = aiosqlite.Row
        rows = await conn.execute_fetchall(
            """SELECT f.id, f.name, f.hidden, f.is_default, count(m.demo_id) AS total,
               sum(CASE WHEN m.demo_id IN (SELECT value FROM json_each(?)) THEN 1 ELSE 0 END) AS selected
               FROM demo_folders f LEFT JOIN demo_folder_members m ON m.folder_id=f.id
               GROUP BY f.id ORDER BY f.is_default DESC, f.id""", (json.dumps(demo_ids),))
        pending = await conn.execute_fetchall(
            """SELECT count(*) FROM demo_files d WHERE d.status IN ('done','loaded','parsing')
               AND NOT EXISTS (SELECT 1 FROM demo_round_highlights h WHERE h.demo_id=d.id)""")
        selection = await conn.execute_fetchall(
            """SELECT sum(library_pinned), sum(library_hidden), max(library_code)
               FROM demo_files WHERE id IN (SELECT value FROM json_each(?))""", (json.dumps(demo_ids),))
        pin, hide, code = selection[0]
        return {"folders": [dict(row) for row in rows], "default_folder_id": default_id,
                "unindexed": pending[0][0],
                "pinned": pin or 0, "hidden": hide or 0, "code": code if len(demo_ids) == 1 else ""}


async def edit_folders(db, edit):
    """Create and assign in the same transaction. Unchanged mixed selections are left intact."""
    ids = sorted(set(edit.demo_ids))
    additions, removals = set(edit.add), set(edit.remove)
    name = edit.name.strip()
    result: dict = {"status": "ok"}
    async with aiosqlite.connect(db.db_path) as conn:
        await conn.execute("BEGIN IMMEDIATE")
        if edit.action in ("rename", "delete"):
            if edit.action == "delete":
                row = await conn.execute_fetchall("SELECT is_default FROM demo_folders WHERE id=?", (edit.folder_id,))
                if not row:
                    raise ValueError("missing")
                if row[0][0]:
                    raise ValueError("cannot_delete_default")
                await conn.execute("DELETE FROM demo_folder_members WHERE folder_id=?", (edit.folder_id,))
                cursor = await conn.execute("DELETE FROM demo_folders WHERE id=?", (edit.folder_id,))
            else:
                if not name:
                    raise ValueError("empty")
                cursor = await conn.execute("UPDATE demo_folders SET name=?,hidden=coalesce(?,hidden) WHERE id=?",
                                            (name, edit.folder_hidden, edit.folder_id))
            if not cursor.rowcount:
                raise ValueError("missing")
        elif edit.action == "toggle_default":
            if not ids:
                raise ValueError("invalid")
            valid = await conn.execute_fetchall(
                "SELECT id FROM demo_files WHERE id IN (SELECT value FROM json_each(?)) AND status!='pending'",
                (json.dumps(ids),))
            if len(valid) != len(ids):
                raise ValueError("missing")
            default_id = await _ensure_default_folder(conn)
            present = await conn.execute_fetchall(
                "SELECT count(*) FROM demo_folder_members WHERE folder_id=? AND demo_id IN (SELECT value FROM json_each(?))",
                (default_id, json.dumps(ids)))
            all_in_default = present[0][0] == len(ids)
            if all_in_default:
                await conn.execute(
                    "DELETE FROM demo_folder_members WHERE folder_id=? AND demo_id IN (SELECT value FROM json_each(?))",
                    (default_id, json.dumps(ids)))
            else:
                await conn.execute(
                    "INSERT OR IGNORE INTO demo_folder_members SELECT ?, value FROM json_each(?)",
                    (default_id, json.dumps(ids)))
            result = {"status": "ok", "in_default": not all_in_default, "default_folder_id": default_id}
        else:
            metadata = {key: val for key, val in (
                ("library_pinned", edit.pinned), ("library_hidden", edit.hidden),
                ("library_code", edit.code.strip() if edit.code is not None else None)) if val is not None}
            if edit.code is not None and len(ids) != 1:
                raise ValueError("single demo required")
            if additions & removals or (not name and not (ids and (additions or removals or metadata))):
                raise ValueError("invalid")
            existing = await conn.execute_fetchall("SELECT id FROM demo_folders")
            if not (additions | removals).issubset({r[0] for r in existing}):
                raise ValueError("missing")
            valid = await conn.execute_fetchall(
                "SELECT id FROM demo_files WHERE id IN (SELECT value FROM json_each(?)) AND status!='pending'",
                (json.dumps(ids),))
            if len(valid) != len(ids):
                raise ValueError("missing")
            if metadata:
                assignments = ", ".join(key + "=?" for key in metadata)
                await conn.execute(f"UPDATE demo_files SET {assignments} WHERE id IN (SELECT value FROM json_each(?))",
                                   (*metadata.values(), json.dumps(ids)))
            if name:
                created = await conn.execute("INSERT INTO demo_folders(name, hidden) VALUES (?,?)",
                                             (name, bool(edit.folder_hidden)))
                additions.add(created.lastrowid)
                result["created_folder_id"] = int(created.lastrowid)
            for folder in additions:
                await conn.execute("INSERT OR IGNORE INTO demo_folder_members SELECT ?, value FROM json_each(?)",
                                   (folder, json.dumps(ids)))
            for folder in removals:
                await conn.execute("DELETE FROM demo_folder_members WHERE folder_id=? AND demo_id IN "
                                   "(SELECT value FROM json_each(?))", (folder, json.dumps(ids)))
        await conn.commit()
    await demo_library_hub.notify("folders")
    return result
