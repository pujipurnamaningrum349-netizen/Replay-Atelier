"""OBS discovery, setup, tuning and configuration API routes."""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Request

from .. import obs_config_center, obs_setup_cancel
from ..cs2_config_backup import is_steam_running
from ..local_steam_account import local_steam_account_for_peer
from ..env_utils import (
    AppConfig,
    OBSConfig,
    detect_obs_path,
    ensure_cs2_path,
    llm_api_key_configured,
    llm_base_url_is_local_host,
    load_config,
    minimize_obs_window,
    save_config,
)
from ..obs_bootstrap import (
    ObsBootstrapRequest,
    bootstrap_obs_environment,
    make_obs_launcher,
)
from ..obs_tuning import (
    ObsTuningApplyRequest,
    ObsTuningPlanRequest,
    ObsTuningRecommendationRequest,
    build_change_plan as build_obs_tuning_plan,
    detect_hardware as detect_obs_tuning_hardware,
    discover_environment as discover_obs_tuning_environment,
    preferred_hardware_recording_encoder,
    recommend as recommend_obs_tuning_goal,
)
from ..obs_tuning_agent import review_tuning_plan
from ..obs_tuning_executor import apply_video_tuning_plan
from ..runtime_session import runtime_session_dependency

router = APIRouter(tags=["obs"])
logger = logging.getLogger(__name__)

# React StrictMode can send duplicate checks. Serialize all operations that may
# launch or reconfigure OBS so those requests cannot start competing processes.
_obs_launch_lock = threading.Lock()


def merge_obs_for_connection(payload: Optional[OBSConfig], saved: OBSConfig) -> OBSConfig:
    """Merge a request's public OBS fields with the stored password and defaults."""
    if payload is None:
        return saved
    host = (payload.host or "").strip() or saved.host
    try:
        port = int(payload.port)
    except (TypeError, ValueError):
        port = int(saved.port) if isinstance(saved.port, int) else saved.port
    raw_password = (payload.password or "").strip()
    if raw_password.startswith("****"):
        raw_password = ""
    password = raw_password if raw_password else saved.password
    return OBSConfig(host=host, port=port, password=password)


def _normalize_obs_path_auto_detect(cfg: AppConfig) -> None:
    if cfg.obs.obs_path and Path(cfg.obs.obs_path).is_file():
        return
    detected = detect_obs_path()
    if detected:
        cfg.obs.obs_path = detected


def _setup_status_obs_handshake_timeout_sec() -> float:
    raw = (os.environ.get("CS2_INSIGHT_SETUP_OBS_PROBE_SEC") or "").strip()
    if raw:
        try:
            return max(0.5, min(float(raw), 60.0))
        except ValueError:
            pass
    return 4.0


_ffmpeg_report_lock = threading.Lock()
_ffmpeg_report_cache: dict[tuple[str, int, int], tuple[float, dict[str, object]]] = {}
_FFMPEG_REPORT_TTL_SEC = 60.0


def _configured_ffmpeg_toolkit_report(raw_path: str) -> dict[str, object]:
    from ..ffmpeg_compatibility import inspect_ffmpeg_toolkit
    from ..framemeld import probe_framemeld, supports_independent_sharpen
    from ..video_composer import MontageComposerError, resolve_ffmpeg_binary

    raw = str(raw_path or "").strip()
    if not raw:
        return {
            "ok": False,
            "reason": "not_configured",
            "ffmpeg_path": "",
            "framemeld_available": False,
        }
    path_obj = Path(raw)
    try:
        stat = path_obj.stat()
    except OSError:
        return {
            "ok": False,
            "reason": "path_not_found",
            "ffmpeg_path": raw,
            "framemeld_available": False,
        }
    if not path_obj.is_file():
        return {
            "ok": False,
            "reason": "path_not_found",
            "ffmpeg_path": raw,
            "framemeld_available": False,
        }
    cache_key = (os.path.normcase(str(path_obj.resolve())), int(stat.st_size), int(stat.st_mtime_ns))
    now = time.monotonic()
    with _ffmpeg_report_lock:
        hit = _ffmpeg_report_cache.get(cache_key)
        if hit and now - hit[0] < _FFMPEG_REPORT_TTL_SEC:
            return dict(hit[1])
    try:
        ffmpeg_bin = resolve_ffmpeg_binary(raw)
    except MontageComposerError:
        return {
            "ok": False,
            "reason": "not_usable",
            "ffmpeg_path": raw,
            "framemeld_available": False,
        }
    report = inspect_ffmpeg_toolkit(ffmpeg_bin)
    capability = probe_framemeld(ffmpeg_bin) if report.get("ok") else None
    result = {
        **report,
        "framemeld_available": capability is not None,
        "framemeld_sharpen_available": supports_independent_sharpen(capability),
        "framemeld_legacy_sharpen": bool(capability and "final-luma-sharpen-v1" in capability.features and not supports_independent_sharpen(capability)),
        "framemeld_version": capability.version if capability else None,
        "framemeld_route": capability.route if capability is not None else None,
        "framemeld_api_version": capability.api_version if capability is not None else None,
    }
    with _ffmpeg_report_lock:
        _ffmpeg_report_cache.clear()
        _ffmpeg_report_cache[cache_key] = (now, dict(result))
    return result


