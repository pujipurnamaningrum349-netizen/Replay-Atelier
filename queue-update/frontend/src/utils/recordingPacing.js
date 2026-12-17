export const DEFAULT_REPLAY_HOLD_SEC = 2;
export const replayHoldKeys = ["victim_pov_pre_sec","victim_pov_post_sec","killer_pov_pre_sec","killer_pov_post_sec"];
export function replayHolds(preset = {}) {
  return Object.fromEntries(replayHoldKeys.map(key=>[key, preset[key] ?? DEFAULT_REPLAY_HOLD_SEC]));
}

export const MAX_EVENT_PREROLL_SECONDS = 10;
export const MAX_RECORDING_MERGE_GAP_SECONDS = 150;

/** Preserve other pacing fields and cap padding saved by older clients. */
export function limitRecordingPacing(pacing) {
  if (!pacing || typeof pacing !== "object" || Array.isArray(pacing)) return {};
  const result = { ...pacing };
  if (typeof result.pre_first_sec === "number" && Number.isFinite(result.pre_first_sec)) {
    result.pre_first_sec = Math.min(result.pre_first_sec, MAX_EVENT_PREROLL_SECONDS);
  }
  return result;
}
