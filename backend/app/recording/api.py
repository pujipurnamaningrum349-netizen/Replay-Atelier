import asyncio
import dataclasses
import logging
import os
from pathlib import Path
import subprocess
import tempfile
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from .models import RecordingRequestDTO, RecordingPlan, RequestType, RecordingOptions
from .kill_fragments import expand_queue_kill_requests
from .plan_builder import build_plan, build_preview_plan
from .normalizer import NormalizationError, normalize
from ..env_utils import OBSConfig, AppConfig, load_config, ensure_cs2_path, resolve_config_path
from .executor.obs_client import OBSClient, OBSConnectionError
from .executor.recording_executor import RecordingExecutor, ExecutionResult
from .executor.kill_markers import enrich_markers_with_events
from .executor.obs_fade_controller import OBSFadeController, FadeConfig
from .services.result_writer import write_result
from .services.kill_transitions import render_kill_transitions
from ..montage_db import MontageDB
from ..montage_exceptions import MontageComposerError
from ..api_errors import error_detail
from ..demo_compat_service import ensure_demo_compatible
from ..demo_paths import resolve_working_demo_path
from ..databases import demo_db
from ..demo_db import utc_now_iso
from ..runtime_session import runtime_session_dependency
from ..skybox_vpk import DEFAULT_SKYBOX_ID, SkyboxVpkError, normalize_skybox_id
from ..map_material_vpk import (
    DEFAULT_MAP_MATERIAL_ID,
    MapMaterialVpkError,
    RAIN_PUDDLES_MAP_MATERIAL_ID,
    normalize_map_material_id,
)
from ..player_aliases import PlayerAliasError
from ..pov_constants import normalize_pov_voice_mode
from ..weather_effects import (
    DEFAULT_WEATHER_EFFECT_ID,
    RAIN_WEATHER_EFFECT_ID,
    WeatherEffectError,
    normalize_weather_effect_id,
)
from .player_aliases import prepare_recording_aliases

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/recording", tags=["recording"])

# ── Lazy singleton for the shared cs2-insight.db ────────────────────────────
_montage_db: Optional[MontageDB] = None


def _get_montage_db() -> MontageDB:
    global _montage_db
    if _montage_db is None:
        db_path = resolve_config_path().parent / "cs2-insight.db"
        _montage_db = MontageDB(db_path)
    return _montage_db


def _enum_value(v) -> str:
    """Return the plain string value of an enum member, or str(v) for plain strings."""
    return v.value if hasattr(v, "value") else str(v)


# All mapping dicts use plain string keys so they remain correct regardless of
# how Python serialises str-Enum members (behaviour changed in Python 3.11).
_REQUEST_TYPE_TO_CATEGORY: dict[str, str] = {
    "highlight": "highlight",
    "fail": "fail",
    "timeline_kill": "timeline",
    "timeline_death": "timeline",
    "kill_compilation": "compilation",
    "death_compilation": "compilation",
    "round_compilation": "compilation",
    "timeline_round": "timeline_round",
}

_REQUEST_TYPE_TO_TIMELINE_RECORD_KIND: dict[str, str] = {
    "timeline_kill": "kill",
    "timeline_death": "death",
    "timeline_round": "round",
}

_REQUEST_TYPE_TO_COMPILATION_KIND: dict[str, str] = {
    "kill_compilation": "all_kills",
    "death_compilation": "all_deaths",
    "round_compilation": "rounds",
}


def _resolve_fade_config(options: RecordingOptions, cfg: AppConfig) -> FadeConfig:
    """Merge per-request RecordingOptions fade overrides with AppConfig global defaults.

    Opt-in semantics for obs_transition_enabled:
      - True  → fade enabled for this recording session
      - False → fade disabled
      - None  → fade disabled (not "inherit from config")

    The AppConfig value is intentionally NOT used as a fallback for enabled: if the
    request didn't explicitly set it to True, the session runs without fade.  This
    prevents a globally-enabled config from silently activating fade when the frontend
    sends null (the default for "user did not toggle this setting").

    transition_name and duration_ms still fall back to config so users don't need to
    re-enter those values every time — they only matter when enabled=True anyway.
    """
    return FadeConfig(
        enabled=bool(options.obs_transition_enabled),  # None / False → disabled
        transition_name=(
            options.obs_transition_name
            if options.obs_transition_name is not None
            else cfg.obs_transition_name
        ),
        duration_ms=(
            options.obs_transition_duration_ms
            if options.obs_transition_duration_ms is not None
            else cfg.obs_transition_duration_ms
        ),
        game_scene_name=cfg.obs_game_scene_name,
        black_scene_name=cfg.obs_black_scene_name,
    )


