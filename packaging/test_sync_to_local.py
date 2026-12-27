"""Exercise the Windows sync script against isolated source and runtime trees."""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("sync_to_local.ps1").resolve()


class SyncTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="replay-sync-")
        self.addCleanup(temp.cleanup)
        self.src = Path(temp.name) / "source"
        self.dst = Path(temp.name) / "runtime"
        for folder in (self.src, self.dst):
            (folder / "web/assets").mkdir(parents=True)
        self.put(self.src, "web/index.html", '<script src="./assets/main-12345678.js"></script>')
        self.put(self.src, "web/assets/main-12345678.js", 'import("./lazy-AbCdEf01.js")')

    @staticmethod
    def put(root, name, data):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data.encode("utf-8"))

    def sync(self, *args, expected=0, target=None):
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT),
             "-SourceDir", str(self.src), "-TargetDir", str(target or self.dst), *args],
            capture_output=True, timeout=45,
        )
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout

    def test_sensitive_files_and_line_endings(self):
        protected = [
            "fake.key", "keys/test.PEM", "cert.pfx", "private.p12", "id_rsa",
            ".env.local", ".npmrc", "cs2-insight.config.json", "nested/credentials.json",
            "nested/secrets.yaml", "app.local.json", "local-data/user.json", "data/user.txt",
            "python/runner.py", "test.db", "test.db-wal", "game.dem", "dist/setup.exe",
            "program.dll", ".git/config", "tools/binary", "video.mp4", "logs/test.log",
        ]
        for name in protected:
            self.put(self.src, name, "source")
            self.put(self.dst, name, "keep")
        self.put(self.src, "eol.txt", "line\n")
        self.put(self.dst, "eol.txt", "line\r\n")
        contract = "queue-update/backend/app/features/lite_cut/contracts/lite_cut_project_contract.json"
        self.put(self.src, contract, "{}")
        self.sync("-CheckOnly", expected=1)
        self.assertFalse((self.dst / contract).exists())
        self.sync()
        for name in protected:
            self.assertEqual((self.dst / name).read_bytes(), b"keep", name)
        self.assertEqual((self.dst / "eol.txt").read_bytes(), b"line\r\n")
        self.assertEqual((self.dst / contract).read_bytes(), b"{}")
        self.sync("-CheckOnly")

    def test_archive_only_unreferenced_build_files(self):
        keep = {
            "lazy-AbCdEf01.js": 'import("./deep-xY_12-34.js");',
            "deep-xY_12-34.js": 'import("./lazy-AbCdEf01.js");',
            "style-1234aBcD.css": ".test{}",
            "extra-abcdefgh.js": "// referenced by local plugin",
            "plugin.js": 'import("./extra-abcdefgh.js")',
            "manual.txt": "personal", "local.db": "private", "custom.js": "custom",
        }
        self.put(self.src, "web/assets/current.css", '@import "style-1234aBcD.css";')
        for name, body in keep.items():
            self.put(self.dst, "web/assets/" + name, body)
        stale = "web/assets/unused-qwer9876.js"
        self.put(self.dst, stale, "old content")
        self.assertIn(b"[ARCHIVE]", self.sync("-DryRun", "-CleanStaleWebAssets"))
        self.assertFalse((self.dst / "web/index.html").exists())
        self.sync()
        self.sync("-CheckOnly", "-CleanStaleWebAssets")
        self.assertTrue((self.dst / stale).exists())
        self.assertFalse((self.dst / "backups").exists())
        self.sync("-CleanStaleWebAssets")
        for name, body in keep.items():
            self.assertEqual((self.dst / "web/assets" / name).read_text(), body, name)
        self.assertFalse((self.dst / stale).exists())
        backups = list((self.dst / "backups/web-assets").glob("*/*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_bytes(), b"old content")
        shutil.copyfile(backups[0], self.dst / stale)
        self.assertEqual((self.dst / stale).read_bytes(), b"old content")

    def test_same_directory_guard(self):
        self.sync("-CheckOnly", expected=1, target=self.src)

    def test_incomplete_web_tree_does_not_archive(self):
        (self.src / "web/index.html").unlink()
        self.put(self.dst, "web/assets/old-abc12345.js", "keep")
        self.sync("-CleanStaleWebAssets")
        self.assertTrue((self.dst / "web/assets/old-abc12345.js").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
