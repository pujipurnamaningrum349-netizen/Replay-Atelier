"""HLAE execution for the existing recording queue's Demo and segment plans."""
from __future__ import annotations

import asyncio
import json
import logging
import math
import shutil
import subprocess
import time
import tempfile
import uuid
from collections import defaultdict
from dataclasses import replace
from fractions import Fraction
from pathlib import Path

from fastapi import HTTPException, Request

from . import replay_atelier as atelier
from .recording_layout import profile_playback_size
from .local_steam_account import steam_login_pending
from .recording_background import watch_game_window, watch_process_audio
from .api_errors import error_detail
from .cs2_config_backup import is_restore_required, is_steam_running
from .databases import demo_db
from .demo_paths import resolve_working_demo_path
from .demo_playback_service import (
    DemoPlaybackPovOptions,
    DemoPlaybackSteamNotRunningError,
    demo_playback_service,
)
from .demo_voice_hud import normalize_input_hud_position
from .env_utils import AppConfig, ensure_cs2_path, load_config
from .map_material_vpk import (
    DEFAULT_MAP_MATERIAL_ID,
    RAIN_PUDDLES_MAP_MATERIAL_ID,
    MapMaterialVpkError,
    normalize_map_material_id,
)
from .pov_constants import normalize_pov_voice_mode
from .pov_hud_manager import PovHudManager
from .recording.executor.kill_markers import KillMarkerTimeline, enrich_markers_with_events
from .recording.models import RecordingPlan, RecordingRequestDTO, RecordingSegment
from .recording.normalizer import NormalizationError
from .recording.plan_builder import build_plan
from .runtime_session import mark_runtime_cs2_launched
from .skybox_vpk import DEFAULT_SKYBOX_ID, SkyboxVpkError, normalize_skybox_id
from .video_composer import _concat_file_line
from .video_history import configured_video_folder
from .weather_effects import (
    DEFAULT_WEATHER_EFFECT_ID,
    RAIN_WEATHER_EFFECT_ID,
    normalize_weather_effect_id,
)

logger = logging.getLogger(__name__)
MAX_TAKES_PER_SESSION = 30
DISK_RESERVE = 2 * 1024**3
RESTORE_GRACE_SECONDS = 120


def _recording_pov_options(cfg: AppConfig) -> DemoPlaybackPovOptions:
    warmup = cfg.default_record_warmup
    pov = cfg.experimental.pov_enabled
    saved_voice = warmup.get("pov_voice_mode")
    voice_mode = normalize_pov_voice_mode(
        saved_voice if saved_voice is not None or pov else "all",
        legacy_voice_disabled=saved_voice is None and bool(warmup.get("pov_voice_disabled")),
    )
    input_hud = bool(warmup.get("input_hud_enabled", pov))
    input_audio = bool(warmup.get("input_audio_enabled", False))
    recording_hud = pov or input_hud or input_audio or voice_mode in {"team", "enemy"}
    input_mode = str(warmup.get("input_hud_display_mode", "hybrid")).strip().lower()
    if input_mode not in {"hybrid", "always", "active"}:
        input_mode = "hybrid"
    skybox = normalize_skybox_id(cfg.recording_skybox)
    material = normalize_map_material_id(cfg.recording_map_material)
    weather = normalize_weather_effect_id(cfg.recording_weather_effect)
    if material == RAIN_PUDDLES_MAP_MATERIAL_ID:
        if weather not in {DEFAULT_WEATHER_EFFECT_ID, RAIN_WEATHER_EFFECT_ID}:
            raise ValueError("下雨与另一种天气效果不能同时启用。")
        material, weather = DEFAULT_MAP_MATERIAL_ID, RAIN_WEATHER_EFFECT_ID
    if material != DEFAULT_MAP_MATERIAL_ID and weather != DEFAULT_WEATHER_EFFECT_ID:
        raise ValueError("打蜡与天气效果不能同时启用。")
    scene_effects = (
        skybox != DEFAULT_SKYBOX_ID
        or material != DEFAULT_MAP_MATERIAL_ID
        or weather != DEFAULT_WEATHER_EFFECT_ID
    )
    return DemoPlaybackPovOptions(
        enabled=recording_hud or scene_effects,
        recording=True,
        recording_hud_enabled=recording_hud,
        pov_visuals_enabled=pov,
        voice_mode=voice_mode,
        hide_chat=bool(warmup.get('tv_nochat', True)),
        teamcounter_numeric=bool(warmup.get("pov_teamcounter_numeric", False)),
        radar_mode=-1 if warmup.get("pov_radar_mode") == -1 else 0,
        input_hud_enabled=input_hud,
        input_hud_display_mode=input_mode,
        input_hud_position=normalize_input_hud_position(warmup.get("input_hud_position")),
        input_audio_enabled=input_audio,
        combat_stats_enabled=pov and bool(warmup.get("combat_stats_hud_enabled", True)),
        spec_stats_enabled=bool(warmup.get("spec_stats_enabled", False)),
        skybox_id=skybox,
        map_material_id=material,
        weather_effect_id=weather,
    )


