import { useRecordingQueue } from "../stores/recordingQueueStore";
import { distinctQueueItems, queueEditKey } from "./queueIdentity";
import { queueKillEvents } from "./queueKillSelection";
import { playerIdentityKey } from "./playerIdentity.js";

export function analysisViewFromClipMeta(meta = {}) {
  const clip = meta?.clipData && typeof meta.clipData === "object" ? meta.clipData : meta;
  const ts = String(clip?.timeline_source || "").trim();
  const kind = String(clip?.compilation_kind || "").trim();
  const cat = String(clip?.category || "").trim();
  const req = String(clip?.request_type || clip?.recording_request_type || "").trim();
  const clipId = String(clip?.clip_id || clip?.clipId || "").trim();
  let highlightView = "clips";
  if (kind === "weapon_kills") {
    highlightView = "weapons";
  } else if (
    ts === "round_timeline_event"
    || ts === "round_timeline_round"
    || cat === "timeline"
    || req.startsWith("timeline_")
    || clipId.startsWith("tl_")
  ) {
    highlightView = "rounds";
  }
  const rawRound = Number(clip?.round ?? clip?.source_rounds?.[0]);
  return {
    tab: "highlights",
    highlightView,
    round: Number.isFinite(rawRound) && rawRound > 0 ? rawRound : null,
  };
}

export function resolveAnalysisPlayerKey(players = [], parsedPlayers = null, targetPlayer = "", targetSteamId = "") {
  const sid = String(targetSteamId || "").trim();
  const name = String(targetPlayer || "").trim();
  const roster = Array.isArray(players) ? players : [];
  if (sid) {
    const bySid = roster.find((p) => String(p?.steamid || p?.steamid64 || "").trim() === sid);
    if (bySid) return playerIdentityKey(bySid);
  }
  if (name) {
    const byIdentity = roster.find((p) => playerIdentityKey(p) === name);
    if (byIdentity) return playerIdentityKey(byIdentity);
    const byName = roster.find((p) => String(p?.name || "").trim() === name);
    if (byName) return playerIdentityKey(byName);
  }
  const keys = parsedPlayers && typeof parsedPlayers === "object" ? Object.keys(parsedPlayers) : [];
  if (sid) {
    const byParsedSid = keys.find((k) => {
      const m = parsedPlayers[k]?.match_meta;
      return String(m?.target_steam_id || "").trim() === sid;
    });
    if (byParsedSid) return byParsedSid;
  }
  if (name && keys.includes(name)) return name;
  if (name) {
    const byParsedName = keys.find((k) => String(parsedPlayers[k]?.match_meta?.target_player || "").trim() === name);
    if (byParsedName) return byParsedName;
  }
  return "";
}

export function analysisContextFromRecord(source) {
  if (!source || typeof source !== "object") return null;
  const clip = source.clipData && typeof source.clipData === "object" ? source.clipData : source;
  return {
    recordedClipId: source.recorded_clip_id ?? (source.demoPath ? null : source.id ?? null),
    demoId: source.demo_id ?? source.library_demo_id ?? source.demoId ?? null,
    demoPath: source.demoPath || source.demo_path || clip.demo_path || "",
    demoFilename: source.demoFilename || source.demo_filename || clip.demo_filename || "",
    targetPlayer: source.targetPlayer || source.target_player || source.player_name || clip.player_name || "",
    targetSteamId: source.targetSteamId || source.target_steam_id || source.steamid || clip.target_steam_id || "",
    view: analysisViewFromClipMeta(source),
  };
}

// Keep only the editable queue rows. No OBS settings, server responses or media bytes.
const key = "atelier.queue.edits.v1";
let recent;
function edits(){
  if (!recent) {
    try { recent = JSON.parse(localStorage.getItem(key)); } catch { /* private mode */ }
    if (!Array.isArray(recent)) recent = [];
  }
  return recent;
}
export function keepEdits(results) {
  const added = results.filter(r => r.success && r.recorded_clip_id)
    .map(r => ({ id: String(r.recorded_clip_id), outputPath: r.output_path, items: sourceEdits(r) }))
    .filter(entry => entry.items.length);
  if (!added.length) return;
  recent = [...added,...edits().filter(e=>!added.some(a=>a.id===e.id))].slice(0,100);
  try {
    let data = JSON.stringify(recent);
    while (data.length>900000 && recent.length>1) {
      recent.pop();
      data = JSON.stringify(recent);
    }
    localStorage.setItem(key,data);
  } catch { /* Keep in-memory editing available if storage is full. */ }
}
function sourceEdits(result) {
  return result._queueItems?.length ? result._queueItems : result._queueItem ? [result._queueItem] : [];
}

