import { create } from "zustand";

const FOOTPRINTS_STORAGE_KEY = "cs2-insight:footprints-v1";
const LAST_ANALYSIS_STORAGE_KEY = "cs2-insight:last-analysis-v1";
const TRAIL_KEY = "cs2-insight:navigation-trail-v2";
const MAX_RECENT_UNPINNED = 16;

const STANDALONE_PREVIEW_PATHS = new Set([
  "/obs-ai-preview",
  "/obs-ai-entry-preview",
  "/demo-analysis-preview",
]);

export function routeDisplayLabel(pathname, en = false) {
  switch (pathname) {
    case "/":
      return en ? "Guide" : "上手指南";
    case "/library":
      return en ? "Demo Library" : "Demo 库";
    case "/analysis":
      return en ? "Demo Analysis" : "Demo 分析";
    case "/cosmetics-workshop":
      return en ? "Workshop" : "饰品工坊";
    case "/queue":
      return en ? "Recording Queue" : "录制队列";
    case "/montage":
      return en ? "Montage Workbench" : "合辑工作台";
    case "/collections":
      return en ? "Collections" : "收藏夹";
    case "/generated-media":
      return en ? "Generated Media" : "已生成的素材";
    case "/lite-cut":
    case "/lite-cut/export":
      return "LiteCut";
    case "/settings":
      return en ? "Settings" : "设置";
    case "/params":
      return en ? "Recording parameters" : "录制参数";
    case "/player-game-config":
      return en ? "Player settings" : "玩家配置";
    case "/pro":
      return en ? "Pro" : "专业版";
    case "/match-history":
      return en ? "Match History" : "战绩记录";
    default:
      return en ? "Previous page" : "上一页";
  }
}

export function analysisTabDisplayLabel(tab, en = false) {
  const map = en
    ? {
        highlights: "Highlights",
        overview: "Overview",
        replay: "2D Replay",
        heatmap: "Heatmap",
        rounds: "Rounds",
        economy: "Economy",
        players: "Players",
        cosmetics: "Cosmetics",
      }
    : {
        highlights: "高光与录制",
        overview: "概览",
        replay: "2D 回放",
        heatmap: "热力图",
        rounds: "回合",
        economy: "经济",
        players: "玩家",
        cosmetics: "饰品",
      };
  return map[tab] || (en ? "Analysis" : "Demo 分析");
}

function normPath(value) {
  return String(value || "").replace(/\\/g, "/").trim().toLowerCase();
}

export function buildFootprintKey(entry) {
  if (!entry || typeof entry !== "object") return "";
  if (entry.demoId != null && Number.isFinite(Number(entry.demoId))) {
    return `demo:${Number(entry.demoId)}`;
  }
  const normalized = normPath(entry.demoPath);
  if (normalized) return `path:${normalized}`;
  const filename = String(entry.demoFilename || entry.filename || "").trim().toLowerCase();
  return filename ? `file:${filename}` : "";
}

function readJsonStorage(key, fallback) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage persistence is best-effort.
  }
}

function sanitizeFootprints(items) {
  if (!Array.isArray(items)) return [];
  const deduped = new Map();
  for (const row of items) {
    const key = row?.key || buildFootprintKey(row);
    if (!key) continue;
    const existing = deduped.get(key);
    if (!existing || Number(row?.lastOpenedAt || 0) >= Number(existing.lastOpenedAt || 0)) {
      deduped.set(key, {
        ...row,
        key,
        pinned: Boolean(row?.pinned),
        note: String(row?.note || "").slice(0, 60),
        lastOpenedAt: Number(row?.lastOpenedAt || Date.now()),
        pinnedAt: row?.pinned ? Number(row?.pinnedAt || row?.lastOpenedAt || Date.now()) : null,
      });
    }
  }
  const all = [...deduped.values()];
  const pinned = all.filter((item) => item.pinned);
  const unpinned = all
    .filter((item) => !item.pinned)
    .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
    .slice(0, MAX_RECENT_UNPINNED);
  return [...pinned, ...unpinned].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0);
  });
}

