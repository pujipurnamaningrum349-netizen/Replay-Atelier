"""Background auto-analysis queue for library demos.

Keeps newly ingested and recent unanalyzed library demos pre-parsed so opening
a demo in the analysis view hits the complete cached result immediately instead
of waiting for a full parse on click.
"""

from __future__ import annotations

import asyncio
import logging
from collections import deque
from typing import Any, Iterable

import aiosqlite

from ...databases import demo_db
from .match_workspace import MATCH_WORKSPACE_ALGORITHM_VERSION

logger = logging.getLogger(__name__)

_pending_ids: set[int] = set()
_failed_ids: set[int] = set()
_queue: deque[int] = deque()
_worker_task: asyncio.Task[None] | None = None
_recording_pause_sec = 2.0
_between_demos_pause_sec = 2.0


def _player_identity_key(player: Any) -> str:
    if isinstance(player, str):
        return player.strip()
    if not isinstance(player, dict):
        return ""
    explicit = str(player.get("player_key") or "").strip()
    if explicit:
        return explicit
    steamid = str(player.get("steam_id64") or player.get("steamid64") or player.get("steam_id") or player.get("steamid") or "").strip()
    if steamid.isdigit() and len(steamid) >= 15:
        return f"steamid:{steamid}"
    user_id = player.get("user_id")
    if user_id not in (None, ""):
        return f"userid:{str(user_id).strip()}"
    return str(player.get("display_name") or player.get("name") or player.get("player_name") or "").strip()


def _roster_keys(players: Iterable[Any]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for player in players:
        key = _player_identity_key(player)
        norm = key.casefold()
        if not key or norm in seen:
            continue
        seen.add(norm)
        out.append(key)
    return out


def has_complete_cached_analysis(result: Any, target_players: list[str]) -> bool:
    """Mirror frontend hasCompleteCachedDemoAnalysis so auto-parse never skips stale results."""
    if not target_players or not isinstance(result, dict):
        return False
    workspace = result.get("analysis_workspace")
    cached_players = result.get("players")
    if (
        not isinstance(workspace, dict)
        or not workspace.get("version")
        or workspace.get("algorithm_version") != MATCH_WORKSPACE_ALGORITHM_VERSION
        or not isinstance(workspace.get("rounds"), list)
        or not workspace["rounds"]
        or not isinstance(cached_players, dict)
    ):
        return False
    cached_names = {
        str(name).strip().casefold()
        for name, value in cached_players.items()
        if isinstance(value, dict) and str(name).strip()
    }
    return all(key.casefold() in cached_names for key in target_players)


def _recording_active() -> bool:
    try:
        from ...demo_playback_service import demo_playback_service

        return demo_playback_service.exit_blocker() is not None
    except Exception:  # noqa: BLE001
        return False


async def _analyze_one(demo_id: int) -> None:
    from ..demo_library.roster import get_or_index_demo_roster
    from .inspection import library_working_demo_path
    from .workflows import run_library_demo_analyze

    row = await demo_db.get_demo_by_id(demo_id)
    if not row:
        return
    status = str(row.get("status") or "").strip()
    if status in {"pending", "parsing", "error"}:
        return

    library_path = str(row.get("path") or "").strip()
    if not library_path:
        return

    roster_lookup = await get_or_index_demo_roster(demo_id, library_path, scan_on_miss=True)
    players = roster_lookup.get("players") if isinstance(roster_lookup, dict) else None
    target_players = _roster_keys(players or [])
    if not target_players:
        return

    if status == "done":
        cached = await demo_db.get_result(library_path)
        if has_complete_cached_analysis(cached, target_players):
            return

    working = await library_working_demo_path(row)
    # 再次确认期间没有被用户手动启动解析，避免重复扫描同一份 Demo。
    latest = await demo_db.get_demo_by_id(demo_id)
    if not latest or str(latest.get("status") or "").strip() == "parsing":
        return

    logger.info("Background auto-analysis started demo_id=%s players=%d", demo_id, len(target_players))
    ok = await run_library_demo_analyze(
        demo_id,
        working,
        target_players,
        background=True,
    )
    if ok is None:
        _failed_ids.add(demo_id)
        logger.debug("Background auto-analysis skipped/failed demo_id=%s", demo_id)
    else:
        logger.info("Background auto-analysis completed demo_id=%s", demo_id)


async def _worker_loop() -> None:
    global _worker_task
    try:
        while _queue:
            if _recording_active():
                await asyncio.sleep(_recording_pause_sec)
                continue
            demo_id = _queue.popleft()
            try:
                await _analyze_one(demo_id)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 - 后台预解析失败不能影响主流程
                _failed_ids.add(demo_id)
                logger.debug("Background auto-analysis failed demo_id=%s", demo_id, exc_info=True)
            finally:
                _pending_ids.discard(demo_id)
            if _queue:
                await asyncio.sleep(_between_demos_pause_sec)
    except asyncio.CancelledError:
        raise
    finally:
        _worker_task = None


def schedule_demo_auto_analysis(demo_id: int | None, *, front: bool = False) -> bool:
    """Enqueue a library demo for background full analysis (deduplicated)."""
    global _worker_task
    if demo_id is None:
        return False
    try:
        key = int(demo_id)
    except (TypeError, ValueError):
        return False
    if key <= 0 or key in _failed_ids or key in _pending_ids:
        return False
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return False
    _pending_ids.add(key)
    if front:
        _queue.appendleft(key)
    else:
        _queue.append(key)
    if _worker_task is None or _worker_task.done():
        _worker_task = loop.create_task(_worker_loop(), name="demo-auto-preparse")
    return True


async def schedule_unanalyzed_library_demos(limit: int = 15) -> int:
    """Queue recent loaded/done library demos that do not yet have a current full analysis."""
    try:
        async with aiosqlite.connect(demo_db.db_path) as conn:
            rows = await conn.execute_fetchall(
                """SELECT id, status, path FROM demo_files
                   WHERE status IN ('loaded', 'done')
                   ORDER BY id DESC
                   LIMIT ?""",
                (max(1, int(limit)),),
            )
    except Exception:  # noqa: BLE001
        logger.debug("Could not query unanalyzed library demos", exc_info=True)
        return 0

    scheduled = 0
    for demo_id, status, _path in rows:
        if status == "loaded":
            if schedule_demo_auto_analysis(int(demo_id)):
                scheduled += 1
            continue
        # 对于旧版 algorithm_version 的 done 记录也加入队列，交由 _analyze_one 精准判断是否需要刷新。
        if schedule_demo_auto_analysis(int(demo_id)):
            scheduled += 1
    if scheduled:
        logger.info("Scheduled %d library demo(s) for background auto-analysis", scheduled)
    return scheduled


async def stop_demo_auto_analysis() -> None:
    """Cancel the background auto-analysis worker cleanly on shutdown."""
    global _worker_task
    task = _worker_task
    _worker_task = None
    _queue.clear()
    _pending_ids.clear()
    if task is not None and not task.done():
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
