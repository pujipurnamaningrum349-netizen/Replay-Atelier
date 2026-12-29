"""Local update trust checks, no network, no installer launch."""
import io
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app import update_info as updates

REPO = "example/Replay-Atelier"
BASE = f"https://github.com/{REPO}/releases"
VERSION = "2.9.8"
NAME = f"Replay-Atelier-Setup-{VERSION}.exe"
DIGEST = "e" * 64
TAG_PAGE = f"{BASE}/tag/v{VERSION}"
ASSET = f"{BASE}/download/v{VERSION}/{NAME}"


def response(url, payload=b"", status=200, **headers):
    item = io.BytesIO(payload)
    item.status = status
    item.headers = headers
    item.url = url
    item.geturl = lambda: url
    return item


def assets(*, page=TAG_PAGE, checksum=None, source="https://release-assets.githubusercontent.com/f", size=20):
    return [
        response(page),
        response(source, checksum if checksum is not None else f"{DIGEST}  {NAME}\r\n".encode()),
        response(source, b"M", 206, **{"Content-Range": f"bytes 0-0/{size}"}),
    ]


class Updates(unittest.TestCase):
    def setUp(self):
        for ctx in (patch.object(updates, "resolve_update_repo", return_value=REPO),
                    patch.object(updates, "_github_api_token", return_value=None),
                    patch.object(updates, "_api_retry_at", 0)):
            ctx.start()
            self.addCleanup(ctx.stop)

    def test_rate_limit_then_download_uses_one_rest_request(self):
        for status in (403, 429):
            with self.subTest(status=status):
                updates._api_retry_at = 0
                error = urllib.error.HTTPError("https://api.github.com/", status, "slow down",
                                               {"Retry-After": "100"}, None)
                with patch.object(updates.urllib.request, "urlopen",
                                  side_effect=[error, response(TAG_PAGE), *assets()]) as opened:
                    self.assertEqual(updates._fetch_direct_release()["tag_name"], "v2.9.8")
                    self.assertEqual(updates._verified_release(VERSION), (ASSET, DIGEST, 20))
                    requests = [call.args[0] for call in opened.call_args_list]
                    self.assertEqual(sum(req.host == "api.github.com" for req in requests), 1)
                    self.assertEqual(requests[-2].full_url, f"{BASE}/download/v{VERSION}/SHA256SUMS.txt")
                    self.assertEqual(requests[-1].get_header("Range"), "bytes=0-0")

    def test_fail_closed_on_inconsistent_web_metadata(self):
        for batch in (
            assets(page=f"{BASE}/tag/v2.9.9"),
            assets(page="https://github.com/other/repo/releases/tag/v2.9.8"),
            assets(checksum=f"{DIGEST}  other.exe".encode()),
            assets(checksum=(f"{DIGEST}  {NAME}\n" * 2).encode()),
            assets(checksum=b"not a digest"), assets(size=0),
            assets(source="https://mirror.example/file"),
        ):
            with patch.object(updates.urllib.request, "urlopen", side_effect=batch):
                with self.assertRaises(ValueError):
                    updates._verified_web_release(VERSION)

    def test_valid_api_and_rejected_release_never_use_web_fallback(self):
        data = {"tag_name": "v2.9.8", "assets": [
            {"name": NAME, "browser_download_url": ASSET, "digest": "sha256:" + DIGEST, "size": 20}
        ]}
        with patch.object(updates, "_fetch_latest_release_dict", return_value=data), \
                patch.object(updates, "_verified_web_release") as web:
            self.assertEqual(updates._verified_release(VERSION), (ASSET, DIGEST, 20))
            for changes in ({"draft": True}, {"prerelease": True}, {"assets": []}, {"tag_name": "v2.9.7"}):
                with patch.dict(data, changes), self.assertRaises(ValueError):
                    updates._verified_release(VERSION)
            web.assert_not_called()


if __name__ == "__main__":
    unittest.main()