def _queue_readiness(cfg):
    if os.getenv("CS2_INSIGHT_ATELIER") != "1":
        return {"recording_engine": "obs", "hlae_ready": False}
    from ..env_utils import atelier_hlae_path, atelier_media_pair
    root = Path(__file__).resolve().parents[3]
    ffmpeg, ffprobe = atelier_media_pair(root, cfg.ffmpeg_path)
    hlae = atelier_hlae_path(root)
    return {"recording_engine": cfg.recording_capture_defaults.engine,
            "hlae_installed": bool(hlae),
            "hlae_ready": bool(hlae and ffmpeg and ffprobe)}


@router.get("/api/config/quick-check")
def config_quick_check(request: Request):
    """Return setup flags without opening an OBS WebSocket connection."""
    cfg = ensure_cs2_path(load_config())
    obs_path = str(cfg.obs.obs_path or "").strip()
    saved_install = bool(obs_path and Path(obs_path).is_file())
    obs_configured = bool(cfg.obs.obs_config_verified and saved_install)
    obs_installed = None
    if (request.client and request.client.host in {"127.0.0.1", "::1"}
            and os.getenv("CS2_INSIGHT_ATELIER") == "1"
            and cfg.recording_capture_defaults.engine == "obs"):
        try:
            obs_installed = saved_install or bool(detect_obs_path())
        except OSError:
            pass  # An unreadable installation must not block the rest of the guide.
    cs2_path_ok = bool(cfg.cs2_path and Path(cfg.cs2_path).is_file())
    steam_running = bool(is_steam_running())
    ffmpeg_ok = bool(_configured_ffmpeg_toolkit_report(cfg.ffmpeg_path).get("ok"))
    ai_key_ok = llm_api_key_configured(cfg.llm.api_key) or llm_base_url_is_local_host(
        cfg.llm.base_url
    )
    return {
        **_queue_readiness(cfg),
        "obs_configured": obs_configured,
        "obs_installed": obs_installed,
        "queue_kill_selection": True,
        "queue_segment_editing": True,
        "local_steam_id": local_steam_account_for_peer(request.client.host if request.client else ""),
        "cs2_path_ok": cs2_path_ok,
        "steam_running": steam_running,
        "ffmpeg_ok": ffmpeg_ok,
        "ai_key_ok": ai_key_ok,
        "cs2_path": cfg.cs2_path or "",
        "ffmpeg_path": cfg.ffmpeg_path or "",
    }


@router.get("/api/config/ffmpeg-check")
def ffmpeg_montage_gate_check():
    return _configured_ffmpeg_toolkit_report(load_config().ffmpeg_path)


