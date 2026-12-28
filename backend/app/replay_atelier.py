"""Local-only extensions for the public CS2 Insight Agent edition."""

from __future__ import annotations

import asyncio
import csv
import json
import os
import re
import secrets
import shutil
import subprocess
import threading
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel, Field

from .demo_playback_service import (
    DemoPlaybackBusyError,
    DemoPlaybackCs2RunningError,
    DemoPlaybackSteamNotRunningError,
    demo_playback_service,
)
from .env_utils import get_data_dir, load_config
from .pov_hud_manager import PovHudError
from .recording_background import ProcessAudioMuter
from .runtime_session import runtime_session_dependency
from .studio_game_models import available_game_models, model_output
from .studio_game_weather import weather_profile
from .studio_weather import render_weather
from .weather_particle_vpk import WeatherParticleVpkError


router = APIRouter(prefix="/atelier", include_in_schema=False)
ROOT = Path(__file__).resolve().parents[2]
STUDIO_ASSETS = ROOT / "atelier"
DEMO_TYPES = {".dem"}
STRETCH_SOURCE_SIZE = (1440, 1080)
VIDEO_TYPES = {".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v"}
IMPORT_LIMIT = 12 * 1024 ** 3
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
ID_PATTERN = re.compile(r"[0-9a-f]{12}")
IMPORT_PATTERN = re.compile(r"[0-9a-f]{32}(?:\.[a-z0-9]+)")
FRAME_PATTERN = re.compile(r"^(.*?)(\d+)\.(tga|png|bmp|jpg|jpeg)$", re.I)
jobs: dict[str, RenderJob] = {}
jobs_lock = threading.Lock()
encode_slot = threading.Lock()
auto_lock = threading.Lock()
auto_runs: dict[Path, RenderJob | None] = {}
capture_audio: dict[Path, ProcessAudioMuter] = {}
encode_shutdown = threading.Event()


async def restore_capture_audio(run: Path) -> None:
    # The game quits as soon as it gets "ok" or "stop". Keep the guard
    # registered until restore finishes, even if the client reconnects.
    guard = capture_audio.get(run)
    if guard is not None:
        await asyncio.to_thread(guard.restore)
        if capture_audio.get(run) is guard:
            del capture_audio[run]


def studio_data() -> Path:
    directory = get_data_dir() / "atelier"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def require_local_request(request: Request) -> None:
    if request.url.hostname not in {"127.0.0.1", "localhost"}:
        raise HTTPException(403, "请从本机打开回放工坊。")
    if request.method in {"POST", "DELETE"}:
        expected_origin = f"{request.url.scheme}://{request.url.netloc}"
        if request.headers.get("origin") != expected_origin:
            raise HTTPException(403, "请从回放工坊页面执行此操作。")


def local_path(value: str, suffixes=None, *, directory=False) -> Path:
    candidate = value.strip().strip('"')
    if IMPORT_PATTERN.fullmatch(candidate):
        path = studio_data() / "imports" / candidate
    else:
        path = Path(candidate).expanduser()
    if not path.is_absolute() or str(path).startswith(("\\\\", "//")):
        raise ValueError("请填写本机文件的完整路径，或使用文件选择按钮。")
    path = path.resolve(strict=True)
    if str(path).startswith(("\\\\", "//")):
        raise ValueError("请选择本地驱动器上的文件。")
    if directory and not path.is_dir():
        raise ValueError("请选择文件夹。")
    if not directory and (not path.is_file() or suffixes and path.suffix.lower() not in suffixes):
        raise ValueError("文件格式不受支持。")
    return path


def install_paths() -> dict[str, Path | None]:
    from .env_utils import _valid_exe, detect_cs2_path, atelier_hlae_path, atelier_media_pair
    cfg = load_config()
    cs2 = _valid_exe(cfg.cs2_path, ("cs2.exe",)) or _valid_exe(detect_cs2_path(), ("cs2.exe",))
    hlae = atelier_hlae_path(ROOT)
    ffmpeg, ffprobe = atelier_media_pair(ROOT, cfg.ffmpeg_path)
    detected = {}
    for name, path in {"cs2": cs2, "hlae": hlae, "ffmpeg": ffmpeg, "ffprobe": ffprobe}.items():
        try:
            detected[name] = path if path.is_file() else None
        except PermissionError:
            detected[name] = None
    return detected


def cfg_quote(value: Path | str) -> str:
    raw = value.as_posix() if isinstance(value, Path) else value
    if any(char in raw for char in '"\r\n;'):
        raise ValueError("录制路径中包含游戏配置不支持的字符。")
    return f'"{raw}"'


def demo_header(path: Path) -> None:
    with path.open("rb") as stream:
        if stream.read(8) != b"PBDEMS2\x00":
            raise ValueError("文件头不是 CS2 Demo。请先解压压缩录像。")


HLAE_DEMO_UI_MODE = "demo_ui_mode 0"
HLAE_HIDE_REPLAY_HINTS = ("cl_spec_show_bindings 0", "cl_trueview_show_status 0")
HLAE_HIDE_DEMO_CONTROLS = "; ".join((
    *HLAE_HIDE_REPLAY_HINTS,
    "mirv_panorama panelStyle panelId=HudDemoController opacity=0",
    "mirv_panorama panelStyle panelId=trueview_row opacity=0",
))


