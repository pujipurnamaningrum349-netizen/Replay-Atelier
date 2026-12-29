"""GitHub Release 对比与更新信息（本地版本 + releases/latest，支持第三方镜像中转）。"""

from __future__ import annotations

import hashlib
import json
import os
import queue
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import tempfile
import threading
from typing import Any, Literal, Optional, Tuple
from urllib.parse import quote, urlparse

from packaging.version import InvalidVersion, Version

_DEFAULT_GITHUB_OWNER_REPO = "pujipurnamaningrum349-netizen/Replay-Atelier"
_RE_REPO_SLUG = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_RE_ATELIER_SUFFIX = re.compile(r"-atelier\.(\d+)$", re.IGNORECASE)
_USER_AGENT = "Replay-Atelier-UpdateCheck/1.0"
_RE_RELEASE_TAG_PATH = re.compile(r"/releases/tag/([^/?#]+)\s*$", re.IGNORECASE)
_RE_GITHUB_URL = re.compile(r"https://github\.com/[^\s\"']+", re.IGNORECASE)

# 社区镜像前缀（{prefix}/{完整 GitHub URL}）；可用 CS2_INSIGHT_UPDATE_MIRROR_PRESETS 覆盖
_BUILTIN_MIRROR_PREFIXES = (
    "https://gh-proxy.com",
    "https://ghproxy.net",
)
# Additional transports for the verified installer, never for release metadata.
_EXTRA_DOWNLOAD_MIRRORS = (
    "https://github.chenc.dev",
    "https://gh.monlor.com",
    "https://fastgit.cc",
)


