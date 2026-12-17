import { create } from "zustand";

const key = "atelier.recording.preferences.v1";
const defaults = {
  quickVoice: true, quickXray: true, quickOverhead: false, quickTopHud: true, quickChat: true, quickInput: false, quickStats: false, quickCount: false, quickFps: false,
  background: true, fullBackground: false, autoNext: true, showFps: false, results: "auto", grouping: "auto",
  sound: "bell", volume: 45, soundWhen: "always", desktop: true,
  autoConnect: true, autoCalibrate: true, closeVideoFirst: true,
  recordAgainDeleteOld: "ask",
};
const choices = {
  results: ["auto", "banner", "dialog", "quiet"],
  grouping: ["auto", "split", "all"],
  sound: ["bell", "water", "keys", "pulse"],
  soundWhen: ["always", "success", "failure", "never"],
  recordAgainDeleteOld: ["ask", "delete", "keep"],
};
function read() {
  const values = { ...defaults };
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "{}");
    for (const k of Object.keys(defaults)) {
      const v = stored[k];
      if (k === "volume" ? Number.isFinite(v) && v >= 0 && v <= 100
        : choices[k] ? choices[k].includes(v) : typeof v === "boolean") values[k] = v;
    }
  } catch { /* New or unavailable profile */ }
  return values;
}

export const useRecordingPreferences = create(set => ({
  ...read(),
  update: (name, value) => set(state => {
    const next = { ...state, [name]: value };
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Session only */ }
    return next;
  }),
}));

let context;
export function prepareSound() {
  if (typeof window === "undefined" || !window.AudioContext) return;
  try {
    context ??= new window.AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => {});
  } catch { /* No audio device. */ }
}
export function playChime(failed = false) {
  const { sound, volume } = useRecordingPreferences.getState();
  if (!volume) return;
  prepareSound();
  if (!context) return;
  const sequence = {
    bell: [659, 988], water: [784, 1046, 1318], keys: [523, 659, 784], pulse: [880],
  }[sound];
  const tones = failed ? [...sequence].reverse().map(n => n * 0.7) : sequence;
  tones.forEach((frequency, index) => {
    const node = context.createOscillator(), gain = context.createGain();
    const start = context.currentTime + index * 0.14;
    node.type = sound === "keys" ? "triangle" : "sine";
    node.frequency.value = frequency;
    const length = sound === "pulse" ? 0.22 : 0.52;
    if (sound === "water") node.frequency.exponentialRampToValueAtTime(frequency * 1.14, start + 0.09);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume * 0.0016, start + 0.011);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    node.connect(gain).connect(context.destination);
    node.start(start);
    node.stop(start + length + 0.02);
  });
}
export function notifyQueue(outcome, saved, waiting) {
  const { soundWhen, desktop } = useRecordingPreferences.getState();
  const failed = outcome !== "success";
  if (outcome !== "stopped" && ["always", failed ? "failure" : "success"].includes(soundWhen)) {
    try { playChime(failed); } catch { /* A result must survive sound errors. */ }
  }
  if (desktop) {
    try { window.chrome?.webview?.postMessage(["atelier-recorded", outcome, saved, waiting].join("|")); }
    catch { /* The window may be closing. */ }
  }
}
