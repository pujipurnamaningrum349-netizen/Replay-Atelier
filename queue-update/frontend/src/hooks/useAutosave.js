import { useCallback, useEffect, useRef } from "react";

// Compare snapshots, not callback identities. Only a new edit or an explicit
// retry can resubmit a failed save. Drain the last edit when leaving the page.
export function useAutosave(value, dirty, save, delay = 450) {
  const key = JSON.stringify(value);
  const current = useRef({ timer: null, pending: null, active: null, last: null });
  const flush = useCallback(async function drain() {
    const s = current.current;
    clearTimeout(s.timer);
    if (s.active) {
      await s.active;
      if (s.pending) return drain();
      return;
    }
    const item = s.pending;
    if (!item) return;
    s.pending = null;
    s.last = item.key;
    s.active = Promise.resolve().then(item.save);
    try {
      await s.active;
    } finally {
      s.active = null;
    }
  }, []);

  useEffect(() => {
    const s = current.current;
    if (!dirty && !s.active) {
      clearTimeout(s.timer);
      s.pending = null;
      s.last = null;
      return;
    }
    if (key === s.last) {
      clearTimeout(s.timer);
      s.pending = null;
      return;
    }
    const changed = key !== s.pending?.key;
    s.pending = { key, save };
    if (changed) {
      clearTimeout(s.timer);
      s.timer = setTimeout(flush, delay);
    }
  }, [key, dirty, save, delay, flush]);

  useEffect(() => {
    const finish = () => { void flush(); };
    window.addEventListener("pagehide", finish);
    return () => {
      window.removeEventListener("pagehide", finish);
      finish();
    };
  }, [flush]);

  return useCallback(() => {
    const s = current.current;
    if (!s.active) s.pending = { key, save };
    return flush();
  }, [flush, key, save]);
}

