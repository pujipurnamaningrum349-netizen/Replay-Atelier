import { useRecordingPreferences } from "./recordingPreferences";
import { create } from "zustand";
import { limitRecordingPacing } from "../utils/recordingPacing.js";
import { posthumousOnly } from "../utils/posthumousKills";
import { omittedQueueKillTicks, queueKillEvents } from "../utils/queueKillSelection.js";
import { distinctQueueItems, queueSourceKey } from "../utils/queueIdentity.js";
import { mergeQueueItems, mergeQueueItemsCrossDemo, unmergeQueueItem } from "../utils/queueKillMerge.js";

/**
 * @typedef {Object} PacingOverride
 * @property {number} [pre_first_sec]   击杀段/死亡段前预留（秒），每段首次击杀或死亡前回拨
 * @property {number} [post_last_sec]   击杀段/死亡段后预留（秒），每段末次击杀或死亡后收束（含智能跳剪中段；非每个事件各加一段尾垫）
 * @property {number} [max_gap_sec]     跳剪间隔阈值（秒），超过则拆成新击杀段
 * @property {number} [round_freeze_preroll_sec] 回合合辑冻结结束前预留（秒），3–10，默认 3
 * @property {number} [round_death_post_sec] 回合合辑死亡后保留（秒），2–5，默认 2
 * @property {number} [round_alive_post_sec] 回合合辑普通回合存活结束后保留（秒），1–3，默认 3
 * @property {boolean} [victim_pov]     是否追加 POV（高光→受害者、失误→击杀者）
 * @property {boolean} [pov_interleaved] 连贯 POV：每事件后立即切对方视角（否则先全部主视角再全部 POV）
 * @property {number} [victim_pov_pre_sec]
 * @property {number} [victim_pov_post_sec]
 * @property {number} [killer_pov_pre_sec]
 * @property {number} [killer_pov_post_sec]
 */

/**
 * 全局节奏默认值，与后端 build_smart_jump_segments 的硬编码默认值保持一致：
 *   PRE_FIRST = 2s  POST_LAST = 1s  MAX_GAP = 12s；续段预滚同 PRE_FIRST；中段末杀后留白同 POST_LAST
 */
export const BACKEND_DEFAULT_PACING = {
  pre_first_sec: 2,
  post_last_sec: 1,
  max_gap_sec: 12,
};

/**
 * @typedef {Object} RecordingQueueItem
 * @property {string} id
 * @property {string} demoPath
 * @property {string} demoFilename
 * @property {boolean|null} demoHasPlayerKeyboardInput Demo 是否含局内 VPK 键鼠 HUD 所需输入数据
 * @property {string|null} targetPlayer
 * @property {number|null} targetPlayerUserId
 * @property {string|null} targetSteamId
 * @property {string} clipId
 * @property {string} clientClipUid 与列表里 clip.client_clip_uid 一致，用于入队/出队与 UI 同步
 * @property {Object} clipData
 * @property {number[]} [omittedKillTicks] Kill ticks excluded from this queue item.
 * @property {string[]|"all"|null} [killGrouping] Joined boundaries, all, or automatic (null).
 * @property {number[]} [freezeToDeathQueueRounds] 回合合集入队时勾选的回合（仅展示）
 * @property {number} [clipData.score_own] 本回合开局目标方胜场
 * @property {number} [clipData.score_opp] 本回合开局对方胜场
 * @property {PacingOverride} [pacing_override] 单片段剪辑节奏覆写（优先级高于全局节奏）
 */

function newId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/** 与队列抽屉「受害者视角」资格判定一致：新入队时用于套用 default_victim_pov */
export function clipVictimPovEnqueueEligible(clipData) {
  if (!clipData || typeof clipData !== "object") return false;
  if (posthumousOnly(clipData)) return false;
  const victims = Array.isArray(clipData.victims) ? clipData.victims : [];
  const kind = clipData.compilation_kind;
  return (
    (clipData.category === "highlight" ||
      (clipData.category === "compilation" && ["rival_kills", "all_kills", "weapon_kills"].includes(kind))) &&
    victims.some((v) => String(v ?? "").trim().length > 0)
  );
}

/** C4 爆炸 / 摔死等无真实攻击者的 tag，这类片段不开放击杀者视角。 */
const NO_KILLER_POV_TAGS = ["惨遭C4洗礼", "摔死"];