@router.get("/api/status/setup")
def setup_status():
    """Run the full setup check, including a real OBS WebSocket handshake."""
    from ..obs_director import OBSDirector
    cfg = ensure_cs2_path(load_config())
    cs2_path_ok = bool(cfg.cs2_path and Path(cfg.cs2_path).is_file())
    steam_running = bool(is_steam_running())
    ffmpeg_ok = bool(_configured_ffmpeg_toolkit_report(cfg.ffmpeg_path).get("ok"))
    ai_key_ok = llm_api_key_configured(cfg.llm.api_key) or llm_base_url_is_local_host(
        cfg.llm.base_url
    )

    readiness = _queue_readiness(cfg)
    if readiness["recording_engine"] == "hlae":
        return {**readiness, "obs_connected": False, "cs2_path_ok": cs2_path_ok,
                "steam_running": steam_running,
                "ffmpeg_ok": ffmpeg_ok, "ai_key_ok": ai_key_ok,
                "cs2_path": cfg.cs2_path or "", "ffmpeg_path": cfg.ffmpeg_path or ""}
    obs_connected = False
    try:
        director = OBSDirector(
            cfg.obs,
            cfg.cs2_path,
            cs2_extra_launch_args=cfg.cs2_extra_launch_args,
            record_inject_console_lines=cfg.record_inject_console_lines,
        )
        result = director.test_obs_connection(
            handshake_timeout_sec=_setup_status_obs_handshake_timeout_sec()
        )
        obs_connected = bool(result.get("ok", False))
        if obs_connected:
            _normalize_obs_path_auto_detect(cfg)
            cfg.obs.obs_config_verified = True
            save_config(cfg)
    except Exception:
        obs_connected = False

    return {
        **_queue_readiness(cfg),
        "obs_connected": obs_connected,
        "cs2_path_ok": cs2_path_ok,
        "steam_running": steam_running,
        "ffmpeg_ok": ffmpeg_ok,
        "ai_key_ok": ai_key_ok,
        "cs2_path": cfg.cs2_path or "",
        "ffmpeg_path": cfg.ffmpeg_path or "",
    }


@router.post("/api/obs/setup/cancel")
async def cancel_setup(request: Request):
    if (request.client is None or request.client.host not in {"localhost", "127.0.0.1", "::1"}
            or request.url.hostname not in {"localhost", "127.0.0.1", "::1"}
            or request.headers.get("origin") != f"{request.url.scheme}://{request.url.netloc}"):
        raise HTTPException(403, "Local setup only")
    obs_setup_cancel.interrupt(request)
    return {"ok": True}


@router.post("/api/obs/connect", dependencies=[Depends(runtime_session_dependency), Depends(obs_setup_cancel.setup_scope)])
def connect_local_obs(request: Request, payload: OBSConfig | None = Body(default=None)):
    loopback = {"localhost", "127.0.0.1", "::1"}
    expected_origin = f"{request.url.scheme}://{request.url.netloc}"
    if (
        request.client is None or request.client.host not in loopback
        or request.url.hostname not in loopback
        or request.headers.get("origin") != expected_origin
    ):
        raise HTTPException(403, "请从本机回放工坊执行一键连接。")
    cfg = load_config()
    saved_path = cfg.obs.obs_path
    cfg.obs = merge_obs_for_connection(payload, cfg.obs).model_copy()
    host = cfg.obs.host.strip().lower()
    if host not in loopback or not 1 <= cfg.obs.port <= 65535:
        raise HTTPException(422, "一键连接需要使用本机 OBS 地址和有效端口。")
    path_text = (payload.obs_path if payload is not None else "").strip()
    if path_text:
        path = Path(path_text)
        if not path.is_absolute() or path.name.lower() not in {"obs64.exe", "obs32.exe", "obs.exe"}:
            raise HTTPException(422, "请选择 OBS 的可执行文件。")

    from ..obs_director import OBSDirector

    def probe(config: AppConfig) -> dict:
        obs_setup_cancel.checkpoint()
        obs = config.obs.model_copy(update={"host": "[::1]" if host == "::1" else "127.0.0.1"})
        result = OBSDirector(obs, config.cs2_path).test_obs_connection(
            handshake_timeout_sec=1.5, cleanup_legacy=False,
        )

        obs_setup_cancel.checkpoint()
        return result

    def persist(config: AppConfig) -> None:
        obs_setup_cancel.checkpoint()
        latest = load_config()
        latest.obs = config.obs
        save_config(latest)

    with _obs_launch_lock:
        obs_setup_cancel.checkpoint()
        cfg.obs.obs_path = path_text or saved_path
        password = payload.password.strip() if payload is not None else ""
        result = bootstrap_obs_environment(
            cfg,
            ObsBootstrapRequest(password=password if password and not password.startswith("****") else None),
            use_local_credentials=True,
            connection_tester=probe,
            sleep=obs_setup_cancel.pause,
            persist_config=persist,
            minimizer=lambda: None,
        )
    response = {"connected": result["ok"], "status": result["status"]}
    if result["ok"]:
        response["obs"] = {
            "host": cfg.obs.host, "port": cfg.obs.port, "obs_path": cfg.obs.obs_path,
            "password": "****" if cfg.obs.password else "", "obs_config_verified": True,
        }
    return response


