"""Direct CS2 demo playback with process gating and optional POV HUD lifecycle."""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional

from .cs2_config_backup import (
    is_cs2_running,
    is_steam_running,
    restore_user_config_snapshot,
    snapshot_user_configs,
    write_persistent_backup_from_snap,
)
from .chroma_demo_copy import prepare_chroma_demo_copy
from .demo_compat_service import ensure_demo_compatible
from .demo_baseline_compat import repair_recording_baseline
from .map_material_vpk import DEFAULT_MAP_MATERIAL_ID
from .weather_effects import visual_layer_console_commands
from .pov_constants import DEFAULT_POV_VOICE_MODE, POV_CORE_FORCED_COMMANDS, pov_tail_commands
from .pov_hud_manager import (
    PovHudError,
    PovHudManager,
    _detect_chroma_demo_map_name,
    restore_pov_after_cs2_exit,
)
from .player_aliases import create_player_alias_copy
from .skybox_vpk import CHROMA_SKYBOX_IDS

logger = logging.getLogger(__name__)

_DEMO_PLAYBACK_FORCED_ARGS = ("-worldwide", "+cl_demo_predict", "0")


class DemoPlaybackBusyError(RuntimeError):
    """A playback launch is already active or still being cleaned up."""


class DemoPlaybackCs2RunningError(RuntimeError):
    """CS2 is already running and must be closed before managed playback."""


class DemoPlaybackSteamNotRunningError(RuntimeError):
    """Steam client must be running before CS2 can launch a demo."""


@dataclass(frozen=True)
class DemoPlaybackPovOptions:
    enabled: bool = False
    radar_mode: int = 0
    teamcounter_numeric: bool = False
    skybox_id: str = "default"
    map_material_id: str = DEFAULT_MAP_MATERIAL_ID
    input_hud_enabled: bool = True
    input_hud_display_mode: str = "hybrid"
    input_hud_scale_percent: int = 100
    input_hud_position: str = "bottom_center"
    input_audio_enabled: bool = False
    input_audio_volume_percent: int = 100
    player_aliases: dict[str, str] = field(default_factory=dict)
    weather_effect_id: str = "default"
    atelier_lightning: bool = False
    atelier_snow_surfaces: bool = False
    recording: bool = False
    recording_hud_enabled: bool = False
    pov_visuals_enabled: bool = True
    voice_mode: str = DEFAULT_POV_VOICE_MODE
    hide_chat: bool = False
    combat_stats_enabled: bool = True
    spec_stats_enabled: bool = False


@dataclass
class DemoPlaybackSession:
    session_id: str
    process: Any
    copied_demo: Path
    copied_cfg: Optional[Path]
    pov_manager: Optional[PovHudManager]
    pov_enabled: bool
    expected_gameinfo_sha256: Optional[str]
    player_config_snapshot: dict[Path, Optional[bytes]]
    started_at_monotonic: float
    external_launcher: bool = False
    game_seen: threading.Event = field(default_factory=threading.Event)


