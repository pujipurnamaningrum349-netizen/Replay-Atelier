import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import API from "../api/api";
import { getObsConfigStatus, calibrateObs } from "../api/obsConfigCenter";
import { useRecordingPreferences } from "./recordingPreferences";
import { useObsSetup, cancelObsSetup, selectRecorder, startObsSetup } from "./obsSetup";

vi.mock("../api/api", () => ({ default: { post: vi.fn() } }));
vi.mock("../api/obsConfigCenter", () => ({ getObsConfigStatus: vi.fn(), calibrateObs: vi.fn() }));

const connected = { data: { connected: true, status: "connected" } };
const needsSetup = { obs_connected: true };
const ready = {
  obs_connected: true, monitor: { width: 1920, height: 1080 },
  video: { base_width: 1920, base_height: 1080, output_width: 1920, output_height: 1080 },
  scene: { dedicated_scene_exists: true, capture_source_exists: true, source_fit_to_canvas: true },
  recording: { output_mode: "Simple", encoder: "nvenc", format: "hybrid_mp4" },
};
const phase = () => useObsSetup.getState().phase;

describe("OBS first-use setup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    useRecordingPreferences.setState({ autoConnect: true, autoCalibrate: true });
    API.post.mockResolvedValue(connected);
    getObsConfigStatus.mockResolvedValue(ready);
    calibrateObs.mockResolvedValue({ success: true });
  });
  afterEach(() => { cancelObsSetup(); vi.useRealTimers(); });

  it("cancels brief switches and honors the opt-out before launch", async () => {
    selectRecorder("obs");
    selectRecorder("hlae");
    await vi.advanceTimersByTimeAsync(500);
    selectRecorder("obs");
    useRecordingPreferences.setState({ autoConnect: false });
    await vi.advanceTimersByTimeAsync(500);
    selectRecorder("obs");
    await vi.advanceTimersByTimeAsync(500);
    expect(phase()).toBe("idle");
    expect(API.post).not.toHaveBeenCalled();
  });

  it("does not lose or duplicate setup on repeated clicks or navigation", async () => {
    selectRecorder("obs");
    selectRecorder("obs");
    await vi.advanceTimersByTimeAsync(500);
    expect(phase()).toBe("ready");
    expect(API.post).toHaveBeenCalledTimes(1);
    expect(calibrateObs).not.toHaveBeenCalled();
  });

  it.each([["install_not_found", "missing"], ["needs_safe_restart", "restart"], ["invalid_password", "password"]])(
    "stops before touching the profile on %s", async (status, expected) => {
      API.post.mockResolvedValue({ data: { connected: false, status } });
      await startObsSetup();
      expect(phase()).toBe(expected);
      expect(useObsSetup.getState().busy).toBe(false);
      expect(getObsConfigStatus).not.toHaveBeenCalled();
      expect(calibrateObs).not.toHaveBeenCalled();
    });

  it("shares one run and checks the result before reporting ready", async () => {
    getObsConfigStatus.mockResolvedValueOnce(needsSetup);
    await Promise.all([startObsSetup(), startObsSetup()]);
    expect(API.post).toHaveBeenCalledTimes(1);
    expect(getObsConfigStatus).toHaveBeenCalledTimes(2);
    expect(calibrateObs).toHaveBeenCalledTimes(1);
    expect(phase()).toBe("ready");
  });

  it("waits for manual confirmation when calibration is disabled", async () => {
    useRecordingPreferences.setState({ autoCalibrate: false });
    getObsConfigStatus.mockResolvedValue(needsSetup);
    await startObsSetup();
    expect(phase()).toBe("review");
    expect(calibrateObs).not.toHaveBeenCalled();
    calibrateObs.mockResolvedValue({ success: true, restart_obs_required: true });
    await startObsSetup({ forceCalibration: true });
    expect(phase()).toBe("reopen");
    expect(calibrateObs).toHaveBeenCalledTimes(1);
  });

  it("does not start calibration after switching away during the connection", async () => {
    getObsConfigStatus.mockResolvedValue(needsSetup);
    const active = startObsSetup();
    selectRecorder("hlae");
    await active;
    expect(phase()).toBe("idle");
    expect(calibrateObs).not.toHaveBeenCalled();
  });

  it("interrupts the active calibration and allows a new attempt without waiting for it", async () => {
    let release;
    getObsConfigStatus.mockResolvedValueOnce(needsSetup);
    calibrateObs.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
    const pending=startObsSetup();
    await vi.advanceTimersByTimeAsync(0);
    expect(phase()).toBe("calibrating");
    const config=calibrateObs.mock.calls[0][0];
    cancelObsSetup(true);
    expect(config.signal.aborted).toBe(true);
    expect(API.post).toHaveBeenCalledWith("/obs/setup/cancel",null,expect.objectContaining({headers:config.headers}));
    expect(phase()).toBe("cancelled");
    expect(useObsSetup.getState().busy).toBe(false);
    await startObsSetup();
    expect(phase()).toBe("ready");
    release({success:false});
    await pending;
    expect(phase()).toBe("ready");
  });

  it("avoids success on a partial setup, lost connection or failed calibration", async () => {
    getObsConfigStatus.mockResolvedValueOnce({ obs_connected: false }).mockResolvedValue(needsSetup);
    await startObsSetup();
    expect(phase()).toBe("unverified");
    await startObsSetup();
    expect(phase()).toBe("review");
    calibrateObs.mockRejectedValueOnce(new Error("backup failed"));
    await startObsSetup();
    expect(phase()).toBe("incomplete");
  });
});