def _result(plan_id: str, error: str | None = None) -> dict:
    return {
        "request_id": plan_id, "success": False, "error": error, "output_path": None,
        "warnings": [], "recording_engine": "hlae",
    }


def _clip(segment: RecordingSegment, tick_rate=64) -> dict:
    start = max(2, segment.start_tick)
    # Start the capture before the requested boundary so command latency
    # and the first frames after switching into capture mode can be discarded.
    lead = min(round(tick_rate / 8), max(0, start - max(2, segment.safe_seek_tick)))
    return {
        "start": start,
        "lead_ticks": lead,
        "tick_rate": tick_rate,
        "end": min(segment.end_tick, segment.safe_end_tick or segment.end_tick),
        "target": {
            "steamid": segment.target_steamid64 if segment.target_steamid64.isdecimal() and int(segment.target_steamid64) > 0 else "",
            "name": segment.target_player_name,
        },
        **({"xray": bool(segment.xray_override)} if segment.xray_override is not None else {}),
    }


class _Aborted(Exception):
    pass


def _video_tool(args, timeout, abort):
    # Only stop our own child. The original raw frames remain available.
    if abort and abort.is_set():
        raise _Aborted()
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          stdin=subprocess.DEVNULL, creationflags=atelier.NO_WINDOW) as child:
        until = time.monotonic() + timeout
        try:
            while True:
                if abort and abort.is_set():
                    raise _Aborted()
                try:
                    stdout, stderr = child.communicate(timeout=0.15)
                    if child.returncode:
                        raise subprocess.CalledProcessError(child.returncode, args, stdout, stderr)
                    return stdout
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= until:
                        raise
        finally:
            if child.poll() is None:
                child.terminate()
                child.communicate()


def _packet_count(path: Path, fps: int, ffprobe: Path, abort=None) -> int:
    output = _video_tool(
        [str(ffprobe), "-v", "error", "-select_streams", "v:0", "-count_packets",
         "-show_entries", "stream=nb_read_packets,avg_frame_rate,time_base:packet=pts", "-of", "json", str(path)],
        timeout=120, abort=abort,
    )
    try:
        data = json.loads(output)
        stream = data["streams"][0]
        rate = Fraction(stream["avg_frame_rate"])
        frames = int(stream["nb_read_packets"])
        step = 1 / (Fraction(stream["time_base"]) * fps)
        timestamps = sorted(int(packet["pts"]) for packet in data["packets"])
    except (ValueError, IndexError, KeyError, TypeError, ZeroDivisionError) as exc:
        raise ValueError("HLAE 输出缺少有效的视频流、帧率或帧数。") from exc
    if rate != fps:
        raise ValueError("HLAE 成片的实际帧率与录制设置不一致。")
    if len(timestamps) != frames or any(b <= a or abs(b - a - step) >= 1
                                         for a, b in zip(timestamps, timestamps[1:])):
        raise ValueError("HLAE 视频时间戳不连续，已保留原始帧。")
    return frames


