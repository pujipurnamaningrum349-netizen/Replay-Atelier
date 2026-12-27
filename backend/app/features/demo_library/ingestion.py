"""Register watched demos and index new downloads."""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import datetime, timezone
from pathlib import Path

from ...app_state import application_state
from ...databases import demo_db
from ...demo_db import utc_now_iso
from ...demo_compat_service import ensure_demo_compatible
from .match_dates import sidecar_match_date
from .roster import persist_ingested_demo
from ...demo_library_hub import demo_library_hub
from ...demo_watcher import _demo_ingest_md5_enabled
from ...file_hash import file_md5_hex

logger = logging.getLogger(__name__)

_ENQUEUE_STRIPE_COUNT = 64
_auto_import_slots = asyncio.Semaphore(2)
_hash_slots = asyncio.Semaphore(3)
_register_lock = asyncio.Lock()
_enqueue_striped_init_lock = asyncio.Lock()
_enqueue_striped_locks: list[asyncio.Lock] = []


def infer_demo_source(filename: str, server_name: str | None = None) -> str:
    fn = filename.lower()
    sn = (server_name or "").lower()
    if "faceit" in sn:
        return "Faceit"
    if "5eplay" in sn or "5e" in sn:
        return "5E"
    if "完美世界" in sn or "wanmei" in sn or "perfectworld" in sn.replace(" ", ""):
        return "Perfect World"
    if "valve" in sn:
        return "Matchmaking"
    if "esl" in sn:
        return "ESL"
    if "esea" in sn:
        return "ESEA"
    if "blast" in sn:
        return "Blast"
    if "pgl" in sn:
        return "PGL"
    if "starladder" in sn:
        return "StarLadder"
    if "flashpoint" in sn:
        return "Flashpoint"
    if "challengermode" in sn:
        return "Challengermode"

    if re.match(r"^g\d+-", fn):
        return "5E"
    if re.match(r"^\d+_team", fn):
        return "Faceit"
    if "faceit" in fn:
        return "Faceit"
    if "5e" in fn:
        return "5E"
    if "perfectworld" in fn or "pvp" in fn:
        return "Perfect World"
    if "match730" in fn or "matchmaking" in fn:
        return "Matchmaking"
    if "esl" in fn:
        return "ESL"
    if "esea" in fn:
        return "ESEA"
    return "Local/Other"


def demo_lacks_player_keyboard_input(filename: str, server_name: str | None = None) -> bool:
    """Perfect World demos do not contain a per-tick keyboard stream.

    Their files may still carry ``svc_UserCmds`` inside full snapshots. That is
    not enough for the in-game keyboard HUD, so the queue warning can be shown
    as soon as the platform is known.
    """
    return infer_demo_source(filename, server_name) == "Perfect World"


def resolve_player_keyboard_input_flag(
    filename: str,
    server_name: str | None,
    probed: bool | None,
) -> bool | None:
    if demo_lacks_player_keyboard_input(filename, server_name):
        return False
    return probed


def server_name_from_match_meta(payload: object) -> str | None:
    if not isinstance(payload, dict):
        return None
    meta = payload.get("match_meta")
    if not isinstance(meta, dict):
        return None
    server_name = meta.get("server_name")
    if isinstance(server_name, str) and server_name.strip():
        return server_name.strip()
    return None


async def remember_missing_player_keyboard_input(
    demo_path: str,
    filename: str,
    server_name: str | None = None,
) -> bool | None:
    """Persist the queue warning for a Perfect World demo. Other platforms stay unknown."""
    if not demo_lacks_player_keyboard_input(filename, server_name):
        return None
    await demo_db.mark_player_keyboard_input_missing(demo_path)
    return False


