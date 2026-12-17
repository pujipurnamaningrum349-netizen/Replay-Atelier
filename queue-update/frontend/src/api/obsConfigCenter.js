import API from "./api";

export async function getObsConfigStatus(options) {
  const { data } = await API.get("/obs-config/status",options);
  return data;
}

export async function calibrateObs(options) {
  const { data } = await API.post("/obs-config/calibrate",null,options);
  return data;
}
