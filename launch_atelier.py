"""Start the private local Free-edition server and open the Atelier workspace."""

from __future__ import annotations

import hashlib
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path


ROOT = Path(__file__).resolve().parent
PORT = 19872
ORIGIN = f"http://127.0.0.1:{PORT}"
URL = ORIGIN + "/library"
LOCAL_HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def home_for_current_build() -> str:
    try:
        build = hashlib.sha256((ROOT / "web" / "index.html").read_bytes()).hexdigest()[:16]
    except OSError:
        return URL
    return f"{URL}?build={build}"


def port_open() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=0.25):
            return True
    except OSError:
        return False


def running_atelier() -> bool:
    try:
        with LOCAL_HTTP.open(ORIGIN + "/atelier/api/status", timeout=0.6) as response:
            return json.load(response).get("product") == "replay-atelier"
    except (OSError, ValueError):
        return False


def is_new_workspace(root: Path) -> bool:
    # Check before the backend creates its database and default configuration.
    markers = ("cs2-insight.config.json", "cs2-insight.db", "library-accounts.json")
    return not (root / "backend/config.json").exists() and not any(
        (folder / marker).exists()
        for folder in (root / "local-data", root / "data", root)
        for marker in markers
    )


def main() -> int:
    open_browser = "--no-browser" not in sys.argv
    if port_open():
        if running_atelier():
            if open_browser:
                webbrowser.open(home_for_current_build())
            return 0
        print(f"Port {PORT} is already in use by another local program.")
        return 1
    data = ROOT / "local-data"
    data.mkdir(exist_ok=True)
    env = os.environ.copy()
    env.update(
        CS2_INSIGHT_ATELIER="1", CS2_INSIGHT_HOST="127.0.0.1", CS2_INSIGHT_PORT=str(PORT),
        CS2_INSIGHT_FIRST_SETUP="1" if is_new_workspace(ROOT) else "0",
        CS2_INSIGHT_DATA_DIR=str(data), CS2_INSIGHT_CONFIG=str(data / "cs2-insight.config.json"),
        CS2_INSIGHT_BUNDLE_DATA_DIR=str(ROOT / "data"),
        CS2_INSIGHT_LOG_DIR=str(data / "logs"), PYTHONUNBUFFERED="1",
    )
    env.pop("CS2_INSIGHT_WEB_ROOT", None)
    # OBS WebSocket clients use the inherited HTTP proxy unless loopback is
    # excluded. Preserve any user exclusions and keep outbound proxies intact.
    exclusions = [
        value.strip()
        for key, setting in env.items() if key.upper() == "NO_PROXY"
        for value in setting.split(",") if value.strip()
    ]
    env["NO_PROXY"] = ",".join(dict.fromkeys([*exclusions, "localhost", "127.0.0.1", "::1"]))
    script = ROOT / "backend" / "app" / "run_server.py"
    with subprocess.Popen(
        [sys.executable, "-I", str(script)], cwd=ROOT, env=env,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if not open_browser else 0,
    ) as server:
        try:
            start = time.monotonic()
            while time.monotonic() - start < 30:
                if server.poll() is not None:
                    return server.returncode or 1
                if running_atelier():
                    if open_browser:
                        webbrowser.open(home_for_current_build())
                    print(f"Replay Atelier: {URL}")
                    return server.wait()
                time.sleep(0.25)
            print("The local server did not become ready. Check local-data/logs.")
            return 1
        except KeyboardInterrupt:
            return 0
        finally:
            if server.poll() is None:
                try:
                    server.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    server.terminate()


if __name__ == "__main__":
    raise SystemExit(main())