def capture_cfg(start: int, end: int, fps: int, output: Path) -> str:
    preroll = max(1, start - 128)
    commands = [
        "mirv_cmd clear",
        "mirv_cmd enabled 1",
        f"mirv_streams record fps {fps}",
        "mirv_streams settings edit afxDefault settings afxClassic",
        "mirv_streams record screen enabled 1",
        "mirv_streams record startMovieWav 1",
        f"mirv_streams record name {cfg_quote(output)}",
        HLAE_HIDE_DEMO_CONTROLS,
        f"demo_gototick {preroll}",
        f'mirv_cmd addAtTick {start} "{HLAE_HIDE_DEMO_CONTROLS}; hideconsole; mirv_streams record start"',
        f'mirv_cmd addAtTick {end} "mirv_streams record end; demo_pause"',
        "demo_resume",
    ]
    return "\n".join(commands) + "\n"


class Clip(BaseModel):
    start: int = Field(ge=2, le=10_000_000)
    end: int = Field(ge=3, le=10_000_001)


class Capture(BaseModel):
    file: str = Field(min_length=1, max_length=2048)
    fps: int = Field(ge=24, le=480)
    clips: list[Clip] = Field(min_length=1, max_length=30)
    cs2_path: str = Field(default="", max_length=2048)
    weather: Literal["default", "rain", "snow", "sleet", "night_rain", "train_snow"] = "default"


class CaptureLaunch(BaseModel):
    automatic: bool = False


class GameWeather(BaseModel):
    file: str = Field(min_length=1, max_length=2048)
    preset: str = Field(min_length=1, max_length=32)
    cs2_path: str = Field(default="", max_length=2048)


class GameModel(BaseModel):
    model: str = Field(min_length=1, max_length=25)


class Export(BaseModel):
    file: str = Field(min_length=1, max_length=2048)
    mode: str
    strength: float = Field(ge=0.2, le=1.5)
    output_fps: Literal[0, 60, 120, 144, 240] = 0


class Assemble(BaseModel):
    directory: str = Field(min_length=1, max_length=2048)
    fps: int = Field(ge=24, le=480)


class RenderCancelled(Exception):
    pass


class RenderJob:
    def __init__(self, kind: str, folder: Path | None = None):
        self.id = uuid.uuid4().hex[:12]
        self.kind = kind
        self.state = "running"
        self.progress = 0.0
        self.message = ""
        self.lock = threading.Lock()
        self.cancel = threading.Event()
        self.proc = None
        self.folder = folder or (studio_data() / "exports" / self.id)
        self.folder.mkdir(parents=True, exist_ok=folder is not None)
        self.target = self.folder / "export.mp4"

    def report(self):
        with self.lock:
            return {
                "id": self.id, "state": self.state, "progress": self.progress,
                "message": self.message, "kind": self.kind,
                "download": f"/atelier/api/outputs/{self.id}" if self.state == "done" else None,
                "folder": str(self.folder) if self.state == "done" else None,
            }

    def advance(self, progress: float):
        with self.lock:
            self.progress = max(self.progress, progress)

    def check_cancelled(self):
        if self.cancel.is_set():
            raise RenderCancelled()

    def spawn(self, args, **kwargs):
        with self.lock:
            self.check_cancelled()
            self.proc = subprocess.Popen(args, creationflags=NO_WINDOW, **kwargs)
            return self.proc

    def stop(self):
        with self.lock:
            if self.state != "running":
                return
            self.cancel.set()
            if self.proc is not None and self.proc.poll() is None:
                self.proc.terminate()

    def run(self, operation):
        try:
            operation(self)
        except RenderCancelled:
            state, message = "cancelled", "导出已取消。"
        except (RuntimeError, ValueError, OSError, subprocess.SubprocessError) as exc:
            state, message = "failed", str(exc)[:450] or "本地处理失败。"
        except Exception:
            state, message = "failed", "本地处理失败。"
        else:
            state, message = "done", "导出完成。"
        with self.lock:
            if self.cancel.is_set():
                state, message = "cancelled", "导出已取消。"
            if self.proc is not None and self.proc.poll() is None:
                self.proc.terminate()
                self.proc.wait()
            if state != "done":
                self.target.unlink(missing_ok=True)
            self.state = state
            self.message = message
            if state == "done":
                self.progress = 1.0


def start_render(kind: str, operation) -> dict:
    with jobs_lock:
        if not encode_slot.acquire(blocking=False):
            raise HTTPException(409, "已有实时导出任务。完成或取消后再试。")
        try:
            job = RenderJob(kind)
            jobs[job.id] = job
            if len(jobs) > 50:
                jobs.pop(next(iter(jobs)))
            threading.Thread(target=run_manual_render, args=(job, operation), daemon=True).start()
        except Exception:
            encode_slot.release()
            raise
    return job.report()


def run_manual_render(job, operation):
    try:
        job.run(operation)
    finally:
        encode_slot.release()


def stop_render_jobs():
    encode_shutdown.set()
    with jobs_lock:
        for job in jobs.values():
            job.stop()
    with auto_lock:
        for job in auto_runs.values():
            if job is not None:
                job.stop()