def _env_float(key: str, default: float) -> float:
    raw = (os.environ.get(key) or "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


# 镜像 API 常被 403/挂起；镜像仅走 releases/latest 跳转。auto 模式与直连并发，谁先成功用谁。
_MIRROR_REDIRECT_TIMEOUT_SEC = _env_float("CS2_INSIGHT_UPDATE_MIRROR_TIMEOUT_SEC", 3.5)
_DIRECT_FETCH_TIMEOUT_SEC = _env_float("CS2_INSIGHT_UPDATE_FETCH_TIMEOUT_SEC", 5.0)
_UPDATE_RACE_TIMEOUT_SEC = _env_float("CS2_INSIGHT_UPDATE_RACE_TIMEOUT_SEC", 8.0)

_RELEASE_FILE = Path(__file__).resolve().parent / "release_version.txt"
_REPO_ROOT = Path(__file__).resolve().parents[2]
_TOKEN_FILE_DEFAULT = _REPO_ROOT / ".cs2-insight-github-token"

LocalSource = Literal["file", "registry", "unknown"]

_cache: dict[str, Any] | None = None
_cache_expiry: float = 0.0
_TTL_SEC = 90.0
_ERROR_TTL_SEC = 600.0
_api_retry_at = 0.0


def normalize_release_tag(tag_name: str) -> str:
    t = (tag_name or "").strip()
    if t.lower().startswith("v"):
        return t[1:].strip()
    return t


def mirror_wrap_url(mirror_prefix: str, original_url: str) -> str:
    """将 GitHub URL 包一层镜像前缀，供下载/页面访问。"""
    prefix = (mirror_prefix or "").strip().rstrip("/")
    original = (original_url or "").strip()
    if not prefix or not original:
        return original
    if original.startswith(prefix + "/"):
        return original
    return f"{prefix}/{original}"


def unwrap_github_url(url: str) -> str:
    """从镜像包装 URL 中提取 github.com 链接（用于解析 tag、统一下载地址）。"""
    text = (url or "").strip()
    if not text:
        return text
    m = _RE_GITHUB_URL.search(text)
    if m:
        return m.group(0).rstrip("/")
    return text


def resolve_update_repo() -> str:
    """Resolve owner/repo for GitHub Releases update checks."""
    env = (os.environ.get("CS2_INSIGHT_UPDATE_REPO") or "").strip().strip("/")
    if env and _RE_REPO_SLUG.fullmatch(env):
        return env
    try:
        from .env_utils import load_config

        cfg_repo = (getattr(load_config(), "update_github_repo", "") or "").strip().strip("/")
        if cfg_repo and _RE_REPO_SLUG.fullmatch(cfg_repo):
            return cfg_repo
    except Exception:
        pass
    return _DEFAULT_GITHUB_OWNER_REPO


def _github_latest_api() -> str:
    return f"https://api.github.com/repos/{resolve_update_repo()}/releases/latest"


def _github_release_latest_page() -> str:
    return f"https://github.com/{resolve_update_repo()}/releases/latest"


def pick_download_urls(assets: list[dict[str, Any]], version_without_v: str) -> tuple[Optional[str], Optional[str]]:
    setup_url: Optional[str] = None
    zip_url: Optional[str] = None
    setup_names = {
        f"Replay-Atelier-Setup-{version_without_v}.exe",
        f"Replay.Atelier.Setup.{version_without_v}.exe",
        f"Replay-Atelier-{version_without_v}-Setup.exe",
        f"CS2.Insight.Agent.Setup.{version_without_v}.exe",
    }
    want_zips = {
        f"Replay-Atelier-{version_without_v}-windows-amd64.zip",
        f"CS2InsightAgent-{version_without_v}-windows-amd64.zip",
    }
    for a in assets:
        name = str(a.get("name") or "")
        url = a.get("browser_download_url")
        if not url:
            continue
        low = name.lower()
        if name in setup_names or (setup_url is None and low.endswith(".exe") and ("setup" in low or "replay-atelier" in low)):
            setup_url = str(url)
        elif name in want_zips or (zip_url is None and low.endswith(".zip") and "windows" in low):
            zip_url = str(url)
    return setup_url, zip_url


def parse_semver_loose(text: str) -> Optional[Version]:
    raw = (text or "").strip()
    if not raw or raw == "unknown":
        return None
    normalized = _RE_ATELIER_SUFFIX.sub(r".\1", raw)
    try:
        return Version(normalized)
    except InvalidVersion:
        return None


def _read_release_file() -> Optional[str]:
    try:
        if not _RELEASE_FILE.is_file():
            return None
        line = _RELEASE_FILE.read_text(encoding="utf-8", errors="replace").strip().splitlines()[0].strip()
        return line or None
    except OSError:
        return None


def _read_windows_uninstall_display_version() -> Optional[str]:
    if sys.platform != "win32":
        return None
    import winreg

    uninstall_roots = (
        (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    )
    want_names = ("Replay Atelier", "回放工坊", "CS2 Insight Agent")
    for hive, sub in uninstall_roots:
        try:
            key = winreg.OpenKey(hive, sub)
        except OSError:
            continue
        try:
            i = 0
            while True:
                try:
                    sub_name = winreg.EnumKey(key, i)
                except OSError:
                    break
                i += 1
                sk = None
                try:
                    sk = winreg.OpenKey(key, sub_name)
                    try:
                        disp, _ = winreg.QueryValueEx(sk, "DisplayName")
                    except OSError:
                        continue
                    if str(disp).strip() not in want_names:
                        continue
                    ver, _ = winreg.QueryValueEx(sk, "DisplayVersion")
                    return str(ver).strip() or None
                except OSError:
                    continue
                finally:
                    if sk is not None:
                        try:
                            winreg.CloseKey(sk)
                        except OSError:
                            pass
        finally:
            try:
                winreg.CloseKey(key)
            except OSError:
                pass
    return None


def resolve_local_version_info() -> Tuple[str, LocalSource]:
    ft = _read_release_file()
    if ft:
        return ft, "file"
    reg = _read_windows_uninstall_display_version()
    if reg:
        return reg, "registry"
    return "unknown", "unknown"


def _read_github_token_file(path: Path) -> str | None:
    try:
        if not path.is_file():
            return None
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            return s
    except OSError:
        return None
    return None


def _github_api_token() -> str | None:
    """Optional PAT to raise REST rate limits (anonymous ~60/hr → authenticated ~5000/hr)."""
    for key in ("CS2_INSIGHT_GITHUB_TOKEN", "GITHUB_TOKEN"):
        raw = (os.environ.get(key) or "").strip()
        if raw:
            return raw
    file_env = (os.environ.get("CS2_INSIGHT_GITHUB_TOKEN_FILE") or "").strip()
    if file_env:
        t = _read_github_token_file(Path(file_env).expanduser())
        if t:
            return t
    return _read_github_token_file(_TOKEN_FILE_DEFAULT)


def _update_mirror_setting() -> str:
    env = (os.environ.get("CS2_INSIGHT_UPDATE_MIRROR") or os.environ.get("CS2_INSIGHT_GITHUB_MIRROR") or "").strip()
    if env:
        return env
    try:
        from .env_utils import load_config

        return (load_config().update_github_mirror or "auto").strip()
    except Exception:
        return "auto"


def _sanitize_mirror_prefix(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    text = raw.strip().rstrip("/")
    if not text or any(ch.isspace() for ch in text):
        return None
    parsed = urlparse(text)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        return None
    if parsed.query or parsed.fragment:
        return None
    host = parsed.hostname.lower()
    if host == "localhost" or host.endswith(".local"):
        return None
    # 排除纯 IPv4/IPv6 字面量，仅接受标准域名，降低内网/SSRF 风险
    if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", host) or ":" in host:
        return None
    if "." not in host:
        return None
    if parsed.port is not None and parsed.port != 443:
        return None
    if ".." in (parsed.path or ""):
        return None
    return text


_remote_mirrors_lock = threading.Lock()
_mirror_refresh: threading.Thread | None = None
_remote_mirrors_cache: tuple[str, ...] | None = None
_extra_download_mirrors = _EXTRA_DOWNLOAD_MIRRORS
_remote_mirrors_expiry: float = 0.0
_REMOTE_MIRRORS_TTL_SEC = 1800.0
_REMOTE_MIRRORS_ERR_TTL_SEC = 300.0
_REMOTE_MIRRORS_TIMEOUT_SEC = 3.0


def _fetch_remote_mirror_presets() -> tuple[str, ...] | None:
    """从仓库 update-mirrors.json 轻量拉取最新镜像列表（带缓存与严格校验）。"""
    global _remote_mirrors_cache, _remote_mirrors_expiry, _extra_download_mirrors
    now = time.monotonic()
    with _remote_mirrors_lock:
        if now < _remote_mirrors_expiry:
            return _remote_mirrors_cache

    repo_slug = resolve_update_repo()
    raw_url = f"https://raw.githubusercontent.com/{repo_slug}/main/update-mirrors.json"
    probe_urls = [raw_url, *(mirror_wrap_url(p, raw_url) for p in _BUILTIN_MIRROR_PREFIXES)]
    loaded: tuple[str, ...] | None = None
    extras = _EXTRA_DOWNLOAD_MIRRORS
    for url in probe_urls:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": _USER_AGENT})
            with urllib.request.urlopen(req, timeout=_REMOTE_MIRRORS_TIMEOUT_SEC) as resp:
                body = resp.read(16 * 1024).decode("utf-8", errors="strict")
            data = json.loads(body)
            items = data.get("mirrors") if isinstance(data, dict) else data
            if not isinstance(items, list):
                continue
            cleaned: list[str] = []
            for item in items:
                safe = _sanitize_mirror_prefix(item)
                if safe and safe not in cleaned:
                    cleaned.append(safe)
                if len(cleaned) >= 6:
                    break
            if cleaned:
                loaded = tuple(cleaned)
                if url == raw_url and isinstance(data, dict) and isinstance(data.get("download_mirrors"), list):
                    extras = tuple(filter(None, map(_sanitize_mirror_prefix, data["download_mirrors"])))[:6]
                break
        except (urllib.error.URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError, UnicodeDecodeError):
            continue

    with _remote_mirrors_lock:
        _remote_mirrors_cache = loaded
        _extra_download_mirrors = extras
        _remote_mirrors_expiry = time.monotonic() + (_REMOTE_MIRRORS_TTL_SEC if loaded else _REMOTE_MIRRORS_ERR_TTL_SEC)
    return loaded


def _builtin_mirror_prefixes() -> tuple[str, ...]:
    global _mirror_refresh
    raw = (os.environ.get("CS2_INSIGHT_UPDATE_MIRROR_PRESETS") or "").strip()
    if raw:
        parts = [p.strip().rstrip("/") for p in raw.split(",") if p.strip()]
        if parts:
            return tuple(parts)
    # Refresh once in the background. A slow raw.githubusercontent.com must
    # not delay the release check, and offline starts use the bundled list.
    with _remote_mirrors_lock:
        if time.monotonic() >= _remote_mirrors_expiry and not (_mirror_refresh and _mirror_refresh.is_alive()):
            _mirror_refresh = threading.Thread(target=_fetch_remote_mirror_presets,
                                               name="update-mirrors", daemon=True)
            _mirror_refresh.start()
        return _remote_mirrors_cache or _BUILTIN_MIRROR_PREFIXES


def _resolve_mirror_plan() -> tuple[Literal["off", "auto", "on", "custom"], tuple[str, ...]]:
    raw = _update_mirror_setting()
    low = raw.lower()
    if low in ("off", "false", "0", "none", "disable", "disabled"):
        return "off", ()
    if low in ("on", "true", "1", "cn", "china", "mirror", "mirrors", "only"):
        return "on", _builtin_mirror_prefixes()
    if low in ("auto", "default", ""):
        return "auto", _builtin_mirror_prefixes()
    if low.startswith("http://") or low.startswith("https://"):
        return "custom", (raw.rstrip("/"),)
    return "auto", _builtin_mirror_prefixes()


def _format_fetch_error(exc: BaseException) -> str:
    msg = str(exc).strip()
    low = msg.lower()
    if "403" in msg and "rate limit" in low:
        return (
            "GitHub 接口访问过于频繁（未认证每小时约 60 次），请稍后再试，"
            "或在设置中将「更新镜像」设为自动/仅镜像后重试。"
        )
    if "429" in msg or "too many requests" in low:
        return "GitHub 请求过于频繁，请稍后再试，或启用更新镜像。"
    if isinstance(exc, (urllib.error.URLError, TimeoutError, OSError)):
        return (
            "无法连接 GitHub 检查更新（网络超时或被阻断）。"
            "可在设置 → 更新检查 中启用「自动镜像」或填写自定义镜像前缀。"
        )
    return msg or "无法获取最新版本信息"


def _should_try_redirect_fallback(exc: BaseException) -> bool:
    if isinstance(exc, urllib.error.HTTPError) and exc.code in (403, 429):
        return True
    low = str(exc).lower()
    return "rate limit" in low or "too many requests" in low


def _is_retryable_network_error(exc: BaseException) -> bool:
    if isinstance(exc, (urllib.error.URLError, TimeoutError, OSError)):
        return True
    if isinstance(exc, urllib.error.HTTPError) and exc.code >= 500:
        return True
    return False


def _parse_release_tag_from_url(url: str) -> str:
    canonical = unwrap_github_url(url)
    path = urlparse(canonical).path
    m = _RE_RELEASE_TAG_PATH.search(path)
    if not m:
        raise ValueError(f"无法从 URL 解析版本标签: {url}")
    return m.group(1).strip()


def _guess_download_urls(tag_raw: str, tag_norm: str) -> tuple[str, None]:
    enc_tag = quote(tag_raw, safe="")
    base = f"https://github.com/{resolve_update_repo()}/releases/download/{enc_tag}"
    return (
        f"{base}/Replay-Atelier-Setup-{tag_norm}.exe",
        None,
    )


def _fetch_latest_release_dict(mirror_prefix: str | None = None, *, timeout_sec: float = 4.0) -> dict[str, Any]:
    global _api_retry_at
    if not mirror_prefix and time.monotonic() < _api_retry_at:
        raise urllib.error.URLError("GitHub API rate limit")
    latest_api = _github_latest_api()
    api_url = mirror_wrap_url(mirror_prefix, latest_api) if mirror_prefix else latest_api
    headers: dict[str, str] = {
        "Accept": "application/vnd.github+json",
        "User-Agent": _USER_AGENT,
        "X-GitHub-Api-Version": "2022-11-28",
    }
    token = _github_api_token()
    if token and not mirror_prefix:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(api_url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if not mirror_prefix and exc.code in (403, 429):
            headers = exc.headers or {}
            retry = headers.get("Retry-After", "")
            reset = headers.get("X-RateLimit-Reset", "")
            delay = int(retry) if retry.isdigit() else 60
            if headers.get("X-RateLimit-Remaining") == "0" and reset.isdigit():
                delay = max(delay, int(reset) - time.time() + 1)
            _api_retry_at = time.monotonic() + min(max(delay, 1), 7200)
        raise


def _fetch_latest_release_dict_via_redirect(mirror_prefix: str | None = None, *, timeout_sec: float = 4.0) -> dict[str, Any]:
    latest_page = _github_release_latest_page()
    page_url = mirror_wrap_url(mirror_prefix, latest_page) if mirror_prefix else latest_page
    req = urllib.request.Request(page_url, headers={"User-Agent": _USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        final_url = str(resp.url)
    tag_raw = _parse_release_tag_from_url(final_url)
    tag_norm = normalize_release_tag(tag_raw)
    setup_u, _ = _guess_download_urls(tag_raw, tag_norm)
    release_page = unwrap_github_url(final_url)
    return {
        "tag_name": tag_raw,
        "html_url": release_page,
        "body": "",
        "assets": [
            {"name": f"Replay-Atelier-Setup-{tag_norm}.exe", "browser_download_url": setup_u},
        ],
    }


def _fetch_with_api_then_redirect(
    mirror_prefix: str | None,
    *,
    timeout_sec: float = _DIRECT_FETCH_TIMEOUT_SEC,
) -> dict[str, Any]:
    try:
        return _fetch_latest_release_dict(mirror_prefix, timeout_sec=timeout_sec)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError) as e:
        if _should_try_redirect_fallback(e) or _is_retryable_network_error(e):
            return _fetch_latest_release_dict_via_redirect(mirror_prefix, timeout_sec=timeout_sec)
        raise


def _fetch_mirror_release(mirror_prefix: str) -> dict[str, Any]:
    """镜像站：仅 /releases/latest 跳转（避免镜像 API 403 与长时间挂起）。"""
    return _fetch_latest_release_dict_via_redirect(
        mirror_prefix,
        timeout_sec=_MIRROR_REDIRECT_TIMEOUT_SEC,
    )


def _fetch_direct_release() -> dict[str, Any]:
    return _fetch_with_api_then_redirect(None, timeout_sec=_DIRECT_FETCH_TIMEOUT_SEC)


def _race_release_fetch(candidates: list[str | None]) -> tuple[dict[str, Any], str | None]:
    """并发探测；candidates 中 None 表示直连 GitHub，str 为镜像前缀。"""
    if not candidates:
        raise ValueError("无可用更新检查通道")

    last_err: BaseException | None = None
    max_workers = min(8, len(candidates))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = {}
        for item in candidates:
            if item is None:
                futures[pool.submit(_fetch_direct_release)] = None
            else:
                prefix = item
                futures[pool.submit(_fetch_mirror_release, prefix)] = prefix

        try:
            for fut in as_completed(futures, timeout=_UPDATE_RACE_TIMEOUT_SEC):
                mirror_prefix = futures[fut]
                try:
                    return fut.result(), mirror_prefix
                except (urllib.error.URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError) as e:
                    last_err = e
        except TimeoutError:
            last_err = last_err or TimeoutError("检查更新超时")

    if last_err is not None:
        raise last_err
    raise ValueError("无法获取最新版本信息")


def _fetch_latest_release_data() -> tuple[dict[str, Any], str | None]:
    """按配置尝试镜像与直连，返回 (release_json, 使用的镜像前缀或 None)。"""
    mode, mirrors = _resolve_mirror_plan()

    if mode == "off":
        return _fetch_direct_release(), None

    if mode == "on":
        if not mirrors:
            raise ValueError("未配置可用镜像前缀")
        return _race_release_fetch(list(mirrors))

    if mode == "custom" and mirrors:
        return _race_release_fetch([mirrors[0], None])

    if mode == "auto":
        try:
            return _fetch_direct_release(), None
        except (OSError, ValueError):
            return _race_release_fetch(list(mirrors))

    return _fetch_direct_release(), None


def _apply_mirror_to_payload(base: dict[str, Any], mirror_prefix: str | None) -> None:
    if not mirror_prefix:
        return
    if base.get("release_url"):
        base["release_url"] = mirror_wrap_url(mirror_prefix, unwrap_github_url(str(base["release_url"])))
    downloads = base.get("downloads") or {}
    for key in ("setup_url", "zip_url"):
        raw = downloads.get(key)
        if raw:
            downloads[key] = mirror_wrap_url(mirror_prefix, unwrap_github_url(str(raw)))
    base["downloads"] = downloads


def _apply_version_compare(
    base: dict[str, Any],
    *,
    current_version: str,
    current_source: str,
    tag: str,
) -> None:
    remote_v = parse_semver_loose(tag) if tag else None
    local_v = parse_semver_loose(current_version) if current_source != "unknown" else None
    cur = (current_version or "").strip()

    if local_v is not None and remote_v is not None and remote_v > local_v:
        base["update_available"] = True
    elif current_source == "unknown" and remote_v is not None:
        base["show_latest_release"] = True
    elif remote_v is not None and local_v is None and current_source != "unknown" and cur and cur != "unknown":
        base["show_latest_release"] = True


def build_update_payload(current_version: str, current_source: str, *, force_refresh: bool = False) -> dict[str, Any]:
    global _cache, _cache_expiry
    now = time.monotonic()
    if (not force_refresh and _cache is not None and now < _cache_expiry
            and _cache.get("update_repo") == resolve_update_repo() and _cache.get("current_version") == current_version):
        return dict(_cache)

    mode, mirror_presets = _resolve_mirror_plan()
    repo_slug = resolve_update_repo()
    base: dict[str, Any] = {
        "current_version": current_version,
        "current_source": current_source,
        "latest_version": None,
        "update_available": False,
        "show_latest_release": False,
        "release_notes": "",
        "release_url": f"https://github.com/{repo_slug}/releases",
        "update_repo": repo_slug,
        "downloads": {"setup_url": None, "zip_url": None},
        "mirror_download_url": None,
        "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "error": None,
        "update_mirror_setting": _update_mirror_setting(),
        "update_mirror_mode": mode,
        "update_mirror_presets": list(mirror_presets),
        "update_via_mirror": None,
    }

    data: dict[str, Any] | None = None
    mirror_used: str | None = None
    fetch_err: BaseException | None = None
    try:
        data, mirror_used = _fetch_latest_release_data()
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError) as e:
        fetch_err = e

    if data is None:
        base["error"] = _format_fetch_error(fetch_err) if fetch_err else "无法获取最新版本信息"
        _cache = dict(base)
        _cache_expiry = now + _ERROR_TTL_SEC
        return dict(base)

    tag = normalize_release_tag(str(data.get("tag_name") or ""))
    base["latest_version"] = tag or None
    base["release_notes"] = str(data.get("body") or "")
    base["release_url"] = str(data.get("html_url") or "")
    assets = list(data.get("assets") or [])
    setup_u, zip_u = pick_download_urls(assets, tag) if tag else (None, None)
    base["downloads"]["setup_url"] = setup_u
    base["downloads"]["zip_url"] = zip_u
    base["update_via_mirror"] = mirror_used
    if setup_u and mirror_presets:
        preferred = mirror_used or mirror_presets[0]
        base["mirror_download_url"] = mirror_wrap_url(preferred, unwrap_github_url(str(setup_u)))
    _apply_mirror_to_payload(base, mirror_used)
    _apply_version_compare(base, current_version=current_version, current_source=current_source, tag=tag)

    _cache = dict(base)
    _cache_expiry = now + _TTL_SEC
    return dict(base)


_UPDATE_DOWNLOAD_DIR = Path(tempfile.gettempdir()) / "Replay-Atelier-Update"
_download_lock = threading.Lock()
_download_cancel = threading.Event()
_last_byte_at = 0.0
_download_state: dict[str, Any] = {
    "status": "idle",
    "latest_version": None,
    "downloaded_bytes": 0,
    "total_bytes": 0,
    "percent": 0.0,
    "file_path": None,
    "error": None,
    "download_url": None,
    "phase": None,
    "bytes_per_second": 0,
}


def get_update_download_status() -> dict[str, Any]:
    """Return a thread-safe snapshot of the active or completed installer download."""
    with _download_lock:
        state = dict(_download_state)
        if state.get("bytes_per_second") and time.monotonic() - _last_byte_at >= 2:
            state["bytes_per_second"] = 0
        return state


def cancel_update_download() -> dict[str, Any]:
    """Signal the active installer download thread to cancel."""
    _download_cancel.set()
    with _download_lock:
        if _download_state["status"] == "downloading":
            _download_state["status"] = "cancelled"
        return dict(_download_state)


def _download_candidate_urls(setup_url: str, mirror_used: str | None) -> list[str]:
    canonical = unwrap_github_url(setup_url)
    mode, presets = _resolve_mirror_plan()
    candidates: list[str] = []
    if canonical and mode != "on":
        candidates.append(canonical)
    if mode != "off":
        if mirror_used and mirror_used in presets:
            candidates.append(mirror_wrap_url(mirror_used, canonical))
        for prefix in presets:
            candidates.append(mirror_wrap_url(prefix, canonical))
        if mode in ("on", "auto") and not os.environ.get("CS2_INSIGHT_UPDATE_MIRROR_PRESETS", "").strip():
            for prefix in _extra_download_mirrors:
                candidates.append(mirror_wrap_url(prefix, canonical))
    return list(dict.fromkeys(u for u in candidates if u))


def _safe_setup_filename(version: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]", "-", (version or "latest").strip()) or "latest"
    return f"Replay-Atelier-Setup-{clean}.exe"


def _official_asset_request(url: str, *, probe: bool = False):
    headers = {"User-Agent": _USER_AGENT, "Accept-Encoding": "identity"}
    if probe:
        headers["Range"] = "bytes=0-0"
    response = urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=12)
    target = urlparse(response.geturl())
    if target.scheme != "https" or target.netloc.lower() not in {
        "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com",
    }:
        response.close()
        raise ValueError("安装包校验信息未来自 GitHub 官方发布渠道。")
    return response


def _verified_web_release(version: str) -> tuple[str, str, int]:
    """Verify latest stable tag, checksum and size without using the REST API or a mirror."""
    repo = resolve_update_repo()
    latest = _fetch_latest_release_dict_via_redirect(timeout_sec=10)
    tag = latest["tag_name"]
    base = f"https://github.com/{repo}/releases"
    if tag not in (version, "v" + version) or latest["html_url"] != f"{base}/tag/{tag}":
        raise ValueError("GitHub 正式版已变动，请重新检查更新。")
    folder = f"{base}/download/{tag}/"
    name = _safe_setup_filename(version)
    with _official_asset_request(folder + "SHA256SUMS.txt") as response:
        raw = response.read(65537)
        if response.status != 200 or len(raw) > 65536:
            raise ValueError("GitHub 发布校验文件不完整或过大。")
    lines = [line for line in raw.decode("utf-8-sig").splitlines() if line.strip()]
    matches = [re.fullmatch(r"([0-9a-fA-F]{64}) [ *]" + re.escape(name), line) for line in lines]
    digests = [m[1].lower() for m in matches if m]
    if len(digests) != 1:
        raise ValueError("GitHub 发布校验文件未提供唯一匹配的安装包摘要。")
    url = folder + name
    with _official_asset_request(url, probe=True) as response:
        length = response.headers.get("Content-Length", "")
        part = re.fullmatch(r"bytes 0-0/([1-9][0-9]*)", response.headers.get("Content-Range", ""))
        if response.status == 206 and part:
            size = int(part[1])
        elif response.status == 200 and length.isdigit():
            size = int(length)
        else:
            size = 0
        if size < 2 or response.read(1) != b"M":
            raise ValueError("无法核对 GitHub 安装包大小或文件类型。")
    return url, digests[0], size


def _verified_release(version: str) -> tuple[str, str, int]:
    # Mirrors can transport bytes, but never establish which executable to trust.
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-atelier\.[0-9]+)?", version):
        raise ValueError("安装包版本号无效。")
    try:
        release = _fetch_latest_release_dict(timeout_sec=10.0)
    except urllib.error.HTTPError as exc:
        if exc.code not in (403, 429) and exc.code < 500:
            raise
        return _verified_web_release(version)
    except OSError:
        return _verified_web_release(version)
    tag = str(release.get("tag_name") or "")
    if tag not in (version, "v" + version) or release.get("draft") or release.get("prerelease"):
        raise ValueError("GitHub 正式版已变动，请重新检查更新。")
    url, _ = _guess_download_urls(tag, version)
    for asset in release.get("assets", []):
        if asset.get("name") != _safe_setup_filename(version) or asset.get("browser_download_url") != url:
            continue
        digest = str(asset.get("digest") or "")
        size = int(asset.get("size") or 0)
        if re.fullmatch(r"sha256:[a-fA-F0-9]{64}", digest) and size > 0:
            return url, digest.split(":")[1].lower(), size
    raise ValueError("GitHub 未提供匹配的安装包和 SHA-256，请前往发布页查看。")


def _verify_file(path: Path, digest: str, size: int) -> bool:
    if path.stat().st_size != size:
        return False
    with path.open("rb") as stream:
        if stream.read(2) != b"MZ":
            return False
        stream.seek(0)
        return hashlib.file_digest(stream, "sha256").hexdigest() == digest


def _download_channel_label(url: str) -> str:
    canonical = unwrap_github_url(url)
    if url == canonical:
        return "GitHub 官方"
    host = urlparse(url).hostname or "镜像"
    return f"镜像 {host}"


def _short_download_error(exc: BaseException) -> str:
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code}"
    if isinstance(exc, (ValueError, _TransferInterrupted)):
        return str(exc).strip() or "校验失败"
    msg = str(exc).lower()
    if "timed out" in msg or isinstance(exc, TimeoutError):
        return "连接或下载超时"
    if "getaddrinfo" in msg or "name or service not known" in msg:
        return "域名解析失败"
    if "eof" in msg or "ssl" in msg:
        return "SSL 连接中断"
    if "reset" in msg or "aborted" in msg or "broken pipe" in msg:
        return "连接被重置"
    if "refused" in msg:
        return "连接被拒绝"
    if isinstance(exc, (urllib.error.URLError, OSError)):
        return "网络连接失败"
    return str(exc).strip() or "未知错误"


_SPEED_WINDOW = 4.0
_MIN_BYTES_PER_SECOND = 128 * 1024
_DOWNLOAD_TIMEOUT = 8.0
_PROBE_BYTES = 512 * 1024
_PROBE_TIMEOUT = 4.0


def _rank_sources(urls: list[str], offset: int, size: int) -> list[str]:
    """Compare real bytes from the same range. Probes never write to the installer."""
    if len(urls) < 2 or size - offset < 2 * _PROBE_BYTES or _download_cancel.is_set():
        return urls
    end = offset + _PROBE_BYTES - 1
    stop = threading.Event()
    lock = threading.Lock()
    counts = dict.fromkeys(urls, 0)
    remaining = len(urls)
    deadline = time.monotonic() + _PROBE_TIMEOUT

    def probe(url: str) -> None:
        nonlocal remaining
        try:
            if stop.is_set() or _download_cancel.is_set():
                return
            req = urllib.request.Request(url, headers={
                "User-Agent": _USER_AGENT, "Accept-Encoding": "identity",
                "Range": f"bytes={offset}-{end}",
            })
            with urllib.request.urlopen(req, timeout=_PROBE_TIMEOUT) as resp:
                if resp.status != 206 or resp.headers.get("Content-Range", "").lower() != f"bytes {offset}-{end}/{size}":
                    return
                if int(resp.headers.get("Content-Length", _PROBE_BYTES)) != _PROBE_BYTES:
                    return
                read = getattr(resp, "read1", resp.read)
                count = 0
                prefix = b""
                while not stop.is_set() and not _download_cancel.is_set() and time.monotonic() < deadline:
                    chunk = read(min(65536, _PROBE_BYTES - count))
                    if not chunk:
                        raise ConnectionError("short range")
                    count += len(chunk)
                    if not offset and len(prefix) < 2:
                        prefix += chunk[:2 - len(prefix)]
                        if not b"MZ".startswith(prefix):
                            return
                    with lock:
                        if stop.is_set():
                            return
                        counts[url] = count
                        if count == _PROBE_BYTES:
                            stop.set()
                            return
        except (OSError, ValueError):
            with lock:
                if not stop.is_set():
                    counts[url] = 0
        finally:
            with lock:
                remaining -= 1
                if remaining == 0:
                    stop.set()

    with _download_lock:
        _download_state.update(phase="testing", download_url=None, bytes_per_second=0,
                               downloaded_bytes=offset, total_bytes=size, percent=round(offset * 100 / size, 1))
    pool = ThreadPoolExecutor(max_workers=min(7, len(urls)), thread_name_prefix="installer-probe")
    try:
        for url in urls:
            pool.submit(probe, url)
        while not _download_cancel.is_set() and time.monotonic() < deadline:
            if stop.wait(0.05):
                break
    finally:
        stop.set()
        pool.shutdown(wait=False, cancel_futures=True)
    with lock:
        return sorted(urls, key=counts.get, reverse=True)


class _TransferInterrupted(ConnectionError):
    """A retryable transfer problem with a user-facing explanation."""


class _FasterSource(_TransferInterrupted):
    """The remaining sources have already been re-ranked."""


_BLOCK_SIZE = 8 * 1024 * 1024
_PARALLEL_THRESHOLD = 8 * 1024 * 1024
_LANES = 4


class _SlowTransfer(_TransferInterrupted):
    """Switch to bounded range downloads after closing the sequential stream."""


def _read_block(url, start, end, size, block, events, stop):
    """Workers send bytes to the sole writer. Never touch the .part file or shared UI."""
    try:
        req = urllib.request.Request(url, headers={
            "User-Agent": _USER_AGENT, "Accept-Encoding": "identity",
            "Range": f"bytes={start}-{end - 1}",
        })
        with urllib.request.urlopen(req, timeout=5) as resp:
            if resp.status != 206 or resp.headers.get("Content-Range", "").lower() != f"bytes {start}-{end - 1}/{size}":
                return
            if int(resp.headers.get("Content-Length", end - start)) != end - start:
                return
            read = getattr(resp, "read1", resp.read)
            window = time.monotonic()
            pos = window_start = start
            while pos < end and not stop.is_set():
                chunk = read(min(128 * 1024, end - pos))
                if not chunk or pos + len(chunk) > end:
                    return
                events.put((block, chunk))
                pos += len(chunk)
                now = time.monotonic()
                if now - window >= 3:
                    if pos - window_start < 768 * 1024 * (now - window):
                        return  # Reassign only the unreceived suffix of this block.
                    window, window_start = now, pos
    except (ValueError, OSError):
        pass
    finally:
        events.put((block, None))


def _parallel_download(urls: list[str], part: Path, size: int) -> None:
    """Sliding window of at most eight blocks, with only a contiguous prefix on disk."""
    global _last_byte_at
    events = queue.SimpleQueue()
    stop = threading.Event()
    pool = ThreadPoolExecutor(max_workers=_LANES, thread_name_prefix="installer-range")
    first = received = sample_bytes = part.stat().st_size
    sample_time = time.monotonic()
    buffers: dict[int, bytearray] = {}
    active = {}
    attempted = {}
    rates = {}
    speed = 0
    try:
        with part.open("ab") as out:
            while first < size and not _download_cancel.is_set():
                # Prefer proven throughput. Limit a single host to two simultaneous requests.
                busy = [job[0] for job in active.values()]
                for block in range(first, min(size, first + 2 * _LANES * _BLOCK_SIZE), _BLOCK_SIZE):
                    if len(active) >= _LANES:
                        break
                    end = min(size, block + _BLOCK_SIZE)
                    start = block + len(buffers.setdefault(block, bytearray()))
                    if block in active or start == end:
                        continue
                    tried = attempted.setdefault(block, set())
                    possible = [url for url in urls if url not in tried]
                    if not possible:
                        raise _TransferInterrupted("分段下载中断，改用单路续传")
                    ready = [url for url in possible if busy.count(url) < 2]
                    if not ready:
                        continue
                    url = max(ready, key=lambda u: rates.get(u, _PARALLEL_THRESHOLD / 2) / (1 + busy.count(u)))
                    tried.add(url)
                    busy.append(url)
                    active[block] = (url, start, time.monotonic())
                    pool.submit(_read_block, url, start, end, size, block, events, stop)
                try:
                    block, chunk = events.get(timeout=0.1)
                except queue.Empty:
                    continue
                now = time.monotonic()
                if chunk is None:
                    url, start, began = active.pop(block)
                    pos = block + len(buffers[block])
                    rates[url] = (pos - start) / max(0.001, now - began)
                    # Commit blocks in order. A crash or cancellation never leaves holes.
                    while first in buffers and first not in active and len(buffers[first]) == min(size - first, _BLOCK_SIZE):
                        out.write(buffers.pop(first))
                        attempted.pop(first)
                        first += _BLOCK_SIZE
                    continue
                buffers[block].extend(chunk)
                received += len(chunk)
                if now - sample_time >= 0.5:
                    speed = int((received - sample_bytes) / (now - sample_time))
                    sample_time, sample_bytes = now, received
                with _download_lock:
                    _last_byte_at = now
                    _download_state.update(phase="parallel", download_url=None, bytes_per_second=speed,
                                           parallel_hosts=list(dict.fromkeys(urlparse(u).hostname for u in busy)),
                                           downloaded_bytes=received, percent=round(received * 100 / size, 1))
    finally:
        stop.set()
        pool.shutdown(wait=False, cancel_futures=True)
        if first in buffers and buffers[first]:
            with part.open("ab") as out:
                out.write(buffers[first])


def _receive_installer(url: str, part: Path, size: int, *, alternatives: list[str], switching: bool,
                       allow_parallel: bool = False) -> None:
    global _last_byte_at
    offset = part.stat().st_size if part.is_file() else 0
    headers = {"User-Agent": _USER_AGENT, "Accept-Encoding": "identity"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    with _download_lock:
        _download_state.update(download_url=url, phase="switching" if switching else "connecting",
                               bytes_per_second=0, downloaded_bytes=offset, total_bytes=size,
                               percent=round(offset * 100 / size, 1))
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=_DOWNLOAD_TIMEOUT) as resp:
        if resp.status == 206:
            interval = resp.headers.get("Content-Range", "").strip().lower()
            if interval != f"bytes {offset}-{size - 1}/{size}":
                raise ValueError("下载源返回了不匹配的续传范围")
        elif resp.status == 200:
            if offset and alternatives:
                raise _TransferInterrupted("当前下载源不支持续传")
            offset = 0
        else:
            raise ValueError(f"HTTP {resp.status}")
        length = resp.headers.get("Content-Length")
        if length is not None and int(length) != size - offset:
            raise ValueError("下载源返回的安装包大小不匹配")

        # read1 returns available bytes, even when a slow server never fills 128 KiB.
        read = getattr(resp, "read1", resp.read)
        started = sample_time = time.monotonic()
        downloaded = sample_bytes = window_bytes = offset
        speed = 0
        peak = 0
        retest_after = started
        chunk = read(128 * 1024)
        if _download_cancel.is_set():
            return
        if not chunk:
            raise _TransferInterrupted("安装包传输中断")
        if not offset and not chunk.startswith(b"MZ"[:len(chunk)]):
            raise ValueError("下载源未返回 Windows 安装包")
        # Keep a partial file until a replacement response has actually delivered bytes.
        with part.open("ab" if offset else "wb") as out:
            while chunk:
                if _download_cancel.is_set():
                    return
                downloaded += len(chunk)
                if downloaded > size:
                    raise ValueError("下载数据超出安装包大小")
                out.write(chunk)
                now = time.monotonic()
                if now - sample_time >= 0.5:
                    speed = int((downloaded - sample_bytes) / (now - sample_time))
                    sample_time, sample_bytes = now, downloaded
                with _download_lock:
                    _last_byte_at = now
                    _download_state.update(phase="transferring", downloaded_bytes=downloaded,
                                           percent=round(downloaded * 100 / size, 1), bytes_per_second=speed)
                if downloaded == size:
                    return
                if (allow_parallel and size - downloaded >= 2 * _BLOCK_SIZE and now - started >= 2
                        and downloaded - window_bytes < _PARALLEL_THRESHOLD * (now - started)):
                    raise _SlowTransfer("切换到并行下载")
                if alternatives and now - started >= _SPEED_WINDOW:
                    rate = (downloaded - window_bytes) / (now - started)
                    peak = max(peak, rate)
                    started, window_bytes = now, downloaded
                    if now >= retest_after and rate < max(512 * 1024, peak / 4):
                        if size - downloaded >= 2 * _PROBE_BYTES:
                            ranked = _rank_sources([url, *alternatives], downloaded, size)
                            if _download_cancel.is_set():
                                return
                            if ranked[0] != url:
                                alternatives[:] = [other for other in ranked if other != url]
                                raise _FasterSource("已找到更快的下载源")
                            # Keep the open stream if no competitor beats it.
                            with _download_lock:
                                _download_state.update(phase="transferring", download_url=url)
                            started = sample_time = time.monotonic()
                            sample_bytes = downloaded
                            retest_after = started + 20
                        elif rate < _MIN_BYTES_PER_SECOND:
                            raise _TransferInterrupted("下载速度持续过低")
                chunk = read(128 * 1024)
            raise _TransferInterrupted("安装包传输中断")


def _run_download_worker(urls: list[str], target_path: Path, version: str, digest: str, expected_size: int) -> None:
    part = target_path.with_suffix(".exe.part")
    failures: dict[str, str] = {}
    try:
        _UPDATE_DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
        if part.is_file() and part.stat().st_size >= expected_size and not _verify_file(part, digest, expected_size):
            part.unlink()
        # Try other allowed sources before retrying a failed one. On the last pass
        # even a slow connection may finish if no faster alternative was available.
        offset = part.stat().st_size if part.is_file() else 0
        urls = _rank_sources(urls, offset, expected_size)
        parallel_available = len(urls) > 1
        retries = []
        retested_offsets: set[int] = set()
        for attempt, candidates in enumerate((urls, retries)):
            pending = list(candidates)
            while pending:
                url = pending.pop(0)
                if _download_cancel.is_set():
                    return
                try:
                    if not part.is_file() or part.stat().st_size < expected_size:
                        try:
                            _receive_installer(url, part, expected_size, alternatives=pending if not attempt else [],
                                               switching=bool(failures), allow_parallel=parallel_available and not attempt)
                        except _SlowTransfer:
                            parallel_available = False
                            _parallel_download([url, *pending], part, expected_size)
                    if _download_cancel.is_set():
                        return
                    with _download_lock:
                        _download_state.update(phase="checking", bytes_per_second=0)
                    if not _verify_file(part, digest, expected_size):
                        part.unlink(missing_ok=True)
                        # A bad prefix may belong to another source. Retry once from scratch.
                        if not attempt:
                            retries.append(url)
                        raise ValueError("安装包 SHA-256 校验失败，已阻止安装")
                except Exception as exc:
                    failures[_download_channel_label(url)] = _short_download_error(exc)
                    if not attempt and _is_retryable_network_error(exc):
                        retries.append(url)
                    if not attempt and len(pending) > 1 and not isinstance(exc, _FasterSource):
                        # Once per new breakpoint, even if several hosts fail at that byte.
                        resume = part.stat().st_size if part.is_file() else 0
                        if resume not in retested_offsets:
                            retested_offsets.add(resume)
                            pending = _rank_sources(pending, resume, expected_size)
                    continue
                # Windows may briefly hold the existing EXE open while inspecting it.
                for move_attempt in range(8):
                    if _download_cancel.is_set():
                        return
                    try:
                        part.replace(target_path)
                        break
                    except PermissionError:
                        if move_attempt == 7:
                            raise
                        _download_cancel.wait(0.15 * (move_attempt + 1))
                with _download_lock:
                    if not _download_cancel.is_set():
                        _download_state.update(status="downloaded", latest_version=version, phase=None,
                                               downloaded_bytes=expected_size, total_bytes=expected_size,
                                               percent=100.0, file_path=str(target_path), error=None)
                return
        summary = "；".join(f"{channel}：{reason}" for channel, reason in failures.items())
        raise ValueError(f"下载更新安装包失败（{summary}）。可重试续传，或用浏览器从 GitHub 下载安装包。")
    except Exception as exc:
        with _download_lock:
            if not _download_cancel.is_set():
                _download_state.update(status="error", error=_short_download_error(exc), file_path=None)


_start_lock = threading.Lock()
_worker: threading.Thread | None = None


def start_update_download(*, force_refresh: bool = False) -> dict[str, Any]:
    with _start_lock:
        if _worker and _worker.is_alive():
            if _download_cancel.is_set():
                raise ValueError("正在停止上一次下载，请稍后重试。")
            return get_update_download_status()
        return _start_download(force_refresh)


def _start_download(force_refresh: bool) -> dict[str, Any]:
    """Start downloading the latest GitHub Release installer in the background."""
    global _worker
    with _download_lock:
        if _download_state["status"] == "downloading":
            return dict(_download_state)

    current, source = resolve_local_version_info()
    info = build_update_payload(current, source, force_refresh=force_refresh)
    if info.get("error"):
        raise ValueError(str(info["error"]))
    latest = str(info.get("latest_version") or "").strip()
    setup_url = str((info.get("downloads") or {}).get("setup_url") or "").strip()
    if not latest or not setup_url:
        raise ValueError("当前最新 Release 未提供可自动安装的 .exe 安装包。")

    if not info.get("update_available") or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-atelier\.[0-9]+)?", latest):
        raise ValueError("没有可安装的新版本。")
    try:
        setup_url, digest, expected_size = _verified_release(latest)
    except OSError as exc:
        raise ValueError("无法从 GitHub 核验安装包，请稍后重试。") from exc
    target_path = _UPDATE_DOWNLOAD_DIR / _safe_setup_filename(latest)
    if target_path.is_file():
        try:
            if _verify_file(target_path, digest, expected_size):
                with _download_lock:
                    size = target_path.stat().st_size
                    _download_state.update({
                        "status": "downloaded",
                        "latest_version": latest,
                        "downloaded_bytes": size,
                        "total_bytes": size,
                        "percent": 100.0,
                        "file_path": str(target_path),
                        "error": None,
                        "download_url": setup_url,
                        "phase": None,
                        "bytes_per_second": 0,
                    })
                    return dict(_download_state)
        except OSError:
            pass

    urls = _download_candidate_urls(setup_url, info.get("update_via_mirror"))
    if not urls:
        raise ValueError("未找到可用的安装包下载地址。")

    _download_cancel.clear()
    with _download_lock:
        _download_state.update({
            "status": "downloading",
            "latest_version": latest,
            "downloaded_bytes": 0,
            "total_bytes": expected_size,
            "phase": "connecting",
            "bytes_per_second": 0,
            "percent": 0.0,
            "file_path": None,
            "error": None,
            "download_url": urls[0],
        })
    thread = threading.Thread(
        target=_run_download_worker,
        args=(urls, target_path, latest, digest, expected_size),
        daemon=True,
        name="replay-atelier-updater",
    )
    _worker = thread
    thread.start()
    return get_update_download_status()