class DemoPlaybackService:
    """Own one direct-playback CS2 session and clean up after CS2 exits."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._active: Optional[DemoPlaybackSession] = None
        self._session_reports: dict[str, dict[str, Any]] = {}
        self._session_verifiers: dict[str, tuple[PovHudManager, Optional[str]]] = {}

    def confirm_game_started(self, session_id: str) -> None:
        # A validated control connection proves the launcher already reached CS2.
        with self._lock:
            if self._active and self._active.session_id == session_id:
                self._active.game_seen.set()

    def exit_blocker(self) -> Optional[dict[str, Any]]:
        """Expose only this service's owned session, never unrelated CS2s."""
        with self._lock:
            session = self._active
            if session is None:
                return None
            return {
                "operation": "demo_playback",
                "id": session.session_id,
                "cs2_launched": True,
                "cs2_pid": getattr(session.process, "pid", None),
            }

    def _set_session_report(self, session_id: str, **updates: Any) -> None:
        with self._lock:
            current = dict(self._session_reports.get(session_id) or {"session_id": session_id})
            current.update(updates)
            self._session_reports[session_id] = current
            while len(self._session_reports) > 20:
                expired_id = next(iter(self._session_reports))
                self._session_reports.pop(expired_id)
                self._session_verifiers.pop(expired_id, None)

    def session_phase(self, session_id: str) -> str | None:
        with self._lock:
            return self._session_reports.get(session_id, {}).get("state")

    def session_status(self, session_id: str) -> dict[str, Any]:
        with self._lock:
            report = self._session_reports.get(str(session_id))
            if report is None:
                return {"found": False, "session_id": str(session_id)}
            result = dict(report)
            verifier = self._session_verifiers.get(str(session_id))
        if verifier and result.get("state") in {"completed", "restore_failed"}:
            manager, expected_sha = verifier
            try:
                fresh_restore = manager.verify_restoration(expected_sha)
                previous_error = str((result.get("restore") or {}).get("error") or "")
                fresh_restore["error"] = "" if fresh_restore.get("verified") else previous_error
                result["restore"] = fresh_restore
                player_restore = result.get("player_config_restore") or {}
                player_ok = bool(player_restore.get("verified", True))
                result["state"] = (
                    "completed"
                    if fresh_restore.get("verified") and player_ok
                    else "restore_failed"
                )
                self._set_session_report(str(session_id), state=result["state"], restore=fresh_restore)
            except Exception as exc:  # noqa: BLE001
                result["state"] = "restore_failed"
                result["restore"] = {"verified": False, "error": str(exc)}
        result["found"] = True
        result["cs2_running"] = bool(is_cs2_running())
        return result

    def preflight(self, config_like: Any) -> dict[str, Any]:
        cs2_path = str(getattr(config_like, "cs2_path", "") or "").strip()
        cs2_path_valid = bool(cs2_path and Path(cs2_path).is_file())
        with self._lock:
            active = self._active is not None

        running = bool(is_cs2_running())
        steam_ok = bool(is_steam_running())
        needs_restore = False
        warnings: list[str] = []
        if not steam_ok:
            warnings.append("检测到 Steam 客户端未启动，请先打开并登录 Steam 再启动 CS2。")
        if cs2_path_valid:
            try:
                status = PovHudManager(config_like).status()
                needs_restore = bool(status.get("needs_restore"))
                warnings.extend(str(x) for x in status.get("warnings") or [] if str(x).strip())
            except PovHudError as exc:
                warnings.append(str(exc))

        return {
            "ok": cs2_path_valid and not active and not running and steam_ok,
            "cs2_path_configured": cs2_path_valid,
            "cs2_running": running,
            "steam_running": steam_ok,
            "playback_active": active,
            "pov_needs_restore": needs_restore,
            "warnings": warnings,
        }

    @staticmethod
    def _resolve_game_paths(cs2_path: str) -> tuple[Path, Path]:
        cs2_bin = Path(cs2_path)
        if not cs2_path or not cs2_bin.is_file():
            raise FileNotFoundError("CS2 path is not configured or cs2.exe does not exist")
        try:
            game_root = cs2_bin.parents[2]
        except IndexError as exc:
            raise FileNotFoundError("Unable to resolve the CS2 game directory from cs2.exe") from exc
        csgo_dir = game_root / "csgo"
        if not csgo_dir.is_dir():
            raise FileNotFoundError("Unable to find the CS2 game/csgo directory")
        return game_root, csgo_dir

    @staticmethod
    def _write_pov_cfg(
        cfg_path: Path,
        demo_stem: str,
        options: DemoPlaybackPovOptions,
        startup_commands: list[str] | None = None,
    ) -> None:
        hud_commands = []
        if options.pov_visuals_enabled:
            hud_commands = [
                *POV_CORE_FORCED_COMMANDS,
                *pov_tail_commands(
                    teamcounter_numeric=bool(options.teamcounter_numeric),
                    radar_mode=int(options.radar_mode),
                    voice_mode=options.voice_mode,
                    spec_stats_enabled=bool(options.spec_stats_enabled),
                ),
            ]
        elif options.recording_hud_enabled:
            hud_commands = [
                "voice_modenable 1",
                f"snd_voipvolume {0 if options.voice_mode == 'mute' else 1}",
            ]
            if options.spec_stats_enabled:
                hud_commands.extend([
                    "cl_draw_only_deathnotices false",
                    "cl_teamcounter_playercount_instead_of_avatars false",
                    "cl_spec_stats 1",
                ])
        commands = [
            "con_enable 1",
            "sv_cheats 1",
            *(
                command
                for command in visual_layer_console_commands(
                    map_material_id=options.map_material_id,
                    weather_effect_id=options.weather_effect_id,
                )
                if command != "sv_cheats 1"
            ),
            *hud_commands,
            *(startup_commands or [f'playdemo "{demo_stem}.dem"', "demoui true"]),
        ]
        cfg_path.write_text("\n".join(commands) + "\n", encoding="utf-8")

    @staticmethod
    def _cleanup_artifacts(session: DemoPlaybackSession) -> None:
        for label, path in (("preview cfg", session.copied_cfg), ("preview demo", session.copied_demo)):
            if path and path.is_file():
                try:
                    path.unlink()
                except OSError as exc:
                    logger.warning("Could not remove direct playback %s %s: %s", label, path, exc)

    @staticmethod
    def _restore_pov_after_exit(
        manager: PovHudManager,
        expected_gameinfo_sha256: Optional[str],
    ) -> dict[str, Any]:
        return restore_pov_after_cs2_exit(
            manager,
            expected_gameinfo_sha256,
            is_running=is_cs2_running,
            sleep=time.sleep,
            logger=logger,
        )

    @staticmethod
    def _start_player_config_protection(cs2_path: str) -> dict[Path, Optional[bytes]]:
        snapshot = snapshot_user_configs(cs2_path)
        if snapshot and write_persistent_backup_from_snap(snapshot) is None:
            raise RuntimeError("Unable to create the player config backup; playback was not started.")
        return snapshot

    @staticmethod
    def _restore_player_configs(
        snapshot: dict[Path, Optional[bytes]],
    ) -> dict[str, Any]:
        if not snapshot:
            return {
                "ok": True,
                "verified": True,
                "checked": 0,
                "restored": 0,
                "failed": [],
                "source": "none",
                "state": "not_needed",
            }
        result = restore_user_config_snapshot(snapshot)
        return {
            **result,
            "state": "restored" if result.get("verified") else "restore_failed",
        }

    def _monitor_session(self, session: DemoPlaybackSession) -> None:
        try:
            try:
                session.process.wait()
            except Exception as exc:  # noqa: BLE001
                logger.warning("Could not wait for direct playback CS2 process: %s", exc)

            runtime = time.monotonic() - session.started_at_monotonic
            # A very short-lived child may be a Steam launcher. Give the real cs2.exe time to appear.
            if (session.external_launcher or runtime < 3.0) and not is_cs2_running():
                deadline = time.monotonic() + (25.0 if session.external_launcher else 12.0)
                while time.monotonic() < deadline and not session.game_seen.is_set() and not is_cs2_running():
                    session.game_seen.wait(0.25)

            while is_cs2_running():
                time.sleep(0.5 if session.game_seen.is_set() else 1.0)

            player_restoration = self._restore_player_configs(session.player_config_snapshot)
            if session.pov_enabled and session.pov_manager is not None:
                self._set_session_report(session.session_id, state="restoring")
                restoration = self._restore_pov_after_exit(
                    session.pov_manager,
                    session.expected_gameinfo_sha256,
                )
                self._set_session_report(
                    session.session_id,
                    state=(
                        "completed"
                        if restoration.get("verified") and player_restoration.get("verified")
                        else "restore_failed"
                    ),
                    restore=restoration,
                    player_config_restore=player_restoration,
                )
            else:
                self._set_session_report(
                    session.session_id,
                    state="completed" if player_restoration.get("verified") else "restore_failed",
                    restore=None,
                    player_config_restore=player_restoration,
                )
        finally:
            self._cleanup_artifacts(session)
            with self._lock:
                if self._active is session:
                    self._active = None
                report = self._session_reports.get(session.session_id)
                if report and report.get("state") not in {"completed", "restore_failed"}:
                    report["state"] = "restore_failed"
                    if session.pov_enabled and not report.get("restore"):
                        report["restore"] = {
                            "verified": False,
                            "error": "Playback monitor ended before restoration could be verified.",
                        }
            logger.info("Direct playback session %s cleaned up", session.session_id)

    @staticmethod
    def _best_effort_restore(
        manager: PovHudManager, attempted: bool, expected_sha: Optional[str],
    ) -> Optional[dict[str, Any]]:
        if not attempted:
            return None
        try:
            if is_cs2_running():
                return {"verified": False}
            if manager.status().get("needs_restore"):
                return manager.restore()
            if expected_sha:
                return manager.verify_restoration(expected_sha)
            # Preparation can fail before any VPK is installed.
            return None
        except Exception as exc:  # noqa: BLE001
            logger.error("Could not roll back POV HUD after playback launch failure: %s", exc)
            return {"verified": False, "error": str(exc)}

    def launch(
        self,
        dem_path: Path,
        config_like: Any,
        pov_options: Optional[DemoPlaybackPovOptions] = None,
        *,
        configure_startup: Callable[[str], list[str]] | None = None,
        launch_process: Callable[[Path, str], Any] | None = None,
        launch_recovery: Optional[dict[str, Any]] = None,
    ) -> dict[str, Any]:
        options = pov_options or DemoPlaybackPovOptions()
        dem_path = Path(dem_path)

        with self._lock:
            if self._active is not None:
                raise DemoPlaybackBusyError("A direct playback session is already active")
            if is_cs2_running():
                raise DemoPlaybackCs2RunningError("CS2 is already running")
            if not is_steam_running():
                raise DemoPlaybackSteamNotRunningError("Steam 客户端未启动，无法启动 CS2。请先打开并登录 Steam 后重试。")
            if not dem_path.is_file():
                raise FileNotFoundError(f"Demo file not found: {dem_path}")

            cs2_path = str(getattr(config_like, "cs2_path", "") or "").strip()
            game_root, csgo_dir = self._resolve_game_paths(cs2_path)
            cs2_bin = Path(cs2_path)
            session_id = uuid.uuid4().hex
            stem = f"_insight_preview_{session_id}"
            copied_demo = csgo_dir / f"{stem}.dem"
            copied_cfg = csgo_dir / "cfg" / f"{stem}.cfg" if options.enabled or configure_startup else None
            pov_manager = PovHudManager(config_like)
            pov_install_attempted = False
            expected_gameinfo_sha256: Optional[str] = None
            player_config_snapshot: dict[Path, Optional[bytes]] = {}
            session: Optional[DemoPlaybackSession] = None

            try:
                stale_status = pov_manager.status(check_running_when_clean=False)
                if stale_status.get("needs_restore"):
                    if is_cs2_running():
                        raise DemoPlaybackCs2RunningError("CS2 is already running")
                    pov_manager.restore()

                # POV and even normal playback launch cvars that CS2 can archive.
                # Protect both local slot files and Steam's remote/cloud copies
                # before any managed CS2 process is allowed to start.
                player_config_snapshot = self._start_player_config_protection(cs2_path)

                effective_demo_path = dem_path
                if options.player_aliases:
                    create_player_alias_copy(dem_path, copied_demo, options.player_aliases)
                    effective_demo_path = copied_demo
                compat = ensure_demo_compatible(effective_demo_path)
                selected_skybox = str(options.skybox_id or "").strip().lower()
                chroma_redirect_report = None
                if options.enabled and selected_skybox in CHROMA_SKYBOX_IDS:
                    demo_map_name = _detect_chroma_demo_map_name(effective_demo_path)
                    chroma_output = (
                        copied_demo.with_name(f"{stem}_chroma.dem")
                        if options.player_aliases
                        else copied_demo
                    )
                    try:
                        chroma_copy_report = prepare_chroma_demo_copy(
                            effective_demo_path,
                            chroma_output,
                            map_name=demo_map_name,
                        )
                        if options.player_aliases:
                            os.replace(chroma_output, copied_demo)
                    finally:
                        if options.player_aliases:
                            chroma_output.unlink(missing_ok=True)
                    chroma_redirect_report = chroma_copy_report.manifest_report
                    chroma_handle_report = chroma_copy_report.handle_report
                    logger.info(
                        "Direct playback chroma CEnvSky handle ready: "
                        "rewritten=%d input_sha256=%s output_sha256=%s",
                        chroma_handle_report.fields_rewritten,
                        chroma_handle_report.input_sha256,
                        chroma_handle_report.output_sha256,
                    )
                elif not options.player_aliases:
                    shutil.copy2(dem_path, copied_demo)
                # Apply the shared late-baseline fix to the final disposable
                # playback copy, after alias/chroma rewrites and before launch.
                repair_recording_baseline(copied_demo)
                logger.info(
                    "Direct playback compatibility ready: cached=%s outcome=%s "
                    "removed_type138=%d removed_win_panel=%d "
                    "replaced_chroma_skybox_manifests=%d source=%s",
                    compat.cached,
                    compat.report.outcome,
                    compat.report.removed_messages,
                    getattr(compat.report, "removed_win_panel_events", 0),
                    (
                        chroma_redirect_report.rewritten_chroma_sky_references
                        if chroma_redirect_report is not None
                        else 0
                    ),
                    dem_path,
                )

                if copied_cfg is not None:
                    copied_cfg.parent.mkdir(parents=True, exist_ok=True)
                    startup = configure_startup(stem) if configure_startup else None
                    if options.enabled:
                        self._write_pov_cfg(copied_cfg, stem, options, startup)
                    elif startup is not None:
                        copied_cfg.write_text("\n".join(startup) + "\n", encoding="utf-8")

                # Recheck immediately before modifying POV files / starting the process.
                if is_cs2_running():
                    raise DemoPlaybackCs2RunningError("CS2 started during playback preparation")

                if options.enabled:
                    pov_install_attempted = True
                    install_demo = copied_demo if options.player_aliases else dem_path
                    if options.recording and not options.recording_hud_enabled:
                        install_demo = None
                    pov_manager.install(
                        map_name=_detect_chroma_demo_map_name(effective_demo_path) if install_demo is None else None,
                        demo_path=install_demo,
                        advanced_playback_enabled=not options.recording,
                        require_demo_hud=options.recording_hud_enabled,
                        pov_visuals_enabled=options.pov_visuals_enabled,
                        voice_mode=options.voice_mode,
                        hide_chat=options.hide_chat,
                        combat_stats_enabled=options.combat_stats_enabled,
                        spec_stats_enabled=options.spec_stats_enabled,
                        skybox_id=options.skybox_id,
                        map_material_id=options.map_material_id,
                        input_hud_enabled=options.input_hud_enabled,
                        input_hud_display_mode=options.input_hud_display_mode,
                        input_hud_scale_percent=options.input_hud_scale_percent,
                        input_hud_position=options.input_hud_position,
                        input_audio_enabled=options.input_audio_enabled,
                        input_audio_volume_percent=options.input_audio_volume_percent,
                        weather_effect_id=options.weather_effect_id,
                        atelier_lightning=options.atelier_lightning,
                        atelier_snow_surfaces=options.atelier_snow_surfaces,
                    )
                    installed_status = pov_manager.status(check_running_when_clean=False)
                    expected_gameinfo_sha256 = str(
                        installed_status.get("original_gameinfo_sha256") or ""
                    ).strip().lower() or None
                    if not expected_gameinfo_sha256:
                        raise PovHudError("POV HUD install manifest does not contain the original gameinfo.gi hash.")

                if is_cs2_running():
                    raise DemoPlaybackCs2RunningError("CS2 started during playback preparation")

                argv = [
                    str(cs2_bin),
                    "-steam",
                    "-insecure",
                    "-novid",
                    "-console",
                    *_DEMO_PLAYBACK_FORCED_ARGS,
                ]
                if copied_cfg is not None:
                    argv.extend(["+exec", stem])
                else:
                    argv.extend(["+playdemo", copied_demo.name])

                child_env = os.environ.copy()
                child_env["SteamAppId"] = "730"
                child_env["SteamGameId"] = "730"
                creationflags = 0
                if sys.platform == "win32":
                    creationflags = (
                        getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                        | getattr(subprocess, "DETACHED_PROCESS", 0)
                    )

                if launch_process is None:
                    logger.info("Launch CS2 direct playback: cwd=%s cmd=%s", game_root, " ".join(argv))
                    process = subprocess.Popen(
                        argv,
                        cwd=str(game_root),
                        env=child_env,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        close_fds=True,
                        creationflags=creationflags,
                    )
                else:
                    logger.info("Launch managed external CS2 playback: cfg=%s", stem)
                    process = launch_process(cs2_bin, stem)
                session = DemoPlaybackSession(
                    session_id=session_id,
                    process=process,
                    copied_demo=copied_demo,
                    copied_cfg=copied_cfg,
                    pov_manager=pov_manager if options.enabled else None,
                    pov_enabled=bool(options.enabled),
                    expected_gameinfo_sha256=expected_gameinfo_sha256,
                    player_config_snapshot=player_config_snapshot,
                    started_at_monotonic=time.monotonic(),
                    external_launcher=launch_process is not None,
                )
                self._active = session
                self._set_session_report(
                    session_id,
                    state="running",
                    pov_hud_enabled=bool(options.enabled),
                    recording_skybox_id=options.skybox_id,
                    recording_map_material_id=options.map_material_id,
                    input_hud_enabled=options.input_hud_enabled,
                    input_hud_display_mode=options.input_hud_display_mode,
                    input_hud_scale_percent=options.input_hud_scale_percent,
                    input_hud_position=options.input_hud_position,
                    input_audio_enabled=options.input_audio_enabled,
                    input_audio_volume_percent=options.input_audio_volume_percent,
                    weather_effect_id=options.weather_effect_id,
                    restore=None,
                    player_config_restore=None,
                )
                if options.enabled:
                    self._session_verifiers[session_id] = (pov_manager, expected_gameinfo_sha256)
                monitor = threading.Thread(
                    target=self._monitor_session,
                    args=(session,),
                    name=f"demo-playback-{session_id[:8]}",
                    daemon=True,
                )
                monitor.start()
                return {
                    "ok": True,
                    "session_id": session_id,
                    "pov_hud_enabled": bool(options.enabled),
                    "recording_skybox_id": options.skybox_id,
                    "recording_map_material_id": options.map_material_id,
                    "input_hud_enabled": options.input_hud_enabled,
                    "input_hud_display_mode": options.input_hud_display_mode,
                    "input_hud_scale_percent": options.input_hud_scale_percent,
                    "input_hud_position": options.input_hud_position,
                    "input_audio_enabled": options.input_audio_enabled,
                    "input_audio_volume_percent": options.input_audio_volume_percent,
                    "weather_effect_id": options.weather_effect_id,
                }
            except Exception:
                if session is not None:
                    if self._active is session:
                        self._active = None
                    self._session_reports.pop(session_id, None)
                    self._session_verifiers.pop(session_id, None)
                    try:
                        session.process.terminate()
                        session.process.wait(timeout=10)
                    except Exception as stop_exc:  # noqa: BLE001
                        logger.error("Could not stop CS2 after playback monitor startup failure: %s", stop_exc)
                try:
                    player_restoration = self._restore_player_configs(player_config_snapshot)
                except Exception as restore_exc:
                    player_restoration = {"ok": False, "verified": False, "error": str(restore_exc)}
                if not player_restoration.get("verified"):
                    logger.error("Could not restore player configs after playback launch failure: %s", player_restoration)
                vpk = self._best_effort_restore(pov_manager, pov_install_attempted, expected_gameinfo_sha256)
                if launch_recovery is not None:
                    launch_recovery.update(player_restoration)
                    if vpk is not None:
                        launch_recovery["vpk"] = vpk
                    if (player_restoration.get("verified") is not True or player_restoration.get("failed")
                            or player_restoration.get("ok") is False
                            or (vpk is not None and vpk.get("verified") is not True)):
                        launch_recovery["block_next"] = True
                placeholder = session or DemoPlaybackSession(
                    session_id=session_id,
                    process=None,
                    copied_demo=copied_demo,
                    copied_cfg=copied_cfg,
                    pov_manager=None,
                    pov_enabled=False,
                    expected_gameinfo_sha256=None,
                    player_config_snapshot=player_config_snapshot,
                    started_at_monotonic=time.monotonic(),
                )
                self._cleanup_artifacts(placeholder)
                raise


demo_playback_service = DemoPlaybackService()
