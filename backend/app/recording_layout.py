"""Resolve the capture size without modifying Steam or a player's video config."""
from __future__ import annotations

import re

from .env_utils import _candidate_steam_roots
from .local_steam_account import detect_local_steam_account


def _size(width, height):
    try:
        w, h = int(width), int(height)
    except (TypeError, ValueError, OverflowError):
        return None
    return (w, h) if 320 <= w <= 7680 and 240 <= h <= 4320 else None


def is_four_three(size):
    return bool(size and abs(size[0] * 3 - size[1] * 4) <= 3)


def is_narrower_than_16_9(size):
    """True for landscape ratios narrower than 16:9 (e.g. 4:3, 5:4, 16:10, 3:2)."""
    if not size:
        return False
    w, h = size
    return w > h and w * 9 < h * 16 - 9


def should_stretch_to_16_9(size):
    return is_narrower_than_16_9(size)


def stretched_16_9_size(size):
    """Return even 16:9 output dimensions keeping height close to source."""
    output_height = (int(size[1]) + 1) // 2 * 2
    output_width = 2 * round(output_height * 8 / 9)
    return output_width, output_height


def aspect_ratio_mode(size):
    """Map resolution to CS2 setting.aspectratiomode: 0=4:3/5:4, 1=16:9, 2=16:10."""
    if not size:
        return None
    w, h = size
    if is_four_three(size) or abs(w * 4 - h * 5) <= 4:
        return 0
    if abs(w * 10 - h * 16) <= 10:
        return 2
    if abs(w * 9 - h * 16) <= 9:
        return 1
    return None


def aspect_ratio_label(size):
    mode = aspect_ratio_mode(size)
    return {0: "4:3", 1: "16:9", 2: "16:10"}.get(mode)


def _active_video_size():
    active = detect_local_steam_account()
    if not active or not active.isdecimal():
        return None
    account = int(active) - 76561197960265728
    if not 0 < account <= 0xFFFFFFFF:
        return None
    for root in _candidate_steam_roots():
        base = root / "userdata" / str(account) / "730/local/cfg"
        for filename in ("cs2_video.txt", "video.txt"):
            try:
                with (base / filename).open(encoding="utf-8-sig", errors="replace") as stream:
                    text = stream.read(65536)
            except OSError:
                continue
            values = dict(re.findall(r'^\s*"setting\.(defaultres(?:height)?)"\s*"(\d+)"', text.lower(), re.M))
            size = _size(values.get("defaultres"), values.get("defaultresheight"))
            if size:
                return size
    return None


def profile_playback_size(warmup):
    warmup = warmup or {}
    explicit = _size(warmup.get("resolution_width"), warmup.get("resolution_height"))
    if explicit:
        return explicit
    local = _active_video_size()
    aspect = warmup.get("aspect_ratio")
    if aspect == "4:3":
        return local if aspect_ratio_mode(local) == 0 else (1440, 1080)
    if aspect in ("16:9", "16:10"):
        h = 9 if aspect == "16:9" else 10
        if not local or abs(local[0] * h - local[1] * 16) > h:
            return (1920, 1080) if h == 9 else (1680, 1050)
        return local
    # Pass game dimensions through when the game ratio is narrower than 16:9
    # (4:3, 5:4, 16:10, etc.) so launch args and stretching stay aligned.
    return local if should_stretch_to_16_9(local) or aspect else None
