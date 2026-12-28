import { settingsKey } from "./cutSettings";
import { posthumousOnly } from "./posthumousKills.js";

const MERGEABLE_COMPILATION_KINDS = new Set(["all_kills", "weapon_kills", "rival_kills"]);

/** Return normalized kill events extracted from a mergeable queue item. */
export function extractMergeableKillEvents(item) {
  const clip = item?.clipData;
  if (!clip || typeof clip !== "object" || clip.free_range || posthumousOnly(clip) || clip.posthumous_mode === "victim") return [];

  const ts = String(clip.timeline_source || "").trim();
  const trk = String(clip.timeline_record_kind || "").trim();
  const omitted = new Set(Array.isArray(item.omittedKillTicks) ? item.omittedKillTicks.map(Number) : []);

  if (ts === "round_timeline_event") {
    if (trk !== "kill") return [];
    const tick = Number(clip.tick || clip.kill_ticks?.[0] || 0);
    if (!Number.isFinite(tick) || tick <= 0 || omitted.has(tick)) return [];
    const round = Number(clip.round ?? clip.source_rounds?.[0] ?? 0) || 0;
    const victim = String(clip.victim_name || clip.victims?.[0] || "").trim();
    const victimSteamId = String(clip.victim_steamid || clip.victim_steamid64s?.[0] || "").trim();
    const victimSpecSlot = clip.victim_spec_slot ?? clip.victim_spec_slots?.[0] ?? null;
    const weapon = String(clip.weapon || clip.kill_weapons?.[0] || "").trim();
    const headshot = Boolean(clip.headshot ?? clip.kill_headshots?.[0]);
    const tags = Array.isArray(clip.tags)
      ? clip.tags
      : Array.isArray(clip.kill_tag_lists?.[0])
        ? clip.kill_tag_lists[0]
        : [];
    const shots = Array.isArray(clip.shots_to_kill)
      ? clip.shots_to_kill[0] ?? null
      : clip.shots_to_kill ?? null;
    return [{ tick, round, victim, victimSteamId, victimSpecSlot, weapon, headshot, tags, shots }];
  }

  if (ts === "round_timeline_round") return [];

  const cat = String(clip.category || "").trim();
  const kind = String(clip.compilation_kind || "").trim();
  const isKillHighlight = cat === "highlight";
  const isKillCompilation = cat === "compilation" && MERGEABLE_COMPILATION_KINDS.has(kind);
  if (!isKillHighlight && !isKillCompilation) return [];

  const ticks = Array.isArray(clip.kill_ticks) ? clip.kill_ticks : [];
  const events = [];
  for (let i = 0; i < ticks.length; i += 1) {
    const tick = Number(ticks[i] || 0);
    if (!Number.isFinite(tick) || tick <= 0 || omitted.has(tick)) continue;
    const round = Number(clip.source_rounds?.[i] ?? clip.round ?? 0) || 0;
    events.push({
      tick,
      round,
      victim: String(clip.victims?.[i] || "").trim(),
      victimSteamId: String(clip.victim_steamid64s?.[i] || "").trim(),
      victimSpecSlot: clip.victim_spec_slots?.[i] ?? null,
      weapon: String(clip.kill_weapons?.[i] || "").trim(),
      headshot: Boolean(clip.kill_headshots?.[i]),
      tags: Array.isArray(clip.kill_tag_lists?.[i]) ? clip.kill_tag_lists[i] : [],
      shots: clip.shots_to_kill?.[i] != null ? Number(clip.shots_to_kill[i]) : null,
    });
  }
  return events;
}

export function canMergeQueueItem(item) {
  return extractMergeableKillEvents(item).length > 0;
}

/** Group key: same demo + same target player + same map. */
export function mergeGroupKey(item) {
  if (!canMergeQueueItem(item)) return "";
  const clip = item.clipData || {};
  const demo = String(item.demoPath || item.demoFilename || "").trim().toLowerCase();
  const player = String(item.targetSteamId || item.targetPlayer || clip.player_name || "").trim().toLowerCase();
  const map = String(clip.map_name || clip.map || "").trim().toLowerCase();
  if (!demo || !player) return "";
  return `${demo}::${player}::${map}`;
}

export function canMergePair(a, b) {
  const keyA = mergeGroupKey(a);
  return Boolean(keyA && keyA === mergeGroupKey(b));
}