def test_github_repo_connection() -> dict[str, Any]:
    """Probe direct GitHub and configured mirror reachability for the update repo."""
    repo_slug = resolve_update_repo()
    repo_url = f"https://github.com/{repo_slug}"
    mode, presets = _resolve_mirror_plan()

    def probe_direct() -> tuple[bool, int | None, str | None]:
        started = time.monotonic()
        try:
            # Test the same direct release route used by update checks, including
            # its official website fallback when the REST quota is exhausted.
            release = _fetch_with_api_then_redirect(None, timeout_sec=4.0)
            ms = int((time.monotonic() - started) * 1000)
            if not release.get("tag_name"):
                return False, ms, "未找到正式版本"
            return True, ms, None
        except urllib.error.HTTPError as exc:
            ms = int((time.monotonic() - started) * 1000)
            if exc.code == 404:
                return False, ms, "仓库不存在或为私有仓库 (HTTP 404)"
            if exc.code in (403, 429):
                return False, ms, f"GitHub API 限流 (HTTP {exc.code})"
            return False, ms, f"HTTP {exc.code}"
        except Exception as exc:
            ms = int((time.monotonic() - started) * 1000)
            return False, ms, _format_fetch_error(exc)

    def probe_mirror(prefix: str) -> tuple[bool, int | None, str | None]:
        started = time.monotonic()
        target = mirror_wrap_url(prefix, f"{repo_url}/releases/latest")
        try:
            req = urllib.request.Request(target, headers={"User-Agent": _USER_AGENT})
            with urllib.request.urlopen(req, timeout=4.0) as resp:
                code = getattr(resp, "status", 200)
                ms = int((time.monotonic() - started) * 1000)
                return 200 <= code < 400, ms, None
        except Exception as exc:
            ms = int((time.monotonic() - started) * 1000)
            return False, ms, str(exc)

    direct_ok = False
    direct_ms: int | None = None
    direct_err: str | None = None
    mirror_ok = False
    mirror_ms: int | None = None
    mirror_used: str | None = None
    mirror_err: str | None = None

    if mode != "on":
        direct_ok, direct_ms, direct_err = probe_direct()
    if not direct_ok and mode != "off" and presets:
        for prefix in presets:
            ok, ms, err = probe_mirror(prefix)
            if ok:
                mirror_ok = True
                mirror_ms = ms
                mirror_used = prefix
                mirror_err = None
                break
            mirror_err = err

    return {
        "ok": bool(direct_ok or mirror_ok),
        "repo": repo_slug,
        "repo_url": repo_url,
        "mode": mode,
        "direct_ok": direct_ok,
        "direct_latency_ms": direct_ms,
        "direct_error": direct_err,
        "mirror_ok": mirror_ok,
        "mirror_latency_ms": mirror_ms,
        "mirror_used": mirror_used,
        "mirror_error": mirror_err,
    }