async def enqueue_demo_path(
    path: Path, origin_zip: str | None = None, *, auto_import: bool = False,
) -> None:
    """Register one demo as pending, with optional content-hash deduplication."""
    global _enqueue_striped_locks

    if path.name.lower().startswith("_insight_"):
        return
    use_md5 = demo_db.ingest_md5_supported and _demo_ingest_md5_enabled()
    async with _enqueue_striped_init_lock:
        if not _enqueue_striped_locks:
            _enqueue_striped_locks = [asyncio.Lock() for _ in range(_ENQUEUE_STRIPE_COUNT)]

    demo_path = str(path.resolve())
    stripe = (hash(demo_path) & 0x7FFFFFFF) % _ENQUEUE_STRIPE_COUNT
    async with _enqueue_striped_locks[stripe]:
        size: int | None = None
        mtime_iso: str | None = None
        try:
            stat = path.stat()
            size = stat.st_size
            mtime_iso = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
        except OSError:
            pass

        source = infer_demo_source(path.name)
        watcher = application_state.demo_watcher
        watch_root = watcher.watch_root_for(path) if watcher is not None else None

        md5_hex: str | None = None
        if use_md5:
            try:
                async with _hash_slots:
                    md5_hex = await asyncio.to_thread(file_md5_hex, path)
            except OSError as exc:
                logger.warning(
                    "Demo file md5 failed, continue without md5 dedupe: %s (%s)",
                    demo_path,
                    exc,
                )
        # Concurrent downloads may have identical content under different names.
        # Serialize only registration, never hashing, demo copying or metadata parsing.
        async with _register_lock:
            if md5_hex and await demo_db.content_md5_exists(md5_hex) and not (
                auto_import and await demo_db.get_demo_by_path(demo_path)
            ):
                logger.info("Skip enqueue duplicate demo content (md5): %s", demo_path)
                return

            demo_id, inserted = await demo_db.add_demo(
                demo_path,
                file_size=size,
                source=source,
                status="indexing" if auto_import else "pending",
                added_at=None if auto_import else mtime_iso,
                content_md5=md5_hex if use_md5 else None,
                origin_zip=origin_zip if use_md5 else None,
                watch_root=watch_root,
            )
        await remember_missing_player_keyboard_input(demo_path, path.name)
        if not inserted:
            if use_md5 and md5_hex:
                await demo_db.update_demo_content_md5_if_absent(demo_path, md5_hex, origin_zip)
            if not auto_import or not await demo_db.claim_pending_auto_import(demo_id, size, md5_hex):
                return

    await demo_library_hub.notify("download" if auto_import else "enqueue")
    if auto_import:
        row = await demo_db.get_demo_by_path(demo_path)
        if row:
            await _index_download(row)


async def enqueue_watched_download(path: Path, origin_zip: str | None = None) -> None:
    await enqueue_demo_path(path, origin_zip, auto_import=True)


async def resume_watched_downloads() -> None:
    if await demo_db.update_archive_dates():
        await demo_library_hub.notify("match-dates")
    await asyncio.gather(*(_index_download(row) for row in await demo_db.interrupted_auto_imports()))


async def _index_download(row: dict) -> None:
    from ..demo_analysis.inspection import inspect_demo_meta, library_working_demo_path

    demo_path = row["path"]
    async with _auto_import_slots:
        try:
            working = await library_working_demo_path(row)
            # The isolated roster reader normally needs no full playback rewrite.
            try:
                players, meta = await inspect_demo_meta(working)
                if not players or not meta.get("map_name"):
                    raise ValueError("Incomplete roster")
            except Exception:
                await asyncio.to_thread(ensure_demo_compatible, working, allow_truncated_packet_tail=True)
                players, meta = await inspect_demo_meta(working)
            meta = dict(meta or {})
            server_name = meta.get("server_name")
            source = infer_demo_source(Path(demo_path).name, server_name)
            if not meta.get("match_date"):
                meta["match_date"] = await asyncio.to_thread(sidecar_match_date, demo_path)
            await persist_ingested_demo(
                row["id"], demo_path, players=players or [], meta=meta, source=source, parsed_at=utc_now_iso(),
            )
            await remember_missing_player_keyboard_input(demo_path, Path(demo_path).name, server_name)
            if not meta.get("match_date"):
                await demo_db.update_archive_dates(row["id"])
            # 入库完成后立即在后台做兼容性预分析，并排队执行完整分析解析，避免点击 Demo 或录制时才现场等待。
            try:
                from ...demo_compat_service import schedule_demo_compatibility_prewarm
                schedule_demo_compatibility_prewarm(working, allow_truncated_packet_tail=True)
            except Exception:  # noqa: BLE001
                logger.debug("Could not schedule background demo prewarm for %s", working, exc_info=True)
            try:
                from ..demo_analysis.auto_preparse import schedule_demo_auto_analysis
                schedule_demo_auto_analysis(row["id"], front=True)
            except Exception:  # noqa: BLE001
                logger.debug("Could not schedule background demo auto-analysis for %s", row["id"], exc_info=True)
        except Exception:
            logger.exception("Could not index downloaded Demo: %s", demo_path)
            await demo_db.update_status(demo_path, "error", error_msg="Demo metadata could not be read")
        await demo_library_hub.notify("auto-ingested")
