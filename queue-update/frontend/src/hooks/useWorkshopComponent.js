import { useEffect, useSyncExternalStore } from "react";
import API from "../api/api";

const desktop = typeof __APP_VERSION__ === "string" && __APP_VERSION__.includes("-atelier.");
let installed = desktop ? null : true;
let request;
const listeners = new Set();
function update({ data }) {
  installed = data.installed;
  for (const notify of listeners) notify();
}
function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function useWorkshopComponent() {
  const value = useSyncExternalStore(subscribe, () => installed);
  useEffect(() => {
    if (installed === null && !request) {
      request = API.get("/components/workshop").then(update).catch(() => {
        request = null;
        update({ data: { installed: true } });
      });
    }
  }, []);
  return value;
}
export async function changeWorkshop(install) {
  update(await API.post("/components/workshop/" + (install ? "install" : "uninstall")));
}

