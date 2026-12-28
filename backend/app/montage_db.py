"""SQLite tables for recorded OBS clips and montage export drafts (V2)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Optional

import aiosqlite

from .demo_db import utc_now_iso


def _video_file_exists(value) -> bool:
    try:
        return bool(value and Path(str(value)).expanduser().is_file())
    except OSError:
        return False


def _media_size(path):
    try:
        return os.path.getsize(path) if path else -1
    except (OSError, ValueError):
        return -1


async def _media_order(conn, key, direction, *, recorded=False):
    fields = {"time": "julianday(created_at)", "size": "media_size(output_path)",
              "name": "media_filename(output_path) COLLATE NOCASE"}
    if recorded:
        fields.update(
            id="id", duration="duration_sec", match="julianday(COALESCE(current_date_value, saved_match_date, estimated_match_date))",
            time="COALESCE(CASE WHEN json_valid(clip_meta) THEN julianday(json_extract(clip_meta,'$.recording_task_at')) END, julianday(created_at))",
            kills="COALESCE(CASE WHEN json_valid(clip_meta) THEN CAST(json_extract(clip_meta,'$.kill_count') AS INTEGER) END, 0)",
        )
    if key == "size":
        await conn.create_function("media_size", 1, _media_size)
    if key == "name":
        await conn.create_function("media_filename", 1, lambda value: Path(value or "").name)
    # Only fixed SQL fragments are interpolated. Sort the full library before paging.
    return fields[key] + (" ASC" if direction == "asc" else " DESC") + " NULLS LAST, id DESC"


async def _has_demo_library(conn):
    async with conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='demo_files'") as cursor:
        return await cursor.fetchone() is not None


class MontageDB:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

    @staticmethod
    def _expand_clip_meta_row(row: dict[str, Any]) -> dict[str, Any]:
        """将 clip_meta JSON 展平到行字典，便于前端与解析片段字段对齐。"""
        # clip_meta 含录制侧扩展字段（如 recording_perspective、victim_pov_segments 等），无固定列白名单。
        out = dict(row)
        raw = out.pop("clip_meta", None)
        if not raw:
            return out
        try:
            meta = json.loads(str(raw))
        except (TypeError, ValueError, json.JSONDecodeError):
            return out
        if isinstance(meta, dict):
            for k, v in meta.items():
                out[k] = v
        return out

    async def init_tables(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        async with aiosqlite.connect(self.db_path) as conn:
            await conn.execute(
                """
                CREATE TABLE IF NOT EXISTS recorded_clips (
                    id             INTEGER PRIMARY KEY AUTOINCREMENT,
                    clip_id        TEXT NOT NULL,
                    demo_path      TEXT NOT NULL,
                    demo_filename  TEXT,
                    player_name    TEXT,
                    output_path    TEXT NOT NULL,
                    duration_sec   REAL,
                    status         TEXT NOT NULL DEFAULT 'ready',
                    created_at     TEXT NOT NULL,
                    clip_meta      TEXT
                )
                """,
            )
            await conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_recorded_clips_created ON recorded_clips(created_at DESC)",
            )
            cur = await conn.execute("PRAGMA table_info(recorded_clips)")
            cols = {str(r[1]) for r in await cur.fetchall()}
            if "clip_meta" not in cols:
                await conn.execute("ALTER TABLE recorded_clips ADD COLUMN clip_meta TEXT")
            await conn.execute(
                """
                CREATE TABLE IF NOT EXISTS montage_projects (
                    id          INTEGER PRIMARY KEY AUTOINCREMENT,
                    name        TEXT,
                    body_json   TEXT NOT NULL,
                    updated_at  TEXT NOT NULL,
                    created_at  TEXT NOT NULL
                )
                """,
            )
            await conn.execute(
                """
                CREATE TABLE IF NOT EXISTS montage_exports (
                    id             INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id     INTEGER,
                    body_json      TEXT NOT NULL,
                    status         TEXT NOT NULL DEFAULT 'pending',
                    error_msg      TEXT,
                    output_path    TEXT,
                    created_at     TEXT NOT NULL,
                    updated_at     TEXT NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES montage_projects(id)
                )
                """,
            )
            await conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_montage_exports_status ON montage_exports(status)",
            )
            cur2 = await conn.execute("PRAGMA table_info(montage_exports)")
            export_cols = {str(r[1]) for r in await cur2.fetchall()}
            if "name" not in export_cols:
                await conn.execute("ALTER TABLE montage_exports ADD COLUMN name TEXT")
            await conn.execute(
                """
                CREATE TABLE IF NOT EXISTS media_collections (
                    id            TEXT PRIMARY KEY,
                    name          TEXT NOT NULL,
                    clip_ids_json TEXT NOT NULL DEFAULT '[]',
                    sort_order    INTEGER NOT NULL DEFAULT 0,
                    updated_at    TEXT NOT NULL
                )
                """,
            )
            await conn.commit()

    async def insert_recorded_clip(
        self,
        *,
        clip_id: str,
        demo_path: str,
        demo_filename: str | None,
        player_name: str | None,
        output_path: str,
        duration_sec: float | None,
        status: str = "ready",
        clip_meta: Optional[dict[str, Any]] = None,
    ) -> int:
        now = utc_now_iso()
        async with aiosqlite.connect(self.db_path) as conn:
            if demo_path and await _has_demo_library(conn):
                async with conn.execute(
                    "SELECT match_date FROM demo_files WHERE path = ? OR cached_path = ? LIMIT 1",
                    (demo_path, demo_path),
                ) as cursor:
                    demo = await cursor.fetchone()
                if demo and demo[0]:
                    clip_meta = {**(clip_meta or {}), "match_date": demo[0]}
            meta_json = json.dumps(clip_meta, ensure_ascii=False) if clip_meta else None
            cur = await conn.execute(
                """
                INSERT INTO recorded_clips(
                    clip_id, demo_path, demo_filename, player_name, output_path, duration_sec, status, created_at, clip_meta
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    clip_id,
                    demo_path,
                    demo_filename,
                    player_name,
                    output_path,
                    duration_sec,
                    status,
                    now,
                    meta_json,
                ),
            )
            await conn.commit()
            return int(cur.lastrowid)

    async def list_recorded_clips(self, *, limit: int = 500, offset: int = 0, existing_only: bool = False,
                                  recorded_id: int | None = None,
                                  sort_by: str = "id", direction: str = "desc") -> list[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as conn:
            order = await _media_order(conn, sort_by, direction, recorded=True)
            # Prefer the corrected library date, retaining the snapshot if the Demo was removed.
            demo_join = ""
            demo_fields = "NULL AS library_demo_id, NULL AS estimated_match_date, NULL"
            if await _has_demo_library(conn):
                demo_join = """LEFT JOIN demo_files AS d ON d.id = (
                    SELECT m.id FROM demo_files AS m
                    WHERE m.path = r.demo_path OR m.cached_path = r.demo_path LIMIT 1
                )"""
                demo_fields = "d.id AS library_demo_id, d.estimated_match_date, NULLIF(d.match_date, '')"
            conn.row_factory = aiosqlite.Row
            conditions = []
            params = []
            if recorded_id is not None:
                conditions.append("id = ?")
                params.append(recorded_id)
            if existing_only:
                await conn.create_function("video_file_exists", 1, _video_file_exists)
                conditions.append("video_file_exists(output_path)")
            where = "WHERE " + " AND ".join(conditions) if conditions else ""
            cur = await conn.execute(
                f"""
                SELECT * FROM (
                    SELECT r.*, {demo_fields} AS current_date_value,
                           CASE WHEN json_valid(r.clip_meta) THEN json_extract(r.clip_meta, '$.match_date') END AS saved_match_date
                    FROM recorded_clips AS r {demo_join}
                ) AS media
                {where}
                ORDER BY {order}
                LIMIT ? OFFSET ?
                """,
                (*params, limit, offset),
            )
            rows = await cur.fetchall()
        items = [self._expand_clip_meta_row(dict(r)) for r in rows]
        for item in items:
            current, saved = item.pop("current_date_value"), item.pop("saved_match_date")
            item["match_date"] = current or saved
        return items

    async def recorded_for_demos(self, paths: list[str]) -> list[dict]:
        """Resolve original/cache aliases once, without loading unrelated clip metadata."""
        if not paths:
            return []
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute("""
                WITH wanted AS (SELECT DISTINCT value AS src FROM json_each(?)),
                aliases AS (
                    SELECT src, src AS path FROM wanted
                    UNION SELECT src, d.cached_path FROM wanted JOIN demo_files d ON d.path = src
                    UNION SELECT src, d.path FROM wanted JOIN demo_files d ON d.cached_path = src
                )
                SELECT a.src, r.id, r.output_path, r.player_name, r.created_at, r.clip_meta
                FROM aliases a JOIN recorded_clips r ON r.demo_path = a.path ORDER BY r.id DESC
            """, (json.dumps(paths),))
            return [self._expand_clip_meta_row(dict(row)) for row in await cur.fetchall()]

    async def count_recorded_clips(self, *, existing_only: bool = False) -> int:
        async with aiosqlite.connect(self.db_path) as conn:
            where = ""
            if existing_only:
                await conn.create_function("video_file_exists", 1, _video_file_exists)
                where = "WHERE video_file_exists(output_path)"
            async with conn.execute(f"SELECT COUNT(*) FROM recorded_clips {where}") as cursor:
                row = await cursor.fetchone()
        return int(row[0]) if row else 0

    async def get_recorded_clips_by_ids(self, ids: list[int]) -> dict[int, dict[str, Any]]:
        if not ids:
            return {}
        placeholders = ",".join("?" * len(ids))
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                f"SELECT * FROM recorded_clips WHERE id IN ({placeholders})",
                tuple(int(x) for x in ids),
            )
            rows = await cur.fetchall()
        return {int(r["id"]): self._expand_clip_meta_row(dict(r)) for r in rows}

    async def update_recorded_clip_duration(self, clip_id: int, duration_sec: float) -> bool:
        """Persist a duration measured from the finished media file."""
        cid = int(clip_id)
        duration = float(duration_sec)
        if cid <= 0 or duration <= 0.05:
            return False
        async with aiosqlite.connect(self.db_path) as conn:
            cur = await conn.execute(
                "UPDATE recorded_clips SET duration_sec = ? WHERE id = ?",
                (duration, cid),
            )
            await conn.commit()
            return cur.rowcount > 0

    async def delete_recorded_clip(self, clip_id: int) -> Optional[dict[str, Any]]:
        """删除 recorded_clips 行；若 output_path 指向本地文件则尝试一并删除。"""
        cid = int(clip_id)
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                "SELECT id, output_path FROM recorded_clips WHERE id = ?",
                (cid,),
            )
            row = await cur.fetchone()
        if not row:
            return None
        out = Path(str(row["output_path"])).expanduser()
        removed_file = False
        if out.is_file():
            try:
                out.unlink()
                removed_file = True
            except OSError as e:
                raise ValueError(f"无法删除本地文件: {e}") from e
        try:
            from .features.lite_cut.waveform import waveform_cache_path

            waveform_cache_path(out).unlink(missing_ok=True)
        except OSError:
            # The source clip is already gone; an optional cache must not make
            # the recorded-clip row impossible to remove.
            pass
        async with aiosqlite.connect(self.db_path) as conn:
            await conn.execute("DELETE FROM recorded_clips WHERE id = ?", (cid,))
            await conn.commit()
        return {"id": cid, "output_path": str(out), "removed_file": removed_file}

    async def purge_missing_recorded_clips(self) -> dict[str, Any]:
        """删除 output_path 文件已不存在的 recorded_clips 行（用户手动删除文件后清理孤儿记录）。不尝试删除文件。"""
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute("SELECT id, output_path FROM recorded_clips")
            rows = await cur.fetchall()
        purged_ids: list[int] = []
        for row in rows:
            out = row["output_path"]
            if out and not Path(str(out)).expanduser().is_file():
                purged_ids.append(int(row["id"]))
        if purged_ids:
            placeholders = ",".join("?" * len(purged_ids))
            async with aiosqlite.connect(self.db_path) as conn:
                await conn.execute(
                    f"DELETE FROM recorded_clips WHERE id IN ({placeholders})",
                    tuple(purged_ids),
                )
                await conn.commit()
        return {"purged_ids": purged_ids, "count": len(purged_ids)}

    async def delete_recorded_clips_batch(self, clip_ids: list[int]) -> dict[str, Any]:
        """按 id 列表依次删除入库片段（与单条 delete 行为一致：删库行并尝试删本地文件）。"""
        ordered: list[int] = []
        seen: set[int] = set()
        for raw in clip_ids:
            try:
                cid = int(raw)
            except (TypeError, ValueError):
                continue
            if cid <= 0 or cid in seen:
                continue
            seen.add(cid)
            ordered.append(cid)
        deleted: list[dict[str, Any]] = []
        not_found: list[int] = []
        for cid in ordered:
            row = await self.delete_recorded_clip(cid)
            if row:
                deleted.append(row)
            else:
                not_found.append(cid)
        return {"deleted": deleted, "not_found": not_found}

    async def save_project(self, *, name: str | None, body: dict[str, Any], project_id: int | None = None) -> int:
        now = utc_now_iso()
        payload = json.dumps(body, ensure_ascii=False)
        async with aiosqlite.connect(self.db_path) as conn:
            if project_id is None:
                cur = await conn.execute(
                    """
                    INSERT INTO montage_projects(name, body_json, updated_at, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (name or "", payload, now, now),
                )
                await conn.commit()
                return int(cur.lastrowid)
            cur = await conn.execute(
                """
                UPDATE montage_projects SET name = ?, body_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (name or "", payload, now, int(project_id)),
            )
            await conn.commit()
            if cur.rowcount == 0:
                raise ValueError("project not found")
            return int(project_id)

    async def get_project(self, project_id: int) -> Optional[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                "SELECT id, name, body_json, updated_at, created_at FROM montage_projects WHERE id = ?",
                (int(project_id),),
            )
            row = await cur.fetchone()
        if not row:
            return None
        d = dict(row)
        d["body"] = json.loads(str(d.pop("body_json")))
        return d

    async def list_projects(self, *, limit: int = 50, offset: int = 0) -> tuple[list[dict[str, Any]], int]:
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                """
                SELECT id, name, body_json, updated_at, created_at
                FROM montage_projects
                ORDER BY updated_at DESC, id DESC
                LIMIT ? OFFSET ?
                """,
                (int(limit), int(offset)),
            )
            rows = await cur.fetchall()
            count_cur = await conn.execute("SELECT COUNT(*) FROM montage_projects")
            count_row = await count_cur.fetchone()

        items: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            try:
                body = json.loads(str(item.pop("body_json")))
            except (TypeError, ValueError, json.JSONDecodeError):
                body = {}
            clip_ids = body.get("recorded_clip_ids") if isinstance(body, dict) else []
            items.append(
                {
                    **item,
                    "clip_count": len(clip_ids) if isinstance(clip_ids, list) else 0,
                    "output_filename": str(body.get("output_filename") or "") if isinstance(body, dict) else "",
                    "has_bgm": bool(body.get("bgm_path")) if isinstance(body, dict) else False,
                },
            )
        return items, int(count_row[0] if count_row else 0)

    async def delete_project(self, project_id: int) -> bool:
        async with aiosqlite.connect(self.db_path) as conn:
            cur = await conn.execute(
                "DELETE FROM montage_projects WHERE id = ?",
                (int(project_id),),
            )
            await conn.commit()
            return cur.rowcount > 0

    async def recover_interrupted_exports(self) -> None:
        async with aiosqlite.connect(self.db_path) as conn:
            await conn.execute(
                "UPDATE montage_exports SET status = 'error', "
                "error_msg = 'MONTAGE_EXPORT_INTERRUPTED', updated_at = ? "
                "WHERE status IN ('pending', 'queued', 'running', 'cancelling')",
                (utc_now_iso(),),
            )
            await conn.commit()

    async def create_export(
        self,
        *,
        project_id: int | None,
        body: dict[str, Any],
        status: str = "pending",
        error_msg: str | None = None,
        output_path: str | None = None,
    ) -> int:
        now = utc_now_iso()
        payload = json.dumps(body, ensure_ascii=False)
        async with aiosqlite.connect(self.db_path) as conn:
            cur = await conn.execute(
                """
                INSERT INTO montage_exports(project_id, body_json, status, error_msg, output_path, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (project_id, payload, status, error_msg, output_path, now, now),
            )
            await conn.commit()
            return int(cur.lastrowid)

    async def update_export(
        self,
        export_id: int,
        *,
        status: str | None = None,
        error_msg: str | None = None,
        output_path: str | None = None,
    ) -> None:
        now = utc_now_iso()
        fields: list[str] = ["updated_at = ?"]
        vals: list[Any] = [now]
        if status is not None:
            fields.append("status = ?")
            vals.append(status)
        if error_msg is not None:
            fields.append("error_msg = ?")
            vals.append(error_msg)
        if output_path is not None:
            fields.append("output_path = ?")
            vals.append(output_path)
        vals.append(int(export_id))
        async with aiosqlite.connect(self.db_path) as conn:
            await conn.execute(
                f"UPDATE montage_exports SET {', '.join(fields)} WHERE id = ?",
                vals,
            )
            await conn.commit()

    async def get_export(self, export_id: int) -> Optional[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                "SELECT * FROM montage_exports WHERE id = ?",
                (int(export_id),),
            )
            row = await cur.fetchone()
        if not row:
            return None
        d = dict(row)
        d["body"] = json.loads(str(d.pop("body_json")))
        return d

    # 从 clip_meta JSON 中提取需要展示的关键字段
    _CLIP_PREVIEW_META_KEYS = (
        "category", "map_name", "kill_count", "context_tags",
        "weapon_used", "victims", "killers", "round",
        "compilation_kind", "ai_score",
    )

    def _clip_preview_from_meta(self, raw_meta: str | None) -> dict[str, Any]:
        if not raw_meta:
            return {}
        try:
            m = json.loads(raw_meta)
        except Exception:
            return {}
        if not isinstance(m, dict):
            return {}
        return {k: m[k] for k in self._CLIP_PREVIEW_META_KEYS if k in m}

    async def list_exports(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        status: str | None = None,
        hide_missing: bool = False,
        sort_by: str = "time",
        direction: str = "desc",
    ) -> tuple[list[dict[str, Any]], int]:
        clauses = ["status = ?"] if status else []
        if hide_missing:
            clauses.append("(status != 'done' OR video_file_exists(output_path))")
        where = "WHERE " + " AND ".join(clauses) if clauses else ""
        params_count: list[Any] = [status] if status else []
        params_rows: list[Any] = [*params_count, limit, offset]
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            if hide_missing:
                await conn.create_function("video_file_exists", 1, _video_file_exists)
            total_cur = await conn.execute(
                f"SELECT COUNT(*) FROM montage_exports {where}", params_count
            )
            total = (await total_cur.fetchone())[0]
            order = await _media_order(conn, sort_by, direction)
            rows_cur = await conn.execute(
                f"SELECT * FROM montage_exports {where} ORDER BY {order} LIMIT ? OFFSET ?",
                params_rows,
            )
            rows = await rows_cur.fetchall()

            # 收集所有涉及的 clip id，批量查
            items: list[dict[str, Any]] = []
            all_clip_ids: list[int] = []
            for row in rows:
                d = dict(row)
                try:
                    d["body"] = json.loads(str(d.pop("body_json")))
                except Exception:
                    d.pop("body_json", None)
                    d["body"] = {}
                clip_ids = d["body"].get("recorded_clip_ids") or []
                d["_clip_ids"] = [int(c) for c in clip_ids if str(c).isdigit() or isinstance(c, int)]
                all_clip_ids.extend(d["_clip_ids"])
                items.append(d)

            # 批量拉片段基础信息
            clip_map: dict[int, dict[str, Any]] = {}
            if all_clip_ids:
                placeholders = ",".join("?" * len(all_clip_ids))
                clips_cur = await conn.execute(
                    f"SELECT id, player_name, demo_filename, duration_sec, clip_meta FROM recorded_clips WHERE id IN ({placeholders})",
                    all_clip_ids,
                )
                for cr in await clips_cur.fetchall():
                    cd = dict(cr)
                    cid = int(cd["id"])
                    clip_map[cid] = {
                        "id": cid,
                        "player_name": cd.get("player_name"),
                        "demo_filename": cd.get("demo_filename"),
                        "duration_sec": cd.get("duration_sec"),
                        **self._clip_preview_from_meta(cd.get("clip_meta")),
                    }

        # 给每条 export 附上 clips_preview（按 ordered_ids 顺序）
        for d in items:
            ordered_ids = d["body"].get("ordered_ids") or []
            clip_ids_ordered: list[int] = []
            for oid in ordered_ids:
                try:
                    clip_ids_ordered.append(int(oid))
                except (TypeError, ValueError):
                    pass
            if not clip_ids_ordered:
                clip_ids_ordered = d["_clip_ids"]
            d["clips_preview"] = [clip_map[c] for c in clip_ids_ordered if c in clip_map]
            del d["_clip_ids"]

        return items, int(total)

    async def sync_video_path(self, source: Path, target: Path | None, *, export_name: str | None = None) -> None:
        # Match absolute paths regardless of slash style or case on Windows.
        def path_key(value: str | None) -> str:
            return os.path.normcase(value).replace(os.path.sep, "/") if value else ""

        match = path_key(str(source))
        async with aiosqlite.connect(self.db_path) as conn:
            await conn.create_function("video_path_key", 1, path_key)
            if target is None:
                await conn.execute("DELETE FROM recorded_clips WHERE video_path_key(output_path) = ?", (match,))
                await conn.execute("DELETE FROM montage_exports WHERE status = 'done' AND video_path_key(output_path) = ?", (match,))
            else:
                await conn.execute("UPDATE recorded_clips SET output_path = ? WHERE video_path_key(output_path) = ?", (str(target), match))
                await conn.execute(
                    "UPDATE montage_exports SET output_path = ?, name = COALESCE(?, name), updated_at = ? "
                    "WHERE status = 'done' AND video_path_key(output_path) = ?",
                    (str(target), export_name, utc_now_iso(), match),
                )
                async with conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lite_cut_assets'") as cursor:
                    has_assets = bool(await cursor.fetchone())
                if has_assets:
                    await conn.execute(
                        "UPDATE lite_cut_assets SET file_path = ?, original_path = ? "
                        "WHERE storage_mode = 'link' AND video_path_key(file_path) = ?",
                        (str(target), str(target), match),
                    )
            await conn.commit()

    async def rename_export(self, export_id: int, name: str) -> None:
        async with aiosqlite.connect(self.db_path) as conn:
            await conn.execute(
                "UPDATE montage_exports SET name = ?, updated_at = ? WHERE id = ?",
                (name.strip() or None, utc_now_iso(), int(export_id)),
            )
            await conn.commit()

    async def delete_export(self, export_id: int) -> Optional[str]:
        """删除单条记录，返回 output_path（调用方决定是否删除文件），不存在返回 None。"""
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                "SELECT output_path FROM montage_exports WHERE id = ?", (int(export_id),)
            )
            row = await cur.fetchone()
            if not row:
                return None
            output_path = row["output_path"]
            await conn.execute("DELETE FROM montage_exports WHERE id = ?", (int(export_id),))
            await conn.commit()
        return output_path or ""

    async def delete_exports_batch(self, export_ids: list[int]) -> list[str]:
        """批量删除，返回所有 output_path 列表。"""
        if not export_ids:
            return []
        placeholders = ",".join("?" * len(export_ids))
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                f"SELECT output_path FROM montage_exports WHERE id IN ({placeholders})",
                export_ids,
            )
            paths = [str(r["output_path"] or "") for r in await cur.fetchall()]
            await conn.execute(
                f"DELETE FROM montage_exports WHERE id IN ({placeholders})", export_ids
            )
            await conn.commit()
        return paths

    async def list_media_collections(self) -> list[dict[str, Any]]:
        """读取持久化在 SQLite 中的收藏夹列表。"""
        async with aiosqlite.connect(self.db_path) as conn:
            conn.row_factory = aiosqlite.Row
            cur = await conn.execute(
                "SELECT id, name, clip_ids_json FROM media_collections ORDER BY sort_order ASC, rowid ASC"
            )
            rows = await cur.fetchall()
        out: list[dict[str, Any]] = []
        for row in rows:
            try:
                raw_ids = json.loads(str(row["clip_ids_json"] or "[]"))
            except (TypeError, json.JSONDecodeError):
                raw_ids = []
            clip_ids = [str(x) for x in raw_ids if x is not None and str(x).strip()] if isinstance(raw_ids, list) else []
            out.append({
                "id": str(row["id"]),
                "name": str(row["name"]),
                "clipIds": list(dict.fromkeys(clip_ids)),
            })
        return out

    async def replace_media_collections(self, collections: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """原子性覆盖保存收藏夹列表。"""
        now = utc_now_iso()
        normalized: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for item in collections:
            if not isinstance(item, dict):
                continue
            cid = str(item.get("id") or "").strip()
            name = str(item.get("name") or "").strip()
            if not cid or not name or cid in seen_ids:
                continue
            seen_ids.add(cid)
            raw_ids = item.get("clipIds") if isinstance(item.get("clipIds"), list) else []
            clip_ids = list(dict.fromkeys(str(x).strip() for x in raw_ids if x is not None and str(x).strip()))
            normalized.append({"id": cid, "name": name[:80], "clipIds": clip_ids})
        async with aiosqlite.connect(self.db_path) as conn:
            await conn.execute("DELETE FROM media_collections")
            await conn.executemany(
                """INSERT INTO media_collections (id, name, clip_ids_json, sort_order, updated_at)
                   VALUES (?, ?, ?, ?, ?)""",
                [
                    (c["id"], c["name"], json.dumps(c["clipIds"], ensure_ascii=False), idx, now)
                    for idx, c in enumerate(normalized)
                ],
            )
            await conn.commit()
        return normalized
