import { beforeEach, describe, expect, test, vi } from "vitest";

describe("recordingQueueStore persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  test("clears every waiting item and the saved focus without touching active work", async () => {
    const { useRecordingQueue } = await import("./recordingQueueStore.js");
    const running = [{ id: "busy" }];
    useRecordingQueue.setState({ queue: [{id: "a"}, {id: "b"}], focusId: "b", activeBatch: running });
    useRecordingQueue.getState().clearQueue();
    expect(useRecordingQueue.getState()).toMatchObject({ queue: [], focusId: null, activeBatch: running });
    expect(localStorage.getItem("cs2-insight:recording-queue-v1")).toBeNull();
  });

  test("ignores double clicks, refreshed clip IDs, duplicates in a batch and active tasks", async () => {
    const { useRecordingQueue } = await import("./recordingQueueStore.js");
    const { addToQueue } = useRecordingQueue.getState();
    const clip = { demoPath: "C:/demos/a.dem", targetSteamId: "100", clientClipUid: "one",
      clipData: { category: "highlight", kill_ticks: [110, 250, 320, 440], round: 13 } };
    const reload = { ...clip, clientClipUid: "two", demoPath: "c:/DEMOS/a.dem" };
    expect(addToQueue([clip, clip, reload])).toBe(1);
    expect(addToQueue(reload)).toBe(0);
    expect(addToQueue([ { ...clip, targetSteamId: "101" }, { ...clip, demoPath: "D:/demos/a.dem" },
      { ...clip, clipData: { ...clip.clipData, kill_ticks: [440] } } ])).toBe(3);
    const { queue, clearQueue } = useRecordingQueue.getState();
    clearQueue();
    expect(addToQueue(reload, queue)).toBe(0);
    expect(addToQueue(reload)).toBe(1);
  });

  test("restores only one copy of identical tasks and keeps distinct edits and free ranges", async () => {
    const item = { id: "a", demoFilename: "m.dem", targetPlayer: "A",
      clipData: { category: "highlight", round: 13, kill_ticks: [11, 22, 33] } };
    const duplicate = { ...item, id: "b", clientClipUid: "new", returnedFromFailure: true };
    const edited = { ...item, id: "c", omittedKillTicks: [22] };
    localStorage.setItem("cs2-insight:recording-queue-v1", JSON.stringify({queue:[item,duplicate,edited]}));
    const { useRecordingQueue } = await import("./recordingQueueStore.js");
    const { restoreEdits } = await import("../utils/recordAgain.js");
    expect(useRecordingQueue.getState().queue.map(q => q.id)).toEqual(["a","c"]);
    restoreEdits([duplicate, item]);
    expect(useRecordingQueue.getState().queue.map(q => q.id)).toEqual(["a","c"]);
    const ranges = [100, 200].map(end_tick => ({ ...item, id: String(end_tick),
      clipData: { ...item.clipData, timeline_source: "round", start_tick: 10, end_tick } }));
    expect(useRecordingQueue.getState().addToQueue(ranges)).toBe(2);
  });

  test("persists queued items and restores them on store initialization", async () => {
    const mod1 = await import("./recordingQueueStore.js");
    mod1.useRecordingQueue.getState().addToQueue({
      id: "persist-q1",
      demoPath: "C:/demos/a.dem",
      demoFilename: "a.dem",
      targetPlayer: "dreamk1ller",
      clipData: { category: "highlight", kill_ticks: [1000], round: 8 },
      pacing_override: { xray_split_mode: "off_then_on" },
    });

    const saved = JSON.parse(localStorage.getItem("cs2-insight:recording-queue-v1"));
    expect(saved.queue).toHaveLength(1);
    expect(saved.queue[0].id).toBe("persist-q1");

    vi.resetModules();
    const mod2 = await import("./recordingQueueStore.js");
    expect(mod2.useRecordingQueue.getState().queue).toHaveLength(1);
    expect(mod2.useRecordingQueue.getState().queue[0].pacing_override.xray_split_mode).toBe("off_then_on");

    mod2.useRecordingQueue.getState().clearQueue();
    expect(localStorage.getItem("cs2-insight:recording-queue-v1")).toBeNull();
  });
});
