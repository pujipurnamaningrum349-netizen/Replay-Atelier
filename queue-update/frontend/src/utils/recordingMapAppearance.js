import {
  DEFAULT_RECORDING_MAP_MATERIAL,
  normalizeRecordingMapMaterialId,
  WAXED_REFLECTION_MAP_MATERIAL,
} from "./recordingMapMaterial.js";
import { DEFAULT_RECORDING_SKYBOX } from "./recordingSkybox.js";
import {
  DEFAULT_RECORDING_WEATHER_EFFECT,
  normalizeRecordingWeatherEffectId,
  RAIN_RECORDING_WEATHER_EFFECT,
} from "./recordingWeatherEffect.js";

export const DEFAULT_RECORDING_MAP_APPEARANCE = "default";
export const WAXED_RECORDING_MAP_APPEARANCE = "waxed_reflection";
export const RAIN_RECORDING_MAP_APPEARANCE = "rain";

export const RECORDING_MAP_APPEARANCE_OPTIONS = Object.freeze([
  DEFAULT_RECORDING_MAP_APPEARANCE,
  WAXED_RECORDING_MAP_APPEARANCE,
  RAIN_RECORDING_MAP_APPEARANCE,
]);

/** Maps validated in pov/map_materials/waxed_reflection/manifest.json (8 maps). */
export const WAXED_SUPPORTED_MAPS = Object.freeze([
  "de_dust2",
  "de_mirage",
  "de_inferno",
  "de_nuke",
  "de_anubis",
  "de_ancient",
  "de_overpass",
  "de_cache",
]);

/** Rain preset maps matching the installed CS2 VPKs as of 2026-12-24. */
export const RAIN_SUPPORTED_MAPS = Object.freeze([
  "de_dust2",
  "de_anubis",
  "de_ancient",
  "de_nuke",
]);

/** Rain preset maps invalidated by the 2026-12-21 CS2 map update. */
export const RAIN_OUTDATED_MAPS = Object.freeze([
  "de_mirage",
  "de_cache",
  "de_inferno",
]);

const WAXED_SUPPORTED_SET = new Set(WAXED_SUPPORTED_MAPS);
const RAIN_SUPPORTED_SET = new Set(RAIN_SUPPORTED_MAPS);
const RAIN_OUTDATED_SET = new Set(RAIN_OUTDATED_MAPS);

function normalizeMapKey(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/\.vpk$/, "");
  if (!raw) return "";
  return raw.startsWith("de_") ? raw : `de_${raw}`;
}

function formatMapLabel(mapKey) {
  if (mapKey === "de_dust2") return "Dust II";
  return mapKey.replace(/^de_/, "").replace(/^\w/, (c) => c.toUpperCase());
}

export function getMapAppearanceWarning(appearance, mapNames, en = false) {
  if (appearance === DEFAULT_RECORDING_MAP_APPEARANCE) return "";
  const unique = [...new Set((mapNames || []).map(normalizeMapKey).filter(Boolean))];
  if (!unique.length) return "";
  if (appearance === WAXED_RECORDING_MAP_APPEARANCE) {
    const unsupported = unique.filter((m) => !WAXED_SUPPORTED_SET.has(m));
    if (!unsupported.length) return "";
    const names = unsupported.map(formatMapLabel).join(en ? ", " : "、");
    return en
      ? `Waxed reflections do not support ${names}. Supported: Dust II, Mirage, Inferno, Nuke, Anubis, Ancient, Overpass, Cache.`
      : `打蜡反光暂不支持 ${names}（支持 Dust II、Mirage、Inferno、Nuke、Anubis、Ancient、Overpass、Cache）。`;
  }
  if (appearance === RAIN_RECORDING_MAP_APPEARANCE) {
    const outdated = unique.filter((m) => RAIN_OUTDATED_SET.has(m));
    const unsupported = unique.filter((m) => !RAIN_SUPPORTED_SET.has(m) && !RAIN_OUTDATED_SET.has(m));
    const parts = [];
    if (outdated.length) {
      const names = outdated.map(formatMapLabel).join(en ? ", " : "、");
      parts.push(
        en
          ? `${names} rain assets are outdated after the 2026-12-21 CS2 update and will fall back to default weather.`
          : `${names} 的雨天资源因 2026-12-21 地图更新校验失配，录制时将自动回退原版天气。`,
      );
    }
    if (unsupported.length) {
      const names = unsupported.map(formatMapLabel).join(en ? ", " : "、");
      parts.push(
        en
          ? `${names} has no rain preset and will fall back to default weather.`
          : `${names} 暂无雨天预置，录制时将自动回退原版天气。`,
      );
    }
    return parts.join(en ? " " : "");
  }
  return "";
}

export function recordingMapAppearanceId(mapMaterial, weatherEffect) {
  if (normalizeRecordingWeatherEffectId(weatherEffect) === RAIN_RECORDING_WEATHER_EFFECT) {
    return RAIN_RECORDING_MAP_APPEARANCE;
  }
  const material = normalizeRecordingMapMaterialId(mapMaterial);
  return material === WAXED_REFLECTION_MAP_MATERIAL
    ? WAXED_RECORDING_MAP_APPEARANCE
    : DEFAULT_RECORDING_MAP_APPEARANCE;
}

export function splitRecordingMapAppearance(value) {
  if (value === RAIN_RECORDING_MAP_APPEARANCE) {
    return {
      mapMaterial: DEFAULT_RECORDING_MAP_MATERIAL,
      weatherEffect: RAIN_RECORDING_WEATHER_EFFECT,
    };
  }
  if (value === WAXED_RECORDING_MAP_APPEARANCE) {
    return {
      mapMaterial: WAXED_REFLECTION_MAP_MATERIAL,
      weatherEffect: DEFAULT_RECORDING_WEATHER_EFFECT,
    };
  }
  return {
    mapMaterial: DEFAULT_RECORDING_MAP_MATERIAL,
    weatherEffect: DEFAULT_RECORDING_WEATHER_EFFECT,
  };
}

export function applyRecordingMapAppearanceSelection(value, handlers = {}) {
  const next = splitRecordingMapAppearance(value);
  handlers.onRecordingMapMaterialChange?.(next.mapMaterial);
  handlers.onRecordingWeatherEffectChange?.(next.weatherEffect);
  if (next.weatherEffect === RAIN_RECORDING_WEATHER_EFFECT) {
    handlers.onRecordingSkyboxChange?.(DEFAULT_RECORDING_SKYBOX);
  }
  return next;
}