def _validate_take(take, frames, fps, tick_rate, clip, anchors, number, abort):
    """Reconcile a tick-based window with whole frames at the requested rate."""
    expected = (clip["end"] - clip["start"]) * fps / tick_rate
    delta = abs(frames - expected)
    # The capture controller admits a start up to 3 ticks late. End ticks
    # are sampled on the frame callback, and commands run on a later frame.
    # Only accept extra edge jitter with evidence from the source sequence.
    tolerance = min(math.ceil(4 * fps / tick_rate) + 2, max(4, expected * 0.10))
    if frames <= 0 or delta > tolerance:
        raise ValueError(f"片段 {number} 计划 {expected:.2f} 帧，实际 {frames} 帧，超出 {tolerance:g} 帧容差。")
    if frames < expected and any((tick - clip["start"]) * fps / tick_rate >= frames
                                 for tick in anchors or () if clip["start"] <= tick < clip["end"]):
        raise ValueError(f"片段 {number} 未覆盖最后一个事件。")
    if delta <= max(4, 3 * fps / tick_rate):
        return
    if not anchors or any(tick < clip["start"] or tick >= clip["end"] for tick in anchors):
        raise ValueError(f"片段 {number} 未覆盖最后一个事件。")
    run = take.parents[2]
    receipt = json.loads((run / "receipt.json").read_text(encoding="utf-8"))
    folder = receipt.get(str(number)) if isinstance(receipt, dict) else None
    if not isinstance(folder, str) or not folder.startswith("take") or not folder[4:].isascii() or not folder[4:].isdigit():
        raise ValueError(f"片段 {number} 缺少原始帧记录。")
    source = run / f"take_{number}" / folder
    if (source / "screen").is_dir():
        source = source / "screen"

    class Check:
        @staticmethod
        def check_cancelled():
            if abort.is_set():
                raise _Aborted()

    raw_count = atelier._frame_sequence(Check(), source)[3]
    if raw_count != frames:
        raise ValueError(f"片段 {number} 原始帧 {raw_count}，视频帧 {frames}，数量不一致。")
    logger.info("HLAE boundary jitter verified: take=%d fps=%d expected=%.2f raw=encoded=%d",
                number, fps, expected, frames)


def _assemble(takes: list[tuple[Path, int]], destination: Path, fps: int, ffmpeg: Path, ffprobe: Path, abort=None) -> None:
    partial = destination.with_suffix(".part.mp4")
    manifest = destination.with_suffix(".ffconcat")
    try:
        if len(takes) == 1:
            with takes[0][0].open("rb") as src, partial.open("wb") as dest:
                while chunk := src.read(1024 * 1024):
                    if abort and abort.is_set():
                        raise _Aborted()
                    dest.write(chunk)
        else:
            lines = ["ffconcat version 1.0"]
            for video, frames in takes:
                lines.extend((_concat_file_line(video), f"duration {frames / fps:.9f}"))
            manifest.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
            _video_tool(
                [str(ffmpeg), "-nostdin", "-v", "error", "-f", "concat", "-safe", "0",
                 "-i", str(manifest), "-map", "0:v:0", "-map", "0:a?", "-c", "copy",
                 "-movflags", "+faststart", str(partial)],
                timeout=300, abort=abort,
            )
        if _packet_count(partial, fps, ffprobe, abort) != sum(frames for _, frames in takes):
            raise ValueError("HLAE 合并后帧数不一致，请检查原始素材。")
        if abort and abort.is_set():
            raise _Aborted()
        partial.replace(destination)
    finally:
        partial.unlink(missing_ok=True)
        manifest.unlink(missing_ok=True)


def _remove_raw_take(video: Path) -> None:
    run = video.parents[2].resolve()
    directory = run / f"take_{video.parent.name}"
    if not video.parent.name.isdecimal() or directory.resolve() != directory:
        return
    try:
        shutil.rmtree(directory)
    except OSError:
        logger.warning("Could not remove temporary HLAE frames: %s", directory)


