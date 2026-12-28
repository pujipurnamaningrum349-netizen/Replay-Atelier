"""Keep the HLAE queue's CS2 renderer and audio running behind the normal desktop."""
from __future__ import annotations

import ctypes
import logging
import sys
import threading
import uuid
from collections.abc import Iterable
from ctypes import wintypes

logger = logging.getLogger(__name__)


def _guid(value: str):
    class GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", wintypes.DWORD),
            ("Data2", wintypes.WORD),
            ("Data3", wintypes.WORD),
            ("Data4", ctypes.c_ubyte * 8),
        ]

    u = uuid.UUID(value)
    return GUID(u.time_low, u.time_mid, u.time_hi_version, (ctypes.c_ubyte * 8).from_buffer_copy(u.bytes[8:]))


def _com_vcall(ptr, index: int, restype, argtypes, *args):
    vtbl = ctypes.cast(ctypes.cast(ptr, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
    # ctypes.HRESULT raises automatically on failure. Return the raw code so
    # a disappearing session/device can be skipped without losing the rest.
    result_type = ctypes.c_long if restype is ctypes.HRESULT else restype
    fn = ctypes.WINFUNCTYPE(result_type, ctypes.c_void_p, *argtypes)(vtbl[index])
    return fn(ptr, *args)


def _normalize_target_pids(target_pids: int | Iterable[int] | None) -> set[int]:
    if isinstance(target_pids, int):
        return {target_pids} if target_pids > 0 else set()
    if target_pids is None:
        return set()
    return {int(pid) for pid in target_pids if isinstance(pid, int) and pid > 0}


def _set_pid_mute_windows(
    target_pid: int | Iterable[int],
    mute: bool,
    previous_state: dict[tuple[int, str], bool] | None = None,
) -> bool:
    """Mute or restore Windows Audio Mixer sessions owned by ``target_pid`` via CoreAudio WASAPI."""
    pid_set = _normalize_target_pids(target_pid)
    if sys.platform != "win32" or not pid_set:
        return False
    ole32 = ctypes.OleDLL("ole32")
    # S_OK = 0, S_FALSE = 1, RPC_E_CHANGED_MODE = 0x80010106
    co_hr = ctypes.windll.ole32.CoInitializeEx(None, 0x0)
    should_uninit = co_hr in (0, 1)
    to_release = []
    changed = False
    try:
        clsid_enum = _guid("{BCDE0395-E52F-467C-8E3D-C4579291692E}")
        iid_enum = _guid("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
        iid_mgr2 = _guid("{77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F}")
        iid_ctl2 = _guid("{bfb7ff88-7239-4fc9-8fa2-07c950be9c6d}")
        iid_vol = _guid("{87CE5498-68D6-44E5-9215-6DA47EF883D8}")

        enum_ptr = ctypes.c_void_p()
        if ole32.CoCreateInstance(ctypes.byref(clsid_enum), None, 23, ctypes.byref(iid_enum), ctypes.byref(enum_ptr)) != 0:
            return False
        to_release.append(enum_ptr)

        # CS2 may use a headset that is not either Windows default endpoint.
        devices = ctypes.c_void_p()
        if _com_vcall(enum_ptr, 3, ctypes.HRESULT,
                      [ctypes.c_int, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)],
                      0, 1, ctypes.byref(devices)) != 0:  # eRender, DEVICE_STATE_ACTIVE
            return False
        to_release.append(devices)
        size = wintypes.UINT()
        if _com_vcall(devices, 3, ctypes.HRESULT, [ctypes.POINTER(wintypes.UINT)], ctypes.byref(size)) != 0:
            return False
        for device_index in range(size.value):
            dev_ptr = ctypes.c_void_p()
            if _com_vcall(devices, 4, ctypes.HRESULT, [wintypes.UINT, ctypes.POINTER(ctypes.c_void_p)],
                          device_index, ctypes.byref(dev_ptr)) != 0:
                continue
            to_release.append(dev_ptr)

            mgr_ptr = ctypes.c_void_p()
            if _com_vcall(dev_ptr, 3, ctypes.HRESULT, [ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)], ctypes.byref(iid_mgr2), 23, None, ctypes.byref(mgr_ptr)) != 0:
                continue
            to_release.append(mgr_ptr)

            ses_enum = ctypes.c_void_p()
            if _com_vcall(mgr_ptr, 5, ctypes.HRESULT, [ctypes.POINTER(ctypes.c_void_p)], ctypes.byref(ses_enum)) != 0:
                continue
            to_release.append(ses_enum)

            count = ctypes.c_int()
            if _com_vcall(ses_enum, 3, ctypes.HRESULT, [ctypes.POINTER(ctypes.c_int)], ctypes.byref(count)) != 0:
                continue
            for index in range(count.value):
                ctl = ctypes.c_void_p()
                if _com_vcall(ses_enum, 4, ctypes.HRESULT, [ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)], index, ctypes.byref(ctl)) != 0:
                    continue
                ctl2 = ctypes.c_void_p()
                vol = ctypes.c_void_p()
                try:
                    if _com_vcall(ctl, 0, ctypes.HRESULT, [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)], ctypes.byref(iid_ctl2), ctypes.byref(ctl2)) != 0:
                        continue
                    pid = wintypes.DWORD()
                    if _com_vcall(ctl2, 14, ctypes.HRESULT, [ctypes.POINTER(wintypes.DWORD)], ctypes.byref(pid)) != 0:
                        continue
                    sess_pid = int(pid.value)
                    if sess_pid not in pid_set:
                        continue
                    if _com_vcall(ctl, 0, ctypes.HRESULT, [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)], ctypes.byref(iid_vol), ctypes.byref(vol)) != 0:
                        continue
                    # One PID can own multiple streams, including streams muted by the user.
                    instance = ctypes.c_wchar_p()
                    if _com_vcall(ctl2, 13, ctypes.HRESULT, [ctypes.POINTER(ctypes.c_wchar_p)],
                                  ctypes.byref(instance)) != 0 or not instance:
                        continue
                    try:
                        key = (sess_pid, instance.value)
                    finally:
                        ctypes.windll.ole32.CoTaskMemFree(instance)
                    if not mute and (previous_state is None or previous_state.get(key) is not False):
                        continue
                    current = wintypes.BOOL()
                    if _com_vcall(vol, 6, ctypes.HRESULT, [ctypes.POINTER(wintypes.BOOL)], ctypes.byref(current)) != 0:
                        continue
                    was_muted = bool(current.value)
                    if was_muted != bool(mute):
                        if _com_vcall(vol, 5, ctypes.HRESULT, [wintypes.BOOL, ctypes.c_void_p], bool(mute), None) != 0:
                            continue
                        changed = True
                    if previous_state is not None:
                        previous_state.setdefault(key, was_muted)
                finally:
                    for ptr in (vol, ctl2, ctl):
                        if ptr and ptr.value:
                            _com_vcall(ptr, 2, wintypes.ULONG, [])
    except Exception:
        logger.warning("Background audio mute update failed for pids=%s", sorted(pid_set), exc_info=True)
    finally:
        for ptr in reversed(to_release):
            if ptr and ptr.value:
                try:
                    _com_vcall(ptr, 2, wintypes.ULONG, [])
                except Exception:
                    pass
        if should_uninit:
            try:
                ctypes.windll.ole32.CoUninitialize()
            except Exception:
                pass
    return changed