def build_v3_recorded_clip_meta(
    dto: RecordingRequestDTO,
    plan: "Optional[RecordingPlan]",
    result: dict,
) -> dict:
    """Build clip_meta for recorded_clips from a V3 DTO + plan + execution result."""
    request_type = _enum_value(dto.request_type) if dto.request_type else ""
    source_type = _enum_value(dto.source_type) if dto.source_type else ""
    category = _REQUEST_TYPE_TO_CATEGORY.get(request_type, "highlight")
    timeline_record_kind = _REQUEST_TYPE_TO_TIMELINE_RECORD_KIND.get(request_type)
    compilation_kind = _REQUEST_TYPE_TO_COMPILATION_KIND.get(request_type)
    source_ref = dto.source_ref
    if request_type == "kill_compilation" and source_ref and source_ref.group_id in {"weapon_kills", "rival_kills"}:
        # The request type selects the existing kill-compilation planner, while
        # group_id preserves this new UI subtype for the material pool.
        compilation_kind = source_ref.group_id

    events = dto.events or []
    # For round-based request types, source_rounds come from dto.rounds (events is empty).
    # For event-based types, derive from the events list.
    if dto.rounds:
        source_rounds = sorted(r.round for r in dto.rounds if r.round is not None)
    else:
        source_rounds = sorted({e.round for e in events if e.round})
    first_round = source_rounds[0] if source_rounds else None

    kill_events = [e for e in events if str(getattr(e.event_type, "value", e.event_type)) == "kill"]
    death_events = [e for e in events if str(getattr(e.event_type, "value", e.event_type)) == "death"]
    kill_count = len(kill_events)
    skybox_id = result.get("skybox_id")
    skybox_name = None
    if isinstance(skybox_id, str) and skybox_id.startswith("custom:"):
        from ..skybox_resources import list_skybox_resources
        try:
            skybox_name = next((item["display_name"] for item in list_skybox_resources()
                                if item["id"] == skybox_id), None)
        except (ValueError, OSError):
            logger.warning("Could not look up the saved skybox label")
    kill_ticks = [e.tick for e in kill_events]
    death_tick = death_events[0].tick if death_events else None

    victims = list({e.victim.name for e in kill_events if e.victim and e.victim.name})
    killers = list({e.killer.name for e in events if e.killer and e.killer.name})

    killer_name: Optional[str] = None
    if request_type in ("fail", "timeline_death"):
        killer_name = killers[0] if killers else None

    target_player_name = (dto.target_player.name if dto.target_player else None)
    target_steamid64 = (dto.target_player.steamid64 if dto.target_player else None)

    timeline_event_id = (source_ref.timeline_event_id if source_ref else None) or None
    # Always set timeline_source for timeline request types regardless of timeline_event_id
    if timeline_record_kind:
        timeline_source: Optional[str] = "round_timeline_event"
    elif timeline_event_id:
        timeline_source = "round_timeline_event"
    else:
        timeline_source = None

    # planned_segments: prefer live plan object, fall back to pre-serialized data in result dict
    if plan is not None:
        planned_segments: list = [
            {
                "segment_index": s.segment_index,
                "kind": str(s.source_type.value if hasattr(s.source_type, "value") else s.source_type),
                "source_type": str(s.source_type.value if hasattr(s.source_type, "value") else s.source_type),
                "perspective": str(s.perspective.value if hasattr(s.perspective, "value") else s.perspective),
                "demo_start_tick": s.start_tick,
                "demo_end_tick": s.end_tick,
                "target_player_name": s.target_player_name,
                "target_steamid64": s.target_steamid64,
                "round": s.round,
                "anchor_ticks": s.anchor_ticks,
            }
            for s in plan.segments
        ]
    else:
        planned_segments = result.get("planned_segments") or []

    # Kill axis: video-time offsets computed by the executor, labelled with the kill
    # metadata that already travelled in with the request.
    kill_markers = enrich_markers_with_events(result.get("kill_markers") or [], events)

    meta: dict = {
        "recording_origin": "recording_v3",
        "recording_engine": result.get("recording_engine"),
        "recording_task_at": result.get("recording_task_at"),
        "skybox_id": skybox_id,
        "skybox_name": skybox_name,
        "map_material_id": result.get("map_material_id"),
        "weather_effect_id": result.get("weather_effect_id") or result.get("recording_weather_effect"),
        "recording_request_type": request_type,
        "recording_source_type": source_type,
        "workbench_clip_kind": request_type,
        "category": category,
        "request_type": request_type,
        "map_name": dto.demo.map_name if dto.demo else "unknown",
        "round": first_round,
        "source_rounds": source_rounds,
        "kill_count": kill_count,
        "kill_ticks": kill_ticks,
        "kill_markers": kill_markers,
        "kill_fragment": result.get("kill_fragment"),
        "context_tags": list(source_ref.context_tags) if (source_ref and source_ref.context_tags) else (result.get("context_tags") or []),
        "victims": victims,
        "killers": killers,
        "killer_name": killer_name,
        "target_player": target_player_name,
        "target_steam_id": target_steamid64,
        "steamid": target_steamid64,
        "demo_path": dto.demo.demo_path if dto.demo else None,
        "timeline_event_id": timeline_event_id,
        "timeline_source": timeline_source,
        "timeline_record_kind": timeline_record_kind,
        "compilation_kind": compilation_kind,
        "planned_segments": planned_segments,
        "tick_rate": dto.demo.tick_rate if dto.demo else None,
        "demo_end_tick": dto.demo.demo_end_tick if dto.demo else None,
        "capture_overrides": result.get("capture_overrides"),
        # Execution summary
        "segment_results": result.get("segment_results", []),
        "warnings": result.get("warnings", []),
        # Display fields for the montage workbench material pool
        "pov_hud_enabled": result.get("pov_hud_enabled", False),
        "recording_perspective": result.get("recording_perspective"),
        "victim_pov_segments": result.get("victim_pov_segments", []),
    }
    if death_tick is not None:
        meta["death_tick"] = death_tick
    return {k: v for k, v in meta.items() if v is not None}


