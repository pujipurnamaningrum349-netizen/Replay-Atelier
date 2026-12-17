const SESSION_PREFIX = "cs2-session-";
export const ANALYSIS_VIEW_EVENT = "atelier:analysis-view";

export function demoAnalysisSessionIdentity(demo, fallback = "demo-0") {
  return encodeURIComponent(String(
    demo?.path
    || demo?.id
    || demo?.demo_filename
    || demo?.filename
    || fallback,
  ));
}

export function applyDemoAnalysisView(demo, view = {}, storage = globalThis.sessionStorage) {
  const identity = demoAnalysisSessionIdentity(demo, "demo-0");
  const tab = view?.tab || "highlights";
  const highlightView = view?.highlightView || null;
  const round = Number.isFinite(Number(view?.round)) && Number(view.round) > 0 ? Number(view.round) : null;
  if (storage) {
    storage.setItem(`${SESSION_PREFIX}demo-analysis:${identity}:tab`, JSON.stringify(tab));
    if (highlightView) {
      storage.setItem(`${SESSION_PREFIX}demo-analysis:${identity}:highlight-view`, JSON.stringify(highlightView));
    }
    if (round != null) {
      storage.setItem(`${SESSION_PREFIX}demo-analysis:${identity}:round`, JSON.stringify(round));
    }
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(ANALYSIS_VIEW_EVENT, {
      detail: { identity, tab, highlightView, round },
    }));
  }
}

export function resetDemoAnalysisDefaultView(demos, storage = globalThis.sessionStorage) {
  if (!storage) return;
  for (const [index, demo] of (Array.isArray(demos) ? demos : [demos]).entries()) {
    const identity = demoAnalysisSessionIdentity(demo, `demo-${index}`);
    storage.removeItem(`${SESSION_PREFIX}demo-analysis:${identity}:tab`);
  }
}
