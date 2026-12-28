import { splitRecordingMapAppearance } from "./recordingMapAppearance";

const HUD_FIELDS = {
  pov_enabled: "enabled", pov_teamcounter_numeric: "teamcounter_numeric",
  pov_voice_mode: "voice_mode", input_hud_enabled: "input_hud_enabled",
  input_hud_position: "input_hud_position", input_audio_enabled: "input_audio_enabled",
  combat_stats_hud_enabled: "combat_stats_hud_enabled", spec_stats_enabled: "spec_stats_enabled",
};
const FIELDS = new Set([...Object.keys(HUD_FIELDS), "fps", "frame_layout", "resolution", "show_fps",
  "appearance", "skybox", "tv_nochat", "spec_show_xray", "show_overhead", "hud_showtargetid_hide"]);

// Only these controls travel with an edit. Never copy global connection / launch settings.
export function cutSettings(item) {
  return Object.fromEntries(Object.entries(item?.captureOverrides || {})
    .filter(([k,v]) => FIELDS.has(k) && v != null && v !== "").sort(([a],[b]) => a.localeCompare(b)));
}
export const settingsKey = item => JSON.stringify(cutSettings(item));
export function firstCaptureGroup(items) {
  const key = settingsKey(items[0]);
  const end = items.findIndex(item => settingsKey(item) !== key);
  return end < 0 ? items : items.slice(0, end);
}

export function applyCutSettings(body, item, hlae) {
  const { fps, frame_layout, show_fps, appearance, skybox, resolution, ...warm } = cutSettings(item);
  if (hlae && fps) body.fps = fps;
  if (frame_layout) body.frame_layout = frame_layout;
  if (show_fps != null) body.show_fps = show_fps;
  const overrides = {};
  if (appearance) {
    const {mapMaterial, weatherEffect} = splitRecordingMapAppearance(appearance);
    overrides.recording_weather_effect = weatherEffect;
    overrides.recording_map_material = mapMaterial;
    if (!hlae) {
      body.weather = {id: weatherEffect};
      body.map_material = {id: mapMaterial};
    }
  }
  if (skybox) {
    overrides.recording_skybox = skybox;
    if (!hlae) body.skybox = {id:skybox};
  }
  if (resolution && body.frame_layout !== "stretch_4_3") {
    const [w,h] = resolution.split("x").map(Number);
    warm.resolution_width = w;
    warm.resolution_height = h;
  }
  if (hlae) {
    Object.assign(overrides, warm);
    if (Object.keys(overrides).length) body.clip_settings = overrides;
  } else {
    for (const [key, dest] of Object.entries(HUD_FIELDS)) {
      if (warm[key] != null) body.pov_hud[dest] = warm[key];
    }
    if (Object.keys(warm).length) body.warmup = {...body.warmup, ...warm};
  }
  return body;
}
