"""Game-weather selection for local demos using the public playback service."""

from __future__ import annotations

import json
from pathlib import Path

from demoparser2 import DemoParser

from .atelier_weather_resources import train_snow_materials
from .chroma_main_map import MainMapVersionMismatch, resolve_main_map_source
from .chroma_skybox_child import ChromaSkyboxChildError
from .demo_playback_service import DemoPlaybackPovOptions
from .skybox_vpk import normalize_skybox_map_name
from .weather_particle_vpk import TRAIN_SNOW_PROBE_MAP, build_train_snow_particle_override_vpk


PRESETS = {
    "rain": ("rain", "default"),
    "night_rain": ("rain", "cartoon2"),
    "train_snow": ("snow", "default"),
}


def weather_profile(demo: Path, cs2: Path, assets_root: Path, preset: str):
    if preset not in PRESETS:
        raise ValueError("请选择一个游戏天气预设。")
    try:
        metadata = DemoParser(str(demo)).parse_header()
    except Exception as exc:
        raise ValueError("无法读取这个 Demo 的地图。请先确认它能在 CS2 中播放。") from exc
    map_name = normalize_skybox_map_name(metadata.get("map_name"))
    if not map_name:
        raise ValueError("Demo 没有可识别的地图名称。")
    csgo = cs2.parents[2] / "csgo"
    weather, skybox = PRESETS[preset]
    lightning = preset == "night_rain"
    covered_surfaces = 0
    if weather == "snow":
        if map_name != TRAIN_SNOW_PROBE_MAP:
            raise ValueError(f"{map_name} 暂无已验证的游戏内雪粒子。请选择 Train 的 Demo。")
        if not (csgo / "maps" / "de_train.vpk").is_file():
            raise ValueError("本机 CS2 缺少 Train 地图资源。")
        build_train_snow_particle_override_vpk(csgo_dir=csgo, map_name=map_name)
        try:
            covered_surfaces = len(train_snow_materials(csgo))
        except ChromaSkyboxChildError as exc:
            raise ValueError("无法检查本机 Train 覆雪资源。") from exc
    else:
        manifest_path = assets_root / "weather_effects" / "rain" / "manifest.json"
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        entry = data["maps"].get(map_name)
        if not entry or entry.get("status") != "validated":
            raise ValueError(f"{map_name} 暂无可用的雨天资源。")
        try:
            resolve_main_map_source(csgo_dir=csgo, manifest=data, map_name=map_name)
        except MainMapVersionMismatch as exc:
            raise ValueError(f"{map_name} 的本机地图与已验证的雨天资源版本不匹配（地图可能已更新）。") from exc
    return (
        {"map": map_name, "preset": preset, "weather": weather, "skybox": skybox,
         "lightning": lightning, "covered_surfaces": covered_surfaces},
        DemoPlaybackPovOptions(enabled=True, skybox_id=skybox, weather_effect_id=weather,
                               input_hud_enabled=False, atelier_lightning=lightning,
                               atelier_snow_surfaces=bool(covered_surfaces)),
    )
