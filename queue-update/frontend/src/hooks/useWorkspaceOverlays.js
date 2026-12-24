import { useLayoutEffect, useMemo, useRef } from "react";

// An async preflight can finish after leaving and even returning via Back.
export function useVisitActive(key) {
  const visit = useMemo(() => ({ active: true }), [key]);
  useLayoutEffect(() => {
    visit.active = true;
    return () => { visit.active = false; };
  }, [visit]);
  return visit;
}

// These panels live above Routes. Only dismiss panels carried over from the
// previous visit, never a dialog first opened by the destination itself.
export function useWorkspaceOverlays(visit, panels) {
  const previous = useRef(null);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { visit, panels };
    if (!from || from.visit === visit) return;
    for (const [name, dismiss] of Object.entries(panels)) {
      if (dismiss && from.panels[name]) dismiss();
    }
  });
}