async def _persist_v3_results(
    resolved_requests: list[RecordingRequestDTO],
    results: list[dict],
) -> None:
    """Persist successful V3 recording results into recorded_clips for the montage workbench."""
    db = _get_montage_db()
    # Ensure the schema exists (noop if already initialized by main.py's MontageDB instance).
    await db.init_tables()

    dto_by_id = {dto.request_id: dto for dto in resolved_requests}

    for r in results:
        if not isinstance(r, dict):
            continue
        if not r.get("success"):
            continue
        output_path = (r.get("output_path") or "").strip()
        if not output_path:
            r.update(success=False, error="Recording output path is missing")
            continue

        dto = dto_by_id.get(r.get("request_id") or "")
        if dto is None:
            logger.warning("[RecordingV3] persist: no DTO found for request_id=%s", r.get("request_id"))
            continue

        demo_path = (dto.demo.demo_path if dto.demo else "") or ""
        if not demo_path:
            continue

        clip_id = (
            (dto.source_ref.original_clip_id if dto.source_ref else None)
            or dto.request_id
            or ""
        )
        demo_filename = (dto.demo.demo_filename if dto.demo else None) or None
        player_name = (dto.target_player.name if dto.target_player else None) or None

        # Compute duration from timing fields when available.
        dur_f: Optional[float] = None
        started = r.get("recording_started_at")
        stopped = r.get("recording_stopped_at")
        if started is not None and stopped is not None:
            try:
                dur_f = float(stopped) - float(started)
                if dur_f <= 0:
                    dur_f = None
            except (TypeError, ValueError):
                dur_f = None

        if dto.kill_transitions:
            try:
                applied = await asyncio.to_thread(
                    render_kill_transitions, Path(output_path), dto,
                    r.get("kill_markers") or [], r.get("planned_segments") or [], load_config().ffmpeg_path,
                )
                if applied < len(dto.kill_transitions):
                    r["kill_transition_warning"] = "skipped"
                    r.setdefault("warnings", []).append("部分击杀间隔太短或缺少时间标记，已保留原画面。")
            except (OSError, ValueError, RuntimeError, ArithmeticError, KeyError, MontageComposerError, subprocess.SubprocessError):
                logger.exception("[RecordingV3] Unable to render kill transitions for %s", r.get("request_id"))
                r["kill_transition_warning"] = "failed"
                r.setdefault("warnings", []).append("击杀转场处理失败，已保留原录制视频。")

        # plan is None here — planned_segments arrive pre-serialized in result dict from execute_plan_queue
        clip_meta = build_v3_recorded_clip_meta(dto, None, r)

        try:
            recorded_clip_id = await db.insert_recorded_clip(
                clip_id=clip_id,
                demo_path=demo_path,
                demo_filename=demo_filename,
                player_name=player_name,
                output_path=output_path,
                duration_sec=dur_f,
                status="ready",
                clip_meta=clip_meta,
            )
            # The completion dialog is rendered immediately from this response.
            # Return the material-library row id so it can stream the finished
            # video as its preview frame without exposing an arbitrary file path.
            r["recorded_clip_id"] = recorded_clip_id
            if dur_f is not None:
                r["recorded_clip_duration_sec"] = dur_f
            logger.info(
                "[RecordingV3][DB] persisted recorded_clip_id=%s clip_id=%s output=%s",
                recorded_clip_id, clip_id, output_path,
            )
            logger.info(
                "[RecordingV3][DB] meta request_type=%s workbench_clip_kind=%s category=%s "
                "planned_segments=%d source_rounds=%s",
                clip_meta.get("recording_request_type", ""),
                clip_meta.get("workbench_clip_kind", ""),
                clip_meta.get("category", ""),
                len(clip_meta.get("planned_segments") or []),
                clip_meta.get("source_rounds", []),
            )
        except Exception:
            r.update(success=False, error="Recording finished, but saving it to the library failed")
            logger.exception(
                "[RecordingV3] recorded_clips insert failed clip_id=%s path=%s",
                clip_id, output_path,
            )

# Module-level abort event for the active V3 recording operation; set for both
# single execute and queue requests, and cleared in their finally blocks.
_queue_abort_event: Optional[asyncio.Event] = None


def get_queue_abort_event() -> Optional[asyncio.Event]:
    """Return the current V3 recording abort event, or None if idle."""
    return _queue_abort_event


@router.post("/abort", response_model=dict)
async def recording_abort():
    """请求中止当前进行中的 V3 录制队列（异步收尾，接口立即返回）。"""
    qev = get_queue_abort_event()
    if qev is not None:
        qev.set()
        return {"status": "ok"}
    return {"status": "idle"}


@router.post("/plan", response_model=dict)
async def create_recording_plan(dto: RecordingRequestDTO) -> dict:
    try:
        plan = await asyncio.to_thread(build_preview_plan, dto)
    except NormalizationError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    # Compute per-segment debug metadata for UI display
    def _seg_debug(s):
        meta: dict = dict(s.metadata)
        meta["demo_end_guard_applied"] = s.safe_end_tick is not None
        meta["target_steamid64_missing"] = not bool(s.target_steamid64)
        return {
            "segment_index": s.segment_index,
            "source_type": s.source_type,
            "perspective": s.perspective,
            "start_tick": s.start_tick,
            "end_tick": s.end_tick,
            "anchor_ticks": s.anchor_ticks,
            "safe_seek_tick": s.safe_seek_tick,
            "safe_end_tick": s.safe_end_tick,
            "round": s.round,
            "is_final_round": s.is_final_round,
            "target_player_name": s.target_player_name,
            "target_steamid64": s.target_steamid64,
            "disabled": s.disabled,
            "disabled_reason": s.disabled_reason,
            "xray_override": s.xray_override,
            **meta,
        }

    return {
        "request_id": plan.request_id,
        "request_type": plan.request_type,
        "demo_path": plan.demo_path,
        "tick_rate": plan.tick_rate,
        "estimated_duration_sec": plan.estimated_duration_sec,
        "warnings": plan.warnings,
        "active_segments": [_seg_debug(s) for s in plan.segments],
        "disabled_segments": [_seg_debug(s) for s in plan.disabled_segments],
        "summary": {
            "active_count": len(plan.segments),
            "disabled_count": len(plan.disabled_segments),
            "final_round_segments": sum(1 for s in plan.segments if s.is_final_round),
            "victim_segments_disabled_no_steamid": sum(
                1 for s in plan.disabled_segments
                if s.disabled_reason == "missing_victim_steamid64"
            ),
            "demo_end_guard_warnings": sum(
                1 for w in plan.warnings if "demo_end" in w
            ),
        },
    }