def _summarize_recovery(reports: list[dict]) -> dict:
    failures = [failure for report in reports for failure in (report.get("failed") or [])]
    if not reports or all(report.get("state") == "not_needed" for report in reports):
        state = "not_needed"
    elif failures or any(report.get("ok") is False for report in reports):
        state = "failed"
    elif all(report.get("verified") is True for report in reports):
        state = "restored"
    else:
        state = "unverified"
    summary = {
        "player_config_restore_state": state,
        "player_config_restore_attempted": bool(reports),
        "player_config_restore_verified": state in {"restored", "not_needed"},
        "player_config_restored": state in {"restored", "not_needed"},
        "player_config_checked_files": sum(report.get("checked") or 0 for report in reports),
        "player_config_restored_files": sum(report.get("restored") or 0 for report in reports),
        "player_config_restore_failures": failures,
    }
    vpk_reports = [report["vpk"] for report in reports if "vpk" in report]
    if vpk_reports:
        incomplete = next((report for report in vpk_reports if not report.get("verified")), None)
        summary.update(
            recording_vpk_enabled=True,
            recording_vpk_restore_verified=incomplete is None,
            recording_vpk_restored=incomplete is None,
            recording_vpk_restore=incomplete if incomplete is not None else vpk_reports[-1],
        )
    return summary


def _playback_size(cfg):
    return profile_playback_size(cfg.default_record_warmup)


async def _wait_for_restore(session_id: str, recovery: dict, *, pov_enabled: bool = False) -> None:
    """Report cleanup independently of the take. Never authorize a new launch on uncertainty."""
    recovery.update(state="unverified", verified=False, block_next=True)
    if pov_enabled:
        recovery["vpk"] = {"verified": False}
    until = time.monotonic() + RESTORE_GRACE_SECONDS
    try:
        while (demo_playback_service.exit_blocker() or {}).get("id") == session_id:
            if time.monotonic() >= until:
                logger.warning("HLAE cleanup still pending for %s; retaining completed takes", session_id)
                return
            await asyncio.sleep(0.25)
        status = await asyncio.to_thread(demo_playback_service.session_status, session_id)
    except Exception:
        logger.exception("Could not verify HLAE session cleanup for %s", session_id)
        return
    recovery.update(status.get("player_config_restore") or {})
    if status.get("restore") is not None:
        recovery["vpk"] = status["restore"]
    if (status.get("state") == "completed" and recovery.get("verified") is True
            and not recovery.get("failed") and recovery.get("ok") is not False
            and recovery.get("vpk", {}).get("verified", True) is True):
        recovery.pop("block_next")
    else:
        logger.warning("HLAE session %s cleanup incomplete; skipping further launches", session_id)