function outputEdits(output, items) {
  const tick = Number(output.kill_fragment?.tick);
  if (!tick) return items;
  const parent = items.find(q => queueKillEvents(q.clipData).some(event => event.tick === tick));
  if (!parent) return [];
  const id = "media-" + (output.recorded_clip_id ?? output.id);
  return [{
    ...parent, id, clientClipUid: id, separateKills: true, keepKillMontage: false,
    omittedFragmentTicks: queueKillEvents(parent.clipData).map(event => event.tick).filter(t => t !== tick),
  }];
}

export function mediaEdits(item, source = {}) {
  const pathKey = value => value?.replace(/\\/g,"/").toLowerCase();
  const paths = new Set([item.demo_path, source.path, ...(source.demo_paths ?? [])].filter(Boolean).map(pathKey));
  // The recorder can substitute a hashed Demo cache path. Match the saved
  // output and database id, retaining the Demo identity check for renamed files.
  const entry = edits().find(e => e.id === String(item.id) && (
    (item.output_path && pathKey(e.outputPath) === pathKey(item.output_path)) ||
    e.items?.some(q => {
      if (paths.size && q.demoPath) return paths.has(pathKey(q.demoPath));
      return item.demo_filename && q.demoFilename === item.demo_filename;
    })
  ));
  return entry && outputEdits(item, entry.items);
}
export function resultEdits(results) {
  const single = results.length === 1 && results[0].success && results[0].recorded_clip_id;
  const items = single ? outputEdits(results[0], sourceEdits(results[0])) : results.flatMap(sourceEdits);
  return [...new Map(items.map(item => [item.id, item])).values()];
}
export function restoreEdits(items) {
  if(!items?.length) return;
  useRecordingQueue.setState(({queue})=>{
    const byId = new Map(queue.map(item => [item.id, item]));
    const byEdit = new Map(queue.map(item => [queueEditKey(item), item]));
    const restored = distinctQueueItems(items.map(item => {
      const key = queueEditKey(item);
      const draft = byId.get(item.id) || (key && byEdit.get(key)) || structuredClone(item);
      return { ...draft, manualStart: true };
    }));
    const ids = new Set(restored.map(item => item.id));
    return { queue: [...restored, ...queue.filter(item => !ids.has(item.id))], focusId: restored[0].id };
  });
}

function detectXraySplitMode(parts) {
  const xrays = (parts || []).filter((s) => s.xray_override != null).map((s) => s.xray_override);
  if (xrays.length >= 2 && xrays[0] !== xrays[1]) {
    return xrays[0] ? "on_then_off" : "off_then_on";
  }
  return null;
}