@router.post("/api/obs/config-check")
def obs_config_check(payload: OBSConfig | None = Body(default=None)):
    """Validate the OBS path, launch it if needed, then test WebSocket access."""
    cfg = load_config()
    obs_use = merge_obs_for_connection(payload, cfg.obs)
    obs_path = (obs_use.obs_path or cfg.obs.obs_path or "").strip()
    logger.info("[OBS config-check] obs_path=%r", obs_path)

    launched_obs = False
    if obs_path and Path(obs_path).is_file():
        with _obs_launch_lock:
            running = _is_obs_process_running(obs_path)
            logger.info("[OBS config-check] Path OK, OBS already running=%s", running)
            if not running:
                logger.info("[OBS config-check] Launching OBS: %s", obs_path)
                try:
                    make_obs_launcher()(obs_path)
                    launched_obs = True
                    for _attempt in range(30):
                        if _is_obs_process_running(obs_path):
                            break
                        time.sleep(0.5)
                    else:
                        logger.warning("[OBS config-check] OBS did not appear after 15s; continuing anyway")
                    time.sleep(1)
                except Exception as exc:
                    logger.error("[OBS config-check] Failed to launch OBS: %s", exc)
                    return {"path_ok": False, "error": f"无法启动 OBS: {exc}"}
    elif obs_path:
        logger.warning("[OBS config-check] Path configured but file not found: %s", obs_path)
        return {"path_ok": False, "error": "OBS 路径不存在"}
    else:
        logger.info("[OBS config-check] No obs_path configured, skipping launch")
        return {
            "path_ok": False,
            "connected": False,
            "error": "请先配置 OBS 路径，再点击配置检查",
        }

    connected = False
    try:
        from ..obs_director import OBSDirector

        director = OBSDirector(obs_use, cfg.cs2_path)
        for _attempt in range(15):
            result = director.test_obs_connection()
            if result.get("ok"):
                connected = True
                break
            time.sleep(1)
        else:
            logger.warning("[OBS config-check] WebSocket connection failed after 15 retries")
        if connected:
            _normalize_obs_path_auto_detect(cfg)
            cfg.obs.obs_config_verified = True
            save_config(cfg)
    except Exception as exc:
        logger.warning("[OBS config-check] OBS connection test exception: %s", exc)

    if connected:
        minimize_obs_window()
    return {
        "path_ok": True,
        "connected": connected,
        "launched_obs": launched_obs,
    }