async def _record_batch(
    demo: Path, clips: list[dict], fps: int, gameplay_seconds: float,
    cfg: AppConfig, pov_options: DemoPlaybackPovOptions, hlae: Path, request: Request,
    abort: asyncio.Event, *, stretch_4_3: bool, recovery: dict, show_fps: bool = False, full_background: bool = False,
) -> dict[int, Path | str]:
    identifier = uuid.uuid4().hex[:12]
    folder = atelier.studio_data() / "captures" / identifier
    if shutil.disk_usage(atelier.studio_data()).free <= DISK_RESERVE:
        raise RuntimeError("磁盘空间不足，请先释放空间再录制 HLAE。")
    run, token, endpoint = atelier.create_capture_run(folder, request)
    playback_size = atelier.STRETCH_SOURCE_SIZE if stretch_4_3 else await asyncio.to_thread(_playback_size, cfg)
    config = {"id": identifier, "fps": fps, "clips": clips, "close_game": True,
              "playback_size": playback_size, "stretch_4_3": stretch_4_3, "auto_stretch_4_3": not stretch_4_3}
    config["full_background"] = full_background
    config["show_fps"] = show_fps
    config["hide_chat"] = pov_options.hide_chat
    config.update(atelier.recording_display(cfg.default_record_warmup))
    atelier.save_capture_json(folder / "manifest.json", config)
    trims = {}
    for number, clip in enumerate(clips, 1):
        if clip.get("lead_ticks"):
            trims[str(number)] = {
                "frames": round((clip["end"] - clip["start"]) * fps / clip["tick_rate"]),
                "lead": round(clip["lead_ticks"] * fps / clip["tick_rate"]),
                "tolerance": math.ceil(4 * fps / clip["tick_rate"]) + 2,
            }
    if trims:
        atelier.save_capture_json(run / "trim.json", trims)

    def configure(stem):
        load = atelier.write_capture_queue(config, run, stem, token, endpoint)
        atelier.save_capture_json(run / "launch.json", {"token": token, "session_id": stem.removeprefix("_insight_preview_")})
        return [
            "cl_demo_predict 0", atelier.HLAE_DEMO_UI_MODE, *atelier.HLAE_HIDE_REPLAY_HINTS,
            "voice_modenable 1", "snd_voipvolume 0" if pov_options.voice_mode == "mute" else "snd_voipvolume 1",
            "tv_nochat 1" if pov_options.hide_chat else "tv_nochat 0",
            *atelier.recording_display_commands(config),
            *(["engine_no_focus_sleep 0", "snd_mute_losefocus 0"] if full_background else []),
            load, f'playdemo "{stem}.dem"', "hideconsole",
        ]

    def launch_game(binary, stem):
        if abort.is_set():
            raise RuntimeError("aborted")
        return atelier.start_hlae(hlae, binary, stem, stretch_4_3=stretch_4_3, playback_size=playback_size, full_background=full_background)

    if abort.is_set():
        return {}
    window = watch_game_window() if full_background else None
    audio = watch_process_audio() if full_background else None
    receipt = run / "receipt.json"
    stop = run / "stop"
    session_id = None
    try:
        if audio:
            atelier.capture_audio[run] = audio
            audio.start()
        session = await asyncio.to_thread(
            demo_playback_service.launch, demo, cfg, pov_options,
            configure_startup=configure,
            launch_process=launch_game,
            launch_recovery=recovery,
        )
        session_id = session["session_id"]
        process_id = (demo_playback_service.exit_blocker() or {}).get("cs2_pid")
        if isinstance(process_id, int):
            mark_runtime_cs2_launched(process_id)
        if audio:
            await asyncio.to_thread(audio.poll, process_id)
        deadline = time.monotonic() + 120 + gameplay_seconds * 25 + len(clips) * 22
        while not receipt.is_file():
            if abort.is_set():
                # The finally block restores the mixer before signalling quit.
                return {}
            if (demo_playback_service.exit_blocker() or {}).get("id") != session_id:
                if abort.is_set():
                    return {}
                raise RuntimeError("HLAE 未收到游戏的录制结果。请确认 Steam 已启动，再试一次。")
            if window and not window.done:
                await asyncio.to_thread(window.poll, time.monotonic())
            if audio:
                current_pid = (demo_playback_service.exit_blocker() or {}).get("cs2_pid") or process_id
                if current_pid and current_pid != process_id:
                    process_id = current_pid
                    await asyncio.to_thread(audio.poll, current_pid)
            if time.monotonic() >= deadline:
                raise RuntimeError("HLAE 等待录制结果超时。")
            if not stop.exists():
                if shutil.disk_usage(run).free <= DISK_RESERVE:
                    raise RuntimeError("临时盘可用空间低于安全余量 2 GiB，已停止录制。请释放空间后重试。")
            try:
                await asyncio.wait_for(abort.wait(), 0.1 if window and not window.done else 0.35)
            except TimeoutError:
                pass
        # Never carry a mute watcher into MP4 encoding or a later Steam launch.
        await atelier.restore_capture_audio(run)
        return await _collect_exports(run, receipt, config, fps, gameplay_seconds, abort)
    finally:
        await atelier.restore_capture_audio(run)
        if session_id is not None:
            if not receipt.is_file() and not stop.exists():
                stop.touch()
            if abort.is_set():
                atelier.cancel_capture_exports(run)
            await _wait_for_restore(session_id, recovery, pov_enabled=pov_options.enabled)


async def _collect_exports(
    run: Path, receipt: Path, config: dict, fps: int, gameplay_seconds: float, abort: asyncio.Event,
) -> dict[int, Path | str]:
    if abort.is_set():
        return {}
    captured = json.loads(receipt.read_text(encoding="utf-8"))
    atelier.enqueue_capture_exports(run, captured, fps, stretch_4_3=atelier.capture_layout(config))
    waiting = {int(index) for index in captured}
    encoded: dict[int, Path | str] = {}
    deadline = time.monotonic() + 600 + gameplay_seconds * 25
    while waiting and time.monotonic() < deadline:
        for index in tuple(waiting):
            path = run / "mp4" / str(index)
            if (path / "export.mp4").is_file():
                encoded[index] = path / "export.mp4"
            elif (path / "error.json").is_file():
                encoded[index] = str(json.loads((path / "error.json").read_text(encoding="utf-8")))
            else:
                continue
            waiting.remove(index)
        if waiting:
            try:
                await asyncio.wait_for(abort.wait(), 0.4)
            except TimeoutError:
                continue
            return {}
    encoded.update({index: "HLAE 合成超时。" for index in waiting})
    return encoded