function mergeFootprint(existing, incoming, overrides = {}) {
  const now = Date.now();
  const key = buildFootprintKey(incoming) || existing?.key;
  if (!key) return null;
  const view = incoming?.view || existing?.view || null;
  const pinned = overrides.pinned !== undefined ? Boolean(overrides.pinned) : Boolean(existing?.pinned || incoming?.pinned);
  const note = overrides.note !== undefined ? String(overrides.note || "").slice(0, 60) : String(existing?.note ?? incoming?.note ?? "").slice(0, 60);
  return {
    key,
    demoId: incoming?.demoId ?? existing?.demoId ?? null,
    demoPath: incoming?.demoPath || existing?.demoPath || "",
    demoFilename: incoming?.demoFilename || existing?.demoFilename || "",
    displayName: incoming?.displayName || existing?.displayName || incoming?.demoFilename || existing?.demoFilename || "",
    mapName: incoming?.mapName || existing?.mapName || "",
    scoreOwn: incoming?.scoreOwn ?? existing?.scoreOwn ?? null,
    scoreOpp: incoming?.scoreOpp ?? existing?.scoreOpp ?? null,
    matchDate: incoming?.matchDate || existing?.matchDate || "",
    source: incoming?.source || existing?.source || "",
    durationMins: incoming?.durationMins ?? existing?.durationMins ?? null,
    playerKills: incoming?.playerKills ?? existing?.playerKills ?? null,
    playerDeaths: incoming?.playerDeaths ?? existing?.playerDeaths ?? null,
    highlightsCount: incoming?.highlightsCount ?? existing?.highlightsCount ?? null,
    targetPlayer: incoming?.targetPlayer || existing?.targetPlayer || "",
    targetSteamId: incoming?.targetSteamId || existing?.targetSteamId || "",
    view: view ? { ...view } : null,
    lastOpenedAt: overrides.touchTime === false && existing?.lastOpenedAt ? existing.lastOpenedAt : now,
    pinned,
    pinnedAt: pinned ? (existing?.pinnedAt || now) : null,
    note,
  };
}

const initialFootprints = sanitizeFootprints(readJsonStorage(FOOTPRINTS_STORAGE_KEY, []));
const initialLastAnalysis = readJsonStorage(LAST_ANALYSIS_STORAGE_KEY, null);
function restoreTrail(current) {
  try {
    const saved = JSON.parse(globalThis.sessionStorage?.getItem(TRAIL_KEY) || "null");
    if (saved?.key !== current.key || !current.key || current.key === "default" ||
        saved?.pathname !== current.pathname || !Array.isArray(saved.trail)) return [];
    return saved.trail.filter(row => row?.pathname?.startsWith("/") && row.pathname !== current.pathname &&
      Number.isInteger(row.index) && row.index >= 0 && row.index < current.index).slice(0, 32);
  } catch { return []; }
}

