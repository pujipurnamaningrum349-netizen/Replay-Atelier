import { useCallback, useEffect, useRef, useState } from "react";
import API from "../../api/api";

export function useLibraryAccounts(backendReady, pathname) {
  const [directory, setDirectory] = useState({ active: "", accounts: [], removed: [], defaultId: "" });
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const version = useRef(0);
  const hydrate = useCallback(data => {
    if (!Array.isArray(data?.local_steam_accounts)) return;
    setDirectory({
      active: data.local_steam_id || "",
      accounts: data.local_steam_accounts,
      removed: data.removed_steam_accounts || [],
      defaultId: data.default_steam_id || "",
    });
  }, []);

  useEffect(() => {
    if (!backendReady || !["/library", "/settings"].includes(pathname)) return;
    let request;
    const refresh = async () => {
      if (writing.current) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const revision = version.current;
      try {
        const { data } = await API.get("/config/steam-accounts", { signal: controller.signal });
        if (!controller.signal.aborted && revision === version.current) hydrate(data);
      } catch {
        // A failed refresh must not reset the saved account or a temporary selection.
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      request?.abort();
    };
  }, [backendReady, pathname, hydrate]);

  const change = useCallback(async (action, steam_id = "", name = "", order = []) => {
    if (writing.current) return "busy";
    writing.current = true;
    version.current++;
    setSaving(true);
    try {
      const { data } = await API.patch("/config/steam-accounts", { action, steam_id, name, order });
      if (!Array.isArray(data?.local_steam_accounts)) return "failed";
      hydrate(data);
      return null;
    } catch (error) {
      const code = error.response?.data?.detail;
      return typeof code === "string" ? code : "failed";
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }, [hydrate]);

  return { ...directory, change, hydrate, saving };
}
