"""Identify the Steam account associated with this desktop session."""
from __future__ import annotations

import logging
import os
import re
import tempfile
import threading

from pydantic import BaseModel, Field, ValidationError

from .env_utils import _candidate_steam_roots, get_data_dir, winreg


_STEAM_ACCOUNT_BASE = 76561197960265728
_LOGIN_ACCOUNT = re.compile(r'"(\d{17})"\s*\{((?:"(?:\\.|[^"\\])*"|[^"{}])*)\}')
_PERSONA = re.compile(r'"PersonaName"\s*"((?:\\.|[^"\\])*)"', re.IGNORECASE)
_LOGIN_FLAG = re.compile(r'"(mostrecent|autologin|timestamp)"\s*"(\d+)"', re.IGNORECASE)


def steam_login_pending() -> bool:
    """An explicit zero means the Steam process has no active user yet."""
    if winreg is None:
        return False
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam\ActiveProcess") as key:
            return winreg.QueryValueEx(key, "ActiveUser")[0] == 0
    except OSError:
        return False


def _active_account_id() -> str:
    if winreg is None:
        return ""
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam\ActiveProcess") as key:
            account_id, _ = winreg.QueryValueEx(key, "ActiveUser")
        if isinstance(account_id, int) and 0 < account_id <= 0xFFFFFFFF:
            return str(_STEAM_ACCOUNT_BASE + account_id)
    except OSError:
        pass
    return ""


def account_from_loginusers(text: str) -> str:
    accounts = {}
    for record in _LOGIN_ACCOUNT.finditer(text):
        account = record[1]
        if _STEAM_ACCOUNT_BASE < int(account) <= _STEAM_ACCOUNT_BASE + 0xFFFFFFFF:
            accounts[account] = {key.lower(): int(value) for key, value in _LOGIN_FLAG.findall(record[2])}
    if not accounts:
        return ""
    for flag in ("mostrecent", "autologin"):
        candidates = [account for account, fields in accounts.items() if fields.get(flag) == 1]
        if len(candidates) == 1:
            return candidates[0]
    newest = max(fields.get("timestamp", 0) for fields in accounts.values())
    candidates = [account for account, fields in accounts.items() if fields.get("timestamp", 0) == newest]
    return candidates[0] if len(candidates) == 1 else ""


def is_desktop_peer(host: str) -> bool:
    return os.getenv("CS2_INSIGHT_ATELIER") == "1" and host in {"127.0.0.1", "::1"}


def _detected_names(active: str) -> dict[str, str]:
    accounts: dict[str, str] = {}
    for root in _candidate_steam_roots():
        try:
            text = (root / "config" / "loginusers.vdf").read_text(encoding="utf-8-sig", errors="replace")
        except OSError:
            continue
        for match in _LOGIN_ACCOUNT.finditer(text):
            steam_id = match[1]
            if not _STEAM_ACCOUNT_BASE < int(steam_id) <= _STEAM_ACCOUNT_BASE + 0xFFFFFFFF:
                continue
            persona = _PERSONA.search(match[2])
            nickname = re.sub(r'\\(["\\])', r'\1', persona[1]).strip() if persona else ""
            if nickname or steam_id not in accounts:
                accounts[steam_id] = nickname
    if active:
        accounts.setdefault(active, "")
    return accounts


class _Preferences(BaseModel):
    saved: dict[str, str] = Field(default_factory=dict)
    removed: dict[str, str] = Field(default_factory=dict)
    order: list[str] = Field(default_factory=list)
    default: str = ""


_lock = threading.Lock()


def _read_preferences() -> _Preferences:
    try:
        return _Preferences.model_validate_json((get_data_dir() / "library-accounts.json").read_bytes())
    except FileNotFoundError:
        return _Preferences()


def _safe_preferences() -> _Preferences:
    try:
        return _read_preferences()
    except (OSError, ValidationError):
        logging.getLogger(__name__).warning("Could not load Demo library accounts")
        return _Preferences()


