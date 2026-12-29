"""Exercise the installer transfer without network access or running installers."""
import hashlib
import io
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app import update_info as updates

DATA = b"MZ" + bytes(range(250)) * 720
URL = "https://github.com/example/repo/releases/download/v2.9.9/setup.exe"
MIRROR = "https://mirror.example/" + URL


def response(body, start=None):
    stream = io.BytesIO(body)
    stream.status = 200 if start is None else 206
    stream.headers = {"Content-Length": str(len(DATA) - (start or 0))}
    if start is not None:
        stream.headers["Content-Range"] = f"bytes {start}-{len(DATA)-1}/{len(DATA)}"
    return stream


class Transfer(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.target = Path(temp.name) / "setup.exe"
        self.part = self.target.with_suffix(".exe.part")
        updates._download_cancel.clear()
        self.addCleanup(updates._download_cancel.clear)
        for ctx in (patch.object(updates, "_UPDATE_DOWNLOAD_DIR", self.target.parent),
                    patch.object(updates, "_download_state", {"status": "downloading"})):
            ctx.start()
            self.addCleanup(ctx.stop)

    def transfer(self, replies, urls=(URL, MIRROR), expected="downloaded"):
        with patch.object(updates.urllib.request, "urlopen", side_effect=replies) as get:
            updates._run_download_worker(list(urls), self.target, "2.9.9", hashlib.sha256(DATA).hexdigest(), len(DATA))
        state = updates.get_update_download_status()
        self.assertEqual(state["status"], expected, state)
        if expected == "downloaded":
            self.assertEqual(self.target.read_bytes(), DATA)
            self.assertFalse(self.part.exists())
        else:
            self.assertFalse(self.target.exists())
        return [(c.args[0].full_url, c.args[0].get_header("Range")) for c in get.call_args_list]

    def test_short_eof_resumes_on_other_source(self):
        requests = self.transfer([response(DATA[:123]), response(DATA[123:], 123)])
        self.assertEqual(requests, [(URL, None), (MIRROR, "bytes=123-")])

    @staticmethod
    def ranged(req, **kwargs):
        start, end = map(int, req.get_header("Range")[6:].split("-"))
        stream = response(DATA[start:end + 1], start)
        stream.headers = {"Content-Range": f"bytes {start}-{end}/{len(DATA)}",
                          "Content-Length": str(end + 1 - start)}
        return stream

    @patch.object(updates, "_BLOCK_SIZE", 8192)
    def test_parallel_out_of_order_and_resume_truncated_block(self):
        self.part.write_bytes(DATA[:123])
        later = threading.Event()
        def fetch(req, **kwargs):
            stream = self.ranged(req)
            if req.get_header("Range") == "bytes=123-8314":
                later.wait(1)
                stream.truncate(2345)
            else:
                later.set()
            return stream
        with patch.object(updates.urllib.request, "urlopen", side_effect=fetch) as get:
            updates._parallel_download([URL, MIRROR], self.part, len(DATA))
        self.assertEqual(self.part.read_bytes(), DATA)
        self.assertIn("bytes=2468-8314", [r.args[0].get_header("Range") for r in get.call_args_list])

    @patch.object(updates, "_BLOCK_SIZE", 8192)
    def test_parallel_cancel_keeps_only_contiguous_prefix(self):
        self.part.write_bytes(DATA[:200])
        later = threading.Event()
        def fetch(req, **kwargs):
            if req.get_header("Range") == "bytes=200-8391":
                later.wait(1)
                updates.cancel_update_download()
                raise TimeoutError()
            later.set()
            return self.ranged(req)
        with patch.object(updates.urllib.request, "urlopen", side_effect=fetch):
            updates._parallel_download([URL, MIRROR], self.part, len(DATA))
        self.assertEqual(self.part.read_bytes(), DATA[:200])

    @patch.object(updates, "_BLOCK_SIZE", 8192)
    def test_parallel_ignored_range_falls_back_to_single_stream(self):
        def fetch(req, **kwargs):
            if not req.get_header("Range"):
                raise updates._SlowTransfer("slow")
            if req.get_header("Range") == "bytes=1024-":
                return response(DATA[1024:], 1024)
            return response(DATA)
        self.part.write_bytes(DATA[:1024])
        def receive(*a, **kw):
            if kw["allow_parallel"]:
                raise updates._SlowTransfer("slow")
            return original(*a, **kw)
        original = updates._receive_installer
        with patch.object(updates, "_receive_installer", side_effect=receive):
            self.transfer(fetch)

    @patch.object(updates, "_BLOCK_SIZE", 8192)
    def test_fast_stream_stays_open_and_slow_stream_fans_out(self):
        clock = updates.time.monotonic
        for slow in (False, True):
            with self.subTest(slow=slow):
                def fetch(req, **kwargs):
                    if req.get_header("Range"):
                        return self.ranged(req)
                    stream = response(DATA)
                    initial = stream.read1
                    def read(n):
                        data = initial(n)
                        if slow:
                            timer.return_value = clock() + 3
                        return data
                    stream.read1 = read
                    return stream
                with patch.object(updates.time, "monotonic", return_value=clock()) as timer:
                    calls = self.transfer(fetch)
                self.assertEqual(len(calls) > 1, slow)
                self.target.unlink()

    @patch.object(updates, "_BLOCK_SIZE", 8192)
    def test_parallel_result_is_still_verified_before_install(self):
        self.part.write_bytes(b"MZ?")
        def receive(*a, **kw):
            if kw["allow_parallel"]:
                raise updates._SlowTransfer("slow")
            raise ValueError("no more sources")
        with patch.object(updates, "_receive_installer", side_effect=receive):
            self.transfer(self.ranged, expected="error")
        self.assertFalse(self.part.exists())

    def test_mirror_refresh_does_not_block_start(self):
        release, done = threading.Event(), threading.Event()
        def refresh():
            release.wait(2)
            done.set()
        with patch.object(updates, "_fetch_remote_mirror_presets", side_effect=refresh) as fetch, \
             patch.object(updates, "_mirror_refresh", None), patch.object(updates, "_remote_mirrors_cache", None), \
             patch.object(updates, "_remote_mirrors_expiry", 0), patch.dict(os.environ, CS2_INSIGHT_UPDATE_MIRROR_PRESETS=""):
            try:
                self.assertEqual(updates._builtin_mirror_prefixes(), updates._BUILTIN_MIRROR_PREFIXES)
                updates._builtin_mirror_prefixes()
                self.assertFalse(done.is_set())
            finally:
                release.set()
                done.wait(1)
            fetch.assert_called_once()

    def test_slow_source_switches_after_window(self):
        with patch.object(updates.time, "monotonic", side_effect=[0, 5, 6, 6.1]):
            calls = self.transfer([response(DATA), response(DATA[131072:], 131072)])
        self.assertEqual(calls, [(URL, None), (MIRROR, "bytes=131072-")])

    def test_single_source_does_not_drop_slow_stream(self):
        with patch.object(updates.time, "monotonic", side_effect=[0, 5, 10]):
            self.assertEqual(self.transfer([response(DATA)], [URL]), [(URL, None)])

    def test_slow_fallback_when_other_source_fails(self):
        with patch.object(updates.time, "monotonic", side_effect=[0, 5, 6, 12]):
            calls = self.transfer([response(DATA), TimeoutError(), response(DATA[131072:], 131072)])
        self.assertEqual(calls[-1], (URL, "bytes=131072-"))

    def test_invalid_range_never_overwrites_partial(self):
        self.part.write_bytes(DATA[:100])
        self.transfer([response(DATA[101:], 101), response(DATA[100:], 100)])

    def test_ignored_range_restarts_cleanly_if_only_source(self):
        self.part.write_bytes(DATA[:100])
        self.transfer([response(DATA)], [URL])

    def test_html_cannot_replace_partial(self):
        self.part.write_bytes(DATA[:100])
        self.transfer([response(b"<html>")], [URL], "error")
        self.assertEqual(self.part.read_bytes(), DATA[:100])

    def test_stalled_read_clears_old_speed(self):
        updates._download_state["bytes_per_second"] = 12345
        with patch.object(updates, "_last_byte_at", 1), patch.object(updates.time, "monotonic", return_value=4):
            self.assertEqual(updates.get_update_download_status()["bytes_per_second"], 0)

    def test_keep_progress_when_all_sources_disconnect(self):
        self.transfer([response(DATA[:12]), TimeoutError()], [URL], "error")
        self.assertEqual(self.part.read_bytes(), DATA[:12])

    def test_reject_corrupt_file_and_retry_clean(self):
        self.part.write_bytes(b"MZ?")
        calls = self.transfer([response(DATA[3:], 3), response(DATA)], [URL])
        self.assertEqual(calls[-1], (URL, None))
        self.target.unlink()
        self.transfer([response(DATA[:-1] + b"!") for _ in range(2)], [URL], "error")
        self.assertFalse(self.part.exists())

    def test_cancel_during_read(self):
        def cancel(*args, **kwargs):
            updates.cancel_update_download()
            return response(DATA)
        self.assertEqual(self.transfer(cancel, expected="cancelled"), [(URL, None)])

    def test_completed_part_is_verified_without_request(self):
        self.part.write_bytes(DATA)
        self.assertEqual(self.transfer([]), [])

    def test_allowed_sources(self):
        extra = [prefix + "/" + URL for prefix in updates._EXTRA_DOWNLOAD_MIRRORS]
        for mode, expected in (("off", [URL]), ("on", [MIRROR, *extra]), ("auto", [URL, MIRROR, *extra]),
                               ("custom", [URL, MIRROR])):
            with patch.object(updates, "_resolve_mirror_plan", return_value=(mode, ("https://mirror.example",))):
                with patch.dict(os.environ, CS2_INSIGHT_UPDATE_MIRROR_PRESETS=""):
                    self.assertEqual(updates._download_candidate_urls(URL, None), expected)
                with patch.dict(os.environ, CS2_INSIGHT_UPDATE_MIRROR_PRESETS="https://mirror.example"):
                    self.assertEqual(updates._download_candidate_urls(URL, None), [s for s in expected if s not in extra])

    @patch.object(updates, "_PROBE_BYTES", 32768)
    def test_first_valid_sample_wins_without_waiting_for_stalled_host(self):
        blocked = threading.Event()
        release = threading.Event()
        done = threading.Event()
        def fetch(req, **kwargs):
            if req.get_header("Range") == "bytes=0-32767":
                if req.full_url == URL:
                    blocked.set()
                    release.wait(2)
                    done.set()
                    raise TimeoutError()
                self.assertTrue(blocked.wait(1))
                sample = response(DATA[:32768], 0)
                sample.headers = {"Content-Range": f"bytes 0-32767/{len(DATA)}", "Content-Length": "32768"}
                return sample
            self.assertEqual(req.full_url, MIRROR)
            return response(DATA)
        try:
            requests = self.transfer(fetch)
            self.assertFalse(done.is_set())
            self.assertEqual(requests[-1], (MIRROR, None))
        finally:
            release.set()
            done.wait(1)

    @patch.object(updates, "_PROBE_BYTES", 32768)
    def test_probes_begin_at_saved_offset_and_do_not_write_sample_bytes(self):
        self.part.write_bytes(DATA[:10])
        def fetch(req, **kwargs):
            if req.get_header("Range") == "bytes=10-32777":
                sample = response(b"?" * 32768, 10)
                if req.full_url == MIRROR:
                    sample.headers = {"Content-Range": f"bytes 10-32777/{len(DATA)}", "Content-Length": "32768"}
                return sample
            self.assertEqual(req.get_header("Range"), "bytes=10-")
            self.assertEqual(req.full_url, MIRROR)
            return response(DATA[10:], 10)
        self.transfer(fetch)

    def test_cancellation_during_race_never_starts_real_download(self):
        def cancel(req, **kwargs):
            updates.cancel_update_download()
            raise TimeoutError()
        with patch.object(updates, "_PROBE_BYTES", 32768):
            requests = self.transfer(cancel, expected="cancelled")
        self.assertTrue(requests)
        self.assertTrue(all(r == "bytes=0-32767" for _, r in requests))

    def test_slower_source_replaced_by_fastest_remaining_source(self):
        third = "https://other.example/" + URL
        with patch.object(updates, "_PROBE_BYTES", 8192), \
             patch.object(updates, "_rank_sources", side_effect=[[URL, MIRROR, third], [third, URL, MIRROR]]) as race, \
             patch.object(updates.time, "monotonic", side_effect=[0, 5, 6, 6.1]):
            calls = self.transfer([response(DATA), response(DATA[131072:], 131072)], [URL, MIRROR, third])
        self.assertEqual(calls, [(URL, None), (third, "bytes=131072-")])
        self.assertEqual(race.call_args.args[1], 131072)

    def test_retest_after_interrupted_transfer_uses_new_offset(self):
        third = "https://other.example/" + URL
        with patch.object(updates, "_rank_sources", side_effect=[[URL, MIRROR, third], [third, MIRROR]]) as race:
            requests = self.transfer([response(DATA[:12568]), response(DATA[12568:], 12568)], [URL, MIRROR, third])
        self.assertEqual(race.call_args.args, ([MIRROR, third], 12568, len(DATA)))
        self.assertEqual(requests, [(URL, None), (third, "bytes=12568-")])

    def test_retest_keeps_current_source_if_it_wins_again(self):
        def rank(urls, start, size):
            if start:
                updates._download_state.update(phase="testing", download_url=None)
            return urls
        with patch.object(updates, "_PROBE_BYTES", 8192), patch.object(updates, "_rank_sources", side_effect=rank), \
             patch.object(updates.time, "monotonic", side_effect=[0, 5, 6, 6.1]):
            self.assertEqual(self.transfer([response(DATA)]), [(URL, None)])
        self.assertEqual(updates.get_update_download_status()["download_url"], URL)


if __name__ == "__main__":
    unittest.main()
