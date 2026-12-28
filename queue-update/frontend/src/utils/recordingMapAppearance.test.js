import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_RECORDING_MAP_APPEARANCE,
  RAIN_RECORDING_MAP_APPEARANCE,
  WAXED_RECORDING_MAP_APPEARANCE,
  applyRecordingMapAppearanceSelection,
  getMapAppearanceWarning,
  recordingMapAppearanceId,
  splitRecordingMapAppearance,
} from "./recordingMapAppearance.js";

describe("recordingMapAppearance", () => {
  it("maps original, waxed, and rain onto mutually exclusive stored fields", () => {
    expect(splitRecordingMapAppearance(DEFAULT_RECORDING_MAP_APPEARANCE)).toEqual({
      mapMaterial: "default",
      weatherEffect: "default",
    });
    expect(splitRecordingMapAppearance(WAXED_RECORDING_MAP_APPEARANCE)).toEqual({
      mapMaterial: "waxed_reflection",
      weatherEffect: "default",
    });
    expect(splitRecordingMapAppearance(RAIN_RECORDING_MAP_APPEARANCE)).toEqual({
      mapMaterial: "default",
      weatherEffect: "rain",
    });
  });

  it("selecting rain resets the skybox to Train overcast while leaving other appearances alone", () => {
    const onRecordingMapMaterialChange = vi.fn();
    const onRecordingWeatherEffectChange = vi.fn();
    const onRecordingSkyboxChange = vi.fn();
    const handlers = {
      onRecordingMapMaterialChange,
      onRecordingWeatherEffectChange,
      onRecordingSkyboxChange,
    };

    applyRecordingMapAppearanceSelection(RAIN_RECORDING_MAP_APPEARANCE, handlers);
    expect(onRecordingMapMaterialChange).toHaveBeenCalledWith("default");
    expect(onRecordingWeatherEffectChange).toHaveBeenCalledWith("rain");
    expect(onRecordingSkyboxChange).toHaveBeenCalledWith("default");

    onRecordingMapMaterialChange.mockClear();
    onRecordingWeatherEffectChange.mockClear();
    onRecordingSkyboxChange.mockClear();
    applyRecordingMapAppearanceSelection(WAXED_RECORDING_MAP_APPEARANCE, handlers);
    expect(onRecordingMapMaterialChange).toHaveBeenCalledWith("waxed_reflection");
    expect(onRecordingWeatherEffectChange).toHaveBeenCalledWith("default");
    expect(onRecordingSkyboxChange).not.toHaveBeenCalled();
  });

  it("prefers rain when both stored fields are present and falls back to original", () => {
    expect(recordingMapAppearanceId("default", "default")).toBe("default");
    expect(recordingMapAppearanceId("waxed_reflection", "default")).toBe("waxed_reflection");
    expect(recordingMapAppearanceId("default", "rain")).toBe("rain");
    expect(recordingMapAppearanceId("waxed_reflection", "rain")).toBe("rain");
    expect(recordingMapAppearanceId("unknown", "blizzard")).toBe("default");
  });

  it("warns on unsupported waxed maps and accepts all 8 supported maps", () => {
    expect(getMapAppearanceWarning(WAXED_RECORDING_MAP_APPEARANCE, ["de_dust2", "de_overpass", "de_mirage"])).toBe("");
    expect(getMapAppearanceWarning(WAXED_RECORDING_MAP_APPEARANCE, ["de_train"])).toContain("Train");
    expect(getMapAppearanceWarning(WAXED_RECORDING_MAP_APPEARANCE, ["de_vertigo"])).toContain("Vertigo");
  });

  it("leaves build validation to local VPK preflight", () => {
    expect(getMapAppearanceWarning(RAIN_RECORDING_MAP_APPEARANCE, ["de_dust2", "de_anubis", "de_ancient", "de_nuke"])).toBe("");
    expect(getMapAppearanceWarning(RAIN_RECORDING_MAP_APPEARANCE, ["de_mirage", "de_inferno", "de_cache"])).toBe("");
    expect(getMapAppearanceWarning(RAIN_RECORDING_MAP_APPEARANCE, ["de_overpass"])).toContain("暂无所选天气预置");
  });

  it.each(["snow", "sleet"])("round-trips %s without enabling wax", weatherEffect => {
    expect(recordingMapAppearanceId("default", weatherEffect)).toBe(weatherEffect);
    expect(splitRecordingMapAppearance(weatherEffect)).toEqual({ mapMaterial: "default", weatherEffect });
    expect(getMapAppearanceWarning(weatherEffect, ["de_mirage", "de_cache", "de_inferno"])).toBe("");
    expect(getMapAppearanceWarning(weatherEffect, ["de_train"])).toBe(
      weatherEffect === "snow" ? "" : "Train 暂无所选天气预置，将自动回退原版天气。"
    );
    const onRecordingSkyboxChange = vi.fn();
    applyRecordingMapAppearanceSelection(weatherEffect, { onRecordingSkyboxChange });
    expect(onRecordingSkyboxChange).toHaveBeenCalledTimes(weatherEffect === "sleet" ? 1 : 0);
  });
});
