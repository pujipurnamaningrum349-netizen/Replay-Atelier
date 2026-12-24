// Analysis assigns fresh client UIDs after a reload. Match the actual selection
// where possible, without conflating a compilation, a timeline event and a clip.
export function queueSourceKey(item) {
  const clip = item.clipData || {};
  const demo = (item.demoPath || item.demoFilename || "").replace(/\\/g, "/").toLowerCase();
  const player = Number(item.targetSteamId) > 0 ? item.targetSteamId : item.targetPlayer || item.targetPlayerUserId;
  const uid = item.clientClipUid || clip.client_clip_uid;
  if (!demo || !player) return uid ? JSON.stringify([demo, player, uid]) : null;
  const range = clip.start_tick != null && clip.end_tick != null
    ? [clip.start_tick, clip.end_tick] : null;
  const selection = item.freezeToDeathQueueRounds?.length ? item.freezeToDeathQueueRounds
    : clip.timeline_source ? [clip.timeline_event_id, range, clip.kill_ticks, clip.death_tick]
    : clip.kill_ticks?.length ? clip.kill_ticks
    : clip.death_ticks?.length ? clip.death_ticks
    : clip.death_tick ?? range ?? item.clipId ?? clip.clip_id ?? uid;
  if (selection == null || selection === "") return null;
  return JSON.stringify([demo, String(player), clip.category, clip.compilation_kind, clip.timeline_source,
    clip.timeline_record_kind, clip.round, range, selection, clip.posthumous_mode || "skip"]);
}

// On recovery, preserve deliberately different edits of the same source.
export function queueEditKey(item) {
  const source = queueSourceKey(item);
  if (!source) return null;
  const { id, clipId, clientClipUid, sourceClientClipUid, matchMeta, clipData,
    manualStart, returnedFromFailure, ...options } = item;
  return JSON.stringify([source, options, clipData?.start_tick, clipData?.end_tick,
    clipData?.victims, clipData?.killers]);
}

export function distinctQueueItems(items, existing = [], keyFor = queueEditKey) {
  const ids = new Set(existing.map(item => item.id));
  const keys = new Set(existing.map(keyFor));
  return items.filter(item => {
    const key = keyFor(item);
    if ((item.id && ids.has(item.id)) || (key && keys.has(key))) return false;
    ids.add(item.id);
    keys.add(key);
    return true;
  });
}