def _frame_sequence(job, source):
    # Fixed-width ASCII digits give one unique filename per frame number.
    # Keep one range per sequence, not a Path and a match for every frame.
    groups = {}
    with os.scandir(source) as entries:
        for entry in entries:
            job.check_cancelled()
            m = FRAME_PATTERN.fullmatch(entry.name)
            if not m or "%" in m[1] or not m[2].isascii() or not entry.is_file():
                continue
            key = m[1], len(m[2]), m[3]
            n = int(m[2])
            group = groups.get(key)
            if group is None:
                groups[key] = [entry.name, n, n, 1]
            else:
                if n < group[1]:
                    group[0], group[1] = entry.name, n
                elif n > group[2]:
                    group[2] = n
                group[3] += 1
    if not groups:
        raise ValueError("该文件夹没有 HLAE 输出的编号帧。请选择包含 TGA 或 PNG 的目录。")
    (prefix, width, extension), (first, start, end, count) = min(
        groups.items(), key=lambda pair: pair[1][0].lower()
    )
    if count != end - start + 1:
        raise ValueError(f"帧序列缺少 {end - start + 1 - count} 帧，请检查第 {start} 到 {end} 帧的原始素材。")
    return source / first, source / f"{prefix}%0{width}d.{extension}", start, count


def render_frames(
    job: RenderJob, ffmpeg: Path, source: Path, fps: int, *, stretch_4_3: bool | Literal["auto"] = False,
    trim: dict | None = None,
):
    example, pattern, first_frame, frame_count = _frame_sequence(job, source)
    skip = 0
    if trim:
        # The end tick is unchanged. Keep exactly the requested number of
        # trailing frames and remove the same lead-in from the WAV track.
        skip = frame_count - trim["frames"]
        if skip < 0 or trim["frames"] <= 0 or abs(skip - trim["lead"]) > trim["tolerance"]:
            raise ValueError("采集帧数超出预录范围，已保留原始帧。")
        first_frame += skip
        frame_count -= skip
    wav_files = sorted(source.glob("*.wav")) or sorted(source.parent.glob("*.wav"))
    log = job.folder / "ffmpeg.log"
    audio_input = ["-i", str(wav_files[0]), "-c:a", "aac", "-b:a", "192k"] if wav_files else []
    if skip and audio_input:
        audio_input[:0] = ["-ss", f"{skip / fps:.9f}"]
    video_filter = "pad=ceil(iw/2)*2:ceil(ih/2)*2"
    if stretch_4_3:
        from .video_composer import resolve_ffprobe_binary

        ffprobe = resolve_ffprobe_binary(ffmpeg)
        info = subprocess.run(
            [str(ffprobe), "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height", "-of", "json", str(example)],
            check=True, capture_output=True, timeout=15, creationflags=NO_WINDOW,
        )
        dimensions = json.loads(info.stdout)["streams"][0]
        width, height = dimensions["width"], dimensions["height"]
        # GPU display scaling never reaches the HLAE frames. Test the real
        # image, not the desktop resolution, and set square pixels explicitly.
        from .recording_layout import is_four_three, should_stretch_to_16_9, stretched_16_9_size

        actual_size = (width, height)
        if stretch_4_3 is True:
            if is_four_three(actual_size):
                output_width, output_height = stretched_16_9_size(actual_size)
                video_filter = f"scale={output_width}:{output_height}:flags=lanczos,setsar=1"
            elif abs(width * 9 - height * 16) > 9:
                raise ValueError(f"HLAE 实际画面为 {width} × {height}，无法按 4:3 拉伸。")
        elif should_stretch_to_16_9(actual_size):
            # 自动模式跟随游戏拉伸习惯：4:3、5:4、16:10 等窄于 16:9 的横屏比例统一拉成 16:9
            output_width, output_height = stretched_16_9_size(actual_size)
            video_filter = f"scale={output_width}:{output_height}:flags=lanczos,setsar=1"
    partial = job.folder / "export.part.mp4"
    try:
        with log.open("wb") as errors:
            proc = job.spawn(
                [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-y", "-framerate",
                 str(fps), "-start_number", str(first_frame), "-i", str(pattern), *audio_input,
                 "-vf", video_filter, "-c:v", "libx264",
                 "-pix_fmt", "yuv420p", "-crf", "19", "-fps_mode", "passthrough", "-t", str(frame_count / fps),
                 "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", str(partial)],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=errors, text=True,
            )
            with proc.stdout:
                for line in proc.stdout:
                    job.check_cancelled()
                    if line.startswith("frame="):
                        job.advance(min(0.99, int(line.partition("=")[2]) / frame_count))
            if proc.wait():
                raise RuntimeError("帧序列转码失败，请检查 ffmpeg.log。")
        job.check_cancelled()
        partial.replace(job.target)
    finally:
        partial.unlink(missing_ok=True)


@router.get("/")
def studio_page(request: Request):
    require_local_request(request)
    index_file = STUDIO_ASSETS / "index.html"
    if not index_file.is_file():
        return RedirectResponse(url="/library", status_code=307)
    return FileResponse(index_file, headers={"Cache-Control": "no-store"})


@router.get("/api/status")
def studio_status(request: Request):
    require_local_request(request)
    detected = {name: str(value) if value is not None else None for name, value in install_paths().items()}
    return {"product": "replay-atelier", **detected}