export function clipHasNoKillerPovTags(clipData) {
  const tags = Array.isArray(clipData?.context_tags) ? clipData.context_tags : [];
  return tags.some((t) => NO_KILLER_POV_TAGS.some((bad) => String(t).includes(bad)));
}

/** 与队列抽屉「击杀者视角」资格判定一致 */
export function clipKillerPovEnqueueEligible(clipData) {
  if (!clipData || typeof clipData !== "object") return false;
  // 回合时间线上的「被击杀」条目：主段已锚在死亡附近，自动追加击杀者 POV 会像又切到别人身上。
  if (
    String(clipData.timeline_source || "").trim() === "round_timeline_event" &&
    String(clipData.timeline_record_kind || "").trim() === "death"
  ) {
    return false;
  }
  if (clipHasNoKillerPovTags(clipData)) return false;
  const killers = Array.isArray(clipData.killers) ? clipData.killers : [];
  const hasKillerList = killers.some((v) => String(v ?? "").trim().length > 0);
  const kind = clipData.compilation_kind;
  return (
    (clipData.category === "compilation" &&
      ["nemesis_deaths", "all_deaths"].includes(kind) &&
      hasKillerList) ||
    (clipData.category === "fail" && String(clipData.killer_name ?? "").trim().length > 0)
  );
}

/**
 * 写入 recording_global_pacing 的「入队默认」开关不应参与片段 pacing_override 合并。
 * @param {Record<string, unknown>} gp
 */
export function stripGlobalPacingMetaKeys(gp) {
  if (!gp || typeof gp !== "object" || Array.isArray(gp)) return {};
  const { default_victim_pov, default_killer_pov, default_pov_interleaved, ...rest } = gp;
  return rest;
}

function applyEnqueuePovDefaults(item, globalPacing) {
  const gp = globalPacing && typeof globalPacing === "object" ? globalPacing : {};
  const dv = gp.default_victim_pov === true;
  const dk = gp.default_killer_pov === true;
  const di = gp.default_pov_interleaved === true;
  if (!dv && !dk && !di) return item;
  const prev =
    item.pacing_override && typeof item.pacing_override === "object"
      ? { ...item.pacing_override }
      : {};
  let touched = false;
  if (dv && clipVictimPovEnqueueEligible(item.clipData)) {
    prev.victim_pov = true;
    touched = true;
  }
  if (dk && clipKillerPovEnqueueEligible(item.clipData)) {
    prev.killer_pov = true;
    touched = true;
  }
  if (di && (clipVictimPovEnqueueEligible(item.clipData) || clipKillerPovEnqueueEligible(item.clipData))) {
    prev.pov_interleaved = true;
    touched = true;
  }
  if (!touched) return item;
  return { ...item, pacing_override: prev };
}

const QUEUE_STORAGE_KEY = "cs2-insight:recording-queue-v1";
const MAX_QUEUE_STORAGE_BYTES = 1_500_000;

function loadPersistedQueueSnapshot() {
  try {
    const raw = globalThis.localStorage?.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return { queue: [], focusId: null, mergeTimelineClipsEnabled: false };
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed?.queue)
      ? parsed.queue.filter((item) => item && typeof item === "object" && item.id)
      : [];
    return {
      queue: distinctQueueItems(items),
      focusId: typeof parsed?.focusId === "string" ? parsed.focusId : null,
      mergeTimelineClipsEnabled: Boolean(parsed?.mergeTimelineClipsEnabled),
    };
  } catch {
    return { queue: [], focusId: null, mergeTimelineClipsEnabled: false };
  }
}

function savePersistedQueueSnapshot(state) {
  try {
    if (typeof globalThis.localStorage === "undefined") return;
    const queue = Array.isArray(state?.queue) ? state.queue : [];
    if (!queue.length && !state?.mergeTimelineClipsEnabled) {
      globalThis.localStorage.removeItem(QUEUE_STORAGE_KEY);
      return;
    }
    const payload = {
      queue,
      focusId: state?.focusId ?? null,
      mergeTimelineClipsEnabled: Boolean(state?.mergeTimelineClipsEnabled),
    };
    let serialized = JSON.stringify(payload);
    if (serialized.length > MAX_QUEUE_STORAGE_BYTES) {
      // Drop oldest entries only if oversized so remaining queued edits stay recoverable.
      const trimmed = [...queue];
      while (serialized.length > MAX_QUEUE_STORAGE_BYTES && trimmed.length > 1) {
        trimmed.shift();
        serialized = JSON.stringify({ ...payload, queue: trimmed });
      }
    }
    globalThis.localStorage.setItem(QUEUE_STORAGE_KEY, serialized);
  } catch {
    // Storage persistence is best-effort.
  }
}

