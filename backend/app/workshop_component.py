"""Install or remove only the standalone workshop and its bundled previews."""
import hashlib
import json
import os
import re
import shutil
import tempfile
import threading
import zipfile
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from .env_utils import get_data_dir
from .replay_atelier import require_local_request
from .runtime_session import runtime_session_dependency

router = APIRouter(prefix="/api/components/workshop")
WEB = Path(__file__).resolve().parents[2] / "web"
_lock = threading.Lock()


def _manifest():
    raw = (WEB / "workshop-component.json").read_bytes()
    files = json.loads(raw)
    if not files or not any(n.startswith("assets/") for n in files):
        raise ValueError("missing workshop entry")
    for name, digest in files.items():
        if not re.fullmatch(r"assets/CosmeticsWorkshopPage-[\w-]+\.js|workshop/preview-v1/[\w.-]+\.webp", name):
            raise ValueError("unexpected entry")
        if not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError("bad digest")
    return files, hashlib.sha256(raw).hexdigest()[:16]


def _checked(path, digest):
    if path.stat().st_size > 4_000_000 or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError("component integrity mismatch")


def component_status():
    files, _ = _manifest()
    return {"installed": all((WEB / name).is_file() for name in files if name.startswith("assets/"))}


def set_installed(install):
    files, key = _manifest()
    cache = get_data_dir() / "component-installers"
    cache.mkdir(parents=True, exist_ok=True)
    archive = cache / f"workshop-{key}.zip"
    paths = {name: WEB / name for name in files}
    for path in paths.values():
        if path.resolve() != WEB.resolve() / path.relative_to(WEB):
            raise ValueError("linked component path")
    if not install and not any(p.exists() for p in paths.values()):
        return component_status()
    if install and all(p.is_file() for p in paths.values()):
        return component_status()
    with tempfile.TemporaryDirectory(dir=WEB.parent, prefix="atelier-component-") as temp:
        work = Path(temp)
        if install:
            with zipfile.ZipFile(archive) as z:
                for name, path in paths.items():
                    if path.exists():
                        _checked(path, files[name])
                        continue
                    if z.getinfo(name).file_size > 4_000_000:
                        raise ValueError("unexpected component size")
                    staged = work / name
                    staged.parent.mkdir(parents=True, exist_ok=True)
                    staged.write_bytes(z.read(name))
                    _checked(staged, files[name])
            for name, path in paths.items():
                if (work / name).is_file():
                    path.parent.mkdir(parents=True, exist_ok=True)
                    (work / name).rename(path)
            archive.unlink(missing_ok=True)
        else:
            for name, path in paths.items():
                _checked(path, files[name])
            with tempfile.TemporaryDirectory(dir=cache) as staging:
                tmp = Path(staging) / "workshop.zip"
                with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
                    for name, path in paths.items():
                        z.write(path, name)
                with zipfile.ZipFile(tmp) as z:
                    if z.testzip():
                        raise ValueError("installer verification failed")
                tmp.replace(archive)
            moved = []
            try:
                for name, path in paths.items():
                    staged = work / name
                    staged.parent.mkdir(parents=True, exist_ok=True)
                    path.rename(staged)
                    moved.append((staged, path))
            except OSError:
                for staged, path in moved:
                    staged.rename(path)
                raise
    return component_status()


@router.get("")
def status(request: Request):
    require_local_request(request)
    with _lock:
        return component_status()


@router.post("/{action}", dependencies=[Depends(runtime_session_dependency)])
def manage(request: Request, action: str):
    require_local_request(request)
    if action not in ("install", "uninstall"):
        raise HTTPException(404)
    with _lock:
        try:
            return set_installed(action == "install")
        except (ValueError, KeyError, OSError, zipfile.BadZipFile) as exc:
            raise HTTPException(409, "请检查组件完整性和目录写入权限后重试。") from exc

