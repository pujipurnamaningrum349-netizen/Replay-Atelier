import { beforeEach, describe, expect, test, vi } from "vitest";

describe("recordingQueueStore persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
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