const initialQueueSnapshot = loadPersistedQueueSnapshot();

export const useRecordingQueue = create((set, get) => ({
  focusId: initialQueueSnapshot.focusId,
  queue: /** @type {RecordingQueueItem[]} */ (initialQueueSnapshot.queue),

  /**
   * 「回合时间线」页签上的开关：按阈值合并击杀/死亡镜头。
   * 开启后，批量入队的间隔相近（≤ 击杀合集阈值）的击杀/死亡镜头会被合并为
   * 单条多杀/多死合集，录制时静默合并为一段连续素材，避免连杀或击杀后迅速死亡
   * 产生大量重复内容。回合列表本身保持不变。
   * @type {boolean}
   */
  mergeTimelineClipsEnabled: initialQueueSnapshot.mergeTimelineClipsEnabled,

  /**
   * 全局节奏参数，作用于所有未单独设置 pacing_override 的片段。
   * 仅存储用户**显式修改**过的字段；未修改字段由后端默认值接管。
   * @type {PacingOverride}
   */
  globalPacing: {},

  /**
   * 「设置 → 录制预设」中保存的默认节奏。它与当前录制队列的 globalPacing 分开，
   * 队列内的临时调整不会反映到预设页，也不会写入配置文件。
   * @type {PacingOverride}
   */
  presetPacing: {},

  /** @param {RecordingQueueItem | RecordingQueueItem[]} itemOrItems */
  addToQueue(itemOrItems, active = []) {
    const arr = Array.isArray(itemOrItems) ? itemOrItems : [itemOrItems];
    const gp = get().globalPacing || {};
    const normalized = arr.map((it) => {
      const base = {
        ...(!it.clipData?.timeline_source && queueKillEvents(it.clipData).length > 1
          ? { killGrouping: { auto: null, split: [], all: "all" }[useRecordingPreferences.getState().grouping] } : {}),
        ...it,
        id: it.id || newId(),
        clientClipUid: it.clientClipUid || it.clipData?.client_clip_uid || "",
        ...(it.pacing_override ? { pacing_override: limitRecordingPacing(it.pacing_override) } : {}),
      };
      return applyEnqueuePovDefaults(base, gp);
    });
    const queue = get().queue;
    const added = distinctQueueItems(normalized, [...queue, ...active], queueSourceKey);
    if (added.length) set({ queue: [...queue, ...added], focusId: added[added.length - 1].id });
    return added.length;
  },

  removeFromQueue(id) {
    set((s) => ({ queue: s.queue.filter((q) => q.id !== id) }));
  },

  removeByClientClipUid(cuid) {
    const toUid = (q) => q.clientClipUid || `legacy:${q.demoFilename}:${q.clipId}`;
    set((s) => ({ queue: s.queue.filter((q) => toUid(q) !== cuid && q.sourceClientClipUid !== cuid) }));
  },

  /**
   * 拖拽重排：将 `fromIndex` 移至 `toIndex`（0-based，与列表渲染顺序一致）。
   * @param {number} fromIndex
   * @param {number} toIndex
   */
  reorderQueue(fromIndex, toIndex) {
    set((s) => {
      const n = s.queue.length;
      if (n <= 1) return s;
      const a = Math.floor(Number(fromIndex));
      const b = Math.floor(Number(toIndex));
      if (!Number.isFinite(a) || !Number.isFinite(b)) return s;
      if (a < 0 || a >= n || b < 0 || b >= n || a === b) return s;
      const next = [...s.queue];
      const [item] = next.splice(a, 1);
      next.splice(b, 0, item);
      return { queue: next };
    });
  },

  clearQueue() {
    set({ queue: [], focusId: null });
  },

  /** Merge >= 2 items into one video (native same-demo compilation when possible, else cross-demo stitch). */
  mergeItems(ids, { forceCrossDemo = false } = {}) {
    let createdId = null;
    set((state) => {
      const targetIds = new Set(ids || []);
      const targets = state.queue.filter((item) => targetIds.has(item.id));
      const merged = forceCrossDemo
        ? mergeQueueItemsCrossDemo(targets)
        : (mergeQueueItems(targets) || mergeQueueItemsCrossDemo(targets));
      if (!merged) return state;
      createdId = merged.id;
      const firstIndex = state.queue.findIndex((item) => targetIds.has(item.id));
      const next = [];
      for (let i = 0; i < state.queue.length; i += 1) {
        const cur = state.queue[i];
        if (i === firstIndex) next.push(merged);
        else if (!targetIds.has(cur.id)) next.push(cur);
      }
      return { queue: next, focusId: merged.id };
    });
    return createdId;
  },

  /** Reorder one segment inside a cross-demo merge item. */
  reorderCrossDemoChild(mergeId, fromIndex, toIndex) {
    set((state) => ({
      queue: state.queue.map((item) => {
        if (item.id !== mergeId || !item.crossDemoMerge || !Array.isArray(item.mergedFromItems)) return item;
        const children = [...item.mergedFromItems];
        if (fromIndex < 0 || fromIndex >= children.length || toIndex < 0 || toIndex >= children.length || fromIndex === toIndex) return item;
        const [moved] = children.splice(fromIndex, 1);
        children.splice(toIndex, 0, moved);
        return { ...item, mergedFromItems: children };
      }),
    }));
  },

  /** Remove one segment from a cross-demo merge item; unwraps when only 1 remains. */
  removeCrossDemoChild(mergeId, childId) {
    let nextSelectedId = mergeId;
    set((state) => {
      const index = state.queue.findIndex((item) => item.id === mergeId);
      if (index < 0) return state;
      const target = state.queue[index];
      if (!target.crossDemoMerge || !Array.isArray(target.mergedFromItems)) return state;
      const remaining = target.mergedFromItems.filter((child) => child.id !== childId);
      if (remaining.length === target.mergedFromItems.length) return state;
      if (remaining.length === 0) {
        nextSelectedId = null;
        return { queue: state.queue.filter((item) => item.id !== mergeId) };
      }
      if (remaining.length === 1) {
        nextSelectedId = remaining[0].id;
        return { queue: [...state.queue.slice(0, index), remaining[0], ...state.queue.slice(index + 1)], focusId: nextSelectedId };
      }
      const updated = mergeQueueItemsCrossDemo(remaining);
      if (!updated) return state;
      updated.id = mergeId;
      updated.clipId = mergeId;
      updated.clientClipUid = mergeId;
      return { queue: [...state.queue.slice(0, index), updated, ...state.queue.slice(index + 1)] };
    });
    return nextSelectedId;
  },

  /** Split a merged queue item back into its original standalone items in place. */
  unmergeItem(id) {
    let restoredFirstId = null;
    set((state) => {
      const index = state.queue.findIndex((item) => item.id === id);
      if (index < 0) return state;
      const target = state.queue[index];
      const restored = unmergeQueueItem(target);
      if (restored.length <= 1) return state;
      restoredFirstId = restored[0]?.id ?? null;
      const next = [
        ...state.queue.slice(0, index),
        ...restored,
        ...state.queue.slice(index + 1),
      ];
      return { queue: next, focusId: restoredFirstId };
    });
    return restoredFirstId;
  },

  updateQueueEdit(id, field, key, value) {
    set((state) => ({
      queue: state.queue.map((item) => {
        if (item.id !== id) return item;
        const settings = { ...item[field] };
        if (value == null) delete settings[key];
        else settings[key] = value;
        return { ...item, [field]: settings };
      }),
    }));
  },

  setKillGrouping(id, killGrouping) {
    set(({ queue }) => ({
      queue: queue.map((item) => item.id === id ? { ...item, killGrouping, segmentLayout: resetOrder(item.segmentLayout) } : item),
    }));
  },

  setKillOutputMode(id, mode) {
    set((state) => ({
      queue: state.queue.map((item) => item.id === id ? {
        ...item, separateKills: mode !== "merged", keepKillMontage: mode === "both",
        omittedFragmentTicks: item.omittedFragmentTicks ?? item.omittedKillTicks ?? [],
      } : item),
    }));
  },

  /**
   * 选定连续录制的击杀区间 [startIdx, endIdx]（0-based，基于 queueKillEvents 排序后的事件），
   * 将区间外击杀剔除，并把区间内所有击杀连续合并为同一镜头（不中间跳剪）。
   */
  setKillRange(id, startIdx, endIdx) {
    set((state) => {
      const target = state.queue.find((entry) => entry.id === id);
      const events = queueKillEvents(target?.clipData);
      if (events.length < 2) return state;
      const from = Math.max(0, Math.min(events.length - 1, Math.floor(Number(startIdx) || 0)));
      const to = Math.max(from, Math.min(events.length - 1, Math.floor(Number(endIdx) ?? events.length - 1)));
      const omitted = events.filter((_, idx) => idx < from || idx > to).map((event) => event.tick);
      return {
        queue: state.queue.map((entry) => entry.id === id ? {
          ...entry,
          separateKills: false,
          keepKillMontage: false,
          omittedKillTicks: omitted,
          killGrouping: "all",
          segmentLayout: resetOrder(entry.segmentLayout),
        } : entry),
      };
    });
  },

  finishRecordedKillFragments(completedByItem) {
    set((state) => ({
      queue: state.queue.flatMap((item) => {
        const completed = completedByItem.get(item.id);
        if (!item.separateKills || !completed) return [item];
        const omitted = new Set([...omittedQueueKillTicks(item), ...completed.ticks]);
        const keepKillMontage = item.keepKillMontage && !completed.montageSaved;
        if (queueKillEvents(item.clipData).every(({ tick }) => omitted.has(tick))) {
          return keepKillMontage
            ? [{ ...item, separateKills: false, keepKillMontage: false, omittedKillTicks: [] }]
            : [];
        }
        return [{ ...item, keepKillMontage, omittedFragmentTicks: [...omitted] }];
      }),
    }));
  },

  toggleQueuedKill(id, tick) {
    set((state) => {
      const item = state.queue.find((entry) => entry.id === id);
      const events = queueKillEvents(item?.clipData);
      if (events.length < 2 || !events.some((event) => event.tick === tick)) return state;
      const omitted = new Set(omittedQueueKillTicks(item));
      if (omitted.has(tick)) {
        omitted.delete(tick);
      } else {
        if (omitted.size + 1 >= events.length) return state;
        omitted.add(tick);
      }
      const selection = item.separateKills ? "omittedFragmentTicks" : "omittedKillTicks";
      return { queue: state.queue.map((entry) => entry.id === id ? { ...entry, [selection]: [...omitted], segmentLayout: resetOrder(entry.segmentLayout) } : entry) };
    });
  },

  /**
   * 合并单片段剪辑节奏；可传部分字段。支持的键：
   * pre_first_sec, post_last_sec, max_gap_sec
   * @param {string} id
   * @param {PacingOverride} pacingConfig
   */
  updateItemPacing(id, pacingConfig) {
    if (!id || !pacingConfig || typeof pacingConfig !== "object") return;
    set((s) => ({
      queue: s.queue.map((q) => {
        if (q.id !== id) return q;
        const prev = q.pacing_override && typeof q.pacing_override === "object" ? q.pacing_override : {};
        return {
          ...q,
          pacing_override: limitRecordingPacing({
            ...prev,
            ...pacingConfig,
          }),
        };
      }),
    }));
  },

  /**
   * 删除单片段的若干覆写字段，让它们重新跟随全局节奏。
   * @param {string} id
   * @param {string[]} keys
   */
  clearItemPacingKeys(id, keys) {
    if (!id || !Array.isArray(keys) || keys.length === 0) return;
    set((s) => ({
      queue: s.queue.map((q) => {
        if (q.id !== id || !q.pacing_override || typeof q.pacing_override !== "object") return q;
        const next = { ...q.pacing_override };
        for (const key of keys) delete next[key];
        return { ...q, pacing_override: next };
      }),
    }));
  },

  /**
   * 更新全局节奏参数（部分更新，可仅传修改的字段）。
   * @param {PacingOverride} partial
   */
  setGlobalPacing(partial) {
    if (!partial || typeof partial !== "object") return;
    set((s) => ({
      globalPacing: limitRecordingPacing({ ...s.globalPacing, ...partial }),
    }));
  },

  /** 设置「回合时间线」按阈值合并击杀/死亡镜头的开关。 */
  setMergeTimelineClips(enabled) {
    set({ mergeTimelineClipsEnabled: Boolean(enabled) });
  },

  /** 更新「设置 → 录制预设」的节奏默认值。 */
  setPresetPacing(partial) {
    if (!partial || typeof partial !== "object") return;
    set((s) => ({
      presetPacing: limitRecordingPacing({ ...s.presetPacing, ...partial }),
    }));
  },

  /**
   * 重置「智能分段」数值（击杀段/死亡段前预留 / 击杀段/死亡段后预留 / 跳剪间隔阈值），保留入队默认开关与 POV 时序默认值。
   */
  resetGlobalPacing() {
    set((s) => {
      const g = s.globalPacing || {};
      const next = {};
      const keep = new Set([
        "default_victim_pov",
        "default_killer_pov",
        "default_pov_interleaved",
        "victim_pov_pre_sec",
        "victim_pov_post_sec",
        "killer_pov_pre_sec",
        "killer_pov_post_sec",
      ]);
      for (const k of Object.keys(g)) {
        if (keep.has(k)) next[k] = g[k];
      }
      return { globalPacing: next };
    });
  },

  /** 重置「设置 → 录制预设」中的数值节奏，保留入队默认开关与 POV 时序。 */
  resetPresetPacing() {
    set((s) => {
      const g = s.presetPacing || {};
      const next = {};
      const keep = new Set([
        "default_victim_pov",
        "default_killer_pov",
        "default_pov_interleaved",
        "victim_pov_pre_sec",
        "victim_pov_post_sec",
        "killer_pov_pre_sec",
        "killer_pov_post_sec",
      ]);
      for (const k of Object.keys(g)) {
        if (keep.has(k)) next[k] = g[k];
      }
      return { presetPacing: next };
    });
  },

  /**
   * 从 data/cs2-insight.config.json / GET /api/config 一次性替换全局节奏（非合并）。
   * @param {Record<string, unknown>} obj
   */
  hydrateGlobalPacing(obj) {
    set({
      globalPacing: limitRecordingPacing(obj),
    });
  },

  /** 从配置文件载入「设置 → 录制预设」的节奏默认值。 */
  hydratePresetPacing(obj) {
    set({
      presetPacing: limitRecordingPacing(obj),
    });
  },

  /**
   * 队列中所有「高光且有受害者名单」的条目：若已全部开启 victim_pov 则一键关闭，否则一键开启。
   * 保留各条已有 pre/post 等覆写。
   */
  toggleVictimPovForAllHighlightsInQueue() {
    set((s) => {
      const isEligible = (q) => {
        if (posthumousOnly(q.clipData)) return false;
        const victims = Array.isArray(q.clipData?.victims) ? q.clipData.victims : [];
        const kind = q.clipData?.compilation_kind;
        return (
          (q.clipData?.category === "highlight" ||
            (q.clipData?.category === "compilation" && ["rival_kills", "all_kills", "weapon_kills"].includes(kind))) &&
          victims.some((v) => String(v ?? "").trim().length > 0)
        );
      };
      const eligible = s.queue.filter(isEligible);
      if (eligible.length === 0) return s;
      const allOn = eligible.every((q) => Boolean(q.pacing_override?.victim_pov));
      const nextVal = !allOn;
      return {
        queue: s.queue.map((q) => {
          if (!isEligible(q)) return q;
          const prev = q.pacing_override && typeof q.pacing_override === "object" ? q.pacing_override : {};
          return {
            ...q,
            pacing_override: { ...prev, victim_pov: nextVal },
          };
        }),
      };
    });
  },

  toggleKillerPovForAllEligibleInQueue() {
    set((s) => {
      const isEligible = (q) => clipKillerPovEnqueueEligible(q.clipData);
      const eligible = s.queue.filter(isEligible);
      if (eligible.length === 0) return s;
      const allOn = eligible.every((q) => Boolean(q.pacing_override?.killer_pov));
      const nextVal = !allOn;
      return {
        queue: s.queue.map((q) => {
          if (!isEligible(q)) return q;
          const prev = q.pacing_override && typeof q.pacing_override === "object" ? q.pacing_override : {};
          return {
            ...q,
            pacing_override: { ...prev, killer_pov: nextVal },
          };
        }),
      };
    });
  },
}));


function resetOrder(layout) {
  if (!layout) return undefined;
  return Object.fromEntries(Object.entries(layout).map(([k,v])=>[k,{...v,order:[]}]));
}

useRecordingQueue.subscribe((state, prevState) => {
  if (
    state.queue !== prevState.queue
    || state.focusId !== prevState.focusId
    || state.mergeTimelineClipsEnabled !== prevState.mergeTimelineClipsEnabled
  ) {
    savePersistedQueueSnapshot(state);
  }
});