def game_model_paths():
    cs2 = install_paths()["cs2"]
    if not cs2:
        configured = Path(load_config().cs2_path or ".")
        cs2 = configured if configured.is_file() and configured.name.casefold() == "cs2.exe" else None
    cli = ROOT / "tools" / "source2viewer" / "Source2Viewer-CLI.exe"
    if not cli.is_file() or not cs2:
        raise HTTPException(409, "未找到本机 CS2 或 Source 2 Viewer。")
    package = cs2.parents[2] / "csgo" / "pak01_dir.vpk"
    if not package.is_file():
        raise HTTPException(409, "找不到 CS2 的本机模型资源。")
    return cli, package


@router.get("/api/game-models")
def installed_models(request: Request):
    require_local_request(request)
    try:
        return {"models": available_game_models(*game_model_paths())}
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/api/game-model")
def installed_model(payload: GameModel, request: Request):
    require_local_request(request)
    try:
        target = model_output(*game_model_paths(), studio_data() / "game-models", payload.model)
        return FileResponse(target, media_type="model/gltf-binary", filename=f"{payload.model}.glb")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/api/upload")
async def studio_upload(request: Request, filename: str, kind: str):
    require_local_request(request)
    suffixes = {"demo": DEMO_TYPES, "video": VIDEO_TYPES}.get(kind, set())
    suffix = Path(filename).suffix.lower()
    if suffix not in suffixes:
        raise HTTPException(400, "文件格式不受支持。")
    try:
        declared_size = int(request.headers.get("content-length") or 0)
    except ValueError as exc:
        raise HTTPException(400, "文件大小无效。") from exc
    if not 0 < declared_size <= IMPORT_LIMIT:
        raise HTTPException(413, "文件过大，请直接填写本机文件路径。")
    directory = studio_data() / "imports"
    directory.mkdir(exist_ok=True)
    token = uuid.uuid4().hex + suffix
    temporary = directory / (token + ".part")
    total = 0
    try:
        with temporary.open("xb") as stream:
            async for chunk in request.stream():
                total += len(chunk)
                if total > declared_size:
                    raise HTTPException(400, "文件大小与请求声明不一致。")
                stream.write(chunk)
        if total != declared_size:
            raise HTTPException(400, "上传未完成。")
        temporary.replace(directory / token)
    finally:
        temporary.unlink(missing_ok=True)
    return {"file": token}


@router.post("/api/capture")
def prepare_capture(payload: Capture, request: Request):
    require_local_request(request)
    if any(clip.start >= clip.end for clip in payload.clips):
        raise HTTPException(400, "每个片段的结束 Tick 必须大于开始 Tick。")
    try:
        source = local_path(payload.file, DEMO_TYPES)
        demo_header(source)
        paths = install_paths()
        cs2 = local_path(payload.cs2_path, {".exe"}) if payload.cs2_path.strip() else paths["cs2"]
        if not cs2 or cs2.name.lower() != "cs2.exe" or len(cs2.parents) < 3:
            raise ValueError("未找到 CS2。请填写 Steam 中 cs2.exe 的完整路径。")
        csgo = cs2.parents[2] / "csgo"
        if not (csgo / "cfg").is_dir():
            raise ValueError("CS2 路径缺少 game/csgo/cfg 目录。")
        weather = None
        if payload.weather != "default":
            weather, _ = weather_profile(source, cs2, ROOT / "pov", payload.weather)
        identifier = uuid.uuid4().hex[:12]
        recording_dir = studio_data() / "captures" / identifier
        recording_dir.mkdir(parents=True)
        captures = []
        for index, clip in enumerate(payload.clips, 1):
            name = f"atelier_{identifier}_clip{index}"
            (recording_dir / f"{name}.cfg").write_text(
                capture_cfg(clip.start, clip.end, payload.fps, recording_dir / f"take_{index}"),
                encoding="utf-8",
            )
            captures.append({"index": index, "command": f"exec {name}", **clip.model_dump()})
        config = {
            "id": identifier, "source": str(source), "cs2": str(cs2),
            "fps": payload.fps, "clips": captures,
            "weather": weather,
        }
        (recording_dir / "manifest.json").write_text(json.dumps(config), encoding="utf-8")
        return {"id": identifier, "fps": payload.fps, "clips": captures, "folder": str(recording_dir),
                "weather": weather}
    except (OSError, ValueError, WeatherParticleVpkError) as exc:
        raise HTTPException(400, str(exc)) from exc


def capture_info(identifier: str):
    if not ID_PATTERN.fullmatch(identifier):
        raise HTTPException(404, "找不到录制计划。")
    folder = studio_data() / "captures" / identifier
    config_file = folder / "manifest.json"
    if not config_file.is_file():
        raise HTTPException(404, "找不到录制计划。")
    return folder, json.loads(config_file.read_text(encoding="utf-8"))


