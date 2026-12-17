const KILL_COMPILATIONS = new Set(["rival_kills", "all_kills", "weapon_kills"]);

export function queueKillEvents(clip) {
  if (clip?.category !== "highlight" && !(clip?.category === "compilation" && KILL_COMPILATIONS.has(clip.compilation_kind))) {
    return [];
  }
  if (!Array.isArray(clip.kill_ticks)) return [];

  const victimsByTick = new Map();
  const kills = clip.kill_ticks.map((tick, index) => ({ tick: Number(tick), index }))
    .filter(({ tick }) => Number.isSafeInteger(tick) && tick > 0)
    .sort((a, b) => a.tick - b.tick);
  kills.forEach(({ tick, index }, ordinal) => {
    const entry = victimsByTick.get(tick) ?? { tick, ordinals: [], names: [] };
    entry.ordinals.push(ordinal + 1);
    const name = String(clip.victims?.[index] ?? "").trim();
    if (name) entry.names.push(name);
    victimsByTick.set(tick, entry);
  });
  return [...victimsByTick.values()];
}

export function omittedQueueKillTicks(item) {
  const omittedTicks = item?.separateKills ? item.omittedFragmentTicks : item?.omittedKillTicks;
  if (!Array.isArray(omittedTicks) || !omittedTicks.length) return [];
  const events = queueKillEvents(item.clipData);
  const omitted = new Set(omittedTicks);
  const match = events.filter(({ tick }) => omitted.has(tick)).map(({ tick }) => tick);
  return match.length < events.length ? match : [];
}

// An unchecked kill is a hard boundary. In "both" mode the checkboxes
// select extra files only, while the montage still contains every kill.
export function queueKillLinks(item) {
  const clip = item.clipData;
  if (!clip || clip.timeline_source || (item.separateKills && !item.keepKillMontage)) return [];
  const excluded = new Set(item.keepKillMontage ? [] : omittedQueueKillTicks(item));
  for (const row of clip.posthumous_kills ?? []) excluded.add(Number(row.tick));
  const rounds = new Map((clip.kill_ticks || []).map((tick, i) =>
    [Number(tick), clip.category === "compilation" ? clip.source_rounds?.[i] ?? clip.round : clip.round]));
  const events = queueKillEvents(clip);
  return events.slice(1).flatMap((next, i) => {
    const prev = events[i];
    if (excluded.has(prev.tick) || excluded.has(next.tick) || rounds.get(prev.tick) !== rounds.get(next.tick)) return [];
    return [{ a: prev.tick, b: next.tick, from: prev.ordinals.at(-1), to: next.ordinals[0] }];
  });
}

export function manualKillJoins(item, links = queueKillLinks(item)) {
  if (item.killGrouping == null || (item.separateKills && !item.keepKillMontage)) return null;
  const selected = item.killGrouping === "all" ? null : new Set(item.killGrouping);
  return links.filter(({ a, b }) => !selected || selected.has(a + ":" + b)).map(({ a, b }) => [a, b]);
}

export function selectedQueueKillClip(item) {
  const clip = item?.clipData ?? {};
  const omitted = new Set(omittedQueueKillTicks(item));
  if (!omitted.size) return clip;

  const indices = clip.kill_ticks.map((_, i) => i).filter((i) => !omitted.has(Number(clip.kill_ticks[i])));
  return {
    ...clip,
    kill_ticks: indices.map((i) => clip.kill_ticks[i]),
    victims: indices.map((i) => clip.victims?.[i]),
    kill_count: indices.length,
    source_ticks: undefined,
  };
}

/**
 * Group kill/death ticks by jump-cut threshold (mirrors backend planner merge).
 * @param {number[]} ticks
 * @param {number} thresholdTicks
 * @param {number[]} [omittedTicks] Sorted ticks to cut around.
 * @returns {number[][]}
 */
export function groupTicksByThreshold(ticks, thresholdTicks, omittedTicks = []) {
  const sorted = [...ticks]
    .map(Number)
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const groups = [[sorted[0]]];
  let nextOmission = 0;
  for (let i = 1; i < sorted.length; i++) {
    const previous = sorted[i - 1];
    while (omittedTicks[nextOmission] <= previous) nextOmission++;
    const crossesCut = omittedTicks[nextOmission] < sorted[i];
    if (sorted[i] - previous <= thresholdTicks && !crossesCut) {
      groups[groups.length - 1].push(sorted[i]);
    } else {
      groups.push([sorted[i]]);
    }
  }
  return groups;
}
