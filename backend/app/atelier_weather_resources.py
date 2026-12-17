"""Temporary Lightning HUD and Train snow surfaces for offline playback."""

from functools import lru_cache
from pathlib import Path

from . import chroma_skybox_child as vpk
from .demo_voice_hud import VOICE_SCRIPT_PATH, read_inline_vpk, write_inline_vpk
from .panorama_resource import bind_shared_hud_script, rewrite_panorama_data

_TRAIN_PREFIX = "materials/de_train/hr_train_s2/"
_SNOW_PREFIX = "materials/cbble/snow/"
_SURFACES = {
    "asphalt/hrts2_asphalt_01_3l_01": "snow_tire_tracks_1",
    "asphalt/hrts2_asphalt_01_cracked_wet": "snow_rough_1",
    "asphalt/hrts2_asphalt_01_destroyed_wet": "snow_rough_2",
    "asphalt/hrts2_asphalt_01_rubble_wet": "snow_rough_2",
    "hrts2_blend_asphalt01-asphalt01cracked": "snow_tire_tracks_1",
    "hrts2_blend_groundbrickherringbone-dirt01": "snow_footsteps_1",
    "hrts2_blend_groundbrickherringbone-painted": "snow_cover_1",
    "hrts2_blend_grounddirt01-grounddirt01b": "snow_rough_1",
    "hrts2_blend_grounddirt02-floorconcrete05b": "snow_mix_2",
    "hrts2_blend_grounddirt02-grounddirt01": "snow_windy_2",
    "hrts2_blend_rockballast01_grounddirt01": "snow_rough_2",
}


def train_snow_materials(csgo: Path) -> dict[str, bytes]:
    package = csgo / "pak01_dir.vpk"
    train = csgo / "maps" / "de_train.vpk"
    package_stat = package.stat()
    train_stat = train.stat()
    return dict(_train_snow_materials(
        package, package_stat.st_mtime_ns, package_stat.st_size,
        train, train_stat.st_mtime_ns, train_stat.st_size,
    ))


@lru_cache(maxsize=4)
def _train_snow_materials(package, package_mtime, package_size, train, train_mtime, train_size):
    _header, _, map_entries = vpk._open_package(train)
    # Check the actual terrain meshes, rather than requiring a fixed game build.
    header, _, installed = vpk._open_package(package)
    replacements = {}
    materials = {}
    for surface, snowfall in _SURFACES.items():
        mesh = f"maps/de_train/worldnodes/n0_lr0_agg_merge_{Path(surface).name}_0.vmdl_c"
        target = f"{_TRAIN_PREFIX}{surface}.vmat_c"
        if mesh not in map_entries or target not in installed:
            raise ValueError(f"当前 Train 的地面资源版本暂不支持覆雪（{Path(surface).name}）。")
        source = f"{_SNOW_PREFIX}{snowfall}.vmat_c"
        if source not in installed:
            raise ValueError("本机 CS2 缺少覆雪材质。")
        if source not in materials:
            materials[source] = vpk.read_installed_entry(package, header, installed[source])
        replacements[target] = materials[source]
    return tuple(replacements.items())


def add_train_snow_surfaces(package: bytes, csgo: Path) -> bytes:
    entries = read_inline_vpk(package)
    for name, material in train_snow_materials(csgo).items():
        if name in entries and entries[name] != material:
            raise ValueError(f"地面材质与其他录制效果冲突（{Path(name).name}）。")
        entries[name] = material
    return write_inline_vpk(entries)


def add_lightning(package: bytes, script: Path) -> bytes:
    entries = read_inline_vpk(package)
    source = script.read_bytes().replace(b"\r\n", b"\n")
    entries[VOICE_SCRIPT_PATH] = rewrite_panorama_data(
        entries[VOICE_SCRIPT_PATH],
        lambda data: bind_shared_hud_script(
            data, b"/*__ATELIER_LIGHTNING_BEGIN__*/", b"/*__ATELIER_LIGHTNING_END__*/", source,
        ),
    )
    return write_inline_vpk(entries)
