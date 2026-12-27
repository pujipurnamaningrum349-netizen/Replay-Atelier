import { reportSetting } from "./settingNotice";
import { create } from "zustand";

const key = "atelier.recording.preferences.v1";
const defaults = {
  quickVoice: true, quickXray: true, quickOverhead: false, quickTopHud: true, quickChat: true, quickInput: false, quickStats: false, quickCount: false, quickFps: false,
  background: true, fullBackground: false, autoNext: false, autoNextExplicit: false, showFps: false, results: "auto", grouping: "auto",
  sound: "bell", volume: 45, soundWhen: "always", desktop: true,
  autoConnect: true, autoCalibrate: true, closeVideoFirst: true,
  recordAgainDeleteOld: "ask", showRecordAgainHint: true,
};
// Share the sound menu and synthesis parameters so every saved choice can be replayed.
const chimes = {
  none:    { label: ["无", "None"] },
  bell:    { label: ["清铃", "Bell"], notes: [659, 988] },
  water:   { label: ["水滴", "Drops"], notes: [784, 1046, 1318], bend: 1.14 },
  keys:    { label: ["琴键", "Keys"], notes: [523, 659, 784], wave: "triangle" },
  pulse:   { label: ["短音", "Pulse"], notes: [880], duration: 0.22 },
  door:    { label: ["门铃", "Doorbell"], notes: [784, 587], gap: 0.29, duration: 0.72 },
  bamboo:  { label: ["木琴", "Marimba"], notes: [523, 784, 1046, 784], wave: "triangle", gap: 0.11, duration: 0.2 },
  radar:   { label: ["雷达", "Radar"], notes: [1175, 1175], gap: 0.18, duration: 0.13 },
  glide:   { label: ["滑音", "Glide"], notes: [440, 660], bend: 1.5, gap: 0.12, duration: 0.36 },
  night:   { label: ["晚风", "Evening"], notes: [392, 494, 587], gap: 0.22, duration: 0.85 },
  victory: { label: ["胜利", "Victory"], notes: [523, 659, 784, 1046], wave: "triangle", gap: 0.095, duration: 0.4 },
};
export const soundOptions = Object.entries(chimes).map(([id, tone]) => [id, ...tone.label]);

const choices = {
  results: ["auto", "banner", "dialog", "quiet"],
  grouping: ["auto", "split", "all"],
  sound: Object.keys(chimes),
  soundWhen: ["always", "success", "failure"],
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
    // Previous versions stored mute under "when". Keep those users muted.
    if (stored.soundWhen === "never") values.sound = "none";
    // 旧版本默认开启 autoNext，容易在用户录制中途往队列加新片段时误触发自动开录。
    // 仅当用户曾显式切换过该开关（autoNextExplicit === true）时保留开启状态。
    if (stored.autoNext === true && stored.autoNextExplicit !== true) values.autoNext = false;
  } catch { /* New or unavailable profile */ }
  return values;
}

export const useRecordingPreferences = create(set => ({
  ...read(),
  update: (name, value, label) => set(state => {
    if (state[name] === value) return state;
    if ((name === "sound" && value !== state.sound) || (name === "volume" && value === 0)) stopChime();
    const next = { ...state, [name]: value, ...(name === "autoNext" ? { autoNextExplicit: true } : {}) };
    let result = "saved";
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { result = "session"; }
    reportSetting(label || ["录制偏好", "Recording preferences"], result);
    return next;
  }),
}));

let context;
let playing = [];
function stopChime() {
  for (const node of playing) {
    try { node.stop(); } catch { /* Already ended. */ }
  }
  playing = [];
}
export function prepareSound() {
  const { sound, volume } = useRecordingPreferences.getState();
  if (sound === "none" || !volume || typeof window === "undefined" || !window.AudioContext) return;
  try {
    if (!context || context.state === "closed") context = new window.AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => {});
  } catch { /* No audio device. */ }
}
export function playChime(failed = false) {
  stopChime();
  const { sound, volume } = useRecordingPreferences.getState();
  const { notes, wave = "sine", gap = 0.14, duration = 0.52, bend } = chimes[sound] ?? chimes.bell;
  if (!volume || !notes) return;
  prepareSound();
  if (!context || context.state === "closed") return;
  const tones = failed ? [...notes].reverse().map(n => n * 0.7) : notes;
  // More headroom at low settings, with a stronger peak and a short sustain at the top.
  const peak = 0.64 * (volume / 100) ** 2;
  const now = context.currentTime;
  try {
    tones.forEach((frequency, index) => {
      const node = context.createOscillator(), gain = context.createGain();
      const start = now + index * gap;
      node.type = wave;
      node.frequency.value = frequency;
      if (bend) node.frequency.exponentialRampToValueAtTime(frequency * bend, start + 0.09);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.011);
      gain.gain.setValueAtTime(peak, start + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.00001, start + duration);
      node.connect(gain).connect(context.destination);
      node.start(start);
      playing.push(node);
      node.stop(start + duration + 0.02);
    });
  } catch { stopChime(); }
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
