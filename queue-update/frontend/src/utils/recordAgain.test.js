/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import {
  analysisContextFromRecord,
  analysisViewFromClipMeta,
  keepEdits,
  mediaEdits,
  resultEdits,
  rebuildMediaEdit,
  resolveAnalysisPlayerKey,
} from "./recordAgain.js";

it("uses verified source aliases for old edits and the saved output for cached Demo paths", () => {
  const edit = { id: "original", demoPath: "D:/games/demo.dem", demoFilename: "demo.dem" };
  const item = { id: 51, demo_path: "D:/cache/hash.dem", demo_filename: "demo.dem" };
  keepEdits([{ success: true, recorded_clip_id: 51, _queueItem: edit, output_path: "E:/film.mp4" }]);
  expect(mediaEdits(item)).toBeFalsy();
  expect(mediaEdits(item, { demo_paths: ["d:/Games/demo.dem"] })).toEqual([edit]);
  expect(mediaEdits({ ...item, output_path: "e:/FILM.mp4" })).toEqual([edit]);
});

it("restores a single split kill identically from both entries and keeps the parent once for a batch", () => {
  const parent = { id: "all", demoPath: "demo.dem", clipData: { category: "highlight", kill_ticks: [10, 20, 30] } };
  const results = [10, 20].map(tick => ({
    recorded_clip_id: tick, success: true, _queueItems: [parent], kill_fragment: { tick },
  }));
  keepEdits(results);
  const file = mediaEdits({ id: 20, demo_path: "demo.dem", kill_fragment: { tick: 20 } });
  expect(file).toEqual(resultEdits([results[1]]));
  expect(file[0]).toMatchObject({ separateKills: true, keepKillMontage: false, omittedFragmentTicks: [10, 30] });
  expect(resultEdits(results)).toEqual([parent]);
});

