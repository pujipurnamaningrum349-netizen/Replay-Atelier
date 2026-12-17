"""Cooperative cancellation only for interactive OBS setup, never recording."""
import asyncio
import re
import threading
import time
from contextvars import ContextVar

from fastapi import HTTPException, Request


class Setup:
    def __init__(self):
        self.stop = threading.Event()
        self.socket = None

    def cancel(self):
        self.stop.set()
        # obs-websocket-py waits up to a minute for a reply. Wake only the
        # private setup connection, leaving recording and OBS itself alone.
        abort = getattr(getattr(self.socket, "ws", None), "abort", None)
        if callable(abort):
            abort()
        pending = getattr(self.socket, "events", None)
        if isinstance(pending, dict):
            for waiter in list(pending.values()):
                if isinstance(waiter, threading.Event):
                    waiter.set()


_current = ContextVar("obs_interactive_setup", default=None)
_active = {}
_recent = {}


def _key(request):
    key = request.headers.get("x-atelier-setup", "")
    if key and not re.fullmatch("[a-f0-9]{32}", key):
        raise HTTPException(400, "Invalid OBS setup ID")
    return key


def checkpoint():
    setup = _current.get()
    if setup and setup.stop.is_set():
        raise HTTPException(409, "OBS setup interrupted")


def pause(seconds):
    setup = _current.get()
    if setup is None:
        time.sleep(seconds)
    elif setup.stop.wait(seconds):
        checkpoint()


def interactive():
    return _current.get() is not None


def watch_socket(ws):
    setup = _current.get()
    if setup is None:
        return
    checkpoint()
    setup.socket = ws
    call = ws.call

    def guarded(*args, **kwargs):
        checkpoint()
        try:
            return call(*args, **kwargs)
        finally:
            checkpoint()

    ws.call = guarded


def interrupt(request):
    key = _key(request)
    if not key:
        raise HTTPException(400, "Missing OBS setup ID")
    # Cancellation may overtake the original request on a different connection.
    if len(_recent) >= 256:
        _recent.pop(next(iter(_recent)))
    _recent[key] = time.monotonic()+30
    if key in _active:
        _active[key].cancel()


async def setup_scope(request: Request):
    key = _key(request)
    if not key:
        yield
        return
    if _recent.get(key, 0) > time.monotonic() or key in _active:
        raise HTTPException(409, "OBS setup unavailable")
    setup = _active[key] = Setup()
    token = _current.set(setup)
    async def watch_disconnect():
        while not setup.stop.is_set():
            await asyncio.sleep(.1)
            if await request.is_disconnected():
                setup.cancel()
                break
    watcher = asyncio.create_task(watch_disconnect())
    try:
        yield
    finally:
        watcher.cancel()
        _active.pop(key,None)
        _current.reset(token)
