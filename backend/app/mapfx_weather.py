"""Read verified bundled or Workshop MapFX resources without installing or modifying them."""

from __future__ import annotations

import hashlib
import json
import logging
import zlib
from dataclasses import dataclass
from pathlib import Path

from . import chroma_skybox_child as vpk
from .chroma_main_map import ChromaMainMapError, _hash_range_with_crc, resolve_main_map_source
from .demo_voice_hud import read_inline_vpk, write_inline_vpk
from .weather_effects import RAIN_WEATHER_EFFECT_ID, SLEET_WEATHER_EFFECT_ID, SNOW_WEATHER_EFFECT_ID
from .weather_particle_vpk import RAIN_PARTICLE_MAP_PATHS

logger = logging.getLogger(__name__)
ITEM = "3856473030"
PACK = "map_visual_effects.vpk"
# LiTA8341/CS2-MapFX v0.2.1, archive.py. Identities refer to the inner VPK.
PINS = {
    338969374: ("2026.12.25-mapfx.4", "cca8d90420f94e8b5c2544c143cbafc5e39ad822d4605fe373baf178127d9d46"),
    329793498: ("2026.12.17-mapfx.3", "b96d24a8af7c59f1ecc59d5190fceb43629e1362c537618263086aa54403232d"),
}
FLAKE = "materials/insight_weather/snowflake.vtex_c"
SNOW = "layers/snow.vpcf_c"
OFF = "scene_v2/off.vpcf_c"


class WorkshopPack:
    """Stream only the inner VPK range, including Steam's numbered volume layout."""

    def __init__(self, path: Path):
        offset, size, crc = 0, path.stat().st_size, None
        if size not in PINS:
            with path.open("rb") as stream:
                if vpk._read_header(stream, file_size=size).tree_size > 32 << 20:
                    raise ValueError("MapFX Workshop directory too large")
            header, _, entries = vpk._open_package(path)
            row = entries.get("materials/" + PACK) or entries.get(PACK)
            if not row or row.preload_size or row.length not in PINS:
                raise ValueError("unrecognized MapFX Workshop package")
            offset, size, crc = row.offset, row.length, row.crc32
            if row.archive_index == vpk._INLINE_ARCHIVE_INDEX:
                offset += header.data_start
            elif path.name.endswith("_dir.vpk"):
                path = path.with_name(f"{path.name[:-8]}_{row.archive_index:03d}.vpk")
            else:
                raise ValueError("missing MapFX directory volume")
        self.version, expected = PINS[size]
        self.path = path
        with path.open("rb") as stream:
            digest, actual = _hash_range_with_crc(stream, offset=offset, length=size)
            if digest != expected or (crc is not None and actual != crc):
                raise ValueError("MapFX package hash mismatch")
            stream.seek(offset)
            self.header = vpk._read_header(stream, file_size=size)
            self.entries = vpk._parse_tree(stream.read(self.header.tree_size))
            self.start = offset + self.header.data_start
        self.files = json.loads(self._read("mapfx/index.json"))["files"]

    def _read(self, key: str) -> bytes:
        entry = self.entries[key]
        if (entry.archive_index != vpk._INLINE_ARCHIVE_INDEX
                or entry.offset + entry.length > self.header.data_size):
            raise ValueError(f"invalid MapFX offset: {key}")
        with self.path.open("rb") as stream:
            stream.seek(self.start + entry.offset)
            data = entry.preload + stream.read(entry.length)
        if len(data) != entry.preload_size + entry.length or zlib.crc32(data) != entry.crc32:
            raise ValueError(f"invalid MapFX entry: {key}")
        return data

    def read(self, key: str) -> bytes:
        name = "weather_effects/" + key
        meta = self.files[name]
        data = self._read("mapfx/" + name)
        if len(data) != meta["bytes"] or hashlib.sha256(data).hexdigest() != meta["sha256"]:
            raise ValueError(f"MapFX payload mismatch: {name}")
        return data


def snow_manifest(catalog: dict, name: str) -> dict:
    # MapFX scene fx2.day.dry.010. Preserve the map's light and ground.
    # .3 uses its base entity. Never silently substitute it for a broken .4 variant.
    branch = catalog.get("frost_variants", catalog)
    if branch is not catalog and branch.get("schema_version") != 1:
        raise ValueError("unsupported frost schema")
    output = branch["outputs"]["day-dry-6"]
    entity = branch["entities"]["day-6"]
    if output["status"] != "validated" or entity["status"] != "validated":
        raise ValueError("unvalidated frost scene")
    return {"schema_version": 2, "maps": {name: {
        "status": output["status"],
        "main_source": {**catalog["source"], **output},
        "loose_outer_replacements": [entity, *catalog["ground"]["day-dry"]],
    }}}


