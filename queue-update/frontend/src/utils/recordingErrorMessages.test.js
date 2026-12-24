import { describe, expect, it } from "vitest";
import { recordingErrorMessage } from "./recordingErrorMessages";

const messages = {
  "queue.errorCs2Exited": "CS2_EXITED",
  "queue.errorVoiceFilter": "VOICE_FILTER",
  "queue.errorObsConnection": "OBS_CONNECTION",
  "queue.errorObsControl": "OBS_CONTROL",
  "queue.errorPerspective": "PERSPECTIVE",
  "queue.errorDemoSeek": "DEMO_SEEK",
  "queue.errorDemoControl": "DEMO_CONTROL",
  "queue.errorUnknown": "UNKNOWN",
};
const t = (key) => messages[key] || key;

describe("recordingErrorMessage", () => {
  it("localizes the voice isolation failure shown after CS2 exits", () => {
    expect(recordingErrorMessage({
      error: "voice isolation failed before recording: voice mask injection returned false",
    }, t)).toBe("VOICE_FILTER");
  });

  it("uses the structured CS2 exit code when available", () => {
    expect(recordingErrorMessage({
      error: "cs2_exited_unexpectedly",
      error_code: "RECORDING_CS2_EXITED",
    }, t)).toBe("CS2_EXITED");
  });

  it("uses segment status when the request-level error is empty", () => {
    expect(recordingErrorMessage({
      error: null,
      segment_results: [{ status: "seek_failed", error: "internal detail" }],
    }, t)).toBe("DEMO_SEEK");
  });

  it("does not expose an unknown raw backend error", () => {
    expect(recordingErrorMessage({ error: "some internal english failure" }, t)).toBe("UNKNOWN");
  });

  it("shows HLAE weather and VPK setup error details instead of a generic CS2 message", () => {
    expect(recordingErrorMessage({
      recording_engine: "hlae",
      error_code: "HLAE_WEATHER_RESOURCE_FAILED",
      error: "天气效果运行 VPK 生成失败：de_mirage 版本不匹配",
    }, t)).toBe("天气效果运行 VPK 生成失败：de_mirage 版本不匹配");
    expect(recordingErrorMessage({
      recording_engine: "hlae",
      error: "天气效果运行 VPK 生成失败：de_mirage 版本不匹配",
    }, t)).toBe("天气效果运行 VPK 生成失败：de_mirage 版本不匹配");
  });
});
