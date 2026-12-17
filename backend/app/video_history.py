"""File facts and browsing for videos saved by the workbench."""
from __future__ import annotations

import asyncio
import errno
import hashlib
import logging
import os
import re
import shutil
import stat
import tempfile
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

from .env_utils import load_config
from .video_composer import ffprobe_streams, resolve_ffmpeg_binary, resolve_ffprobe_binary

logger = logging.getLogger(__name__)
_VIDEO_SUFFIXES = {".mp4", ".mkv", ".mov", ".webm", ".m4v", ".avi", ".flv"}


def configured_video_folder(value: str) -> Path | None:
    if not value.strip():
        return None
    path = Path(value.strip()).expanduser()
    return path if path.is_absolute() else None


def _positive_number(value) -> float | None:
    try:
        number = float(value)
        return number if 0 < number < float("inf") else None
    except (ValueError, TypeError):
        return None


@lru_cache(maxsize=512)
def _probe(path: Path, ffprobe: Path, size: int, mtime_ns: int) -> dict:
    # Size and mtime ensure replaced or completed files get measured again.
    from .video_composer import _parse_frame_rate

    data = ffprobe_streams(path, ffprobe, "video_history", "output")
    streams = data.get("streams") or []
    video = next((stream for stream in streams if stream.get("codec_type") == "video"), {})
    facts = {
        "width": video.get("width"),
        "height": video.get("height"),
        "fps": _parse_frame_rate(video.get("avg_frame_rate")) or _parse_frame_rate(video.get("r_frame_rate")),
        "duration_sec": _positive_number((data.get("format") or {}).get("duration")),
    }
    return {key: value for key, value in facts.items() if value is not None}


def _video_facts(raw_path: str, ffprobe: Path | None) -> dict:
    path = Path(raw_path)
    try:
        info = path.stat()
        if not stat.S_ISREG(info.st_mode):
            return {"exists": False}
    except OSError:
        return {"exists": False}
    facts = {"exists": True, "filename": path.name, "size_bytes": info.st_size}
    if ffprobe and info.st_size:
        try:
            facts.update(_probe(path, ffprobe, info.st_size, info.st_mtime_ns))
        except Exception:
            logger.debug("Cannot read video details for %s", path.name, exc_info=True)
    return facts


async def attach_video_info(rows: list[dict]) -> list[dict]:
    if not any(row.get("output_path") for row in rows):
        return rows
    config = load_config()
    try:
        ffprobe = resolve_ffprobe_binary(resolve_ffmpeg_binary(config.ffmpeg_path))
    except Exception:
        ffprobe = None
    folder = configured_video_folder(config.montage_export_dir)
    semaphore = asyncio.Semaphore(6)

    async def enrich(row: dict) -> dict:
        if not row.get("output_path") or row.get("status") in {"running", "pending", "queued", "cancelling"}:
            return row
        async with semaphore:
            facts = await asyncio.to_thread(_video_facts, row["output_path"], ffprobe)
        fps = row.get("fps")
        if fps is None:
            fps = facts.get("fps")
        category = row.get("video_category")
        if category is None and folder:
            category = video_category(Path(row["output_path"]), folder)
        return {**row, "video_info": facts, "fps": fps, "video_category": category or ""}

    return list(await asyncio.gather(*(enrich(row) for row in rows)))


def video_category(path: Path, folder: Path) -> str:
    try:
        parts = path.resolve().relative_to(folder.resolve()).parts[:-1]
    except (OSError, ValueError):
        return ""
    if parts and parts[0] == "录制":
        parts = parts[1:]
    return parts[0] if parts else ""


def video_folder_id(path: Path) -> str:
    return hashlib.sha256(os.path.normcase(str(path)).encode("utf-8")).hexdigest()


def _entries(directory: Path) -> list[Path]:
    try:
        return list(directory.iterdir())
    except OSError:
        return []


def _child_directory(path: Path) -> bool:
    try:
        return (
            not path.is_symlink() and path.is_dir()
            and path.resolve() == path
        )
    except OSError:
        return False


def folder_video_rows(folder: Path) -> list[dict]:
    """Browse the root, recording folder and one category level for each."""
    try:
        root = folder.resolve(strict=True)
    except OSError:
        return []
    dirs = [root]
    for subdir in _entries(root):
        if not _child_directory(subdir):
            continue
        dirs.append(subdir)
        if subdir.name == "录制":
            dirs.extend(path for path in _entries(subdir) if _child_directory(path))
    results = []
    for directory in dirs:
        for path in _entries(directory):
            if not is_video_path(path) or path.is_symlink():
                continue
            try:
                details = path.stat()
            except OSError:
                continue
            if not stat.S_ISREG(details.st_mode):
                continue
            results.append({
                "id": video_folder_id(path),
                "output_path": str(path),
                "video_category": video_category(path, root),
                "created_at": datetime.fromtimestamp(details.st_mtime, timezone.utc).isoformat(),
            })
    return sorted(results, key=lambda row: (row["created_at"], row["output_path"]), reverse=True)


def is_video_path(path: Path) -> bool:
    return path.is_absolute() and path.suffix.lower() in _VIDEO_SUFFIXES


def _validate_filename_component(value: str) -> str:
    name = value.strip()
    reserved = {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"}
    reserved.update(f"{stem}{digit}" for stem in ("COM", "LPT") for digit in "123456789¹²³")
    if not name or name.endswith(".") or re.search(r'[<>:"/\\|?*\x00-\x1f]', name) or name.split(".", 1)[0].upper() in reserved:
        raise ValueError("文件名或分类名含有 Windows 不允许的字符。")
    return name


def organized_video_path(folder: Path, source: Path, name: str, category: str, *, recording: bool) -> Path:
    root = folder.resolve()
    base_name = name.strip()
    suffix = source.suffix
    if base_name.lower().endswith(suffix.lower()):
        base_name = base_name[:-len(suffix)]
    directory = root / "录制" if recording else root
    if category.strip():
        category = _validate_filename_component(category)
        if not recording and category == "录制":
            raise ValueError("「录制」是工坊的录制文件夹名称，请使用其他分类名。")
        directory = directory / category
    target = directory / (_validate_filename_component(base_name) + suffix)
    if directory.resolve() != directory or (directory != root and not directory.resolve().is_relative_to(root)):
        raise ValueError("分类文件夹不能指向视频文件夹以外的位置。")
    return target


def move_video_file(source: Path, target: Path) -> None:
    """Publish to a new path, with no partially copied video visible across disks."""
    if str(source) == str(target):
        return
    if target.exists() and target != source:
        raise FileExistsError(target)
    try:
        source.rename(target)
        return
    except OSError as exc:
        if exc.errno != errno.EXDEV and getattr(exc, "winerror", None) != 17:
            raise
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".recording-", suffix=".partial", delete=False) as stream:
        pending = Path(stream.name)
    try:
        shutil.copy2(source, pending)
        if target.exists():
            raise FileExistsError(target)
        pending.rename(target)
    finally:
        pending.unlink(missing_ok=True)
    try:
        source.unlink()
    except OSError:
        logger.warning("Saved %s but could not remove its old copy %s", target, source)