describe("recordAgain analysis helpers", () => {
  it("maps recorded clip metadata to the originating demo analysis view", () => {
    expect(analysisViewFromClipMeta({
      timeline_source: "round_timeline_event",
      round: 18,
    })).toEqual({ tab: "highlights", highlightView: "rounds", round: 18 });

    expect(analysisViewFromClipMeta({
      compilation_kind: "weapon_kills",
      round: null,
    })).toEqual({ tab: "highlights", highlightView: "weapons", round: null });

    expect(analysisViewFromClipMeta({
      category: "highlight",
      round: 6,
    })).toEqual({ tab: "highlights", highlightView: "clips", round: 6 });
  });

  it("extracts demo path, library demo id, and player identity for analysis return", () => {
    const ctx = analysisContextFromRecord({
      id: 22,
      library_demo_id: 7,
      demo_path: "C:/demos/e065.dem",
      demo_filename: "e065.dem",
      player_name: "dreamk1ller",
      target_steam_id: "76561199229363729",
      category: "timeline",
      round: 18,
    });
    expect(ctx).toEqual({
      recordedClipId: 22,
      demoId: 7,
      demoPath: "C:/demos/e065.dem",
      demoFilename: "e065.dem",
      targetPlayer: "dreamk1ller",
      targetSteamId: "76561199229363729",
      view: { tab: "highlights", highlightView: "rounds", round: 18 },
    });
  });

  it("resolves analysis player key by steamId before player name fallback", () => {
    const players = [
      { name: "Duuu u", steamid: "76561199756700054" },
      { name: "dreamk1ller", steamid: "76561199229363729" },
    ];
    expect(resolveAnalysisPlayerKey(players, null, "old_alias", "76561199229363729")).toBe("steamid:76561199229363729");
    expect(resolveAnalysisPlayerKey(players, null, "Duuu u", "")).toBe("steamid:76561199756700054");
  });

  it("rebuilds timeline_kill edits without turning them into free_range items", () => {
    const rebuilt = rebuildMediaEdit({
      id: 22,
      clip_id: "tl_r18-t95189-kill-32",
      category: "timeline",
      request_type: "timeline_kill",
      timeline_source: "round_timeline_event",
      timeline_record_kind: "kill",
      round: 18,
      player_name: "dreamk1ller",
      weapon_used: "AWP",
      kill_ticks: [95189],
      victims: ["Duuu u"],
      planned_segments: [
        { segment_index: 0, perspective: "killer", start_tick: 94997, end_tick: 95317, anchor_ticks: [95189], target_player_name: "dreamk1ller" },
        { segment_index: 1, perspective: "victim", start_tick: 94997, end_tick: 95381, anchor_ticks: [95189], target_player_name: "Duuu u", target_steamid64: "76561199756700054" },
      ],
    }, { path: "C:/demos/e065.dem", filename: "e065.dem", meta: {} });
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0].clipData.free_range).toBeUndefined();
    expect(rebuilt[0].clipData.timeline_record_kind).toBe("kill");
    expect(rebuilt[0].clipData.weapon_used).toBe("AWP");
    expect(rebuilt[0].pacing_override.victim_pov).toBe(true);
    expect(rebuilt[0].pacing_override.pre_first_sec).toBe(3);
    expect(rebuilt[0].pacing_override.post_last_sec).toBe(2);
  });

  it("rebuilds fail and timeline_death edits without turning them into free_range items", () => {
    const rebuilt = rebuildMediaEdit({
      id: 25,
      clip_id: "tl_r5-t22000-death-1",
      category: "fail",
      request_type: "fail",
      round: 5,
      player_name: "dreamk1ller",
      planned_segments: [
        { segment_index: 0, perspective: "victim", start_tick: 21808, end_tick: 22128, anchor_ticks: [22000], target_player_name: "dreamk1ller" },
        { segment_index: 1, perspective: "killer", start_tick: 21872, end_tick: 22128, anchor_ticks: [22000], target_player_name: "Enemy1", target_steamid64: "76561198000000009" },
      ],
    }, { path: "C:/demos/e065.dem", filename: "e065.dem", meta: {} });
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0].clipData.free_range).toBeUndefined();
    expect(rebuilt[0].clipData.category).toBe("fail");
    expect(rebuilt[0].clipData.death_tick).toBe(22000);
    expect(rebuilt[0].pacing_override.killer_pov).toBe(true);
  });

  it("preserves pacing and xray_split_mode on analyzed fail clips and highlight clips with victim_xray_split_mode", () => {
    const failRebuilt = rebuildMediaEdit({
      id: 26,
      clip_id: "fail-1",
      category: "fail",
      round: 5,
      player_name: "dreamk1ller",
      planned_segments: [
        { segment_index: 0, perspective: "victim", xray_override: false, start_tick: 21808, end_tick: 22192, anchor_ticks: [22000], target_player_name: "dreamk1ller" },
        { segment_index: 1, perspective: "victim", xray_override: true, start_tick: 21808, end_tick: 22192, anchor_ticks: [22000], target_player_name: "dreamk1ller" },
        { segment_index: 2, perspective: "killer", start_tick: 21872, end_tick: 22128, anchor_ticks: [22000], target_player_name: "Enemy1" },
      ],
    }, {
      path: "C:/demos/e065.dem",
      filename: "e065.dem",
      meta: {},
      clip: { clip_id: "fail-1", category: "fail", death_tick: 22000, tick_rate: 64 },
    });
    expect(failRebuilt[0].pacing_override).toMatchObject({
      killer_pov: true,
      xray_split_mode: "off_then_on",
      pre_first_sec: 3,
      post_last_sec: 3,
    });

    const hlRebuilt = rebuildMediaEdit({
      id: 27,
      clip_id: "hl-1",
      category: "highlight",
      round: 12,
      player_name: "dreamk1ller",
      kill_ticks: [10000],
      victims: ["Duuu u"],
      planned_segments: [
        { segment_index: 0, perspective: "killer", xray_override: false, start_tick: 9808, end_tick: 10128, anchor_ticks: [10000], target_player_name: "dreamk1ller" },
        { segment_index: 1, perspective: "killer", xray_override: true, start_tick: 9808, end_tick: 10128, anchor_ticks: [10000], target_player_name: "dreamk1ller" },
        { segment_index: 2, perspective: "victim", xray_override: true, start_tick: 9872, end_tick: 10128, anchor_ticks: [10000], target_player_name: "Duuu u", target_steamid64: "76561199756700054" },
        { segment_index: 3, perspective: "victim", xray_override: false, start_tick: 9872, end_tick: 10128, anchor_ticks: [10000], target_player_name: "Duuu u", target_steamid64: "76561199756700054" },
      ],
    }, {
      path: "C:/demos/e065.dem",
      filename: "e065.dem",
      meta: {},
      clip: { clip_id: "hl-1", category: "highlight", kill_ticks: [10000], victims: ["Duuu u"], victim_steamid64s: ["76561199756700054"], tick_rate: 64 },
    });
    expect(hlRebuilt[0].pacing_override.xray_split_mode).toBe("off_then_on");
    expect(hlRebuilt[0].pacing_override.victim_xray_split_mode).toBe("on_then_off");
    expect(hlRebuilt[0].segmentLayout.montage.hidden).toEqual([]);
  });
});
