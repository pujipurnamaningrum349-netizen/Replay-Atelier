import { describe, expect, it } from "vitest";
import {
  canCrossDemoMergePair,
  canMergePair,
  findMergeableGroups,
  isCrossDemoMergeItem,
  mergeQueueItems,
  mergeQueueItemsCrossDemo,
  unmergeQueueItem,
} from "./queueKillMerge.js";
import { buildDtoFromQueueItem } from "../recording/buildDtoFromQueueItem.js";
import { buildRecordingQueuePayloadFromQueue } from "./recordingBatch.js";
import { useRecordingQueue } from "../stores/recordingQueueStore.js";

function makeTimelineKill(overrides = {}) {
  const round = overrides.round ?? 2;
  const tick = overrides.tick ?? round * 5000;
  return {
    id: overrides.id ?? `item_${round}_${tick}`,
    demoPath: overrides.demoPath ?? "C:/demos/mirage.dem",
    demoFilename: overrides.demoFilename ?? "mirage.dem",
    targetPlayer: overrides.targetPlayer ?? "SUNRISE",
    targetSteamId: overrides.targetSteamId ?? "76561199229363729",
    clipId: overrides.id ?? `clip_${round}_${tick}`,
    clientClipUid: overrides.id ?? `uid_${round}_${tick}`,
    clipData: {
      timeline_source: "round_timeline_event",
      timeline_record_kind: "kill",
      timeline_event_id: `ev_${round}_${tick}`,
      category: "highlight",
      map_name: overrides.map_name ?? "de_mirage",
      round,
      tick,
      victim_name: overrides.victim_name ?? `enemy_${round}`,
      victim_steamid: overrides.victim_steamid ?? `765611980000000${round}`,
      weapon: overrides.weapon ?? "deagle",
      headshot: overrides.headshot ?? true,
      demo_tick_rate: 64,
      demo_first_tick: 1,
      demo_end_tick: 120000,
      final_round: 24,
      final_round_start_tick: 100000,
      final_round_end_tick: 118000,
      ...(overrides.clipData || {}),
    },
  };
}

