import { DEFAULT_REPLAY_HOLD_SEC } from "./recordingPacing.js";
import { groupTicksByThreshold, omittedQueueKillTicks, selectedQueueKillClip } from "./queueKillSelection.js";
import { usesGroupedReplays } from "./groupedCompilationReplays";
import { BACKEND_DEFAULT_PACING } from "../stores/recordingQueueStore";
import { DEMO_TICK_RATE } from "./montageUtils";
import { isFreezeToDeathCompilation } from "./freezeToDeathRoundFilter";
import { limitRecordingPacing } from "./recordingPacing.js";
import { posthumousOnly } from "./posthumousKills";

/** @param {Record<string, unknown>} gp */
function gNum(gp, key) {
  const v = gp[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * @param {import("../stores/recordingQueueStore").RecordingQueueItem} item
 * @param {Record<string, unknown>} globalPacing
 */
export function mergedPacingForItem(item, globalPacing) {
  const gp = globalPacing && typeof globalPacing === "object" ? globalPacing : {};
  const po = item.pacing_override && typeof item.pacing_override === "object" ? item.pacing_override : {};
  const pre = po.pre_first_sec ?? gNum(gp, "pre_first_sec") ?? BACKEND_DEFAULT_PACING.pre_first_sec;
  const post = po.post_last_sec ?? gNum(gp, "post_last_sec") ?? BACKEND_DEFAULT_PACING.post_last_sec;
  const mid =
    po.max_gap_sec != null
      ? po.max_gap_sec
      : gNum(gp, "max_gap_sec") ?? BACKEND_DEFAULT_PACING.max_gap_sec;
  return limitRecordingPacing({
    pre_first_sec: pre,
    post_last_sec: post,
    max_gap_sec: mid,
  });
}

// Backend defaults that the frontend can't derive from pacing_override alone.
// victim_pov_post and fail_killer pre/post come from RecordingOptions defaults.
const _VICTIM_POV_PRE_DEFAULT = DEFAULT_REPLAY_HOLD_SEC;
const _VICTIM_POV_POST_DEFAULT = DEFAULT_REPLAY_HOLD_SEC;
const _KILLER_POV_PRE_DEFAULT = DEFAULT_REPLAY_HOLD_SEC; // buildDtoFromQueueItem fallback chain
const _KILLER_POV_POST_DEFAULT = DEFAULT_REPLAY_HOLD_SEC;

/**
 * 估算单条入 OBS 的输出视频时长（秒）。
 *
 * 路径一（kill_ticks 可用）：按 max_gap_sec 分组，每组 = (last-first)/64 + pre + post。
 * 路径二（source_ticks 合集）：各段跨度之和 + N × (pre + post)。
 * 路径三（下饭 / 时间线死亡）：death_tick ± 击杀段/死亡段前后预留，即 pre + post。
 * 路径四（兜底）：(end_tick - start_tick)/64，不额外叠加 pre/post（已含于 parser 输出的 tick 窗口中）。
 *
 * @param {import("../stores/recordingQueueStore").RecordingQueueItem} item
 * @param {Record<string, unknown>} globalPacing
 */
export function estimateItemRecordSeconds(item, globalPacing, roundPlan) {
  if (item.clipData?.free_range) return (item.clipData.end_tick-item.clipData.start_tick)/(item.clipData.tick_rate || 64);
  if (roundPlan?.status === "ready") return roundPlan.plan.estimated_duration_sec;
  if (item.killGrouping != null || Object.keys(item.segmentPacing || {}).length) return null;
  const clip = selectedQueueKillClip(item);
  if (isFreezeToDeathCompilation(clip) || usesGroupedReplays(item) || item.separateKills) {
    return roundPlan?.status === "ready" ? roundPlan.plan.estimated_duration_sec : null;
  }
  const po = { ...globalPacing, ...item.pacing_override };
  const gp = globalPacing && typeof globalPacing === "object" ? globalPacing : {};
  const { pre_first_sec, post_last_sec, max_gap_sec } = mergedPacingForItem(item, globalPacing);
  let pre = Math.max(0.5, pre_first_sec);
  let post = Math.max(0.5, post_last_sec);
  const thresholdTicks = max_gap_sec * DEMO_TICK_RATE;
  if (posthumousOnly(clip)) {
    if (clip.posthumous_mode !== "victim") return 0;
    const tail = Math.max(0, Math.min(post_last_sec, 1.5));
    return Math.max(3, Math.round(clip.kill_ticks.length * (pre + tail)));
  }

  // 时间线击杀：后端用 timeline_kill_pre_sec(3.0) / timeline_kill_post_sec(2.0)，
  // 与 BACKEND_DEFAULT_PACING(2/1) 不同。若用户未显式配置 pacing，改用后端真实默认值。
  const isTimelineKillEvent =
    String(clip.timeline_source || "") === "round_timeline_event" &&
    String(clip.timeline_record_kind || "") === "kill";
  if (isTimelineKillEvent) {
    if (po.pre_first_sec == null && gp.pre_first_sec == null) pre = 3.0;
    if (po.post_last_sec == null && gp.post_last_sec == null) post = 2.0;
  }

  const compilationKind = String(clip.compilation_kind || "");
  const isKillCompilation = ["rival_kills", "all_kills", "weapon_kills"].includes(compilationKind);
  const isFailClip = String(clip.category || "") === "fail";
  const sourceTicks = clip.source_ticks;
  const killTicks = Array.isArray(clip.kill_ticks)
    ? clip.kill_ticks.filter((t) => Number.isFinite(Number(t)))
    : [];

  if (po.victim_pov && po.pov_interleaved && killTicks.length > 0) {
    // Interleaved: one killer window per kill (no jump-cut merge when POV is on)
    let secInterleaved = killTicks.length * (pre + post);
    const povPre = po.victim_pov_pre_sec ?? _VICTIM_POV_PRE_DEFAULT;
    const povPost = po.victim_pov_post_sec ?? _VICTIM_POV_POST_DEFAULT;
    secInterleaved += killTicks.length * (povPre + povPost) * ((po.victim_xray_split_mode === "off_then_on" || po.victim_xray_split_mode === "on_then_off") ? 2 : 1);
    if (po.killer_pov) {
      const kPre = po.killer_pov_pre_sec ?? povPre;
      const kPost = po.killer_pov_post_sec ?? povPost;
      secInterleaved += kPre + kPost;
    }
    if (po.xray_split_mode === "off_then_on" || po.xray_split_mode === "on_then_off") {
      secInterleaved += killTicks.length * (pre + post);
    }
    return Math.max(3, Math.round(secInterleaved));
  }

  let sec = 0;

  if (isFailClip) {
    // 路径三：下饭 / 时间线死亡主段 = 死亡锚点 ± 击杀段/死亡段前后预留
    sec = pre + post;
  } else if (isKillCompilation && Array.isArray(sourceTicks) && sourceTicks.length > 0) {
    // 路径二：合集 — 累加各段原始 tick 跨度，每段各加一份 pre+post
    let spans = 0;
    for (const p of sourceTicks) {
      if (Array.isArray(p) && p.length >= 2) {
        const a = Number(p[0]);
        const b = Number(p[1]);
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
          spans += (b - a) / DEMO_TICK_RATE;
        }
      }
    }
    const N = sourceTicks.length;
    sec = spans + N * (pre + post);
  } else if (killTicks.length > 0) {
    // 路径一：按阈值分组 kill_ticks，每组 = span + pre + post
    const omitted = omittedQueueKillTicks(item);
    const groups = groupTicksByThreshold(killTicks, thresholdTicks, omitted);
    for (const group of groups) {
      const first = group[0];
      const last = group.at(-1);
      const previous = omitted.findLast((tick) => tick < first);
      const next = omitted.find((tick) => tick > last);
      const start = Math.max(first - pre * DEMO_TICK_RATE, previous == null ? -Infinity : previous + 1);
      const end = Math.min(last + post * DEMO_TICK_RATE, next == null ? Infinity : next - 1);
      sec += (end - start) / DEMO_TICK_RATE;
    }
  } else {
    // 路径四：兜底 — tick 窗口已含 parser 的 pre/post，直接用
    const st = Number(clip.start_tick);
    const et = Number(clip.end_tick);
    if (Number.isFinite(st) && Number.isFinite(et) && et > st) {
      sec = (et - st) / DEMO_TICK_RATE;
    } else {
      const kc = Number(clip.kill_count);
      sec = Number.isFinite(kc) && kc > 0 ? Math.max(4, kc * 5 + pre + post) : 12;
    }
  }

  if (po.xray_split_mode === "off_then_on" || po.xray_split_mode === "on_then_off") {
    sec *= 2;
  }

  // POV 追加：每杀一个 victim POV 段，killer POV 只有一段
  if (po.victim_pov) {
    const killCount = Math.max(1, killTicks.length || Number(clip.kill_count) || 1);
    const povPre = po.victim_pov_pre_sec ?? _VICTIM_POV_PRE_DEFAULT;
    const povPost = po.victim_pov_post_sec ?? _VICTIM_POV_POST_DEFAULT;
    const vicMult = (po.victim_xray_split_mode === "off_then_on" || po.victim_xray_split_mode === "on_then_off") ? 2 : 1;
    sec += killCount * (povPre + povPost) * vicMult;
  }
  if (po.killer_pov) {
    const kPre = po.killer_pov_pre_sec ?? po.victim_pov_pre_sec ?? _KILLER_POV_PRE_DEFAULT;
    const kPost = po.killer_pov_post_sec ?? po.victim_pov_post_sec ?? _KILLER_POV_POST_DEFAULT;
    sec += kPre + kPost;
  }

  return Math.max(3, Math.round(sec));
}

/**
 * @param {import("../stores/recordingQueueStore").RecordingQueueItem[]} queue
 * @param {Record<string, unknown>} globalPacing
 */
export function estimateQueueTotalSeconds(queue, globalPacing, roundPlans = {}) {
  if (!queue?.length) return 0;
  const durations = queue.map((it) => estimateItemRecordSeconds(it, globalPacing, roundPlans[it.id]));
  return durations.every(Number.isFinite) ? durations.reduce((sum, value) => sum + value, 0) : null;
}

/** @param {import("../stores/recordingQueueStore").RecordingQueueItem[]} queue */
export function countPovSegments(queue) {
  if (!queue?.length) return 0;
  let n = 0;
  for (const it of queue) {
    if (posthumousOnly(it.clipData)) continue;
    const po = it.pacing_override || {};
    if (po.victim_pov) n += 1;
    if (po.killer_pov) n += 1;
  }
  return n;
}

/** @param {import("../stores/recordingQueueStore").RecordingQueueItem[]} queue */
export function uniqueDemoCount(queue) {
  if (!queue?.length) return 0;
  const set = new Set();
  for (const it of queue) {
    const k = it.demoFilename || it.demoPath || "";
    if (k) set.add(k);
  }
  return set.size;
}

/** @param {import("../stores/recordingQueueStore").RecordingQueueItem[]} queue */
export function batchJobGroupCount(queue) {
  const byDemoPlayer = new Map();
  for (const it of queue) {
    const demoIdentity = it.demoPath || it.demoFilename;
    const key = `${demoIdentity}::${it.targetPlayer || ""}`;
    byDemoPlayer.set(key, true);
  }
  return byDemoPlayer.size;
}
