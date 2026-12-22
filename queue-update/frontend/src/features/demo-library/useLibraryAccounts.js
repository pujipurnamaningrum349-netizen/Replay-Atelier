import { useCallback, useEffect, useRef, useState } from "react";
import API from "../../api/api";

const knownKey = "atelier.library.knownAccounts.v1";

function readKnownAccounts() {
  try {
    const ids = JSON.parse(localStorage.getItem(knownKey));
    if (Array.isArray(ids)) return new Set(ids);
  } catch { /* Fall back to a session baseline. */ }
  return null;
}

export function useLibraryAccounts(backendReady, pathname) {
  const [directory, setDirectory] = useState({ active: "", accounts: [], removed: [], defaultId: "" });
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const version = useRef(0);
  const [known, setKnown] = useState(readKnownAccounts);
  const request = useRef(null);
  const remember = useCallback(ids => {
    if (!ids.length) return;
    setKnown(previous => {
      if (previous && ids.every(id => previous.has(id))) return previous;
      return new Set([...(previous ?? []), ...ids]);
    });
  }, []);
  useEffect(() => {
    if (!known) return;
    try { localStorage.setItem(knownKey, JSON.stringify([...known])); }
    catch { /* The in-memory list still prevents repeated notices. */ }
  }, [known]);

  const hydrate = useCallback((data, acknowledgedId) => {
    if (!Array.isArray(data?.local_steam_accounts)) return;
    const next = {
      active: data.local_steam_id || "",
      accounts: data.local_steam_accounts,
      removed: data.removed_steam_accounts || [],
      defaultId: data.default_steam_id || "",
    };
    // The first successful directory is the baseline. Manual additions and
    // restores already receive feedback in Settings.
    const ids = [...next.accounts, ...next.removed].map(a => a.steam_id);
    setKnown(previous => previous ?? new Set(ids));
    if (acknowledgedId) remember([acknowledgedId]);
    setDirectory(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
  }, [remember]);

  const refresh = useCallback(async () => {
    if (writing.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const revision = version.current;
    try {
      const { data } = await API.get("/config/steam-accounts", { signal: controller.signal, timeout: 8000 });
      if (!controller.signal.aborted && revision === version.current) hydrate(data);
    } catch {
      // A failed refresh must not reset the saved account or a temporary selection.
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [hydrate]);

  useEffect(() => {
    if (!backendReady || !["/library", "/settings"].includes(pathname)) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden && !request.current) void refresh();
    }, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
      request.current?.abort();
    };
  }, [backendReady, pathname, refresh]);

  const change = useCallback(async (action, steam_id = "", name = "", order = []) => {
    if (writing.current) return "busy";
    writing.current = true;
    version.current++;
    setSaving(true);
    try {
      const { data } = await API.patch("/config/steam-accounts", { action, steam_id, name, order });
      if (!Array.isArray(data?.local_steam_accounts)) return "failed";
      hydrate(data, action === "add" || action === "restore" ? steam_id : null);
      return null;
    } catch (error) {
      const code = error.response?.data?.detail;
      return typeof code === "string" ? code : "failed";
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }, [hydrate]);

  const newAccounts = directory.accounts.filter(a => known && !known.has(a.steam_id));
  const acknowledgeAccounts = () => remember(newAccounts.map(a => a.steam_id));
  return { ...directory, newAccounts, acknowledgeAccounts, refresh, change, hydrate, saving };
}