export const useWorkspaceNavigationStore = create((set, get) => ({
  currentRoute: null,
  previousRoute: null,
  routeTrail: [],
  lastAnalysisContext: initialLastAnalysis && typeof initialLastAnalysis === "object" ? initialLastAnalysis : null,
  footprints: initialFootprints,

  recordRouteVisit: (pathname, search = "", { type = "PUSH", index, key } = {}) => {
    if (!pathname || STANDALONE_PREVIEW_PATHS.has(pathname)) return;
    set((state) => {
      const current = state.currentRoute;
      if (current?.pathname === pathname && current.search === search &&
          current.index === index && current.key === key) return state;
      const next = { pathname, search, ...(Number.isInteger(index) ? { index, key } : {}) };
      let trail = current ? state.routeTrail : restoreTrail(next);
      if (current) {
        // Back consumes visited pages. Forward adds the current page again.
        if (type === "POP" && Number.isInteger(index) && index < current.index) {
          trail = trail.filter(row => row.index < index);
        } else if (type === "RETURN") {
          trail = trail.slice(1);
        } else if (current.pathname !== pathname && type !== "REPLACE") {
          trail = [current, ...trail].slice(0, 32);
        }
        // Query, hash and tab changes belong to one page.
        while (trail[0]?.pathname === pathname) trail = trail.slice(1);
      }
      try {
        globalThis.sessionStorage?.setItem(TRAIL_KEY, JSON.stringify({ key, pathname, trail }));
      } catch { /* Session storage is optional. */ }
      return { currentRoute: next, previousRoute: trail[0] || null, routeTrail: trail };
    });
  },

  setLastAnalysisContext: (context) => {
    if (!context || (!context.demoId && !context.demoPath && !context.demoFilename)) return;
    const normalized = {
      key: buildFootprintKey(context),
      demoId: context.demoId ?? null,
      demoPath: context.demoPath || "",
      demoFilename: context.demoFilename || "",
      displayName: context.displayName || context.demoFilename || "",
      mapName: context.mapName || "",
      scoreOwn: context.scoreOwn ?? null,
      scoreOpp: context.scoreOpp ?? null,
      matchDate: context.matchDate || "",
      targetPlayer: context.targetPlayer || "",
      targetSteamId: context.targetSteamId || "",
      view: context.view ? { ...context.view } : null,
      updatedAt: Date.now(),
    };
    writeJsonStorage(LAST_ANALYSIS_STORAGE_KEY, normalized);
    set({ lastAnalysisContext: normalized });
  },

  recordFootprint: (entry) => {
    const key = buildFootprintKey(entry);
    if (!key) return null;
    const list = get().footprints;
    const existing = list.find((item) => item.key === key) || null;
    const merged = mergeFootprint(existing, entry);
    if (!merged) return null;
    const next = sanitizeFootprints([merged, ...list.filter((item) => item.key !== key)]);
    writeJsonStorage(FOOTPRINTS_STORAGE_KEY, next);
    set({ footprints: next });
    return merged;
  },

  toggleFootprintPin: (keyOrEntry, fallbackEntry = null) => {
    const key = typeof keyOrEntry === "string" ? keyOrEntry : buildFootprintKey(keyOrEntry);
    const entry = typeof keyOrEntry === "object" ? keyOrEntry : fallbackEntry;
    if (!key) return null;
    const list = get().footprints;
    const existing = list.find((item) => item.key === key) || null;
    const targetPinned = existing ? !existing.pinned : true;
    const merged = mergeFootprint(existing, entry || existing || {}, {
      pinned: targetPinned,
      touchTime: !existing,
    });
    if (!merged) return null;
    const next = sanitizeFootprints([merged, ...list.filter((item) => item.key !== key)]);
    writeJsonStorage(FOOTPRINTS_STORAGE_KEY, next);
    set({ footprints: next });
    return merged;
  },

  setFootprintNote: (keyOrEntry, note, fallbackEntry = null) => {
    const key = typeof keyOrEntry === "string" ? keyOrEntry : buildFootprintKey(keyOrEntry);
    const entry = typeof keyOrEntry === "object" ? keyOrEntry : fallbackEntry;
    if (!key) return null;
    const cleanNote = String(note || "").trim().slice(0, 60);
    const list = get().footprints;
    const existing = list.find((item) => item.key === key) || null;
    const merged = mergeFootprint(existing, entry || existing || {}, {
      pinned: cleanNote ? true : Boolean(existing?.pinned),
      note: cleanNote,
      touchTime: !existing,
    });
    if (!merged) return null;
    const next = sanitizeFootprints([merged, ...list.filter((item) => item.key !== key)]);
    writeJsonStorage(FOOTPRINTS_STORAGE_KEY, next);
    set({ footprints: next });
    return merged;
  },

  removeFootprint: (key) => {
    const next = get().footprints.filter((item) => item.key !== key);
    writeJsonStorage(FOOTPRINTS_STORAGE_KEY, next);
    set({ footprints: next });
  },

  clearUnpinnedFootprints: () => {
    const next = get().footprints.filter((item) => item.pinned);
    writeJsonStorage(FOOTPRINTS_STORAGE_KEY, next);
    set({ footprints: next });
  },
}));