export function distinctSortedRounds(events) {
  return [...new Set(events.map((e) => Number(e.round)).filter((r) => Number.isFinite(r) && r > 0))].sort((x, y) => x - y);
}

/** Find all same-demo same-player groups with >= 2 mergeable kill items. */
export function findMergeableGroups(queue) {
  if (!Array.isArray(queue) || queue.length < 2) return [];
  const buckets = new Map();
  for (const item of queue) {
    const key = mergeGroupKey(item);
    if (!key) continue;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        mapName: String(item.clipData?.map_name || item.clipData?.map || "").trim(),
        playerName: String(item.targetPlayer || item.clipData?.player_name || "").trim(),
        items: [],
      };
      buckets.set(key, bucket);
    }
    bucket.items.push(item);
  }
  const groups = [];
  for (const bucket of buckets.values()) {
    if (bucket.items.length < 2) continue;
    const allEvents = bucket.items.flatMap((it) => extractMergeableKillEvents(it));
    const seen = new Set();
    const deduped = [];
    for (const ev of allEvents) {
      if (seen.has(ev.tick)) continue;
      seen.add(ev.tick);
      deduped.push(ev);
    }
    groups.push({
      ...bucket,
      rounds: distinctSortedRounds(deduped),
      totalKills: deduped.length,
    });
  }
  return groups;
}