@router.post("/execute", response_model=dict)
async def execute_recording(
    dto: RecordingRequestDTO,
    _runtime_session: None = Depends(runtime_session_dependency),
) -> dict:
    """
    Build a RecordingPlan and execute it using OBS + CS2.
    Returns execution result summary.
    """
    try:
        plan = build_plan(dto)
    except NormalizationError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if not any(not segment.disabled for segment in plan.segments):
        return {"request_id": dto.request_id, "success": True, "skipped": True,
                "warnings": plan.warnings, "segment_results": [], "output_path": None}
    config = load_config()
    obs_cfg = config.obs if hasattr(config, "obs") else OBSConfig()
    obs_client = OBSClient(obs_cfg)
    global _queue_abort_event
    abort_ev = asyncio.Event()
    _queue_abort_event = abort_ev
    executor = None
    try:
        try:
            await asyncio.to_thread(obs_client.connect)
            status = await asyncio.to_thread(obs_client.get_record_status)
            if status["outputActive"]:
                raise HTTPException(409, "OBS is already recording; stop that recording before starting Insight")
        except OBSConnectionError as e:
            raise HTTPException(status_code=503, detail=f"OBS connection failed: {e}")

        fade_config = _resolve_fade_config(dto.options, config)
        fade_ctrl = OBSFadeController(obs_cfg, fade_config)
        if not await fade_ctrl.setup():
            logger.warning("OBS fade transition setup failed or disabled; recording in hard-cut mode")

        executor = RecordingExecutor(
            obs_client,
            abort_event=abort_ev,
            fade_controller=fade_ctrl,
        )
        result = await executor.execute(plan)
    finally:
        if executor is not None:
            await executor.stop_owned_recording()
        await asyncio.to_thread(obs_client.disconnect)
        if _queue_abort_event is abort_ev:
            _queue_abort_event = None

    try:
        write_result(result)
    except Exception as e:
        logging.getLogger(__name__).warning("Failed to write result: %s", e)

    return {
        "success": result.success,
        "request_id": result.request_id,
        "output_path": result.output_path,
        "warnings": result.warnings,
        "error": result.error,
        "kill_markers": enrich_markers_with_events(result.kill_markers, dto.events),
        "segments": [
            {
                "segment_index": s.segment_index,
                "status": s.status,
                "error": s.error,
            }
            for s in result.segment_results
        ],
    }


class QueueRecordingRequest(BaseModel):
    show_fps: bool = False
    requests: list[RecordingRequestDTO] = Field(..., min_length=1, max_length=100)
    merge_groups: list[list[str]] = Field(default_factory=list)
    frame_layout: Literal["source", "stretch_4_3"] = "source"
    warmup: Optional[dict] = None
    obs: Optional[dict] = None
    pov_hud: Optional[dict] = None  # POV plus independent in-game voice/input presentation choices
    skybox: Optional[dict] = None  # {id: default|built-in id|custom:<uuid hex>}
    map_material: Optional[dict] = None  # {id: default|waxed_reflection}
    weather: Optional[dict] = None  # {id: default|rain|snow|sleet}
    # 仅本次录制队列生效，不写入 cs2-insight.config.json
    cs2_extra_launch_args: Optional[str] = None
    record_inject_console_lines: Optional[str] = None


class ClipCaptureSettings(BaseModel):
    """Session-only overrides. No paths, raw commands or user preferences."""
    model_config = {"extra": "forbid"}
    recording_weather_effect: Literal["default", "rain", "snow", "sleet"] | None = None
    recording_map_material: Literal["default", "waxed_reflection"] | None = None
    recording_skybox: str | None = Field(None, max_length=64)
    resolution_width: int | None = Field(None, ge=640, le=3840, multiple_of=2)
    resolution_height: int | None = Field(None, ge=480, le=2160, multiple_of=2)
    pov_voice_mode: Literal["team", "enemy", "all", "mute"] | None = None
    input_hud_position: Literal["bottom_center", "minimap_below", "weapon_right"] | None = None
    pov_enabled: bool | None = None
    pov_teamcounter_numeric: bool | None = None
    input_hud_enabled: bool | None = None
    input_audio_enabled: bool | None = None
    combat_stats_hud_enabled: bool | None = None
    spec_stats_enabled: bool | None = None
    tv_nochat: bool | None = None
    spec_show_xray: bool | None = None
    show_overhead: bool | None = None
    hud_showtargetid_hide: bool | None = None


class HlaeQueueRequest(BaseModel):
    clip_settings: ClipCaptureSettings | None = None
    full_background: bool = False
    show_fps: bool = False
    requests: list[RecordingRequestDTO] = Field(min_length=1, max_length=100)
    merge_groups: list[list[str]] = Field(default_factory=list)
    fps: Literal[60, 120, 144, 240] = 120
    frame_layout: Literal["source", "stretch_4_3"] = "source"


