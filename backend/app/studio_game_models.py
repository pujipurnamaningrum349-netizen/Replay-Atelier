"""Read a small selection of installed game models through the open VRF CLI."""

from __future__ import annotations

from functools import lru_cache
import hashlib
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


MODELS = {
    "chicken": ("小鸡", "models/chicken/chicken.vmdl_c"),
    "ak47": ("AK-47", "weapons/models/ak47/weapon_rif_ak47.vmdl_c"),
    "aug": ("AUG", "weapons/models/aug/weapon_rif_aug.vmdl_c"),
    "awp": ("AWP", "weapons/models/awp/weapon_snip_awp.vmdl_c"),
    "deagle": ("沙漠之鹰", "weapons/models/deagle/weapon_pist_deagle.vmdl_c"),
    "glock": ("格洛克 18", "weapons/models/glock/weapon_pist_glock.vmdl_c"),
    "m4a1": ("M4A4", "weapons/models/m4a1/weapon_rif_m4a1.vmdl_c"),
    "m4a1s": ("M4A1-S", "weapons/models/m4a1_silencer/weapon_rif_m4a1_silencer.vmdl_c"),
    "usp": ("USP-S", "weapons/models/usp_silencer/weapon_pist_usp_silencer.vmdl_c"),
}


def run_cli(cli: Path, *arguments: str) -> str:
    process = subprocess.run(
        [str(cli), *arguments], capture_output=True, text=True, encoding="utf-8",
        errors="replace", timeout=40, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if process.returncode:
        raise ValueError("Source 2 Viewer 读取本机模型失败。")
    return process.stdout


@lru_cache(maxsize=4)
def model_listing(cli: Path, package: Path, version: int) -> frozenset[str]:
    result = run_cli(cli, "-i", str(package), "-l", "-e", "vmdl_c", "-f",
                     "weapons/models/,models/chicken/")
    return frozenset(line.split()[0].lower() for line in result.splitlines() if line.split())


def available_game_models(cli: Path, package: Path) -> list[dict[str, str]]:
    current = model_listing(cli, package, package.stat().st_mtime_ns)
    return [{"id": key, "name": title} for key, (title, path) in MODELS.items() if path in current]


def model_output(cli: Path, package: Path, output: Path, key: str) -> Path:
    if key not in MODELS:
        raise ValueError("请选择一个本机模型。")
    info = package.stat()
    _, model = MODELS[key]
    if model not in model_listing(cli, package, info.st_mtime_ns):
        raise ValueError("本机游戏资源没有这个模型。")
    source_id = hashlib.sha256(f"{package}:{info.st_mtime_ns}:{info.st_size}".encode()).hexdigest()[:12]
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"{key}-{source_id}.glb"
    if target.is_file():
        return target
    with TemporaryDirectory(prefix="atelier-vrf-", dir=output) as directory:
        folder = Path(directory)
        candidate = folder / "model.glb"
        run_cli(cli, "-i", str(package), "-f", model, "-o", str(candidate),
                "--gltf_export_format", "glb", "--gltf_export_materials", "--gltf_textures_adapt")
        if not candidate.is_file():
            raise ValueError("Source 2 Viewer 未生成预览模型。")
        with candidate.open("rb") as handle:
            if handle.read(4) != b"glTF" or candidate.stat().st_size > 100 * 1024 ** 2:
                raise ValueError("导出的 GLB 格式无效或体积过大。")
        try:
            candidate.replace(target)
        except PermissionError:
            if not target.is_file():
                raise
    return target