// Old recordings predate queue snapshots. Reconstruct the selection from the
// actual cuts, keeping the complete analyzed clip so omitted events are editable.
export function rebuildMediaEdit(item, source) {
  const id = "media-" + item.id;
  const meta = source.meta || {};
  const segments = (item.planned_segments || []).filter(s=>!s.disabled && s.end_tick > s.start_tick);
  const main = segments.filter(s=>s.perspective==="killer" && s.anchor_ticks?.length);
  const replays = segments.filter(s=>s.perspective==="victim" && s.anchor_ticks?.length);
  const ticks = [...new Set(item.kill_ticks?.length ? item.kill_ticks : main.flatMap(s=>s.anchor_ticks))].sort((a,b)=>a-b);
  const clipId = item.clip_id || id;
  const rate = Number(source.clip?.tick_rate || item.tick_rate) || 64;
  const targetPlayer = item.target_player || item.player_name || meta.target_player;
  const base = {
    id, clipId, clientClipUid:id, targetPlayer, matchMeta:meta,
    demoPath:source.path, demoFilename:source.filename || item.demo_filename,
    demoHasPlayerKeyboardInput:source.has_input == null ? null : !!source.has_input,
    targetSteamId:item.target_steam_id || item.steamid || meta.target_steam_id,
    targetPlayerUserId:meta.target_player_user_id,
  };
  const clip = {
    clip_id:clipId, category:item.category, round:item.round, map_name:item.map_name,
    weapon_used:item.weapon_used || "",
    context_tags:item.context_tags || [], target_spec_slot:main[0]?.target_spec_slot,
    ...source.clip, client_clip_uid:id,
  };
  if (!source.path || !targetPlayer) return [];
  const timelineKind = item.timeline_record_kind || clip.timeline_record_kind || (item.request_type === "timeline_kill" ? "kill" : item.request_type === "timeline_death" ? "death" : "");
  if (timelineKind === "death" || clip.category === "fail") {
    const deathMain = segments.find((s) => s.perspective === "victim" && s.anchor_ticks?.length);
    const killerRep = segments.find((s) => s.perspective === "killer" && s.anchor_ticks?.length);
    const deathTick = deathMain?.anchor_ticks?.[0] ?? item.death_tick ?? clip.death_tick;
    const po = { killer_pov: Boolean(killerRep || main.length > 0) };
    if (deathTick && deathMain) {
      po.pre_first_sec = Math.min(20, Math.max(0, (deathTick - deathMain.start_tick) / rate));
      po.post_last_sec = Math.min(10, Math.max(0, (deathMain.end_tick - deathTick) / rate));
    }
    if (deathTick && killerRep) {
      po.killer_pov_pre_sec = Math.min(5, Math.max(0, (deathTick - killerRep.start_tick) / rate));
      po.killer_pov_post_sec = Math.min(5, Math.max(0, (killerRep.end_tick - deathTick) / rate));
    }
    const splitMode = detectXraySplitMode(segments.filter((s) => s.perspective === "victim"));
    if (splitMode) po.xray_split_mode = splitMode;
    if (clip.category === "fail" && source.clip) {
      return [{ ...base, clipData: clip, pacing_override: po }];
    }
    if (deathTick) {
      return [{
        ...base,
        clipData: {
          ...clip,
          category: "fail",
          timeline_source: timelineKind === "death" ? (item.timeline_source || "round_timeline_event") : clip.timeline_source,
          timeline_record_kind: timelineKind === "death" ? "death" : clip.timeline_record_kind,
          death_tick: deathTick,
          killer_name: killerRep?.target_player_name || item.killer_name || "",
          killer_steamid64: killerRep?.target_steamid64 || "",
          start_tick: deathMain?.start_tick ?? clip.start_tick,
          end_tick: deathMain?.end_tick ?? clip.end_tick,
          tick_rate: rate,
        },
        pacing_override: po,
      }];
    }
  }
  if (timelineKind === "kill" && ticks.length) {
    const firstMain = main[0];
    const firstRep = replays[0];
    const po = { victim_pov: replays.length > 0 };
    if (firstMain) {
      po.pre_first_sec = Math.min(20, Math.max(0, (Math.min(...firstMain.anchor_ticks) - firstMain.start_tick) / rate));
      po.post_last_sec = Math.min(10, Math.max(0, (firstMain.end_tick - Math.max(...firstMain.anchor_ticks)) / rate));
    }
    if (firstRep) {
      po.victim_pov_pre_sec = Math.min(5, Math.max(0, (Math.min(...firstRep.anchor_ticks) - firstRep.start_tick) / rate));
      po.victim_pov_post_sec = Math.min(5, Math.max(0, (firstRep.end_tick - Math.max(...firstRep.anchor_ticks)) / rate));
    }
    const mainSplit = detectXraySplitMode(main);
    if (mainSplit) po.xray_split_mode = mainSplit;
    const vicSplit = detectXraySplitMode(replays);
    if (vicSplit) po.victim_xray_split_mode = vicSplit;
    return [{...base,
      clipData:{...clip,
        category:"highlight",
        timeline_source:item.timeline_source || "round_timeline_event",
        timeline_record_kind:"kill",
        kill_ticks:ticks, kill_count:ticks.length,
        start_tick:Math.min(...ticks,...main.map(s=>s.start_tick)),
        end_tick:Math.max(...ticks,...main.map(s=>s.end_tick)),
        clip_max_tick:main[0]?.safe_end_tick,
        victims:item.victims || ticks.map(t=>replays.find(s=>s.anchor_ticks.includes(t))?.target_player_name || ""),
        victim_steamid64s:replays.map(s=>s.target_steamid64 || ""),
      },
      pacing_override:po,
    }];
  }
  if (clip.category!=="highlight" || !ticks.length) {
    // Ranges and older compilations may have no analyzed clip at all.
    return segments.map((part,index)=>{
      const uid = id+"-"+index;
      const range = ((part.end_tick-part.start_tick)/rate).toFixed(1)+"s";
      return {...base, id:uid, clientClipUid:uid, clipId:uid,
        targetPlayer:part.target_player_name || targetPlayer,
        targetSteamId:part.target_steamid64 || base.targetSteamId,
        clipData:{...clip, clip_id:uid, client_clip_uid:uid, round:part.round || item.round,
          timeline_source:"round_timeline_round",timeline_record_kind:"round", free_range:range,
          category:"timeline", tick_rate:rate, target_spec_slot:part.target_spec_slot,
          start_tick:part.start_tick, end_tick:part.end_tick,
          clip_min_tick:part.start_tick, clip_max_tick:part.end_tick, free_demo_end:part.safe_end_tick}
      };
    });
  }
  if (!source.clip) {
    const victimAt = tick => replays.find(s=>s.anchor_ticks.includes(tick));
    Object.assign(clip,{
      kill_ticks:ticks, kill_count:ticks.length,
      start_tick:Math.min(...ticks,...main.map(s=>s.start_tick)),
      end_tick:Math.max(...ticks,...main.map(s=>s.end_tick)),
      clip_max_tick:main[0]?.safe_end_tick,
      victims:ticks.map(t=>victimAt(t)?.target_player_name || item.kill_markers?.find(m=>m.tick===t)?.victim || ""),
      victim_steamid64s:ticks.map(t=>victimAt(t)?.target_steamid64 || ""),
      victim_spec_slots:ticks.map(t=>victimAt(t)?.target_spec_slot ?? null),
    });
  }
  const selected = new Set(ticks);
  const omittedKillTicks = clip.kill_ticks.filter(t=>!selected.has(t));
  const keyOf = s=>s.metadata?.pacing_key || (s.perspective==="victim"
    ? "victim:"+(s.target_steamid64 || s.target_player_name)+":" : "")+s.anchor_ticks.join(",");
  const killGrouping = main.length ? main.flatMap(s=>s.anchor_ticks.slice(1).map((tick,i)=>s.anchor_ticks[i]+":"+tick)) : null;
  const pacing_override = { victim_pov: replays.length > 0 };
  const highlightMainSplit = detectXraySplitMode(main);
  if (highlightMainSplit) pacing_override.xray_split_mode = highlightMainSplit;
  const highlightVicSplit = detectXraySplitMode(replays);
  if (highlightVicSplit) pacing_override.victim_xray_split_mode = highlightVicSplit;
  const segmentPacing = {};
  function padding(parts, pre, post, max) {
    for (const s of parts) {
      const before = Math.min(max,Math.max(0,(Math.min(...s.anchor_ticks)-s.start_tick)/rate));
      const after = Math.min(max,Math.max(0,(s.end_tick-Math.max(...s.anchor_ticks))/rate));
      pacing_override[pre] ??= before;
      pacing_override[post] ??= after;
      const custom = {};
      if (before!==pacing_override[pre]) custom.pre_sec = before;
      if (after!==pacing_override[post]) custom.post_sec = after;
      if (Object.keys(custom).length) segmentPacing[keyOf(s)] = custom;
    }
  }
  padding(main,"pre_first_sec","post_last_sec",10);
  padding(replays,"victim_pov_pre_sec","victim_pov_post_sec",5);
  const chronological = parts=>[...parts].sort((a,b)=>a.anchor_ticks[0]-b.anchor_ticks[0]);
  const normal = [...chronological(main),...chronological(replays)];
  const ordered = segments.filter(s=>normal.includes(s));
  const alternating = chronological(main).flatMap((s, idx, arr)=>{
    const pairedReplays = replays.filter(r=>s.anchor_ticks.includes(r.anchor_ticks[0]));
    if (highlightMainSplit && idx > 0 && arr[idx - 1].anchor_ticks.join(",") === s.anchor_ticks.join(",")) {
      return [s];
    }
    return idx === 0 && highlightMainSplit && arr[1]?.anchor_ticks.join(",") === s.anchor_ticks.join(",")
      ? [s]
      : [s, ...pairedReplays];
  });
  const sameOrder = parts=>parts.length===ordered.length && parts.every((s,i)=>s===ordered[i]);
  pacing_override.pov_interleaved = !!replays.length && !killGrouping?.length && sameOrder(alternating);
  const layout = {};
  if (!pacing_override.pov_interleaved && !sameOrder(normal)) layout.order = ordered.map(keyOf);
  if (replays.length) {
    layout.hidden = clip.kill_ticks.flatMap((t,i)=>{
      const name = clip.victims?.[i];
      const key = "victim:"+(clip.victim_steamid64s?.[i] || name)+":"+t;
      return selected.has(t) && name && !replays.some(r=>keyOf(r)===key || keyOf(r).startsWith(key+":xray"))
        ? [{key,label:name}] : [];
    });
  }
  if (item.kill_fragment?.tick) {
    return [{...base, clipData:clip, separateKills:true, keepKillMontage:false,
      omittedFragmentTicks:omittedKillTicks, pacing_override, fragmentPacing:segmentPacing,
      segmentLayout:{fragment:layout}}];
  }
  return [{...base,clipData:clip, omittedKillTicks, killGrouping, pacing_override, segmentPacing,
    segmentLayout:{montage:layout}}];
}