def _write_preferences(prefs: _Preferences):
    folder = get_data_dir()
    folder.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=folder, prefix="library-accounts-", delete=False)
    try:
        with tmp:
            tmp.write(prefs.model_dump_json().encode("utf-8"))
        os.replace(tmp.name, folder / "library-accounts.json")
    finally:
        if os.path.exists(tmp.name):
            os.unlink(tmp.name)


def _directory(active: str, detected: dict, prefs: _Preferences) -> dict:
    names = {**prefs.saved, **detected}
    live = [key for key in names if key not in prefs.removed]
    positions = {key: idx for idx, key in enumerate(prefs.order)}
    live.sort(key=lambda k: (positions.get(k, len(prefs.order)), k != active, names[k].casefold(), k))
    return {
        "local_steam_id": active if active in live else "",
        "default_steam_id": prefs.default if prefs.default in live else "",
        "local_steam_accounts": [
            {"steam_id": key, "name": names[key] or prefs.saved.get(key) or key,
             "active": key == active, "detected": key in detected}
            for key in live
        ],
        "removed_steam_accounts": [
            {"steam_id": key, "name": detected.get(key) or name or key}
            for key, name in prefs.removed.items()
        ],
    }


def local_steam_account_for_peer(host: str) -> str:
    if not is_desktop_peer(host):
        return ""
    active = detect_local_steam_account()
    return "" if active in _safe_preferences().removed else active


def library_accounts(host: str) -> dict:
    if not is_desktop_peer(host):
        return _directory("", {}, _Preferences())
    active = detect_local_steam_account()
    return _directory(active, _detected_names(active), _safe_preferences())


def local_steam_accounts_for_peer(host: str, active: str = "") -> list[dict]:
    if not is_desktop_peer(host):
        return []
    return _directory(active, _detected_names(active), _safe_preferences())["local_steam_accounts"]


def update_library_accounts(action: str, steam_id: str, name: str, order: list[str]) -> dict:
    if steam_id or action not in {"default", "reorder"}:
        if not re.fullmatch(r"[0-9]{17}", steam_id) or not 0 < int(steam_id) - _STEAM_ACCOUNT_BASE <= 0xFFFFFFFF:
            raise ValueError("invalid_id")
    with _lock:
        prefs = _read_preferences()
        active = detect_local_steam_account()
        detected = _detected_names(active)
        visible = {row["steam_id"]: row["name"] for row in _directory(active, detected, prefs)["local_steam_accounts"]}
        # Retain slots for removed accounts so restoring one also restores its position.
        prefs.order.extend(key for key in visible if key not in prefs.order)
        if action == "reorder":
            if len(order) != len(visible) or set(order) != set(visible):
                raise ValueError("stale_order")
            requested = iter(order)
            prefs.order = [next(requested) if key in visible else key for key in prefs.order]
        elif action == "add":
            if steam_id in visible:
                raise ValueError("duplicate")
            if steam_id in prefs.removed:
                raise ValueError("removed")
            prefs.saved[steam_id] = name.strip() or steam_id
            if steam_id not in prefs.order:
                prefs.order.append(steam_id)
        elif action == "restore" and steam_id in prefs.removed:
            prefs.saved[steam_id] = prefs.removed.pop(steam_id)
        elif action == "remove" and steam_id in visible:
            prefs.removed[steam_id] = visible[steam_id]
            prefs.saved.pop(steam_id, None)
            if prefs.default == steam_id:
                prefs.default = ""
        elif action == "default" and (not steam_id or steam_id in visible):
            prefs.default = steam_id
            # Keep the selection usable if Steam later forgets this login.
            if steam_id:
                prefs.saved[steam_id] = visible[steam_id]
        else:
            raise ValueError("unknown_account")
        _write_preferences(prefs)
        return _directory(active, detected, prefs)


def detect_local_steam_account() -> str:
    active = _active_account_id()
    if active:
        return active

    for root in _candidate_steam_roots():
        try:
            text = (root / "config" / "loginusers.vdf").read_text(encoding="utf-8-sig", errors="replace")
        except OSError:
            continue
        if account := account_from_loginusers(text):
            return account
    return ""