class ProcessAudioMuter:
    """Keep background CS2 processes muted in Windows Mixer without muting internal HLAE WAV capture."""

    def __init__(
        self,
        set_mute=_set_pid_mute_windows,
        find_pid=None,
        find_pids=None,
        poll_interval: float = 0.06,
        recheck_interval: float = 0.12,
    ):
        self.set_mute = set_mute
        self.find_pid = find_pid
        self.find_pids = find_pids
        self.poll_interval = max(0.04, float(poll_interval))
        self.recheck_interval = max(self.poll_interval, float(recheck_interval))
        self.previous_state: dict[tuple[int, str], bool] = {}
        self._next_scan = 0.0
        self._known_pids: set[int] = set()
        self._muted_pids: set[int] = set()
        self._last_check_at: float = 0.0
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def _collect_pids(self, explicit_pid: int | None = None, *, scan_system: bool = True) -> set[int]:
        pids = set()
        with self._lock:
            if isinstance(explicit_pid, int) and explicit_pid > 0:
                self._known_pids.add(explicit_pid)
            pids.update(self._known_pids)
        if not scan_system:
            return pids
        if self.find_pids:
            try:
                pids.update(_normalize_target_pids(self.find_pids()))
            except Exception:
                pass
        if self.find_pid:
            try:
                found = self.find_pid()
                if isinstance(found, int) and found > 0:
                    pids.add(found)
            except Exception:
                pass
        with self._lock:
            self._known_pids.update(pids)
        return pids

    def start(self):
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_event.clear()

            def _watch_loop():
                while not self._stop_event.is_set():
                    try:
                        self.poll()
                    except Exception:
                        pass
                    self._stop_event.wait(self.poll_interval)

            self._thread = threading.Thread(target=_watch_loop, name="atelier-bg-audio-mute", daemon=True)
            self._thread.start()

    def stop(self):
        self._stop_event.set()
        thread = self._thread
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=1.0)
        self._thread = None

    def poll(self, pid: int | None = None):
        import time as _time

        now = _time.monotonic()
        with self._lock:
            already_muted = bool(self._muted_pids) and (pid is None or pid in self._muted_pids)
            if already_muted and now - self._last_check_at < self.recheck_interval:
                return
            need_scan = now >= self._next_scan
            if need_scan:
                self._next_scan = now + (0.8 if already_muted else 0.15)
        targets = self._collect_pids(pid, scan_system=need_scan)
        if not targets:
            return
        with self._lock:
            if not self._stop_event.is_set():
                self.set_mute(targets, True, self.previous_state)
                self._muted_pids = {key[0] for key in self.previous_state}
                self._last_check_at = now

    def restore(self):
        self.stop()
        with self._lock:
            to_unmute = {pid for (pid, _), was_muted in self.previous_state.items() if not was_muted}
            if to_unmute:
                self.set_mute(to_unmute, False, self.previous_state)
            self.previous_state.clear()
            self._known_pids.clear()
            self._muted_pids.clear()
            self._last_check_at = 0.0
            self._next_scan = 0.0