describe("queueKillMerge", () => {
  it("merges two same-demo timeline kills into one kill_compilation DTO and unmerges cleanly", () => {
    const r7 = makeTimelineKill({ id: "k7", round: 7, tick: 40000, victim_name: "Bob" });
    const r2 = makeTimelineKill({ id: "k2", round: 2, tick: 12000, victim_name: "Alice" });
    expect(canMergePair(r7, r2)).toBe(true);

    const groups = findMergeableGroups([r7, r2]);
    expect(groups).toHaveLength(1);
    expect(groups[0].rounds).toEqual([2, 7]);
    expect(groups[0].totalKills).toBe(2);

    const merged = mergeQueueItems([r7, r2]);
    expect(merged).not.toBeNull();
    expect(merged.mergedFromCount).toBe(2);
    expect(merged.clipData.category).toBe("compilation");
    expect(merged.clipData.compilation_kind).toBe("all_kills");
    expect(merged.clipData.timeline_source).toBeUndefined();
    expect(merged.clipData.source_rounds).toEqual([2, 7]);
    expect(merged.clipData.kill_ticks).toEqual([12000, 40000]);
    expect(merged.clipData.victims).toEqual(["Alice", "Bob"]);

    const dto = buildDtoFromQueueItem(merged, null, {});
    expect(dto.request_type).toBe("kill_compilation");
    expect(dto.events).toHaveLength(2);
    expect(dto.events[0].tick).toBe(12000);
    expect(dto.events[1].tick).toBe(40000);

    const restored = unmergeQueueItem(merged);
    expect(restored.map((item) => item.id)).toEqual(["k7", "k2"]);
  });

  it("flattens nested merges and deduplicates identical ticks", () => {
    const a = makeTimelineKill({ id: "a", round: 2, tick: 12000 });
    const b = makeTimelineKill({ id: "b", round: 7, tick: 40000 });
    const c = makeTimelineKill({ id: "c", round: 7, tick: 40000 }); // duplicate tick
    const ab = mergeQueueItems([a, b]);
    const abc = mergeQueueItems([ab, c]);
    expect(abc.mergedFromCount).toBe(3);
    expect(abc.clipData.kill_ticks).toEqual([12000, 40000]);
    expect(unmergeQueueItem(abc).map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("refuses to merge across different demos, players, deaths, or posthumous clips", () => {
    const a = makeTimelineKill({ id: "a", demoPath: "C:/demos/mirage.dem" });
    const diffDemo = makeTimelineKill({ id: "d", demoPath: "C:/demos/dust2.dem", map_name: "de_dust2" });
    const diffPlayer = makeTimelineKill({ id: "p", targetSteamId: "76561198999999999" });
    const death = makeTimelineKill({ id: "x", clipData: { timeline_record_kind: "death" } });
    const post = makeTimelineKill({ id: "post", clipData: { posthumous_mode: "victim" } });
    expect(canMergePair(a, diffDemo)).toBe(false);
    expect(canMergePair(a, diffPlayer)).toBe(false);
    expect(canMergePair(a, death)).toBe(false);
    expect(canMergePair(a, post)).toBe(false);
  });

  it("supports store mergeItems and unmergeItem actions in place", () => {
    const a = makeTimelineKill({ id: "a", round: 2, tick: 12000 });
    const b = makeTimelineKill({ id: "b", round: 7, tick: 40000 });
    const other = makeTimelineKill({ id: "o", demoPath: "C:/demos/nuke.dem", map_name: "de_nuke" });
    useRecordingQueue.setState({ queue: [other, a, b] });

    const mergedId = useRecordingQueue.getState().mergeItems(["a", "b"]);
    expect(mergedId).toBeTruthy();
    expect(useRecordingQueue.getState().queue).toHaveLength(2);
    expect(useRecordingQueue.getState().queue[0].id).toBe("o");
    expect(useRecordingQueue.getState().queue[1].id).toBe(mergedId);

    useRecordingQueue.getState().unmergeItem(mergedId);
    expect(useRecordingQueue.getState().queue.map((i) => i.id)).toEqual(["o", "a", "b"]);
  });

  it("merges items across different demos and expands merge_groups for recording", () => {
    const mirage = makeTimelineKill({ id: "m1", demoPath: "C:/demos/mirage.dem", demoFilename: "mirage.dem", map_name: "de_mirage", round: 2, tick: 12000 });
    const dust2 = makeTimelineKill({ id: "d1", demoPath: "C:/demos/dust2.dem", demoFilename: "dust2.dem", map_name: "de_dust2", round: 9, tick: 55000 });
    expect(canMergePair(mirage, dust2)).toBe(false);
    expect(canCrossDemoMergePair(mirage, dust2)).toBe(true);

    const stitched = mergeQueueItemsCrossDemo([mirage, dust2]);
    expect(isCrossDemoMergeItem(stitched)).toBe(true);
    expect(stitched.mergedFromCount).toBe(2);

    useRecordingQueue.setState({ queue: [mirage, dust2] });
    const mergedId = useRecordingQueue.getState().mergeItems(["m1", "d1"]);
    const mergedItem = useRecordingQueue.getState().queue[0];
    expect(mergedItem.crossDemoMerge).toBe(true);
    expect(mergedItem.id).toBe(mergedId);

    const { requests, mergeGroups } = buildRecordingQueuePayloadFromQueue([mergedItem], {}, [], [], []);
    expect(requests).toHaveLength(2);
    expect(mergeGroups).toHaveLength(1);
    expect(mergeGroups[0]).toEqual([requests[0].request_id, requests[1].request_id]);

    // Reorder inside cross-demo group
    useRecordingQueue.getState().reorderCrossDemoChild(mergedId, 0, 1);
    expect(useRecordingQueue.getState().queue[0].mergedFromItems.map((i) => i.id)).toEqual(["d1", "m1"]);

    // Removing one child unwraps the remaining standalone item
    useRecordingQueue.getState().removeCrossDemoChild(mergedId, "d1");
    expect(useRecordingQueue.getState().queue).toHaveLength(1);
    expect(useRecordingQueue.getState().queue[0].id).toBe("m1");
  });
});
