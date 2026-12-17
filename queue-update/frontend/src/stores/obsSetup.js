import { create } from "zustand";
import API from "../api/api";
import { getObsConfigStatus, calibrateObs } from "../api/obsConfigCenter";
import { obsConfigHasIssues } from "../utils/obsConfigHealth";
import { useRecordingPreferences } from "./recordingPreferences";

const idle = { phase: "idle", busy: false, connection: null, health: null, calibration: null };
export const useObsSetup = create(() => idle);
const update = useObsSetup.setState;
let timer, running, generation = 0;

const problems = {
  install_not_found: "missing", needs_safe_restart: "restart",
  needs_password: "password", invalid_password: "password",
  authentication_unavailable: "auth", websocket_config_failed: "config", launch_failed: "launch",
};

export function obsSetupMessage(phase, t) {
  if (["missing","restart","password","auth","config","launch","failed"].includes(phase)) {
    return t("obscfg.connect."+phase);
  }
  return t("obscfg.setup."+phase);
}

export function updateObsHealth(health) {
  update({ health, phase: !health?.obs_connected ? "unverified" :
    obsConfigHasIssues(health) ? "review" : "ready" });
}

// The existing local connection endpoint checks for an installation before it
// starts OBS. It returns only masked public settings. Never send a guessed path.
async function configure({ obs, forceCalibration }, task) {
  const { token, controller } = task;
  const request = () => {
    task.id = crypto.randomUUID().replaceAll("-","");
    return { signal:controller.signal, headers:{ "X-Atelier-Setup":task.id } };
  };
  const current = () => token === generation;
  try {
    const { data } = await API.post("/obs/connect",obs,request());
    if (!current()) return;
    if (!data?.connected) {
      update({ connection: data, phase: problems[data?.status] || "failed" });
      return;
    }
    update({ phase: "checking", connection: data });
    let health = await getObsConfigStatus(request());
    if (!current()) return;
    if (!health?.obs_connected) { update({ phase: "unverified" }); return; }
    update({ health });
    if (obsConfigHasIssues(health) && (forceCalibration || useRecordingPreferences.getState().autoCalibrate)) {
      // The server creates the profile backup before making changes.
      update({ phase: "calibrating" });
      const result = await calibrateObs(request());
      if (!current()) return;
      update({ calibration: result });
      if (!result?.success) { update({ phase: "incomplete" }); return; }
      if (result.restart_obs_required) { update({ phase: "reopen" }); return; }
      update({ phase: "checking" });
      health = await getObsConfigStatus(request());
      if (!current()) return;
    }
    updateObsHealth(health);
  } catch {
    if (!current()) return;
    const { phase, connection } = useObsSetup.getState();
    update({ phase: phase === "calibrating" ? "incomplete" : connection?.connected ? "unverified" : "failed" });
  }
}

export function cancelObsSetup(manual = false) {
  clearTimeout(timer);
  generation++;
  const task = running;
  running = null;
  if (task) {
    task.controller.abort();
    if (task.id) void API.post("/obs/setup/cancel", null, {
      headers:{"X-Atelier-Setup":task.id}, timeout:2000,
    }).catch(()=>{ /* The server also observes the disconnected request. */ });
  }
  update(manual === true ? {...idle,phase:"cancelled"} : idle);
}

export function startObsSetup(options = {}) {
  clearTimeout(timer);
  if (running) return running.promise;
  const task = {token:++generation, controller:new AbortController()};
  running = task;
  update({ ...idle, phase:"connecting", busy:true });
  task.promise = configure(options,task).finally(()=>{
    if (running !== task) return;
    running=null;
    update({busy:false});
  });
  return task.promise;
}

// Ignore accidental clicks when switching back immediately. Keep a single
// active run across route changes, including the guide → settings handoff.
export function selectRecorder(engine, obs) {
  if (engine !== "obs") { cancelObsSetup(); return; }
  if (!useRecordingPreferences.getState().autoConnect || useObsSetup.getState().busy) return;
  update({ ...idle, phase: "connecting", busy: true });
  timer = setTimeout(() => {
    if (!useRecordingPreferences.getState().autoConnect) cancelObsSetup();
    else void startObsSetup({ obs });
  }, 350);
}
