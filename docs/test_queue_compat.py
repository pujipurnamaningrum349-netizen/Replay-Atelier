"""Run from the source root with CS2_INSIGHT_DATA_DIR set to a temporary directory."""
import asyncio
from contextlib import closing
from pathlib import Path
import sqlite3
import sys
import tempfile
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.demo_db import DemoDB
from app.montage_db import MontageDB
from app.api import recorded_clips as clips
from app.features.demo_analysis import auto_preparse
from app.features.demo_library.clip_search import search_filter
from app.recording_background import ProcessAudioMuter
from app.recording.api import ClipCaptureSettings
from app.atelier_recording_queue import _clip_config, _recording_pov_options
from app.env_utils import AppConfig


async def check_library(folder):
    path = folder / "local.db"
    db, media = DemoDB(path), MontageDB(path)
    await db.init_db()
    await media.init_tables()
    with closing(sqlite3.connect(path)) as conn, conn:
        for i in range(1, 9):
            conn.execute("INSERT INTO demo_files(id,path,filename,added_at,cached_path,status) VALUES(?,?,?,?,?,?)",
                         (i, f"{i}.dem", f"{i}.dem", "today", f"cached-{i}.dem", "loaded" if i == 1 else "done"))
        conn.execute("""INSERT INTO demo_player_stats(demo_id,demo_path,player_name,normalized_name,steam_id64,indexed_at)
                        VALUES(1,'1.dem','Hero_测试','hero_测试','76561199900000001','today')""")
        for term in ["HERO", "hero_测试", "测试", "76561199900000001", "1.dem"]:
            sql, args = search_filter(term, {})
            assert conn.execute("SELECT id FROM demo_files d WHERE " + sql, args).fetchall() == [(1,)]
    with patch.object(auto_preparse, "demo_db", db), patch.object(auto_preparse, "schedule_demo_auto_analysis", return_value=True) as schedule:
        assert await auto_preparse.schedule_unanalyzed_library_demos() == 8
        assert schedule.call_args_list[0].args == (1,)
    assert (await db.cut_metadata(1, "1.dem"))["all_players"][0]["name"] == "Hero_测试"
    file = folder / "test.mp4"
    file.touch()
    old_id = await media.insert_recorded_clip(clip_id="old", demo_path="cached-1.dem", demo_filename="1.dem",
        player_name="player", output_path=str(file), duration_sec=3, clip_meta={"planned_segments":[
            {"target_player_name":"player", "target_steamid64":"100","start_tick":200, "end_tick":400, "anchor_ticks":[222]}]})
    with patch.object(clips, "montage_db", media):
        query = clips.ClipLookup(key="a",demo_path="1.dem",steam="100",ticks=[222])
        assert (await clips.similar_recordings([query]))["a"][0]["path"] == str(file)
        query.ticks, query.start, query.end = [], 210, 400
        assert "a" in await clips.similar_recordings([query])
        query.steam = "200"
        assert not await clips.similar_recordings([query])
        query.steam = "100"
        second = folder / "second.mp4"
        second.touch()
        await media.insert_recorded_clip(clip_id="new", demo_path="1.dem", demo_filename="1.dem",
            player_name="player", output_path=str(second), duration_sec=3)
        async def locate():
            with patch.object(clips, "attach_video_info", AsyncMock(side_effect=lambda rows: rows)):
                return await clips.list_recorded_clips(limit=1, offset=0, existing_only=True,
                    sort_by="id", direction="desc", locate_id=old_id)
        page = await locate()
        assert page["total"] == 2 and len(page["items"]) == 1 and page["items"][0]["id"] != old_id
        assert page["located"]["id"] == old_id and page["located"]["library_demo_id"] == 1
        file.unlink()
        assert "located" not in await locate()
        assert not await clips.similar_recordings([query])


def check_audio():
    calls = []
    def mixer(targets, mute, state):
        calls.append((targets, mute))
        if len(calls) == 2:
            state[(11,"first")] = False
            state[(11,"already-muted")] = True
            state[(22,"other")] = True
    guard = ProcessAudioMuter(set_mute=mixer,find_pids=lambda:{11,22})
    guard.poll()
    assert not guard._muted_pids
    guard.poll()
    assert guard._muted_pids == {11,22}
    guard.restore()
    assert calls[-1] == ({11},False)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(check_library(Path(folder)))
    check_audio()
    cfg = AppConfig()
    before = cfg.model_dump()
    settings = ClipCaptureSettings(recording_weather_effect="sleet", pov_voice_mode="mute",
                                   spec_show_xray=False, pov_enabled=False, input_hud_enabled=False)
    local = _clip_config(cfg, settings.model_dump(exclude_none=True))
    assert _recording_pov_options(local).weather_effect_id == "sleet"
    assert cfg.model_dump() == before
    print("Queue, roster, old library, per-cut overrides, duplicate lookup and mixer simulation passed")
