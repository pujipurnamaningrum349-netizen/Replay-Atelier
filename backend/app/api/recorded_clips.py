"""Recorded-clip browsing, streaming, waveform and deletion routes."""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from ..databases import demo_db, montage_db
from pathlib import Path
from ..env_utils import load_config
from ..features.lite_cut.stream import stream_file_with_range, validate_recorded_clip_path

from ..video_history import attach_video_info

router = APIRouter(tags=["recorded-clips"])


@router.get("/api/recorded-clips")
async def list_recorded_clips(
    limit: int = Query(default=300, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    existing_only: bool = Query(default=False),
    sort_by: str = Query("id", pattern="^(id|time|match|kills|duration|size|name)$"),
    direction: str = Query("desc", pattern="^(asc|desc)$"),
    locate_id: int | None = Query(None, ge=1, le=2**63 - 1),
):
    rows = await montage_db.list_recorded_clips(limit=limit, offset=offset, existing_only=existing_only,
                                               sort_by=sort_by, direction=direction)
    rows = await attach_video_info(rows)
    total = await montage_db.count_recorded_clips(existing_only=existing_only)
    result = {"items": rows, "total": total, "limit": limit, "offset": offset}
    # Keep older matches outside the normal page and its shared cache.
    if locate_id is not None and total > len(rows) and not any(r["id"] == locate_id for r in rows):
        extra = await montage_db.list_recorded_clips(limit=1, recorded_id=locate_id, existing_only=existing_only)
        if extra:
            result["located"] = (await attach_video_info(extra))[0]
    return result


class ClipLookup(BaseModel):
    key: str
    demo_path: str
    steam: str = ""
    player: str = ""
    ticks: list[int] = Field(default_factory=list, max_length=2000)
    start: int = 0
    end: int = 0


def _same_cut(query: ClipLookup, row: dict) -> bool:
    anchors = set(query.ticks)
    for segment in row.get("planned_segments") or []:
        if segment.get("disabled"):
            continue
        sid = str(segment.get("target_steamid64") or row.get("target_steam_id") or "")
        name = segment.get("target_player_name") or row.get("player_name")
        if query.steam and sid and sid != "0" and query.steam != "0":
            if query.steam != sid:
                continue
        elif not query.player or query.player != name:
            continue
        if anchors.intersection(segment.get("anchor_ticks") or []):
            return True
        a = segment.get("start_tick", segment.get("demo_start_tick"))
        b = segment.get("end_tick", segment.get("demo_end_tick"))
        if query.end > query.start and isinstance(a, int) and isinstance(b, int) and b > a:
            shared = min(b, query.end) - max(a, query.start)
            if shared >= 0.8 * max(b - a, query.end - query.start):
                return True
    if not row.get("planned_segments"):
        sid = str(row.get("target_steam_id") or row.get("steamid") or "")
        same = query.steam == sid if query.steam and sid else query.player and query.player == row.get("player_name")
        return bool(same and anchors.intersection(row.get("kill_ticks") or []))
    return False


@router.post("/api/recorded-clips/similar")
async def similar_recordings(queries: list[ClipLookup]):
    if len(queries) > 100:
        raise HTTPException(422, "too_many_clips")
    rows = await montage_db.recorded_for_demos(list({q.demo_path for q in queries}))

    def match():
        hits = {}
        exists = {}
        for query in queries:
            for row in rows:
                if row["src"] != query.demo_path or not _same_cut(query, row):
                    continue
                path = row.get("output_path")
                if not path:
                    continue
                if path not in exists:
                    exists[path] = Path(path).is_file()
                if exists[path]:
                    found = hits.setdefault(query.key, [])
                    found.append({"id": row["id"], "path": path, "date": row["created_at"]})
                    if len(found) == 3:
                        break
        return hits
    return await asyncio.to_thread(match)


@router.get("/api/recorded-clips/{clip_id}/edit-source")
async def recorded_clip_edit_source(clip_id: int, cuts_only: bool = False):
    """Recover only the source clip on demand, never stream or modify the video."""
    row = (await montage_db.get_recorded_clips_by_ids([clip_id])).get(clip_id)
    if not row:
        raise HTTPException(404, "recording_missing")
    path = row.get("demo_path") or ""
    demo = (await demo_db.get_demo_by_cached_path(path) or
            await demo_db.get_demo_by_path(path) or {})
    paths = dict.fromkeys([path, demo.get("cached_path"), demo.get("path")])
    working = next((p for p in paths if p and Path(p).is_file()), None)
    if not working:
        raise HTTPException(409, "demo_missing")

    source = {"path": working, "filename": row.get("demo_filename") or demo.get("filename"),
              "demo_paths": [p for p in paths if p],
              "demo_id": demo.get("id") or row.get("library_demo_id"),
              "has_input": demo.get("has_player_keyboard_input")}
    if cuts_only and demo.get("id"):
        # Only load the small roster and EOF, not the multi-MB round timelines.
        source["meta"] = await demo_db.cut_metadata(demo["id"], demo["path"])
        return source
    steam_id = str(row.get("target_steam_id") or row.get("steamid") or "")
    player = row.get("target_player") or row.get("player_name")
    ticks = set(row.get("kill_ticks") or [])
    for key in dict.fromkeys([demo.get("path"), path, demo.get("cached_path")]):
        if not key:
            continue
        result = await demo_db.get_result(key)
        if not result:
            continue
        for entry in [*(result.get("players") or {}).values(), result]:
            if not isinstance(entry, dict):
                continue
            meta = entry.get("match_meta") or {}
            if steam_id and meta.get("target_steam_id"):
                if str(meta["target_steam_id"]) != steam_id:
                    continue
            elif not player or meta.get("target_player") != player:
                continue
            source["meta"] = {k: meta[k] for k in (
                "target_player", "target_player_user_id", "target_steam_id", "map_name",
                "total_rounds", "demo_end_tick", "server_name", "all_players", "nameToSteamId"
            ) if k in meta}
            candidates = [c for c in entry.get("clips") or [] if
                          c.get("category") == row.get("category")
                          and (not row.get("round") or c.get("round") == row["round"])
                          and ticks.issubset(c.get("kill_ticks") or [])]
            for clip in candidates:
                if row.get("clip_id") and clip.get("clip_id") == row["clip_id"]:
                    return {**source, "clip": clip}
            # A new parse can regenerate clip IDs. Require unique matching event ticks.
            if ticks and len(candidates) == 1 and row.get("category") == "highlight":
                return {**source, "clip": candidates[0]}
    return source


class RecordedClipDurationPatch(BaseModel):
    duration_sec: float = Field(gt=0.05, le=86400)


@router.patch("/api/recorded-clips/{clip_id}/duration")
async def patch_recorded_clip_duration(clip_id: int, body: RecordedClipDurationPatch):
    """Store the duration measured by the browser from the completed media file."""
    updated = await montage_db.update_recorded_clip_duration(clip_id, body.duration_sec)
    if not updated:
        from ..api_errors import error_detail

        raise HTTPException(404, error_detail("MONTAGE_CLIP_NOT_FOUND", id=str(clip_id)))
    return {"id": int(clip_id), "duration_sec": float(body.duration_sec)}


@router.get("/api/recorded-clips/{clip_id}/stream")
async def stream_recorded_clip(clip_id: int, request: Request):
    """HTTP Range streaming for LiteCut / montage preview (<video> seek)."""
    rows = await montage_db.get_recorded_clips_by_ids([int(clip_id)])
    row = rows.get(int(clip_id))
    if not row:
        from ..api_errors import error_detail

        raise HTTPException(404, error_detail("MONTAGE_CLIP_NOT_FOUND", id=str(clip_id)))
    file_path = validate_recorded_clip_path(str(row.get("output_path") or ""))
    return await stream_file_with_range(file_path, request)


@router.get("/api/recorded-clips/{clip_id}/waveform")
async def get_recorded_clip_waveform(
    clip_id: int,
    buckets: int = Query(default=72, ge=8, le=512),
    start_sec: float = Query(default=0, ge=0),
    end_sec: float | None = Query(default=None, ge=0),
):
    rows = await montage_db.get_recorded_clips_by_ids([int(clip_id)])
    row = rows.get(int(clip_id))
    if not row:
        from ..api_errors import error_detail

        raise HTTPException(404, error_detail("MONTAGE_CLIP_NOT_FOUND", id=str(clip_id)))
    from ..features.lite_cut.waveform import load_or_create_waveform_cache, waveform_view
    from ..video_composer import resolve_ffmpeg_binary

    file_path = validate_recorded_clip_path(str(row.get("output_path") or ""))
    try:
        payload, cached = await asyncio.to_thread(
            load_or_create_waveform_cache,
            file_path,
            ffmpeg_bin=resolve_ffmpeg_binary(load_config().ffmpeg_path),
            duration_sec=row.get("duration_sec"),
        )
    except Exception as exc:
        logging.getLogger(__name__).warning("Recorded clip waveform generation failed for %s", file_path.name, exc_info=True)
        raise HTTPException(422, str(exc) or "无法生成素材波形") from exc
    return {**waveform_view(payload, start_sec=start_sec, end_sec=end_sec, buckets=buckets), "cached": cached}


@router.delete("/api/recorded-clips/{clip_id}")
async def delete_recorded_clip(clip_id: int):
    try:
        r = await montage_db.delete_recorded_clip(clip_id)
    except ValueError as e:
        raise HTTPException(500, str(e)) from e
    if r is None:
        from ..api_errors import error_detail

        raise HTTPException(404, error_detail("MONTAGE_CLIP_ALREADY_DELETED"))
    return r


class BatchDeleteRecordedClipsBody(BaseModel):
    ids: list[int] = Field(..., min_length=1, max_length=500)


@router.post("/api/recorded-clips/batch-delete")
async def batch_delete_recorded_clips(body: BatchDeleteRecordedClipsBody):
    try:
        return await montage_db.delete_recorded_clips_batch(body.ids)
    except ValueError as e:
        raise HTTPException(500, str(e)) from e


@router.post("/api/recorded-clips/purge-missing")
async def purge_missing_recorded_clips():
    """删除 output_path 文件已不存在的孤儿记录，进入合集工作台时调用。"""
    return await montage_db.purge_missing_recorded_clips()