def _stitch_merge_groups(
    results: list[dict],
    merge_groups: list[list[str]],
    *,
    engine: str,
    output_folder: Optional[Path],
    abort: Optional[asyncio.Event] = None,
) -> list[dict]:
    """Concatenate recorded MP4s for requested cross-demo merge groups."""
    if not merge_groups:
        return results
    import json as _json
    import time as _time
    import uuid as _uuid
    from ..env_utils import atelier_media_pair
    from ..video_composer import _concat_file_line

    cfg = load_config()
    root = Path(__file__).resolve().parents[3]
    ffmpeg, ffprobe = atelier_media_pair(root, cfg.ffmpeg_path)
    if not ffmpeg or not ffprobe:
        logger.warning("[MergeGroups] ffmpeg/ffprobe unavailable; keeping individual clips")
        return results

    by_req = {str(r.get("request_id") or ""): r for r in results}
    no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    appended: list[dict] = []

    for group in merge_groups:
        if abort and abort.is_set():
            break
        if not isinstance(group, list) or len(group) < 2:
            continue
        items = [by_req.get(str(rid)) for rid in group]
        if any(not r or not r.get("success") or not r.get("output_path") for r in items):
            logger.warning("[MergeGroups] skipping incomplete group %s", group)
            continue
        paths = [Path(r["output_path"]) for r in items]
        if any(not p.is_file() for p in paths):
            logger.warning("[MergeGroups] skipping group with missing file: %s", group)
            continue

        dest_dir = output_folder if output_folder else paths[0].parent
        dest_dir.mkdir(parents=True, exist_ok=True)
        stamp = _time.strftime("%Y%m%d-%H%M%S") + "-" + _uuid.uuid4().hex[:6]
        destination = dest_dir / f"{stamp}-MERGED-{len(paths)}clips.mp4"
        partial = destination.with_suffix(".part.mp4")
        manifest = destination.with_suffix(".ffconcat")

        try:
            lines = ["ffconcat version 1.0", *(_concat_file_line(p) for p in paths)]
            manifest.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
            copy_proc = subprocess.run(
                [str(ffmpeg), "-nostdin", "-v", "error", "-y", "-f", "concat", "-safe", "0",
                 "-i", str(manifest), "-map", "0:v:0", "-map", "0:a?", "-c", "copy",
                 "-movflags", "+faststart", str(partial)],
                capture_output=True, text=True, timeout=600, creationflags=no_window,
            )
            if copy_proc.returncode != 0:
                # Stream copy failed (e.g. mixed resolutions across demos); normalize and re-encode.
                probe = subprocess.run(
                    [str(ffprobe), "-v", "error", "-select_streams", "v:0",
                     "-show_entries", "stream=width,height,r_frame_rate", "-of", "json", str(paths[0])],
                    check=True, capture_output=True, text=True, timeout=30, creationflags=no_window,
                )
                stream = _json.loads(probe.stdout)["streams"][0]
                tw, th = int(stream["width"]), int(stream["height"])
                tw += tw % 2
                th += th % 2
                inputs: list[str] = []
                filters: list[str] = []
                for idx, p in enumerate(paths):
                    inputs.extend(["-i", str(p)])
                    filters.append(
                        f"[{idx}:v]scale={tw}:{th}:force_original_aspect_ratio=decrease,"
                        f"pad={tw}:{th}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v{idx}]"
                    )
                concat_in = "".join(f"[v{idx}][{idx}:a]" for idx in range(len(paths)))
                # Check if all inputs carry an audio stream; omit audio if any lacks it.
                has_all_audio = True
                for p in paths:
                    ap = subprocess.run(
                        [str(ffprobe), "-v", "error", "-select_streams", "a:0",
                         "-show_entries", "stream=index", "-of", "csv=p=0", str(p)],
                        capture_output=True, text=True, timeout=15, creationflags=no_window,
                    )
                    if not (ap.stdout or "").strip():
                        has_all_audio = False
                        break
                if has_all_audio:
                    filter_complex = ";".join(filters) + f";{concat_in}concat=n={len(paths)}:v=1:a=1[outv][outa]"
                    maps = ["-map", "[outv]", "-map", "[outa]", "-c:a", "aac", "-b:a", "192k"]
                else:
                    v_in = "".join(f"[v{idx}]" for idx in range(len(paths)))
                    filter_complex = ";".join(filters) + f";{v_in}concat=n={len(paths)}:v=1:a=0[outv]"
                    maps = ["-map", "[outv]"]
                subprocess.run(
                    [str(ffmpeg), "-nostdin", "-v", "error", "-y", *inputs,
                     "-filter_complex", filter_complex, *maps,
                     "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "19",
                     "-movflags", "+faststart", str(partial)],
                    check=True, capture_output=True, text=True, timeout=900, creationflags=no_window,
                )
            partial.replace(destination)
            appended.append({
                "request_id": f"merged_{_uuid.uuid4().hex[:12]}",
                "success": True,
                "output_path": str(destination),
                "recording_engine": engine,
                "stitched_from": list(group),
                "merged_from_count": len(paths),
                "warnings": [],
            })
            logger.info("[MergeGroups] stitched %d clips into %s", len(paths), destination)
        except Exception as exc:
            logger.warning("[MergeGroups] failed to stitch group %s: %s", group, exc)
            appended.append({
                "request_id": f"merged_{_uuid.uuid4().hex[:12]}",
                "success": False,
                "error": f"跨局拼接失败：{exc}",
                "recording_engine": engine,
                "stitched_from": list(group),
                "merged_from_count": len(paths),
            })
        finally:
            partial.unlink(missing_ok=True)
            manifest.unlink(missing_ok=True)

    return [*results, *appended]


@router.post("/queue/hlae", response_model=list[dict])
async def execute_hlae_queue(
    body: HlaeQueueRequest,
    request: Request,
    _runtime_session: None = Depends(runtime_session_dependency),
) -> list[dict]:
    if os.getenv("CS2_INSIGHT_ATELIER") != "1":
        raise HTTPException(404)
    from ..atelier_recording_queue import run_hlae_queue
    from ..replay_atelier import require_local_request

    require_local_request(request)
    requests, fragments = expand_queue_kill_requests(body.requests)
    global _queue_abort_event
    if _queue_abort_event is not None:
        raise HTTPException(409, error_detail("RECORDING_ALREADY_RUNNING"))
    abort = asyncio.Event()
    _queue_abort_event = abort
    try:
        resolved, results = await run_hlae_queue(
            requests, body.fps, request, abort, stretch_4_3=body.frame_layout == "stretch_4_3",
            show_fps=body.show_fps, full_background=body.full_background,
            clip_settings=body.clip_settings.model_dump(exclude_none=True) if body.clip_settings else None,
        )
        for result in results:
            result.update(fragments.get(result.get("request_id"), {}))
            if result.get("success"):
                fields = body.clip_settings.model_dump(exclude_none=True) if body.clip_settings else {}
                warm = {k: v for k, v in fields.items() if not k.startswith("recording_")}
                w, h = warm.pop("resolution_width", None), warm.pop("resolution_height", None)
                if w and h:
                    warm["resolution"] = f"{w}x{h}"
                result["capture_overrides"] = dict(warm, fps=body.fps, frame_layout=body.frame_layout,
                                                   show_fps=body.show_fps)
        await _persist_v3_results(resolved, results)
        if body.merge_groups:
            from ..video_history import configured_video_folder
            vf = configured_video_folder(load_config().montage_export_dir)
            results = await asyncio.to_thread(
                _stitch_merge_groups, results, body.merge_groups,
                engine="hlae", output_folder=(vf / "录制") if vf else None, abort=abort,
            )
        return results
    finally:
        _queue_abort_event = None


