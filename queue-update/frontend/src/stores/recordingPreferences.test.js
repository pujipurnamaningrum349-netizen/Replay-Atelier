import { afterEach, beforeEach, expect, it, vi } from "vitest";

const nodes = [];
class Audio {
  currentTime = 0;
  destination = {};
  createOscillator() {
    const osc = {
      start: vi.fn(), stop: vi.fn(), frequency: { exponentialRampToValueAtTime: vi.fn() },
      connect(gain) { this.gain = gain.gain; return gain; },
    };
    nodes.push(osc);
    return osc;
  }
  createGain() {
    return { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect() {} };
  }
}
beforeEach(() => {
  vi.resetModules();
  nodes.length = 0;
  vi.stubGlobal("AudioContext", Audio);
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("migrates legacy mute and keeps tray notifications without synthesizing any sound", async () => {
  const key = "atelier.recording.preferences.v1";
  localStorage.setItem(key, JSON.stringify({ soundWhen: "never", sound: "keys" }));
  const postMessage = vi.fn();
  vi.stubGlobal("chrome", { webview: { postMessage } });
  const { useRecordingPreferences, notifyQueue, playChime } = await import("./recordingPreferences");
  expect(useRecordingPreferences.getState().sound).toBe("none");
  notifyQueue("success", 1, 0);
  notifyQueue("failure", 0, 1);
  playChime();
  expect(nodes).toHaveLength(0);
  expect(postMessage).toHaveBeenCalledTimes(2);
  useRecordingPreferences.getState().update("sound", "door");
  notifyQueue("success", 1, 0);
  expect(nodes).toHaveLength(2);
  useRecordingPreferences.getState().update("sound", "none");
  expect(nodes[0].stop).toHaveBeenLastCalledWith();
  vi.resetModules();
  expect((await import("./recordingPreferences")).useRecordingPreferences.getState().sound).toBe("none");
});

it("plays all tones at a stronger peak and interrupts the previous preview", async () => {
  const { useRecordingPreferences, soundOptions, playChime } = await import("./recordingPreferences");
  for (const [sound] of soundOptions) {
    if (sound === "none") continue;
    useRecordingPreferences.setState({ sound, volume: 100 });
    const before = nodes.length;
    playChime();
    expect(nodes.length).toBeGreaterThan(before);
    if (before) expect(nodes[before-1].stop).toHaveBeenLastCalledWith();
    const peak = nodes[before].gain.linearRampToValueAtTime.mock.calls[0][0];
    expect(peak).toBeGreaterThan(0.16);
    expect(peak).toBeLessThan(1);
  }
  const count = nodes.length;
  useRecordingPreferences.setState({ volume: 0 });
  playChime();
  expect(nodes).toHaveLength(count);
});

it("defaults autoNext to false and migrates implicit legacy true", async () => {
  const key = "atelier.recording.preferences.v1";
  expect((await import("./recordingPreferences")).useRecordingPreferences.getState().autoNext).toBe(false);

  vi.resetModules();
  localStorage.setItem(key, JSON.stringify({ autoNext: true }));
  const migrated = (await import("./recordingPreferences")).useRecordingPreferences;
  expect(migrated.getState().autoNext).toBe(false);

  migrated.getState().update("autoNext", true);
  expect(migrated.getState().autoNextExplicit).toBe(true);
  vi.resetModules();
  expect((await import("./recordingPreferences")).useRecordingPreferences.getState().autoNext).toBe(true);
});
