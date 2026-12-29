"""Offline regression tests. Optionally pass --csgo PATH for the seven-map build matrix."""

import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app import mapfx_weather as fx
from app.chroma_main_map import build_chroma_main_map_vpk
from app.demo_voice_hud import read_inline_vpk, write_inline_vpk
from app.pov_hud_manager import PovHudManager
from app.weather_effects import normalize_weather_effect_id


class MapFXTests(unittest.TestCase):
    def test_pinned_direct_and_nested_packages_reject_mutation(self):
        data = b"verified"
        index = {"files": {"weather_effects/test.bin": {
            "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
        }}}
        body = write_inline_vpk({
            "mapfx/index.json": json.dumps(index).encode(),
            "mapfx/weather_effects/test.bin": data,
        })
        with tempfile.TemporaryDirectory() as folder, patch.dict(
            fx.PINS, {len(body): ("test", hashlib.sha256(body).hexdigest())},
        ):
            path = Path(folder) / fx.PACK
            path.write_bytes(body)
            self.assertEqual(fx.WorkshopPack(path).read("test.bin"), data)
            outer = Path(folder) / "3856473030_dir.vpk"
            outer.write_bytes(write_inline_vpk({"materials/" + fx.PACK: body}))
            self.assertEqual(fx.WorkshopPack(outer).read("test.bin"), data)
            path.write_bytes(body[:-1] + bytes([body[-1] ^ 1]))
            with self.assertRaises(ValueError):
                fx.WorkshopPack(path)

    def test_only_validated_snow_variants(self):
        def branch(label):
            return {"entities": {"day-6": {"status": "validated", "id": label}},
                    "outputs": {"day-dry-6": {"status": "validated"}}}

        def selected():
            profile = fx.snow_manifest(catalog, "de_cache")["maps"]["de_cache"]
            return profile["loose_outer_replacements"][0]["id"]

        catalog = dict(source={}, ground={"day-dry": []}, **branch("legacy"))
        self.assertEqual(selected(), "legacy")
        catalog["frost_variants"] = dict(schema_version=1, **branch("frost"))
        self.assertEqual(selected(), "frost")
        catalog["frost_variants"]["entities"]["day-6"]["status"] = "candidate"
        with self.assertRaises(ValueError):
            selected()

    def test_missing_pack_falls_back_without_using_candidate_snow(self):
        with tempfile.TemporaryDirectory() as folder:
            csgo = Path(folder) / "csgo"
            csgo.mkdir()
            for weather in ("rain", "snow", "sleet"):
                self.assertIsNone(fx.resolve_weather_assets(csgo, Path(folder) / "empty-pov", "de_dust2", weather))
            self.assertIsNone(fx.resolve_weather_assets(csgo, ROOT / "pov", "de_cache", "default"))
            self.assertEqual(normalize_weather_effect_id(" SLEET "), "sleet")
            self.assertIsNone(PovHudManager(None).incompatible_weather_map(Path("unused"), "default"))

    def test_installer_pack_preferred_and_workshop_fallback(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            csgo = root / "steamapps/common/CS2/game/csgo"
            installed = root / "pov/weather_effects" / fx.PACK
            workshop = root / "steamapps/workshop/content/730" / fx.ITEM / f"{fx.ITEM}_dir.vpk"
            for file in (installed, workshop):
                file.parent.mkdir(parents=True)
                file.touch()
            with patch.object(fx, "WorkshopPack", side_effect=[installed, ValueError("invalid"), workshop]), \
                    patch.object(fx, "_workshop_assets", side_effect=lambda pack, *_: pack):
                for expected in (installed, workshop):
                    self.assertEqual(fx.resolve_weather_assets(csgo, root / "pov", "de_mirage", "snow"), expected)

    def test_particle_conflicts_and_hud_preservation(self):
        original = {"panorama/test.vjs_c": b"hud"}
        effect = fx.WeatherAssets({}, None, "test", {fx.FLAKE: b"flake"})
        merged = effect.compose_layers(write_inline_vpk(original))
        self.assertEqual(read_inline_vpk(merged), {**original, fx.FLAKE: b"flake"})
        with self.assertRaises(ValueError):
            effect.compose_layers(write_inline_vpk({fx.FLAKE: b"other"}))


def build_matrix(csgo):
    """Read installed maps only. The builder checks each output against its pinned digest."""
    for name in fx.RAIN_PARTICLE_MAP_PATHS:
        results = {}
        for mode in ("rain", "snow", "sleet"):
            with tempfile.TemporaryDirectory(prefix="atelier-mapfx-test-") as staging:
                folder = Path(staging)
                assets = fx.resolve_weather_assets(csgo, ROOT / "pov", name, mode, folder)
                assert assets and assets.root, (name, mode)
                build = build_chroma_main_map_vpk(
                    csgo_dir=csgo, payload_root=assets.root, manifest=assets.manifest,
                    map_name=name, output_path=folder / f"{name}.vpk",
                )
                results[mode] = build.metadata["output"]["sha256"]
                if mode != "rain":
                    layers = read_inline_vpk(assets.compose_layers(None))
                    assert fx.FLAKE in layers
                    assert (fx.RAIN_PARTICLE_MAP_PATHS[name] in layers) == (mode == "sleet")
                print(name, mode, assets.version, results[mode], flush=True)
        assert results["rain"] == results["sleet"] != results["snow"]


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--csgo":
        build_matrix(Path(sys.argv[2]).resolve(strict=True))
    else:
        unittest.main()
