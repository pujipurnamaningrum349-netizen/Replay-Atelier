"""Generate local precipitation layers and render them with FFmpeg."""

from __future__ import annotations

import json
import math
import random
import subprocess
from fractions import Fraction
from pathlib import Path
from typing import Callable


def ffprobe_video(ffprobe: Path, source: Path) -> tuple[int, int, float, Fraction]:
    result = subprocess.run(
        [str(ffprobe), "-v", "error", "-protocol_whitelist", "file,pipe",
         "-select_streams", "v:0", "-show_entries",
         "stream=width,height,avg_frame_rate,r_frame_rate:format=duration",
         "-of", "json", str(source)],
        capture_output=True, check=True, timeout=30,
    )
    data = json.loads(result.stdout)
    streams = data.get("streams", [])
    if not streams:
        raise ValueError("所选文件没有视频轨。")
    width = int(streams[0].get("width") or 0)
    height = int(streams[0].get("height") or 0)
    if not (16 <= width <= 7680 and 16 <= height <= 4320):
        raise ValueError("视频分辨率超出支持范围。")
    duration = float(data.get("format", {}).get("duration") or 0)
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("无法读取视频时长。")
    frame_rate = Fraction(60)
    for key in ("avg_frame_rate", "r_frame_rate"):
        try:
            candidate = Fraction(streams[0].get(key, "0/0"))
        except (TypeError, ValueError, ZeroDivisionError):
            continue
        if 0 < candidate <= 480:
            frame_rate = candidate
            break
    return width + width % 2, height + height % 2, duration, frame_rate


def particle_frames(width: int, height: int, frame_count: int, mode: str, strength: float):
    rng = random.Random(53017)
    # Video overlays are separate from the in-game VPKs. Mix both populations
    # in a single pass, keeping the original random sequence for existing modes.
    populations = [(False, 395), (True, 220)] if mode == "sleet" else [
        (mode == "snow", 440 if mode == "snow" else 790)
    ]
    particles = [
        (snow, rng.random(), rng.random(), rng.randint(1, 2 if snow else 5),
         rng.random(), rng.random(), rng.randint(1, 3))
        for snow, count in populations
        for _ in range(int(count * strength))
    ]
    padded_width = width + 32
    padded_height = height + 40
    for frame_index in range(frame_count):
        phase = frame_index / frame_count
        frame = bytearray(width * height * 4)
        for snow, px, py, speed, depth, variation, drift in particles:
            y = int((py + speed * phase) % 1 * padded_height) - 20
            sway = math.sin((phase + px) * math.tau) * (2 + 12 * depth) if snow else 0
            x = int((px + (-drift if snow else -speed) * phase) % 1 * padded_width + sway) - 16
            if snow:
                radius = 1 if depth < 0.58 else (2 if depth < 0.90 else 3)
                alpha = int(58 + 159 * depth)
                for dy in range(-radius, radius + 1):
                    yy = y + dy
                    if not 0 <= yy < height:
                        continue
                    for dx in range(-radius, radius + 1):
                        xx = x + dx
                        distance = dx * dx + dy * dy
                        if not 0 <= xx < width or distance > radius * radius:
                            continue
                        offset = (yy * width + xx) * 4
                        opacity = int(alpha * (1 - distance / (radius ** 2 + 1) * 0.57))
                        if opacity > frame[offset + 3]:
                            frame[offset:offset + 4] = bytes((231, 242, 250, opacity))
            else:
                length = 4 + int(18 * depth)
                alpha = int(28 + depth * 123 + variation * 24)
                for index in range(length):
                    xx = x - index // 4
                    yy = y + index
                    if not (0 <= xx < width and 0 <= yy < height):
                        continue
                    offset = (yy * width + xx) * 4
                    opacity = int(alpha * (0.52 + 0.48 * index / length))
                    if opacity > frame[offset + 3]:
                        frame[offset:offset + 4] = bytes((168, 198, 226, opacity))
        yield frame


def render_weather(
    job,
    ffmpeg: Path,
    ffprobe: Path,
    source: Path,
    target: Path,
    mode: str,
    strength: float,
    output_fps: int,
    on_progress: Callable[[float], None],
) -> None:
    width, height, duration, input_fps = ffprobe_video(ffprobe, source)
    frame_rate = Fraction(output_fps) if output_fps else max(Fraction(60), input_fps)
    fps_filter = f"{frame_rate.numerator}/{frame_rate.denominator}"
    layer = target.parent / "particles.mkv"
    partial = target.with_name("export.part.mp4")
    layer_width = 640
    layer_height = max(160, min(800, round(layer_width * height / width)))
    layer_fps = min(120, math.ceil(frame_rate))
    frames = 4 * layer_fps
    log_path = target.parent / "ffmpeg.log"
    try:
        with log_path.open("wb") as log:
            maker = job.spawn(
                [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-y",
                 "-f", "rawvideo", "-pixel_format", "rgba", "-video_size",
                 f"{layer_width}x{layer_height}", "-framerate", str(layer_fps), "-i", "pipe:0",
                 "-c:v", "ffv1", "-pix_fmt", "bgra", str(layer)],
                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log,
            )
            with maker.stdin:
                for index, pixels in enumerate(
                    particle_frames(layer_width, layer_height, frames, mode, strength)
                ):
                    job.check_cancelled()
                    maker.stdin.write(pixels)
                    on_progress(0.26 * (index + 1) / frames)
            if maker.wait():
                raise RuntimeError("天气图层编码失败。")
            if mode == "storm":
                lightning = "0.19*lt(abs(mod(t,5.4)-3.5),0.085)+0.07*lt(abs(mod(t,5.4)-3.72),0.075)"
                grade = f"eq=brightness='{-0.16 * strength:.4f}+{lightning}':saturation=0.69:eval=frame"
            elif mode == "snow":
                grade = f"eq=brightness={0.055 * strength:.4f}:saturation=0.79"
            else:
                grade = f"eq=brightness={-0.07 * strength:.4f}:saturation=0.84"
            filters = (
                f"[0:v]pad={width}:{height},setpts=PTS-STARTPTS,fps={fps_filter},{grade}[base];"
                f"[1:v]scale={width}:{height}:flags=bilinear,format=rgba[particles];"
                "[base][particles]overlay=shortest=1:format=auto[out]"
            )
            encoder = job.spawn(
                [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-y",
                 "-protocol_whitelist", "file,pipe", "-i", str(source), "-stream_loop", "-1",
                 "-i", str(layer), "-filter_complex", filters, "-map", "[out]", "-map", "0:a?",
                 "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
                 "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-t", str(duration),
                 "-progress", "pipe:1", "-nostats", str(partial)],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=log, text=True,
            )
            with encoder.stdout:
                for line in encoder.stdout:
                    job.check_cancelled()
                    if line.startswith("out_time_us="):
                        try:
                            fraction = int(line.split("=", 1)[1]) / (duration * 1_000_000)
                        except ValueError:
                            continue
                        on_progress(min(0.99, 0.26 + 0.73 * max(0, fraction)))
            if encoder.wait():
                raise RuntimeError("FFmpeg 导出失败。")
        job.check_cancelled()
        partial.replace(target)
    except (BrokenPipeError, RuntimeError) as exc:
        job.check_cancelled()
        details = log_path.read_text(encoding="utf-8", errors="replace").strip().splitlines()
        summary = details[-1][:380] if details else str(exc)
        raise RuntimeError(summary) from exc
    finally:
        layer.unlink(missing_ok=True)
        partial.unlink(missing_ok=True)
