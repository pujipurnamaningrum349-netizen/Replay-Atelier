import { create } from "zustand";
import API from "../api/api";

const STORAGE_KEY = "atelier.media.collections.v1";
const DEFAULT_COLLECTION_ID = "favorites";
let persistTimer = null;
let hydrateStarted = false;

function scheduleBackendSave(collections) {
  if (typeof window === "undefined") return;
  if (persistTimer) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    void API.put("/montage/collections", { collections }).catch(() => {
      // 后端不可用或旧版本未重启时仍保留 localStorage，不打断用户操作。
    });
  }, 180);
}

function newId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return "col_" + crypto.randomUUID().slice(0, 8);
  return "col_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function defaultState() {
  return {
    collections: [{ id: DEFAULT_COLLECTION_ID, name: "默认收藏", clipIds: [] }],
  };
}

function readState() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed?.collections)
      ? parsed.collections
          .filter((c) => c && typeof c.id === "string" && typeof c.name === "string" && c.name.trim())
          .map((c) => ({
            id: c.id,
            name: c.name.trim(),
            clipIds: Array.isArray(c.clipIds) ? [...new Set(c.clipIds.map(String))] : [],
          }))
      : [];
    if (!list.length) return defaultState();
    return { collections: list };
  } catch {
    return defaultState();
  }
}

function saveState(collections, { syncBackend = true } = {}) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ collections }));
  } catch {
    // 忽略本地存储写入失败
  }
  if (syncBackend) scheduleBackendSave(collections);
}

export const useMediaCollections = create((set, get) => ({
  ...readState(),

  /** 从 SQLite 后端同步收藏夹；首次后端为空时自动把本地现有收藏迁移入库。 */
  async hydrateFromBackend() {
    if (hydrateStarted) return;
    hydrateStarted = true;
    try {
      const { data } = await API.get("/montage/collections");
      const remote = Array.isArray(data?.collections)
        ? data.collections
            .filter((c) => c && typeof c.id === "string" && typeof c.name === "string" && c.name.trim())
            .map((c) => ({
              id: c.id,
              name: c.name.trim(),
              clipIds: Array.isArray(c.clipIds) ? [...new Set(c.clipIds.map(String))] : [],
            }))
        : [];
      if (remote.length > 0) {
        saveState(remote, { syncBackend: false });
        set({ collections: remote });
      } else {
        const local = get().collections;
        if (local.length > 0) {
          void API.put("/montage/collections", { collections: local }).catch(() => {});
        }
      }
    } catch {
      hydrateStarted = false;
    }
  },

  createCollection(name) {
    const clean = String(name || "").trim();
    if (!clean) return null;
    const existing = get().collections.find((c) => c.name === clean);
    if (existing) return existing.id;
    const id = newId();
    set((state) => {
      const collections = [...state.collections, { id, name: clean, clipIds: [] }];
      saveState(collections);
      return { collections };
    });
    return id;
  },

  renameCollection(id, name) {
    const clean = String(name || "").trim();
    if (!clean) return;
    set((state) => {
      const collections = state.collections.map((c) => (c.id === id ? { ...c, name: clean } : c));
      saveState(collections);
      return { collections };
    });
  },

  deleteCollection(id) {
    set((state) => {
      if (id === DEFAULT_COLLECTION_ID && state.collections.length <= 1) return state;
      const collections = state.collections.filter((c) => c.id !== id);
      const next = collections.length ? collections : defaultState().collections;
      saveState(next);
      return { collections: next };
    });
  },

  toggleClipInCollection(collectionId, clipId) {
    const cid = String(clipId);
    set((state) => {
      const collections = state.collections.map((c) => {
        if (c.id !== collectionId) return c;
        const has = c.clipIds.includes(cid);
        return { ...c, clipIds: has ? c.clipIds.filter((x) => x !== cid) : [...c.clipIds, cid] };
      });
      saveState(collections);
      return { collections };
    });
  },

  addClipsToCollection(collectionId, clipIds) {
    const incoming = (clipIds || []).map(String).filter(Boolean);
    if (!incoming.length) return;
    set((state) => {
      const collections = state.collections.map((c) => {
        if (c.id !== collectionId) return c;
        return { ...c, clipIds: [...new Set([...c.clipIds, ...incoming])] };
      });
      saveState(collections);
      return { collections };
    });
  },

  removeClipFromCollection(collectionId, clipId) {
    const cid = String(clipId);
    set((state) => {
      const collections = state.collections.map((c) =>
        c.id === collectionId ? { ...c, clipIds: c.clipIds.filter((x) => x !== cid) } : c,
      );
      saveState(collections);
      return { collections };
    });
  },

  getCollectionIdsForClip(clipId) {
    const cid = String(clipId);
    return get()
      .collections.filter((c) => c.clipIds.includes(cid))
      .map((c) => c.id);
  },

  /** 将已有的磁盘分类目录（如“无敌狙杀”）同步为同名收藏夹，保留用户现有归类。 */
  syncFromVideoCategories(items) {
    const grouped = new Map();
    for (const item of items || []) {
      const cat = String(item?.video_category || "").trim();
      if (!cat || item?.id == null) continue;
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push(String(item.id));
    }
    if (!grouped.size) return;
    set((state) => {
      let changed = false;
      const next = state.collections.map((c) => ({ ...c, clipIds: [...c.clipIds] }));
      for (const [catName, ids] of grouped.entries()) {
        let col = next.find((c) => c.name === catName);
        if (!col) {
          col = { id: newId(), name: catName, clipIds: [] };
          next.push(col);
          changed = true;
        }
        const merged = [...new Set([...col.clipIds, ...ids])];
        if (merged.length !== col.clipIds.length) {
          col.clipIds = merged;
          changed = true;
        }
      }
      if (!changed) return state;
      saveState(next);
      return { collections: next };
    });
  },
}));