@dataclass
class WeatherAssets:
    manifest: dict
    root: Path | None
    version: str
    layers: dict[str, bytes]

    def compose_layers(self, package: bytes | None) -> bytes:
        entries = read_inline_vpk(package) if package is not None else {}
        for target, data in self.layers.items():
            if target in entries and entries[target] != data:
                raise ValueError(f"MapFX particle conflict: {target}")
            entries[target] = data
        return write_inline_vpk(entries)


def _workshop_assets(pack: WorkshopPack, csgo: Path, name: str, weather: str,
                     staging: Path | None) -> WeatherAssets:
    layers = {}
    if weather == SNOW_WEATHER_EFFECT_ID:
        catalog = json.loads(pack.read(f"scene_v2/{name}.json"))
        if pack.version.endswith(".4") and "frost_variants" not in catalog:
            raise ValueError("MapFX frost variants missing")
        manifest = snow_manifest(catalog, name)
        prefix = ""
        off = pack.read(OFF)
        snow = pack.read(SNOW)
        layers = {
            FLAKE: pack.read("layers/snowflake.vtex_c"),
            "particles/insight_weather/flakes_core.vpcf_c": snow,
            "particles/insight_weather/flakes_edge.vpcf_c": snow,
            "particles/mirage_storm/lightning.vpcf_c": off,
        }
    else:
        # The upstream sleet preset retains the rain entity (droplets, no frost).
        manifest = json.loads(pack.read("rain/manifest.json"))
        prefix = "rain/"
        if weather == SLEET_WEATHER_EFFECT_ID:
            layers = {
                RAIN_PARTICLE_MAP_PATHS[name]: pack.read("layers/sleet.vpcf_c"),
                FLAKE: pack.read("layers/snowflake.vtex_c"),
                "particles/insight_weather/snow.vpcf_c": pack.read(SNOW),
            }
    _, profile = resolve_main_map_source(csgo_dir=csgo, manifest=manifest, map_name=name)
    root = staging / "mapfx" if staging else None
    if root is not None:
        # Only paths already checked by the main-map parser may reach the staging area.
        for row in profile.replacements:
            file = root / row.payload_relative_path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(pack.read(prefix + row.payload_relative_path))
    return WeatherAssets(manifest, root, pack.version, layers)


def resolve_weather_assets(csgo: Path, pov: Path, name: str, weather: str,
                           staging: Path | None = None) -> WeatherAssets | None:
    """Shared by playback, OBS and HLAE. Never downgrade sleet to plain rain."""
    if name not in RAIN_PARTICLE_MAP_PATHS or weather not in {
        RAIN_WEATHER_EFFECT_ID, SLEET_WEATHER_EFFECT_ID, SNOW_WEATHER_EFFECT_ID,
    }:
        return None
    # Built-in rain has identical outputs for the maps it already supports.
    if weather == RAIN_WEATHER_EFFECT_ID:
        root = pov / "weather_effects" / "rain"
        try:
            manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
            resolve_main_map_source(csgo_dir=csgo, manifest=manifest, map_name=name)
            return WeatherAssets(manifest, root, "builtin", {})
        except (OSError, ValueError, ChromaMainMapError) as exc:
            logger.info("Checking MapFX rain for %s: %s", name, exc)

    workshop = next((p for p in csgo.parents if p.name.lower() == "steamapps"), None)
    # Prefer the frost-capable pack over an older Workshop subscription.
    candidates = [pov / "weather_effects" / PACK]
    if workshop:
        item = workshop / "workshop" / "content" / "730" / ITEM
        candidates.extend((item / f"{ITEM}_dir.vpk", item / PACK, item / "materials" / PACK))
    for path in candidates:
        if not path.is_file():
            continue
        try:
            return _workshop_assets(WorkshopPack(path), csgo, name, weather, staging)
        except (OSError, ValueError, KeyError, ChromaMainMapError, vpk.ChromaSkyboxChildError) as exc:
            logger.warning("Skipping %s for %s (%s): %s", path, name, weather, exc)
    return None
