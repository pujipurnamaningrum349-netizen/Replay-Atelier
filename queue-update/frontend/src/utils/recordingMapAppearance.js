import {
  DEFAULT_RECORDING_MAP_MATERIAL,
  normalizeRecordingMapMaterialId,
  WAXED_REFLECTION_MAP_MATERIAL,
} from "./recordingMapMaterial.js";
import { DEFAULT_RECORDING_SKYBOX } from "./recordingSkybox.js";
import {
  DEFAULT_RECORDING_WEATHER_EFFECT,
  normalizeRecordingWeatherEffectId,
  SNOW_RECORDING_WEATHER_EFFECT,
  SLEET_RECORDING_WEATHER_EFFECT,
  usesRainSkybox,
} from "./recordingWeatherEffect.js";

export const DEFAULT_RECORDING_MAP_APPEARANCE = "default";
export const WAXED_RECORDING_MAP_APPEARANCE = "waxed_reflection";
export const RAIN_RECORDING_MAP_APPEARANCE = "rain";

export const RECORDING_MAP_APPEARANCE_OPTIONS = Object.freeze([
  DEFAULT_RECORDING_MAP_APPEARANCE,
  WAXED_RECORDING_MAP_APPEARANCE,
  RAIN_RECORDING_MAP_APPEARANCE,
  SNOW_RECORDING_WEATHER_EFFECT,
  SLEET_RECORDING_WEATHER_EFFECT,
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

// Actual availability depends on the installed VPKs and Workshop subscription.
export const RAIN_SUPPORTED_MAPS = Object.freeze([
  "de_dust2", "de_anubis", "de_ancient", "de_nuke", "de_mirage", "de_cache", "de_inferno",
]);

export function mapfxOptions(t) {
  return [
    { value: SNOW_RECORDING_WEATHER_EFFECT, label: t("record.weatherEffectSnow"), title: t("record.weatherEffectSnowOutcome") },
    { value: SLEET_RECORDING_WEATHER_EFFECT, label: t("record.weatherEffectSleet"), title: t("record.weatherEffectSleetOutcome") },
  ];
}

const WAXED_SUPPORTED_SET = new Set(WAXED_SUPPORTED_MAPS);
const RAIN_SUPPORTED_SET = new Set(RAIN_SUPPORTED_MAPS);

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
  if (normalizeRecordingWeatherEffectId(appearance) !== DEFAULT_RECORDING_WEATHER_EFFECT) {
    const unsupported = unique.filter((m) => !RAIN_SUPPORTED_SET.has(m)
      && !(appearance === SNOW_RECORDING_WEATHER_EFFECT && m === "de_train"));
    if (!unsupported.length) return "";
    const names = unsupported.map(formatMapLabel).join(en ? ", " : "、");
    return en
      ? `${names} has no matching weather preset and will use original weather.`
      : `${names} 暂无所选天气预置，将自动回退原版天气。`;
  }
  return "";
}

export function recordingMapAppearanceId(mapMaterial, weatherEffect) {
  const weather = normalizeRecordingWeatherEffectId(weatherEffect);
  if (weather !== DEFAULT_RECORDING_WEATHER_EFFECT) return weather;
  const material = normalizeRecordingMapMaterialId(mapMaterial);
  return material === WAXED_REFLECTION_MAP_MATERIAL
    ? WAXED_RECORDING_MAP_APPEARANCE
    : DEFAULT_RECORDING_MAP_APPEARANCE;
}

export function splitRecordingMapAppearance(value) {
  const weatherEffect = normalizeRecordingWeatherEffectId(value);
  if (weatherEffect !== DEFAULT_RECORDING_WEATHER_EFFECT) {
    return { mapMaterial: DEFAULT_RECORDING_MAP_MATERIAL, weatherEffect };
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
  if (usesRainSkybox(next.weatherEffect)) {
    handlers.onRecordingSkyboxChange?.(DEFAULT_RECORDING_SKYBOX);
  }
  return next;
}