/** Combine >= 2 mergeable kill items into a single reversible kill_compilation item. */
export function mergeQueueItems(items) {
  if (!Array.isArray(items) || items.length < 2) return null;
  const firstKey = mergeGroupKey(items[0]);
  if (!firstKey || items.some((it) => mergeGroupKey(it) !== firstKey)) return null;

  const byTick = new Map();
  for (const item of items) {
    for (const ev of extractMergeableKillEvents(item)) {
      const existing = byTick.get(ev.tick);
      if (!existing) {
        byTick.set(ev.tick, ev);
      } else {
        byTick.set(ev.tick, {
          ...existing,
          victim: existing.victim || ev.victim,
          victimSteamId: existing.victimSteamId || ev.victimSteamId,
          victimSpecSlot: existing.victimSpecSlot ?? ev.victimSpecSlot,
          weapon: existing.weapon || ev.weapon,
          headshot: existing.headshot || ev.headshot,
          tags: existing.tags?.length ? existing.tags : ev.tags,
          shots: existing.shots ?? ev.shots,
        });
      }
    }
  }
  const events = [...byTick.values()].sort((a, b) => (a.round - b.round) || (a.tick - b.tick));
  if (!events.length) return null;

  const base = items[0];
  const baseClip = base.clipData || {};
  const originalItems = items.flatMap((it) =>
    Array.isArray(it.mergedFromItems) && it.mergedFromItems.length > 0 ? it.mergedFromItems : [it],
  );
  const rounds = distinctSortedRounds(events);
  const firstWithSpec = items.find((it) => it.clipData?.target_spec_slot != null);
  const mergedId = typeof crypto !== "undefined" && crypto.randomUUID
    ? `merged_${crypto.randomUUID()}`
    : `merged_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const {
    timeline_source: _ts,
    timeline_record_kind: _trk,
    timeline_event_id: _teid,
    tick: _tick,
    victim_name: _vn,
    victim_steamid: _vs,
    victim_spec_slot: _vss,
    weapon: _w,
    headshot: _hs,
    tags: _tags,
    queue_summary_line: _qsl,
    score_own: _so,
    score_opp: _spp,
    ...restBaseClip
  } = baseClip;

  const mergedClipData = {
    ...restBaseClip,
    category: "compilation",
    compilation_kind: "all_kills",
    round: rounds[0] ?? baseClip.round ?? null,
    source_rounds: events.map((e) => e.round),
    kill_ticks: events.map((e) => e.tick),
    kill_count: events.length,
    victims: events.map((e) => e.victim),
    victim_steamid64s: events.map((e) => e.victimSteamId),
    victim_spec_slots: events.map((e) => e.victimSpecSlot),
    kill_weapons: events.map((e) => e.weapon),
    kill_headshots: events.map((e) => e.headshot),
    kill_tag_lists: events.map((e) => e.tags),
    shots_to_kill: events.map((e) => e.shots),
    target_spec_slot: firstWithSpec?.clipData?.target_spec_slot ?? baseClip.target_spec_slot ?? null,
    merged_from_count: originalItems.length,
    title: `融合击杀 · ${events.length} 杀`,
    context_tags: [...new Set(events.flatMap((e) => (Array.isArray(e.tags) ? e.tags : [])))],
  };

  return {
    id: mergedId,
    demoPath: base.demoPath,
    demoFilename: base.demoFilename,
    demoHasPlayerKeyboardInput: base.demoHasPlayerKeyboardInput ?? null,
    targetPlayer: base.targetPlayer,
    targetPlayerUserId: base.targetPlayerUserId ?? null,
    targetSteamId: base.targetSteamId ?? null,
    clipId: mergedId,
    clientClipUid: mergedId,
    clipData: mergedClipData,
    omittedKillTicks: [],
    killGrouping: null,
    pacing_override: base.pacing_override ? { ...base.pacing_override } : undefined,
    mergedFromItems: originalItems,
    mergedFromCount: originalItems.length,
  };
}

/** Return true when item is a cross-demo stitched merge group. */
export function isCrossDemoMergeItem(item) {
  return Boolean(item?.crossDemoMerge && Array.isArray(item?.mergedFromItems) && item.mergedFromItems.length >= 2);
}

/** Return true when an item can participate in a cross-demo stitched video. */
export function canCrossDemoMergeItem(item) {
  return Boolean(item && item.clipData && typeof item.clipData === "object");
}

export function canCrossDemoMergePair(a, b) {
  return Boolean(a && b && a.id !== b.id && settingsKey(a) === settingsKey(b) && canCrossDemoMergeItem(a) && canCrossDemoMergeItem(b));
}

/** Flatten any merged items back to their original standalone queue items. */
export function flattenMergeItems(items) {
  return items.flatMap((it) =>
    Array.isArray(it?.mergedFromItems) && it.mergedFromItems.length > 0 ? it.mergedFromItems : [it],
  );
}

/** Combine >= 2 items from different demos or mixed clip types into one stitched group. */
export function mergeQueueItemsCrossDemo(items) {
  if (!Array.isArray(items) || items.length < 2) return null;
  if (items.some((it) => !canCrossDemoMergeItem(it))) return null;
  const flat = flattenMergeItems(items);
  if (flat.some(it => settingsKey(it) !== settingsKey(flat[0]))) return null;
  if (flat.length < 2) return null;

  const base = flat[0];
  const mergedId = typeof crypto !== "undefined" && crypto.randomUUID
    ? `xmerge_${crypto.randomUUID()}`
    : `xmerge_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const maps = [...new Set(flat.map((it) => String(it.clipData?.map_name || it.clipData?.map || "").trim()).filter(Boolean))];
  const players = [...new Set(flat.map((it) => String(it.targetPlayer || it.clipData?.player_name || "").trim()).filter(Boolean))];

  return {
    id: mergedId,
    demoPath: base.demoPath,
    demoFilename: base.demoFilename,
    demoHasPlayerKeyboardInput: base.demoHasPlayerKeyboardInput ?? null,
    targetPlayer: players.length === 1 ? players[0] : `${players.length} 名玩家`,
    targetPlayerUserId: players.length === 1 ? (base.targetPlayerUserId ?? null) : null,
    targetSteamId: players.length === 1 ? (base.targetSteamId ?? null) : null,
    clipId: mergedId,
    clientClipUid: mergedId,
    ...(base.captureOverrides ? {captureOverrides: base.captureOverrides} : {}),
    crossDemoMerge: true,
    mergedFromItems: flat,
    mergedFromCount: flat.length,
    clipData: {
      category: "compilation",
      compilation_kind: "cross_demo_merge",
      map_name: maps.length === 1 ? maps[0] : `${maps.length || flat.length} 张地图`,
      round: null,
      merged_from_count: flat.length,
      cross_demo_merge: true,
      title: `跨局拼接 · ${flat.length} 段`,
      context_tags: [],
    },
  };
}

/** Restore the original standalone queue items from a merged item. */
export function unmergeQueueItem(item) {
  if (!Array.isArray(item?.mergedFromItems) || item.mergedFromItems.length < 2) {
    return [item];
  }
  return item.mergedFromItems;
}
