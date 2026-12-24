import { useEffect, useRef } from "react";

const hour = 60 * 60 * 1000;

// Keep a pending release available to the user's one-click installer.
// Never replace the controller while it is checking, waiting or downloading.
export function useAutomaticUpdates({ enabled, busy, status, check }) {
  const dueAt = useRef(0);
  useEffect(() => {
    const delay = !status ? 0 : status === "error" ? hour / 2 : 6 * hour;
    dueAt.current = Date.now() + delay;
  }, [status]);

  useEffect(() => {
    if (!enabled || busy || ["checking", "available", "downloading", "downloaded"].includes(status)) return;
    const timer = setTimeout(() => void check({ manual: false }), Math.max(0, dueAt.current - Date.now()));
    return () => clearTimeout(timer);
  }, [enabled, busy, status, check]);
}