def _check_recording_storage(output: Path):
    try:
        scratch = atelier.studio_data()
        free = shutil.disk_usage(scratch).free
    except OSError as exc:
        raise HTTPException(409, "无法访问录制临时目录，请检查磁盘连接和目录权限。") from exc
    if free <= DISK_RESERVE:
        raise HTTPException(409, f"临时目录 {scratch} 仅剩 {free / 2**30:.2f} GiB。请先释放空间，录制时需额外保留 2 GiB。")
    for folder in dict.fromkeys((scratch / "captures", output)):
        try:
            folder.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryFile(dir=folder) as probe:
                probe.write(b"ok")
                probe.flush()
        except OSError as exc:
            raise HTTPException(409, f"无法写入 {folder}，请检查目录权限、磁盘空间或更换保存位置。") from exc


def _clip_config(cfg: AppConfig, settings: dict | None) -> AppConfig:
    if not settings:
        return cfg
    cfg = cfg.model_copy(deep=True)
    warm = dict(settings)
    for key in ("recording_skybox", "recording_map_material", "recording_weather_effect"):
        if key in warm:
            setattr(cfg, key, warm.pop(key))
    if "pov_enabled" in warm:
        cfg.experimental.pov_enabled = warm.pop("pov_enabled")
    cfg.default_record_warmup.update(warm)
    return cfg


