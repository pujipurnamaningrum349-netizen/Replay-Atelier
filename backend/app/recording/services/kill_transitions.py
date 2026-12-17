"""Apply selected kill transitions using the final recording's existing frame timeline."""
from __future__ import annotations

from fractions import Fraction
import math
import os
from pathlib import Path
import subprocess
import tempfile

from ...video_composer import ffprobe_streams, resolve_ffmpeg_binary, resolve_ffprobe_binary
from ..models import RecordingRequestDTO


def _number(value, fallback=0.0):
    try:
        number = float(value)
        return number if math.isfinite(number) else fallback
    except (ValueError, TypeError):
        return fallback


def _timeline_filters(dto, markers, segments, frame_sec, video_sec):
    wanted = {(edit.after_tick, edit.before_tick): edit for edit in dto.kill_transitions}
    mark_by_tick = {}
    for mark in markers:
        if mark.get("kind") == "kill" and mark.get("perspective") == "killer":
            seconds = _number(mark.get("video_sec"), -1)
            if 0 <= seconds < video_sec:
                mark_by_tick.setdefault(mark.get("tick"), (seconds, mark.get("segment_index")))
    starts = {segment.get("segment_index"): segment.get("start_tick", segment.get("demo_start_tick"))
              for segment in segments}
    excluded = set(dto.omitted_kill_ticks)
    ticks = sorted({event.tick for event in dto.events if event.tick not in excluded})
    filters = []
    applied = 0
    for a, b in zip(ticks, ticks[1:]):
        edit = wanted.get((a, b))
        if edit is None or a not in mark_by_tick or b not in mark_by_tick:
            continue
        first, left_segment = mark_by_tick[a]
        last, right_segment = mark_by_tick[b]
        if dto.kill_joins is not None and left_segment is not None and left_segment == right_segment:
            continue
        half = min(edit.duration_sec / 2, (last - first - 2 * frame_sec) / 2)
        if half < frame_sec:
            continue
        center = (first + last) / 2
        if left_segment != right_segment and starts.get(right_segment) is not None:
            cut = last - (b - starts[right_segment]) / dto.demo.tick_rate
            center = min(last - frame_sec - half, max(first + frame_sec + half, cut))
        start, end = center - half, center + half
        color = "white" if edit.style == "fade_white" else "black"
        # Two adjacent fades share the same center frame, so the timeline stays intact.
        filters.extend((
            f"fade=t=out:st={start:.9f}:d={half:.9f}:color={color}:enable='gte(t,{start:.9f})*lt(t,{center:.9f})'",
            f"fade=t=in:st={center:.9f}:d={half:.9f}:color={color}:enable='between(t,{center:.9f},{end:.9f})'",
        ))
        applied += 1
    return filters, applied


def render_kill_transitions(
    path: Path, dto: RecordingRequestDTO, markers: list[dict], segments: list[dict], ffmpeg_path: str,
) -> int:
    ffmpeg = resolve_ffmpeg_binary(ffmpeg_path)
    ffprobe = resolve_ffprobe_binary(ffmpeg)
    media = ffprobe_streams(path, ffprobe, "kill_transition", "output")
    before = next((stream for stream in media["streams"] if stream["codec_type"] == "video"), None)
    if before is None:
        raise ValueError("Recording has no video stream")
    fps = Fraction(before.get("avg_frame_rate") or before.get("r_frame_rate") or "0")
    duration = _number(before.get("duration")) or _number(media["format"].get("duration"))
    if fps <= 0 or duration <= 0:
        raise ValueError("Missing recording frame rate or duration")
    filters, applied = _timeline_filters(dto, markers, segments, 1 / float(fps), duration)
    if not applied:
        return 0

    suffix = path.suffix.lower()
    codecs = {
        ".mp4": ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-movflags", "+faststart"],
        ".mov": ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-movflags", "+faststart"],
        ".mkv": ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"],
        ".webm": ["-c:v", "libvpx-vp9", "-crf", "20", "-b:v", "0", "-deadline", "good", "-cpu-used", "4"],
    }
    if suffix not in codecs:
        raise ValueError(f"Unsupported video format for transitions: {suffix}")
    with tempfile.TemporaryDirectory(prefix=".replay-transition-", dir=path.parent) as temporary:
        folder = Path(temporary)
        filter_file = folder / "filters.txt"
        filter_file.write_text(",".join(filters), encoding="ascii")
        processed = folder / ("recording" + suffix)
        subprocess.run(
            [str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(path),
             "-map", "0:v:0", "-map", "0:a?", "-/filter:v", str(filter_file),
             "-fps_mode", "passthrough", "-c:a", "copy", *codecs[suffix], str(processed)],
            check=True, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        output = ffprobe_streams(processed, ffprobe, "kill_transition", "rendered")
        after = next((stream for stream in output["streams"] if stream["codec_type"] == "video"), None)
        if after is None:
            raise ValueError("Rendered recording has no video stream")
        if before.get("nb_frames") and before["nb_frames"] != after.get("nb_frames"):
            raise ValueError("Rendering changed the frame count")
        if abs(_number(after.get("duration"), duration) - duration) > max(0.05, 2 / float(fps)):
            raise ValueError("Rendering changed the recording duration")
        os.replace(processed, path)
    return applied
