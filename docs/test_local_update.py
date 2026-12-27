"""Run from project root with python/python.exe -B docs/test_local_update.py."""
import asyncio
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.features.demo_analysis import api, cs2_item_catalog as catalog
from app.recording.obs_targets import resolve_obs_targets
from app.cosmetics_skin_plan import map_item_statuses
from app.demo_voice_hud import inject_voice_payload, read_inline_vpk, VOICE_SCRIPT_PATH

async def resolve(path):
    if path == "missing.dem":
        raise ValueError(path)
    return Path(path)

def parse(path, *_):
    if path == "bad.dem":
        raise RuntimeError(path)
    return {"clips": []}

with patch.object(api, "resolve_uploaded_demo_path_async", resolve), patch.object(api, "analyze_demo_sync", parse), patch.object(api, "load_config", lambda: SimpleNamespace(ai_mode=False)):
    req = api.BatchParseRequest(paths=["missing.dem","good.dem","bad.dem","last.dem"], target_player="one")
    result = asyncio.run(api.parse_demo_batch(req))
    assert [m["demo_index"] for m in result["matches"]] == [1,3]
    assert [m["index"] for m in result["failed"]] == [0,2]
    req.paths = ["bad.dem","missing.dem"]
    assert len(asyncio.run(api.parse_demo_batch(req))["failed"]) == 2

sid = "76561198000000001"
other = "76561198000000002"
class Parser:
    def parse_event(self, name):
        return {"user_steamid":[sid],"oldname":["old"],"newname":["new"]}
    def parse_ticks(self, fields, ticks):
        rows = [dict(tick=t, steamid=sid, name="old", entity_id=91, is_alive=True,
                     **{fields[2]:2,fields[3]:91,fields[4]:False}) for t in ticks if t >= 12 and len(fields)>1]
        return {k:[r[k] for r in rows] for k in rows[0]} if rows else {}

target = dict(name="new",steamid64="",seek_tick=2,start_tick=10,end_tick=17)
r = resolve_obs_targets("",[target],parser=Parser())[0]
assert r["steamid64"] == sid and r["start_tick"] == r["seek_tick"] == 12
try:
    resolve_obs_targets("",[dict(target, steamid64=other)],parser=Parser())
except ValueError:
    pass
else:
    raise AssertionError("known ID replaced")
with patch.object(catalog, "load_cs2_item_catalog", lambda: {"bases":{"7":{"id":42,"model":"ak47","image":"/old"}}}):
    item = catalog.resolve_cs2_item(7,99999)
    assert item["paint"] == 99999 and item["id"] == 0 and not item["catalog_exact"] and "#99999" in item["name_en"]
plan = {"items":[{"slot_key":"t:7","original":{"def_index":7}}]}
rows = map_item_statuses(plan,[dict(item_id64="0",definition_index=7,team=t) for t in ("T","CT")])
assert rows[0]["slot_key"] == "t:7" and not rows[1]["slot_key"]
template = Path("pov/pov_advanced_playback_template.vpk").read_bytes()
out = read_inline_vpk(inject_voice_payload(template,b"[]"))
assert out[VOICE_SCRIPT_PATH].count(b"advancedOptionButtons.radar =") == 1
assert all(out[k] == v for k,v in read_inline_vpk(template).items() if k != VOICE_SCRIPT_PATH)
class Conflict(Parser):
    def parse_event(self, name):
        return {"user_steamid":[sid,other], "oldname":["new","new"]}

try:
    resolve_obs_targets("",[target],parser=Conflict())
except ValueError as exc:
    assert "SteamID" in str(exc)
else:
    raise AssertionError("ambiguous rename accepted")

from tempfile import TemporaryDirectory
from app.demo_db import DemoDB

async def repeat_analysis():
    with TemporaryDirectory() as folder:
        db = DemoDB(Path(folder)/"test.sqlite")
        await db.init_db()
        await db.upsert_custom_skin_plan("demo.dem", sid, plan)
        saved = await db.get_custom_skin_plan("demo.dem", sid)
        for i in range(2):
            await db.clear_result("demo.dem")
            await db.save_result("demo.dem", {"players":{}, "version": i})
            assert await db.get_custom_skin_plan("demo.dem", sid) == saved
        assert len(await db.list_custom_skin_plans_for_demo("demo.dem")) == 1

asyncio.run(repeat_analysis())
print("Batch, OBS, paint, team, playback VPK and repeated analysis DB checks passed")