def _find_cs2_window_pid() -> int | None:
    if sys.platform != "win32":
        return None
    from .win_cs2_console import find_cs2_hwnd
    hwnd = find_cs2_hwnd()
    if not hwnd:
        return None
    pid = wintypes.DWORD()
    ctypes.WinDLL("user32", use_last_error=True).GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return int(pid.value) if pid.value else None


def _find_cs2_process_pids() -> set[int]:
    if sys.platform != "win32":
        return set()
    from .cs2_config_backup import list_process_pids_windows
    pids = set(list_process_pids_windows("cs2.exe"))
    hwnd_pid = _find_cs2_window_pid()
    if hwnd_pid:
        pids.add(hwnd_pid)
    return pids


def watch_process_audio():
    if sys.platform != "win32":
        return None
    return ProcessAudioMuter(find_pids=_find_cs2_process_pids)


class BackgroundGameWindow:
    def __init__(self, user, find_game):
        self.user = user
        self.find_game = find_game
        self.previous = user.GetForegroundWindow()
        self.window = None
        self.done = False
        self.settle_until = None

    def poll(self, now: float):
        """Only manage the initial window. Later user-initiated switches are allowed."""
        if self.done or (self.settle_until is not None and now >= self.settle_until):
            self.done = True
            return
        try:
            game = self.find_game()
            active = self.user.GetForegroundWindow()
            if game and active and active != game:
                self.previous = active
            if not game or self.user.IsIconic(game):
                return
            if self.settle_until is None:
                self.settle_until = now + 6
            if game == self.window and active != game:
                return
            # HWND_BOTTOM. Keep the original render surface and pixel dimensions.
            # SWP_ASYNCWINDOWPOS | NOACTIVATE | NOMOVE | NOSIZE | NOOWNERZORDER
            if self.user.SetWindowPos(game, 1, 0, 0, 0, 0, 0x4013 | 0x0200):
                self.window = game
            if (self.previous and self.previous != game and self.user.IsWindowVisible(self.previous)
                    and not self.user.IsIconic(self.previous) and self.user.GetForegroundWindow() == game):
                self.user.SetForegroundWindow(self.previous)
        except Exception:
            self.done = True
            logger.warning("Background window placement failed", exc_info=True)


def watch_game_window():
    if sys.platform != "win32":
        return None
    from .win_cs2_console import find_cs2_hwnd
    # Bind separately so the foreground path keeps its own Win32 signatures.
    user = ctypes.WinDLL("user32", use_last_error=True)
    user.GetForegroundWindow.restype = wintypes.HWND
    for fn in (user.IsIconic, user.IsWindowVisible, user.SetForegroundWindow):
        fn.argtypes = [wintypes.HWND]
        fn.restype = wintypes.BOOL
    user.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                  ctypes.c_int, ctypes.c_int, wintypes.UINT]
    user.SetWindowPos.restype = wintypes.BOOL
    return BackgroundGameWindow(user, find_cs2_hwnd)