@router.post("/queue", response_model=list[dict])
async def execute_recording_queue(
    req: QueueRecordingRequest,
    _runtime_session: None = Depends(runtime_session_dependency),
) -> list[dict]:
    """
    [RecordingV3] Execute a batch of RecordingRequestDTOs through the new
    build_plan → RecordingExecutor pipeline.

    Groups requests by demo path (one CS2 session per unique demo), launches
    CS2 via OBSDirector infrastructure, then records each plan segment using
    the new RecordingExecutor.
    """
    from pathlib import Path
    from ..obs_director import OBSDirector, CS2AlreadyRunningError, CS2NotReadyError, SteamNotRunningError, RecordingWarmupExtras
    from ..cs2_config_backup import is_cs2_running, is_restore_required, is_steam_running
    from ..video_history import configured_video_folder

    def _merge_obs(payload: Optional[OBSConfig], saved: OBSConfig) -> OBSConfig:
        if payload is None:
            return saved
        host = (payload.host or "").strip() or saved.host
        try:
            port = int(payload.port)
        except (TypeError, ValueError):
            port = int(saved.port) if isinstance(saved.port, int) else saved.port
        raw_pw = (payload.password or "").strip()
        if raw_pw.startswith("****"):
            raw_pw = ""
        password = raw_pw if raw_pw else saved.password
        return OBSConfig(host=host, port=port, password=password)

    logger.info("[RecordingV3] /queue received %d requests", len(req.requests))

    if not req.requests:
        return []

    cfg = load_config()
    cfg = ensure_cs2_path(cfg)

    if not cfg.cs2_path:
        raise HTTPException(400, error_detail("RECORDING_CS2_PATH_MISSING"))
    if is_cs2_running():
        raise HTTPException(409, error_detail("RECORDING_CS2_RUNNING"))
    if not is_steam_running():
        raise HTTPException(409, error_detail("RECORDING_STEAM_NOT_RUNNING"))
    if is_restore_required():
        raise HTTPException(409, error_detail("RECORDING_CONFIG_RESTORE_REQUIRED"))

    # Resolve OBS config (merge request-level obs override with saved config).
    obs_cfg_override = None
    if req.obs:
        try:
            obs_cfg_override = OBSConfig(**req.obs)
        except Exception:
            pass
    obs_cfg = _merge_obs(obs_cfg_override, cfg.obs)
    from ..recording_layout import aspect_ratio_label, profile_playback_size, should_stretch_to_16_9
    from ..replay_atelier import STRETCH_SOURCE_SIZE

    playback_size = STRETCH_SOURCE_SIZE if req.frame_layout == "stretch_4_3" else await asyncio.to_thread(
        profile_playback_size, {**(cfg.default_record_warmup or {}), **(req.warmup or {})}
    )
    stretch_4_3 = req.frame_layout == "stretch_4_3" or should_stretch_to_16_9(playback_size)

    # Pre-recording OBS connection check — verify OBS is reachable before
    # launching CS2, so we fail fast rather than wasting ~60s on CS2 warmup
    # only to discover OBS is down.
    try:
        _pre_obs_client = OBSClient(obs_cfg)
        await asyncio.to_thread(_pre_obs_client.connect)
        try:
            status = await asyncio.to_thread(_pre_obs_client.get_record_status)
            if status["outputActive"]:
                raise HTTPException(409, "OBS is already recording. Stop that recording before starting Insight.")
            if stretch_4_3:
                video = await asyncio.to_thread(_pre_obs_client.get_video_settings)
                if any(
                    video.get(f"{kind}_width", 0) <= 0 or video.get(f"{kind}_height", 0) <= 0
                    or video[f"{kind}_width"] * 9 != video[f"{kind}_height"] * 16
                    for kind in ("base", "output")
                ):
                    raise HTTPException(422, "使用拉伸输出时，OBS 的画布和输出分辨率都需要设为 16:9。")
        finally:
            await asyncio.to_thread(_pre_obs_client.disconnect)
        logger.info("[RecordingV3] OBS pre-check: connection OK")
    except OBSConnectionError as e:
        raise HTTPException(
            400,
            error_detail("RECORDING_OBS_CONNECT_FAIL", err=str(e)),
        )

    # Resolve demo paths: library rows prefer cached working copies.
    requests, fragments = expand_queue_kill_requests(req.requests)
    resolved_requests = []
    for dto in requests:
        try:
            abs_path = await resolve_working_demo_path(
                dto.demo.demo_path or dto.demo.demo_filename,
                demo_db=demo_db,
            )
        except HTTPException as e:
            logger.warning("[RecordingV3] demo not found for request %s: %s", dto.request_id, e.detail)
            resolved_requests.append(dto)  # keep as-is; executor will fail gracefully
            continue
        # Replace demo_path with resolved absolute path
        updated_demo = dto.demo.model_copy(update={"demo_path": str(abs_path)})
        resolved_requests.append(dto.model_copy(update={"demo": updated_demo}))

    # Manual upload/library analysis normally performs this once in advance.
    # The queue keeps a fail-safe preflight for older saved queue items; cache
    # hits read only the file metadata and two 64 KiB edge blocks.
    unique_demo_paths = list(
        dict.fromkeys(
            dto.demo.demo_path
            for dto in resolved_requests
            if Path(dto.demo.demo_path).is_file()
        )
    )
    for demo_path in unique_demo_paths:
        # Alias sessions repair only the generated recording copy, never the source demo.
        if any(
            dto.player_aliases
            for dto in resolved_requests
            if dto.demo.demo_path == demo_path
        ):
            continue
        try:
            compat = await asyncio.to_thread(ensure_demo_compatible, demo_path)
        except Exception as exc:
            logger.exception("[RecordingV3] demo compatibility preflight failed: %s", demo_path)
            raise HTTPException(422, f"Demo compatibility repair failed: {exc}") from exc
        logger.info(
            "[RecordingV3] compatibility ready: cached=%s outcome=%s "
            "removed_type138=%d removed_win_panel=%d source=%s",
            compat.cached,
            compat.report.outcome,
            compat.report.removed_messages,
            compat.report.removed_win_panel_events,
            demo_path,
        )

    # Build warmup extras from request warmup dict.
    # Merge pov_hud fields into warmup_extras so execute_plan_queue sees them.
    warmup_extras = None
    if req.warmup:
        try:
            _warmup_dict = dict(req.warmup)
            _valid_keys = {f.name for f in dataclasses.fields(RecordingWarmupExtras)}
            _filtered = {k: v for k, v in _warmup_dict.items() if k in _valid_keys}
            warmup_extras = RecordingWarmupExtras(**_filtered)
        except Exception as e:
            logger.warning("[RecordingV3] warmup parse failed: %s", e)

    if req.pov_hud is not None:
        pov_hud_cfg = req.pov_hud
        if warmup_extras is None:
            warmup_extras = RecordingWarmupExtras()
        pov_enabled = bool(pov_hud_cfg.get("enabled"))
        explicit_voice_mode = pov_hud_cfg.get("voice_mode")
        voice_mode = normalize_pov_voice_mode(
            explicit_voice_mode
            if explicit_voice_mode is not None
            else warmup_extras.pov_voice_mode,
            legacy_voice_disabled=(
                explicit_voice_mode is None
                and bool(
                    pov_hud_cfg.get(
                        "voice_disabled",
                        warmup_extras.pov_voice_disabled,
                    )
                )
            ),
        )
        input_hud_display_mode = str(
            pov_hud_cfg.get("input_hud_display_mode", "hybrid")
        ).strip().lower()
        if input_hud_display_mode not in {"hybrid", "always", "active"}:
            input_hud_display_mode = "hybrid"
        input_hud_position = str(
            pov_hud_cfg.get("input_hud_position", warmup_extras.input_hud_position)
        ).strip().lower()
        if input_hud_position not in {"bottom_center", "minimap_below", "weapon_right"}:
            input_hud_position = "bottom_center"
        input_hud_enabled = bool(
            pov_hud_cfg.get("input_hud_enabled", warmup_extras.input_hud_enabled)
        )
        has_independent_hud_choice = (
            "voice_mode" in pov_hud_cfg or "input_hud_enabled" in pov_hud_cfg
        )
        recording_hud_enabled = bool(
            pov_enabled
            or (
                has_independent_hud_choice
                and (voice_mode != "mute" or input_hud_enabled)
            )
        )
        # Patch warmup extras with POV HUD settings
        warmup_extras = dataclasses.replace(
            warmup_extras,
            pov_hud_enabled=pov_enabled,
            recording_hud_enabled=recording_hud_enabled,
            pov_radar_mode=int(pov_hud_cfg.get("radar_mode", 0)),
            pov_teamcounter_numeric=bool(pov_hud_cfg.get("teamcounter_numeric", False)),
            pov_voice_mode=voice_mode,
            pov_voice_disabled=False,
            input_hud_enabled=input_hud_enabled,
            input_hud_display_mode=input_hud_display_mode,
            input_hud_position=input_hud_position,
            input_audio_enabled=bool(pov_hud_cfg.get("input_audio_enabled", False)),
            combat_stats_hud_enabled=bool(
                pov_hud_cfg.get("combat_stats_hud_enabled", True)
            ),
            spec_stats_enabled=bool(
                getattr(warmup_extras, "spec_stats_enabled", False)
                or pov_hud_cfg.get("spec_stats_enabled", False)
            ),
        )
        logger.info(
            "[RecordingV3] in-game HUD choices: pov=%s, recording_hud=%s, "
            "radar_mode=%s, teamcounter_numeric=%s, "
            "voice_mode=%s, input_hud=%s, input_mode=%s, input_pos=%s, input_audio=%s, combat_stats=%s, spec_stats=%s",
            warmup_extras.pov_hud_enabled,
            warmup_extras.recording_hud_enabled,
            warmup_extras.pov_radar_mode,
            warmup_extras.pov_teamcounter_numeric,
            warmup_extras.pov_voice_mode,
            warmup_extras.input_hud_enabled,
            warmup_extras.input_hud_display_mode,
            warmup_extras.input_hud_position,
            warmup_extras.input_audio_enabled,
            warmup_extras.combat_stats_hud_enabled,
            warmup_extras.spec_stats_enabled,
        )

    saved_skybox_id = getattr(cfg, "recording_skybox", DEFAULT_SKYBOX_ID)
    raw_skybox_id = (
        req.skybox.get("id", saved_skybox_id)
        if isinstance(req.skybox, dict)
        else saved_skybox_id
    )
    try:
        recording_skybox_id = normalize_skybox_id(raw_skybox_id)
    except SkyboxVpkError as exc:
        raise HTTPException(422, str(exc)) from exc
    # Explicit default choices must clear values from an older warmup payload.
    if warmup_extras is not None or recording_skybox_id != DEFAULT_SKYBOX_ID:
        if warmup_extras is None:
            warmup_extras = RecordingWarmupExtras()
        warmup_extras = dataclasses.replace(
            warmup_extras,
            skybox_id=recording_skybox_id,
        )
        logger.info("[RecordingV3] skybox enabled: %s", recording_skybox_id)

    saved_map_material_id = getattr(
        cfg, "recording_map_material", DEFAULT_MAP_MATERIAL_ID
    )
    raw_map_material_id = (
        req.map_material.get("id", saved_map_material_id)
        if isinstance(req.map_material, dict)
        else saved_map_material_id
    )
    try:
        recording_map_material_id = normalize_map_material_id(raw_map_material_id)
    except MapMaterialVpkError as exc:
        raise HTTPException(422, str(exc)) from exc

    saved_weather_effect_id = getattr(
        cfg, "recording_weather_effect", DEFAULT_WEATHER_EFFECT_ID
    )
    raw_weather_effect_id = (
        req.weather.get("id", saved_weather_effect_id)
        if isinstance(req.weather, dict)
        else saved_weather_effect_id
    )
    try:
        recording_weather_effect_id = normalize_weather_effect_id(
            raw_weather_effect_id
        )
    except WeatherEffectError as exc:
        raise HTTPException(422, str(exc)) from exc

    # Compatibility for presets saved before rain became an independent
    # weather category.
    if recording_map_material_id == RAIN_PUDDLES_MAP_MATERIAL_ID:
        if recording_weather_effect_id not in {
            DEFAULT_WEATHER_EFFECT_ID,
            RAIN_WEATHER_EFFECT_ID,
        }:
            raise HTTPException(422, "雨天不能与另一种天气效果同时启用。")
        recording_map_material_id = DEFAULT_MAP_MATERIAL_ID
        recording_weather_effect_id = RAIN_WEATHER_EFFECT_ID

    if (
        recording_map_material_id != DEFAULT_MAP_MATERIAL_ID
        and recording_weather_effect_id != DEFAULT_WEATHER_EFFECT_ID
    ):
        raise HTTPException(422, "打蜡与天气效果不能同时启用。")

    if (
        warmup_extras is not None
        or recording_map_material_id != DEFAULT_MAP_MATERIAL_ID
        or recording_weather_effect_id != DEFAULT_WEATHER_EFFECT_ID
    ):
        if warmup_extras is None:
            warmup_extras = RecordingWarmupExtras()
        warmup_extras = dataclasses.replace(
            warmup_extras,
            map_material_id=recording_map_material_id,
            weather_effect_id=recording_weather_effect_id,
        )
        logger.info(
            "[RecordingV3] visual effects enabled: map_material=%s weather=%s",
            recording_map_material_id,
            recording_weather_effect_id,
        )

    global _queue_abort_event
    if _queue_abort_event is not None:
        raise HTTPException(409, error_detail("RECORDING_ALREADY_RUNNING"))

    abort_ev = asyncio.Event()
    _queue_abort_event = abort_ev

    if stretch_4_3:
        width, height = playback_size
        warmup_extras = dataclasses.replace(
            warmup_extras or RecordingWarmupExtras(),
            aspect_ratio=aspect_ratio_label((width, height)) or "4:3",
            resolution_width=width, resolution_height=height,
        )

    # Build fade controller from the first request's options merged with AppConfig.
    first_options = resolved_requests[0].options if resolved_requests else RecordingOptions()
    fade_config = _resolve_fade_config(first_options, cfg)
    fade_ctrl = OBSFadeController(obs_cfg, fade_config)
    if not await fade_ctrl.setup():
        logger.warning("[RecordingV3] OBS fade transition setup failed or disabled; recording in hard-cut mode")

    launch_args = (
        req.cs2_extra_launch_args
        if req.cs2_extra_launch_args is not None
        else cfg.cs2_extra_launch_args
    )
    inject_lines = (
        req.record_inject_console_lines
        if req.record_inject_console_lines is not None
        else cfg.record_inject_console_lines
    )
    # Apply the recording-only overlay after optional custom startup lines.
    inject_lines = (inject_lines or "") + "\ncl_showfps 0\ncl_hud_telemetry_frametime_show " + ("2" if req.show_fps else "0")
    director = OBSDirector(
        obs_cfg,
        cfg.cs2_path,
        abort_event=abort_ev,
        cs2_extra_launch_args=launch_args,
        record_inject_console_lines=inject_lines,
        spec_player_verify=cfg.spec_player_verify,
    )

    video_folder = configured_video_folder(cfg.montage_export_dir)
    try:
        with tempfile.TemporaryDirectory(prefix="insight-player-aliases-") as alias_dir:
            playback_requests = await asyncio.to_thread(
                prepare_recording_aliases, resolved_requests, Path(alias_dir)
            )
            task_at = utc_now_iso()
            results = await director.execute_plan_queue(
                playback_requests,
                warmup=warmup_extras,
                fade_controller=fade_ctrl,
                output_folder=video_folder / "录制" if video_folder else None,
            )
    except PlayerAliasError as e:
        raise HTTPException(422, str(e)) from e
    except CS2AlreadyRunningError as e:
        raise HTTPException(409, error_detail("RECORDING_CS2_RUNNING")) from e
    except SteamNotRunningError as e:
        raise HTTPException(409, error_detail("RECORDING_STEAM_NOT_RUNNING")) from e
    except CS2NotReadyError as e:
        raise HTTPException(409, error_detail("RECORDING_GSI_NOT_READY")) from e
    except Exception as e:
        logger.exception("[RecordingV3] execute_plan_queue failed")
        raise HTTPException(500, error_detail("RECORDING_FAILED", err=str(e))) from e
    finally:
        _queue_abort_event = None

    # Persist successful recordings to recorded_clips for the montage workbench.
    for result in results:
        result.setdefault("recording_engine", "obs")
        result.setdefault("recording_task_at", task_at)
        result.update(skybox_id=recording_skybox_id, map_material_id=recording_map_material_id,
                      weather_effect_id=recording_weather_effect_id)
        result.update(fragments.get(result.get("request_id"), {}))
    try:
        await _persist_v3_results(resolved_requests, results)
    except Exception:
        logger.exception("[RecordingV3] _persist_v3_results failed (non-fatal)")
    if req.merge_groups:
        results = await asyncio.to_thread(
            _stitch_merge_groups, results, req.merge_groups,
            engine="obs", output_folder=(video_folder / "录制") if video_folder else None, abort=abort_ev,
        )

    return results