def game_weather_options(payload: GameWeather):
    try:
        demo = local_path(payload.file, DEMO_TYPES)
        demo_header(demo)
        cs2 = local_path(payload.cs2_path, {".exe"}) if payload.cs2_path.strip() else install_paths()["cs2"]
        if not cs2 or cs2.name.casefold() != "cs2.exe" or not (cs2.parents[2] / "csgo" / "cfg").is_dir():
            raise ValueError("未找到 CS2 的 game/csgo/cfg 目录。")
        report, options = weather_profile(demo, cs2, ROOT / "pov", payload.preset)
        return report, options, demo, cs2
    except (ValueError, OSError, WeatherParticleVpkError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/api/game-weather/check")
def check_game_weather(payload: GameWeather, request: Request):
    require_local_request(request)
    report, _, _, _ = game_weather_options(payload)
    return report


@router.post("/api/game-weather/play", dependencies=[Depends(runtime_session_dependency)])
def play_game_weather(payload: GameWeather, request: Request):
    require_local_request(request)
    report, options, demo, cs2 = game_weather_options(payload)
    config = load_config().model_copy(update={"cs2_path": str(cs2)})
    try:
        playback = demo_playback_service.launch(demo, config, options)
    except (DemoPlaybackBusyError, DemoPlaybackCs2RunningError) as exc:
        raise HTTPException(409, "请先结束正在运行的回放并关闭 CS2。") from exc
    except DemoPlaybackSteamNotRunningError as exc:
        raise HTTPException(409, "Steam 客户端未启动，无法启动 CS2。请先打开并登录 Steam 后重试。") from exc
    except (PovHudError, OSError, ValueError, RuntimeError) as exc:
        raise HTTPException(422, str(exc)) from exc
    return {**report, "session_id": playback.get("session_id")}


def recording_display(warmup: dict) -> dict:
    return {
        "show_xray": warmup.get("spec_show_xray") in (True, 1, "1"),
        "show_overhead": warmup.get("show_overhead") is True,
        "hide_target_id": warmup.get("hud_showtargetid_hide") is not False,
        "spec_stats_enabled": bool(warmup.get("spec_stats_enabled", False)),
    }


def recording_display_commands(config: dict) -> list[str]:
    from .pov_constants import recording_overhead_commands
    commands = [
        "spec_show_xray " + ("1" if config.get("show_xray") else "0"),
        "hud_showtargetid " + ("0" if config.get("hide_target_id", True) else "1"),
        *recording_overhead_commands(config.get("show_overhead", False)),
        # Offset only the game feed, preserving the radar and top score strip.
        "mirv_panorama panelStyle panelId=HudDeathNotice transform=translateY(14px)",
    ]
    if config.get("spec_stats_enabled"):
        commands.extend([
            "cl_draw_only_deathnotices false",
            "cl_teamcounter_playercount_instead_of_avatars false",
            "cl_spec_stats 1",
        ])
    return commands


def automatic_capture_script(config: dict, folder: Path, demo_name: str, endpoint: str, token: str) -> str:
    cfg_quote(folder)
    plan = {
        "demo": demo_name,
        "output": folder.as_posix(),
        "fps": int(config["fps"]),
        "endpoint": endpoint,
        "token": token,
        "closeGame": bool(config.get("close_game")),
        "backgroundAudio": bool(config.get("full_background")),
        "defaultXray": bool(config.get("show_xray")),
        "hideDemoControls": HLAE_HIDE_DEMO_CONTROLS + "; " + "; ".join(recording_display_commands(config)) + (
            "; cl_showfps 0; cl_hud_telemetry_frametime_show " + ("2" if config["show_fps"] else "0")
            if "show_fps" in config else ""
        ) + ("; tv_nochat " + ("1" if config["hide_chat"] else "0") if "hide_chat" in config else ""),
        "clips": [
            {"start": int(clip["start"]) - int(clip.get("lead_ticks", 0)), "end": int(clip["end"]),
             "preroll": max(1, int(clip["start"]) - (256 if config.get("close_game") else 128)),
             **({"xray": bool(clip["xray"])} if clip.get("xray") is not None else {}),
             **({"target": clip["target"]} if clip.get("target") else {})}
            for clip in config["clips"]
        ],
    }
    template = Path(__file__).with_name("atelier_hlae_queue.js").read_text(encoding="utf-8")
    return template.replace("/*ATELIER_PLAN*/null", json.dumps(plan), 1)


def ensure_cs2_stopped():
    from .cs2_config_backup import is_cs2_running

    if is_cs2_running():
        raise HTTPException(409, "请先关闭正在运行的 CS2。")


def save_capture_json(path: Path, data):
    temporary = path.with_suffix(".part")
    temporary.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    temporary.replace(path)


def cancel_capture_exports(run: Path):
    # The marker also prevents a late receipt from restarting this export.
    (run / "cancelled").touch(exist_ok=True)
    with auto_lock:
        job = auto_runs.get(run)
    if job is not None:
        job.stop()


def capture_layout(config: dict) -> bool | Literal["auto"]:
    if config.get("stretch_4_3"):
        return True
    return "auto" if config.get("auto_stretch_4_3") else False


def run_capture_exports(run: Path, takes: dict[str, str], fps: int, ffmpeg: Path, stretch_4_3: bool | Literal["auto"]):
    try:
        trim_file = run / "trim.json"
        trims = json.loads(trim_file.read_text(encoding="utf-8")) if trim_file.exists() else {}
        for index, take_name in takes.items():
            target = run / "mp4" / index
            if (target / "export.mp4").is_file() or (target / "error.json").is_file():
                continue
            with encode_slot:
                with auto_lock:
                    if encode_shutdown.is_set() or (run / "cancelled").exists():
                        return
                    job = RenderJob("auto_capture", target)
                    auto_runs[run] = job
                take = run / f"take_{index}" / take_name
                # Classic screen capture writes frames in the take folder.
                frames = take / "screen" if (take / "screen").is_dir() else take
                job.run(lambda task: render_frames(task, ffmpeg, frames, fps, stretch_4_3=stretch_4_3,
                                                   trim=trims.get(str(index))))
                report = job.report()
                if report["state"] == "failed":
                    save_capture_json(target / "error.json", report["message"])
    finally:
        with auto_lock:
            auto_runs.pop(run, None)


def enqueue_capture_exports(run: Path, takes: dict[str, str], fps: int, *, stretch_4_3: bool | Literal["auto"] = False):
    ffmpeg = install_paths()["ffmpeg"]
    if not takes or not ffmpeg or encode_shutdown.is_set() or (run / "cancelled").exists():
        return
    with auto_lock:
        if run in auto_runs or all(
            any((run / "mp4" / index / name).is_file() for name in ("export.mp4", "error.json"))
            for index in takes
        ):
            return
        auto_runs[run] = None
        threading.Thread(target=run_capture_exports, args=(run, takes, fps, ffmpeg, stretch_4_3), daemon=True).start()


def capture_exports(folder: Path, config: dict):
    runs = sorted((folder / "automatic").glob("*/launch.json"), key=lambda file: file.stat().st_mtime_ns)
    videos = []
    last_phase = None
    for manifest in runs:
        run = manifest.parent
        receipt = run / "receipt.json"
        takes = json.loads(receipt.read_text(encoding="utf-8")) if receipt.is_file() else {}
        enqueue_capture_exports(run, takes, config["fps"], stretch_4_3=capture_layout(config))
        launch = json.loads(manifest.read_text(encoding="utf-8"))
        session_id = launch.get("session_id")
        # Managed weather sessions own their temporary files. Older plans use
        # staged.json, which remains until the operator clears the game copy.
        last_phase = demo_playback_service.session_phase(session_id) if session_id else None
        recording = last_phase == "running" if session_id else (folder / "staged.json").is_file()
        for index in range(1, len(config["clips"]) + 1):
            target = run / "mp4" / str(index)
            url = f"/atelier/api/capture/{config['id']}/mp4/{run.name}/{index}"
            error = target / "error.json"
            videos.append({
                "run": run.name, "index": index,
                "download": url if (target / "export.mp4").is_file() else None,
                "error": json.loads(error.read_text(encoding="utf-8")) if error.is_file() else None,
                "state": "received" if str(index) in takes else
                         "unrecorded" if receipt.is_file() or not recording
                         else "waiting",
            })
    return videos, last_phase


@router.websocket("/api/capture/{identifier}/finish/{run_id}")
async def capture_finished(websocket: WebSocket, identifier: str, run_id: str):
    if (websocket.url.hostname != "127.0.0.1" or websocket.headers.get("origin") or
            not ID_PATTERN.fullmatch(identifier) or not ID_PATTERN.fullmatch(run_id)):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        raw = await asyncio.wait_for(websocket.receive_text(), 5)
        if len(raw) > 32_768:
            raise ValueError("recording receipt exceeds limit")
        message = json.loads(raw)
        if not isinstance(message, dict) or not isinstance(message.get("token"), str):
            raise ValueError("invalid recording receipt")
        folder, config = capture_info(identifier)
        run = folder / "automatic" / run_id
        launch = json.loads((run / "launch.json").read_text(encoding="utf-8"))
        if not secrets.compare_digest(launch["token"], message["token"]):
            raise ValueError("invalid recording token")
        if message.get("action") == "control":
            if not config.get("close_game"):
                raise ValueError("plan has no queue control")
            demo_playback_service.confirm_game_started(launch.get("session_id"))
            while not (run / "receipt.json").is_file():
                if (run / "stop").is_file():
                    await restore_capture_audio(run)
                    await websocket.send_text("stop")
                    break
                try:
                    if (await asyncio.wait_for(websocket.receive(), 0.075)).get("type") == "websocket.disconnect":
                        return
                except TimeoutError:
                    pass
            await websocket.close()
            return
        takes = {}
        completed = message["takes"]
        if not isinstance(completed, list) or len(completed) > len(config["clips"]):
            raise ValueError("invalid clip list")
        for take in completed:
            index = take["index"]
            if type(index) is not int or not 1 <= index <= len(config["clips"]):
                raise ValueError("invalid clip number")
            source = Path(take["folder"]).resolve(strict=True)
            parent = (run / f"take_{index}").resolve()
            if parent != source.parent or not re.fullmatch(r"take\d{4,}", source.name) or not source.is_dir():
                raise ValueError("invalid take path")
            takes[str(index)] = source.name
        receipt = run / "receipt.json"
        await restore_capture_audio(run)
        if not receipt.is_file():
            save_capture_json(receipt, takes)
        elif json.loads(receipt.read_text(encoding="utf-8")) != takes:
            raise ValueError("different receipt already accepted")
        enqueue_capture_exports(run, takes, config["fps"], stretch_4_3=capture_layout(config))
        await websocket.send_text("ok")
        await websocket.close()
    except WebSocketDisconnect:
        return
    except (HTTPException, OSError, ValueError, KeyError, TypeError, TimeoutError):
        await websocket.close(code=1008)


@router.get("/api/capture/{identifier}/mp4/{run_id}/{index}")
def captured_mp4(identifier: str, run_id: str, index: int, request: Request):
    require_local_request(request)
    folder, config = capture_info(identifier)
    if ID_PATTERN.fullmatch(run_id) and 1 <= index <= len(config["clips"]):
        file = folder / "automatic" / run_id / "mp4" / str(index) / "export.mp4"
        if file.is_file():
            return FileResponse(file, media_type="video/mp4", filename=f"clip-{index:02d}-{run_id}.mp4")
    raise HTTPException(404, "找不到片段 MP4。")


@router.get("/api/capture/{identifier}")
def read_capture(identifier: str, request: Request):
    require_local_request(request)
    folder, config = capture_info(identifier)
    videos, phase = capture_exports(folder, config)
    return {"id": identifier, "fps": config["fps"], "clips": config["clips"], "folder": str(folder),
            "weather": config.get("weather"), "videos": videos, "phase": phase}


def start_hlae(hlae: Path, cs2: Path, stem: str, *, stretch_4_3: bool = False, playback_size=None, full_background: bool = False):
    command = "-steam -insecure -worldwide -afxDisableSteamStorage -console -novid"
    if stretch_4_3 or playback_size:
        from .recording_layout import aspect_ratio_mode

        width, height = STRETCH_SOURCE_SIZE if stretch_4_3 else playback_size
        command += f" -windowed -noborder -w {width} -h {height}"
        mode = aspect_ratio_mode((width, height))
        if mode is not None:
            command += f" +setting.aspectratiomode {mode}"
    if full_background and not (stretch_4_3 or playback_size):
        command += " -windowed -noborder"
    command += f" +sv_lan 1 +exec {stem}"
    options = {}
    if full_background and os.name == "nt":
        info = subprocess.STARTUPINFO()
        info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        info.wShowWindow = 4  # SW_SHOWNOACTIVATE for the launcher
        options["startupinfo"] = info
    return subprocess.Popen(
        [str(hlae), "-customLoader", "-noGui", "-noConfig", "-autoStart",
         "-hookDllPath", str(hlae.parent / "x64" / "AfxHookSource2.dll"),
         "-programPath", str(cs2), "-cmdLine", command],
        cwd=str(hlae.parent), **options,
    )


def create_capture_run(folder: Path, request: Request):
    run = folder / "automatic" / uuid.uuid4().hex[:12]
    run.mkdir(parents=True)
    token = secrets.token_hex(24)
    port = request.url.port or 80
    endpoint = f"ws://127.0.0.1:{port}/atelier/api/capture/{folder.name}/finish/{run.name}"
    return run, token, endpoint


def write_capture_queue(config: dict, run: Path, stem: str, token: str, endpoint: str) -> str:
    script = run / f"{stem}_queue.js"
    script.write_text(automatic_capture_script(config, run, stem, endpoint, token), encoding="utf-8")
    return f"mirv_script_load {cfg_quote(script)}"


def launch_weather_capture(request: Request, folder: Path, config: dict, hlae: Path, cs2: Path, demo: Path):
    _, options = weather_profile(demo, cs2, ROOT / "pov", config["weather"]["preset"])
    app_config = load_config().model_copy(update={"cs2_path": str(cs2)})
    run, token, endpoint = create_capture_run(folder, request)

    def configure_startup(stem):
        load_queue = write_capture_queue(config, run, stem, token, endpoint)
        save_capture_json(run / "launch.json", {
            "token": token, "session_id": stem.removeprefix("_insight_preview_"),
        })
        return [HLAE_DEMO_UI_MODE, load_queue, f'playdemo "{stem}.dem"']

    try:
        playback = demo_playback_service.launch(
            demo, app_config, options, configure_startup=configure_startup,
            launch_process=lambda bin_path, stem: start_hlae(hlae, bin_path, stem),
        )
    except Exception:
        (run / "launch.json").unlink(missing_ok=True)
        raise
    return {"session_id": playback["session_id"], "clips": config["clips"],
            "folder": str(folder), "automatic": True}


@router.post("/api/capture/{identifier}/launch", dependencies=[Depends(runtime_session_dependency)])
def launch_capture(identifier: str, request: Request, payload: CaptureLaunch | None = None):
    require_local_request(request)
    folder, config = capture_info(identifier)
    config.update(recording_display(load_config().default_record_warmup))
    automatic = bool(payload and payload.automatic)
    if config.get("weather") and not automatic:
        raise HTTPException(400, "请用自动录制队列录制带天气的计划。")
    paths = install_paths()
    hlae = paths["hlae"]
    if hlae is None or not (hlae.parent / "x64" / "AfxHookSource2.dll").is_file():
        raise HTTPException(409, "未找到已安装的 HLAE 或其 CS2 模块。")
    if automatic and not paths["ffmpeg"]:
        raise HTTPException(409, "此便携包缺少自动合成 MP4 所需的 FFmpeg。")
    if demo_playback_service.exit_blocker():
        raise HTTPException(409, "请先结束当前 CS2 回放，等待临时资源还原。")
    try:
        ensure_cs2_stopped()
        cs2 = local_path(config["cs2"], {".exe"})
        demo = local_path(config["source"], DEMO_TYPES)
        demo_header(demo)
        if config.get("weather"):
            return launch_weather_capture(request, folder, config, hlae, cs2, demo)
        csgo = cs2.parents[2] / "csgo"
        name = f"atelier_{identifier}"
        demo_path = csgo / f"{name}.dem"
        stage = []
        manifest = folder / "staged.json"
        manifest_created = False
        run = None
        try:
            if automatic:
                run, token, endpoint = create_capture_run(folder, request)
                load_queue = write_capture_queue(config, run, name, token, endpoint)
            with demo.open("rb") as source, demo_path.open("xb") as target:
                stage.append(demo_path)
                shutil.copyfileobj(source, target, 1024 * 1024)
            for index in range(1, len(config["clips"]) + 1):
                cfg = f"{name}_clip{index}.cfg"
                path = csgo / "cfg" / cfg
                with path.open("xb") as target:
                    stage.append(path)
                    target.write((folder / cfg).read_bytes())
            cfg = csgo / "cfg" / f"{name}.cfg"
            with cfg.open("x", encoding="utf-8") as target:
                stage.append(cfg)
                target.write(HLAE_DEMO_UI_MODE + "\n")
                if automatic:
                    target.write(f"{load_queue}\n")
                target.write(f'playdemo "{name}.dem"\n')
            with manifest.open("x", encoding="utf-8") as target:
                manifest_created = True
                json.dump([str(path) for path in stage], target)
            if run is not None:
                save_capture_json(run / "launch.json", {"token": token})
            process = start_hlae(hlae, cs2, name)
        except Exception:
            for path in stage:
                path.unlink(missing_ok=True)
            if manifest_created:
                manifest.unlink(missing_ok=True)
            if run is not None:
                (run / "launch.json").unlink(missing_ok=True)
            raise
        return {"pid": process.pid, "clips": config["clips"], "folder": str(folder), "automatic": automatic}
    except FileExistsError as exc:
        raise HTTPException(409, "此计划已经准备过。请清理临时文件后重试。") from exc
    except (DemoPlaybackBusyError, DemoPlaybackCs2RunningError) as exc:
        raise HTTPException(409, "请先结束正在运行的回放并关闭 CS2。") from exc
    except DemoPlaybackSteamNotRunningError as exc:
        raise HTTPException(409, "Steam 客户端未启动，无法启动 CS2。请先打开并登录 Steam 后重试。") from exc
    except (PovHudError, WeatherParticleVpkError) as exc:
        raise HTTPException(422, str(exc)) from exc
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.delete("/api/capture/{identifier}/staged")
def clean_capture(identifier: str, request: Request):
    require_local_request(request)
    folder, config = capture_info(identifier)
    manifest = folder / "staged.json"
    if not manifest.is_file():
        return {"removed": 0}
    try:
        ensure_cs2_stopped()
    except (OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(409, "无法确认 CS2 已退出。") from exc
    csgo = Path(config["cs2"]).parents[2] / "csgo"
    allowed = {csgo / f"atelier_{identifier}.dem", csgo / "cfg" / f"atelier_{identifier}.cfg"}
    allowed.update(csgo / "cfg" / f"atelier_{identifier}_clip{i}.cfg" for i in range(1, len(config["clips"]) + 1))
    count = 0
    for path in map(Path, json.loads(manifest.read_text(encoding="utf-8"))):
        if path in allowed and path.is_file():
            try:
                path.unlink()
                count += 1
            except PermissionError as exc:
                raise HTTPException(409, "文件仍在使用中。请退出 CS2 后重试。") from exc
    manifest.unlink()
    return {"removed": count}


@router.post("/api/weather")
def export_weather(payload: Export, request: Request):
    require_local_request(request)
    if payload.mode not in {"rain", "storm", "snow", "sleet"}:
        raise HTTPException(400, "请选择一个天气预设。")
    try:
        source = local_path(payload.file, VIDEO_TYPES)
    except (OSError, ValueError) as exc:
        raise HTTPException(400, str(exc)) from exc
    paths = install_paths()
    if not paths["ffmpeg"] or not paths["ffprobe"]:
        raise HTTPException(409, "此便携包缺少 FFmpeg 视频工具。")
    return start_render("weather", lambda job: render_weather(
        job, paths["ffmpeg"], paths["ffprobe"], source, job.target,
        payload.mode, payload.strength, payload.output_fps, job.advance,
    ))


@router.post("/api/assemble")
def assemble_capture(payload: Assemble, request: Request):
    require_local_request(request)
    try:
        source = local_path(payload.directory, directory=True)
    except (OSError, ValueError) as exc:
        raise HTTPException(400, str(exc)) from exc
    ffmpeg = install_paths()["ffmpeg"]
    if ffmpeg is None:
        raise HTTPException(409, "此便携包缺少 FFmpeg 视频工具。")
    return start_render("frames", lambda job: render_frames(job, ffmpeg, source, payload.fps))


@router.get("/api/jobs/{identifier}")
def render_status(identifier: str, request: Request):
    require_local_request(request)
    if identifier not in jobs:
        raise HTTPException(404, "找不到任务。")
    return jobs[identifier].report()


@router.delete("/api/jobs/{identifier}")
def render_cancel(identifier: str, request: Request):
    require_local_request(request)
    if identifier not in jobs:
        raise HTTPException(404, "找不到任务。")
    jobs[identifier].stop()
    return jobs[identifier].report()


@router.get("/api/outputs/{identifier}")
def exported_video(identifier: str, request: Request):
    require_local_request(request)
    if not ID_PATTERN.fullmatch(identifier):
        raise HTTPException(404, "找不到导出文件。")
    file = studio_data() / "exports" / identifier / "export.mp4"
    if not file.is_file():
        raise HTTPException(404, "找不到导出文件。")
    return FileResponse(file, filename=f"Replay-Atelier-{identifier}.mp4", media_type="video/mp4")