def _is_obs_process_running(obs_path: str) -> bool:
    try:
        executable_name = Path(obs_path).name
        result = subprocess.run(
            ["tasklist", "/FI", f"IMAGENAME eq {executable_name}", "/NH", "/FO", "CSV"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=10,
        )
        return executable_name.lower() in result.stdout.lower()
    except Exception:
        return False


@router.post("/api/obs/is-running")
def obs_is_running():
    obs_path = (load_config().obs.obs_path or "").strip()
    running = _is_obs_process_running(obs_path) if obs_path else False
    return {"running": running, "obs_path": obs_path}


@router.post("/api/obs/launch")
def obs_launch():
    cfg = load_config()
    obs_path = (cfg.obs.obs_path or "").strip()
    if not obs_path or not Path(obs_path).is_file():
        raise HTTPException(400, "OBS 路径未配置或文件不存在")
    try:
        make_obs_launcher()(obs_path)
        time.sleep(2)
    except Exception as exc:
        raise HTTPException(400, f"无法启动 OBS: {exc}") from exc
    return {"ok": True}


@router.get("/api/obs-config/status", dependencies=[Depends(obs_setup_cancel.setup_scope)])
def obs_config_status():
    status = obs_config_center.get_status_payload(load_config().obs)
    obs_setup_cancel.checkpoint()
    recording = status.get("recording") if isinstance(status.get("recording"), dict) else None
    if recording is None:
        return status
    try:
        hardware = detect_obs_tuning_hardware()
        recommended = preferred_hardware_recording_encoder(
            list(hardware.get("gpus") or []),
            str(recording.get("encoder") or ""),
        )
        recording["recommended_encoder"] = recommended
    except Exception as exc:  # noqa: BLE001
        logger.debug("OBS encoder recommendation detection failed: %s", exc)
        recording["recommended_encoder"] = None
    return status


@router.get("/api/obs-tuning/discovery")
def obs_tuning_discovery():
    cfg = load_config()
    payload = discover_obs_tuning_environment(cfg)
    payload["ai_mode_enabled"] = bool(cfg.ai_mode)
    payload["auto_prepare_enabled"] = bool(cfg.obs_agent_auto_prepare)
    return payload


@router.post("/api/obs-tuning/bootstrap")
def obs_tuning_bootstrap(payload: ObsBootstrapRequest):
    with _obs_launch_lock:
        return bootstrap_obs_environment(load_config(), payload)


@router.post("/api/obs-tuning/recommendation")
def obs_tuning_recommendation(payload: ObsTuningRecommendationRequest):
    cfg = load_config()
    discovery = payload.discovery or discover_obs_tuning_environment(cfg)
    return recommend_obs_tuning_goal(payload.goal, discovery)


@router.post("/api/obs-tuning/plan")
async def obs_tuning_plan(payload: ObsTuningPlanRequest):
    cfg = load_config()
    discovery = await asyncio.to_thread(discover_obs_tuning_environment, cfg)
    recommendation = recommend_obs_tuning_goal(payload.goal, discovery)
    plan = build_obs_tuning_plan(payload.goal, discovery, recommendation)
    plan["ai_review"] = await review_tuning_plan(
        cfg.llm, payload.goal, discovery, recommendation
    )
    return plan


@router.post("/api/obs-tuning/apply")
def obs_tuning_apply(
    payload: ObsTuningApplyRequest,
    _runtime_session: None = Depends(runtime_session_dependency),
):
    if not _obs_launch_lock.acquire(timeout=5.0):
        raise HTTPException(409, "上一次 OBS 自动设置仍在收尾，请稍等几秒后重新检查；不会重复开始录制。")
    try:
        return apply_video_tuning_plan(load_config(), payload)
    finally:
        _obs_launch_lock.release()


@router.post("/api/obs-config/diagnose")
def obs_config_diagnose(payload: Optional[OBSConfig] = Body(default=None)):
    cfg = load_config()
    return obs_config_center.diagnose(merge_obs_for_connection(payload, cfg.obs))


@router.post("/api/obs-config/calibrate", dependencies=[Depends(obs_setup_cancel.setup_scope)])
def obs_config_calibrate():
    try:
        obs_setup_cancel.checkpoint()
        backup = obs_config_center.create_active_profile_backup(reason="recording_calibration")
        obs_setup_cancel.checkpoint()
        result = obs_config_center.calibrate(load_config().obs)
        return {**result, "backup_id": backup["id"]}
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/api/obs-config/backups")
def obs_config_backups_list():
    return {"ok": True, "items": obs_config_center.list_backups()}


@router.post("/api/obs-config/backups/{backup_id}/restore")
def obs_config_restore_backup(
    backup_id: str,
    payload: Optional[OBSConfig] = Body(default=None),
):
    cfg = load_config()
    try:
        return obs_config_center.restore_backup(
            backup_id, merge_obs_for_connection(payload, cfg.obs)
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/api/obs-config/backups/{backup_id}")
def obs_config_delete_backup(backup_id: str):
    try:
        return obs_config_center.delete_backup(backup_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/api/obs-config/backups/open-folder")
def obs_config_open_backup_folder():
    return obs_config_center.open_backup_folder()