async def run_hlae_queue(
    requests: list[RecordingRequestDTO], fps: int, request: Request, abort: asyncio.Event,
    *, stretch_4_3: bool = False, show_fps: bool = False, full_background: bool = False,
    clip_settings: dict | None = None,
) -> tuple[list[RecordingRequestDTO], list[dict]]:
    cfg = _clip_config(ensure_cs2_path(load_config()), clip_settings)
    if not cfg.cs2_path:
        raise HTTPException(400, error_detail("RECORDING_CS2_PATH_MISSING"))
    if is_restore_required():
        raise HTTPException(409, error_detail("RECORDING_CONFIG_RESTORE_REQUIRED"))
    if demo_playback_service.exit_blocker():
        raise HTTPException(409, error_detail("RECORDING_CS2_RUNNING"))
    if not is_steam_running() or steam_login_pending():
        raise HTTPException(409, error_detail("RECORDING_STEAM_NOT_RUNNING"))
    try:
        pov_options = _recording_pov_options(cfg)
    except (ValueError, MapMaterialVpkError, SkyboxVpkError) as exc:
        raise HTTPException(422, str(exc)) from exc
    await asyncio.to_thread(atelier.ensure_cs2_stopped)
    paths = atelier.install_paths()
    hlae, ffmpeg, ffprobe = (paths[name] for name in ("hlae", "ffmpeg", "ffprobe"))
    if not hlae or not (hlae.parent / "x64/AfxHookSource2.dll").is_file():
        raise HTTPException(409, "未找到本机的 HLAE 或 CS2 录制组件。")
    if not ffmpeg or not ffprobe:
        raise HTTPException(409, "找不到回放工坊自带的 FFmpeg 或 ffprobe。")

    resolved: list[RecordingRequestDTO] = []
    results = [_result(dto.request_id) for dto in requests]
    plans: dict[int, RecordingPlan] = {}
    batches: dict[Path, list[tuple[int, RecordingSegment, dict]]] = defaultdict(list)
    checked_demos = {}
    for index, dto in enumerate(requests):
        if abort.is_set():
            results[index].update(error="aborted", aborted=True)
            continue
        try:
            key = dto.demo.demo_path or dto.demo.demo_filename
            if key not in checked_demos:
                demo = Path(await resolve_working_demo_path(key, demo_db=demo_db))
                from .demo_cache import is_under_directory, resolve_demo_cache_root
                if is_under_directory(demo, resolve_demo_cache_root()):
                    from .demo_compat_service import ensure_demo_compatible
                    await asyncio.to_thread(ensure_demo_compatible, demo, allow_truncated_packet_tail=True)
                await asyncio.to_thread(atelier.demo_header, demo)
                checked_demos[key] = demo
            demo = checked_demos[key]
            updated = dto.model_copy(update={"demo": dto.demo.model_copy(update={"demo_path": str(demo)})})
            resolved.append(updated)
            plan = build_plan(updated)
            clips = [(index, segment, _clip(segment, plan.tick_rate)) for segment in plan.segments if not segment.disabled]
            if not clips or any(clip["start"] >= clip["end"] for _, _, clip in clips):
                raise ValueError("片段缺少可录制的 Tick 范围。")
        except (HTTPException, NormalizationError, OSError, ValueError) as exc:
            results[index]["error"] = str(exc.detail if isinstance(exc, HTTPException) else exc)
            continue
        plans[index] = plan
        batches[demo].extend(clips)
        results[index]["warnings"] = list(plan.warnings)

    video_folder = configured_video_folder(cfg.montage_export_dir)
    output = video_folder / "录制" if video_folder else atelier.studio_data() / "queue-exports" / uuid.uuid4().hex[:12]
    if batches and not abort.is_set():
        await asyncio.to_thread(_check_recording_storage, output if video_folder else output.parent)
    takes: dict[int, list[tuple[Path, int]]] = defaultdict(list)
    recovery_reports: list[dict] = []
    for demo, group in batches.items():
        if abort.is_set():
            break
        demo_options = pov_options
        indices = {index for index, _, _ in group}
        if pov_options.weather_effect_id != DEFAULT_WEATHER_EFFECT_ID and not (
            recovery_reports and recovery_reports[-1].get("block_next")
        ):
            try:
                fallback_map = await asyncio.to_thread(
                    PovHudManager(cfg).incompatible_weather_map, demo, pov_options.weather_effect_id,
                )
            except (OSError, RuntimeError, ValueError, TypeError) as exc:
                logger.warning("HLAE weather preflight failed: %s", exc)
                for index in indices:
                    results[index].update(error=f"天气效果检查失败：{exc}", error_code="HLAE_WEATHER_RESOURCE_FAILED")
                continue
            if fallback_map:
                demo_options = replace(
                    pov_options, weather_effect_id=DEFAULT_WEATHER_EFFECT_ID,
                    enabled=(pov_options.recording_hud_enabled
                             or pov_options.skybox_id != DEFAULT_SKYBOX_ID
                             or pov_options.map_material_id != DEFAULT_MAP_MATERIAL_ID),
                )
                for index in indices:
                    results[index]["weather_fallback_map"] = fallback_map
                    results[index]["warnings"].append(f"{fallback_map} 地图版本与天气效果不兼容，本次使用原版天气。")
        for index in indices:
            results[index]["weather_effect_id"] = demo_options.weather_effect_id
        for start in range(0, len(group), MAX_TAKES_PER_SESSION):
            chunk = group[start:start + MAX_TAKES_PER_SESSION]
            if abort.is_set():
                break
            if recovery_reports and recovery_reports[-1].get("block_next"):
                for index, _, _ in chunk:
                    results[index].update(error="CS2 配置恢复尚未通过验证，后续录制已暂停。",
                                          error_code="RECORDING_CONFIG_RESTORE_REQUIRED")
                continue
            seconds = sum((clip["end"] - clip["start"]) / plans[index].tick_rate for index, _, clip in chunk)
            recovery: dict = {}
            recovery_reports.append(recovery)
            batch_error_code: str | None = None
            try:
                from .demo_db import utc_now_iso
                task_at = utc_now_iso()
                for index, _, _ in chunk:
                    results[index].setdefault("recording_task_at", task_at)
                encoded = await _record_batch(
                    demo, [clip for _, _, clip in chunk], fps, seconds, cfg, demo_options, hlae, request, abort,
                    stretch_4_3=stretch_4_3, recovery=recovery, show_fps=show_fps, full_background=full_background,
                )
            except (OSError, RuntimeError, HTTPException) as exc:
                detail = str(exc.detail if isinstance(exc, HTTPException) else exc)
                logger.warning("HLAE recording session failed: %s", detail)
                if any(token in detail for token in ("天气效果", "雨滴粒子", "天气资源")):
                    batch_error_code = "HLAE_WEATHER_RESOURCE_FAILED"
                elif exc.__class__.__name__ == "PovHudError" or any(token in detail for token in ("天空盒", "地图材质", "VPK")):
                    batch_error_code = "HLAE_SETUP_FAILED"
                encoded = dict.fromkeys(range(1, len(chunk) + 1), detail)
            for number, (index, segment, clip) in enumerate(chunk, 1):
                if abort.is_set() and encoded.get(number) in (None, "aborted"):
                    results[index].update(error="aborted", aborted=True)
                    continue
                take = encoded.get(number)
                if not isinstance(take, Path):
                    if take:
                        results[index]["error"] = take
                        if batch_error_code:
                            results[index]["error_code"] = batch_error_code
                    elif abort.is_set():
                        results[index]["error"] = "aborted"
                    else:
                        logger.warning("HLAE did not capture take %d for request %s", number, results[index]["request_id"])
                        results[index].update(
                            error=f"片段 {number} 未采集到画面。", error_code="HLAE_NO_CAPTURE",
                        )
                    continue
                try:
                    frames = await asyncio.to_thread(_packet_count, take, fps, ffprobe, abort)
                    if clip.get("lead_ticks") and frames != round((clip["end"] - clip["start"]) * fps / plans[index].tick_rate):
                        raise ValueError(f"片段 {number} 裁切后帧数不符，已保留原始素材。")
                    await asyncio.to_thread(_validate_take, take, frames, fps, plans[index].tick_rate,
                                            clip, segment.anchor_ticks, number, abort)
                    takes[index].append((take, frames))
                except _Aborted:
                    results[index].update(error="aborted", aborted=True)
                except (OSError, subprocess.SubprocessError, ValueError) as exc:
                    logger.warning("HLAE take validation failed for request %s: %s", results[index]["request_id"], exc)
                    results[index].update(error=str(exc), error_code="HLAE_TAKE_VALIDATION_FAILED")

    session_label = time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
    for index, plan in plans.items():
        result = results[index]
        if abort.is_set() and not result["error"]:
            result.update(error="aborted", aborted=True)
            continue
        segments = [segment for segment in plan.segments if not segment.disabled]
        videos = takes[index]
        if len(videos) != len(segments) or result["error"]:
            if not result["error"]:
                result["error"] = "aborted" if abort.is_set() else "HLAE 未完成全部片段。"
            if result["error"] == "aborted":
                result["aborted"] = True
            continue
        try:
            output.mkdir(parents=True, exist_ok=True)
            filename = f"HLAE-{index + 1:03d}-{fps}fps.mp4"
            destination = output / (f"{session_label}-{filename}" if video_folder else filename)
            await asyncio.to_thread(_assemble, videos, destination, fps, ffmpeg, ffprobe, abort)
        except _Aborted:
            result.update(error="aborted", aborted=True)
            continue
        except (OSError, subprocess.SubprocessError, ValueError) as exc:
            logger.warning("HLAE export failed for request %s: %s", result["request_id"], exc)
            result.update(error=str(exc), error_code="HLAE_EXPORT_FAILED")
            continue
        timeline = KillMarkerTimeline(plan.tick_rate)
        for segment, (_, frames) in zip(segments, videos):
            timeline.open_segment(segment)
            timeline.close_segment(frames / fps)
        result.update(
            success=True, output_path=str(destination), recording_engine="hlae",
            skybox_id=pov_options.skybox_id, map_material_id=pov_options.map_material_id,
            pov_hud_enabled=pov_options.pov_visuals_enabled,
            recording_started_at=0, recording_stopped_at=timeline.accumulated_sec,
            kill_markers=enrich_markers_with_events(timeline.markers, requests[index].events),
            planned_segments=[segment.model_dump(mode="json") for segment in segments],
        )
        for video, _ in videos:
            await asyncio.to_thread(_remove_raw_take, video)
    recovery_summary = _summarize_recovery(recovery_reports)
    for result in results:
        result["recovery"] = recovery_summary
    return resolved, results
