import { useCallback, useEffect, useMemo } from "react";
import { canQueuePosthumous, withPosthumousChoice, posthumousMode, usePosthumousChoices } from "../../utils/posthumousKills";

import {
  isFreezeToDeathCompilation,
  sliceFreezeToDeathClipForEnqueue,
} from "../../utils/freezeToDeathRoundFilter";
import { getPlayerClipScope } from "../../utils/playerClipScope";
import { recordingQueueItemMeta } from "./queueItemMeta";
import { queueItemClientUid } from "../../utils/recordingBatch";
import { queueSourceKey } from "../../utils/queueIdentity";
import { buildTimelineEventClipData, buildTimelineRoundClipData } from "../../utils/timelineQueue";

/**
 * Converts analyzed clips into recording-queue items.
 *
 * This controller deliberately has no parsing, recording execution, OBS, or LiteCut state.
 * It owns only selection and queue-item construction at the Analysis -> Recording boundary.
 */
export function useClipQueueActions({
  t,
  locale,
  setProgressText,
  queue,
  addToQueue,
  removeFromQueue,
  removeByClientClipUid,
  uploadedDemos,
  parsedMatches,
  currentMatchIndex,
  currentParsed,
  currentActivePlayer,
  matchMeta,
  activePlayerTabs,
  selectedPlayers,
  clips,
  freezeToDeathDraft,
  selectedClientClipUids,
  setSelectedClientClipUids,
  currentDemoFilename,
}) {
  const posthumousChoices = usePosthumousChoices((s) => s.choices);
  const queuedItemsByUid = useMemo(() => {
    const aliases = new Map();
    if (!currentDemoFilename || !queue.length) return aliases;
    const meta = recordingQueueItemMeta(uploadedDemos?.[currentMatchIndex], currentParsed, currentActivePlayer);
    const pathKey = path => path.replace(/\\/g, "/").toLowerCase();
    const bySource = new Map();
    for (const item of queue) {
      if (item.demoFilename !== currentDemoFilename) continue;
      if (meta.demoPath && item.demoPath && pathKey(item.demoPath) !== pathKey(meta.demoPath)) continue;
      if (meta.targetSteamId && item.targetSteamId && String(item.targetSteamId) !== meta.targetSteamId) continue;
      const uid = queueItemClientUid(item);
      aliases.set(uid, item);
      if (item.sourceClientClipUid) aliases.set(item.sourceClientClipUid, item);
      const key = queueSourceKey(item);
      if (key) bySource.set(key, item);
    }
    for (const clip of clips) {
      if (!clip.client_clip_uid || aliases.has(clip.client_clip_uid)) continue;
      const key = queueSourceKey({ ...meta, clipData: withPosthumousChoice(clip, posthumousChoices) });
      if (bySource.has(key)) aliases.set(clip.client_clip_uid, bySource.get(key));
    }
    return aliases;
  }, [currentDemoFilename, currentMatchIndex, currentParsed, currentActivePlayer, uploadedDemos, queue, clips, posthumousChoices]);
  const queuedClientClipUidsForCurrentDemo = useMemo(() => new Set(queuedItemsByUid.keys()), [queuedItemsByUid]);

  useEffect(() => {
    setSelectedClientClipUids((previous) => {
      let changed = false;
      const next = new Set(previous);
      for (const uid of queuedClientClipUidsForCurrentDemo) {
        if (next.delete(uid)) changed = true;
      }
      for (const clip of clips) {
        if (!canQueuePosthumous(clip, posthumousChoices) && next.delete(clip.client_clip_uid)) changed = true;
      }
      return changed ? next : previous;
    });
  }, [clips, posthumousChoices, queuedClientClipUidsForCurrentDemo, setSelectedClientClipUids]);

  const roundMontageCanEnqueue = (freezeToDeathDraft?.picked ?? []).length > 0;
  const selectableClipUids = useMemo(() => new Set(clips.filter(clip =>
    clip.category !== "meme_death" && clip.category !== "compilation" && clip.client_clip_uid
    && canQueuePosthumous(clip, posthumousChoices)
    && !queuedClientClipUidsForCurrentDemo.has(clip.client_clip_uid)
  ).map(clip => clip.client_clip_uid)), [clips, posthumousChoices, queuedClientClipUidsForCurrentDemo]);

  const enqueue = useCallback(items => {
    const added = addToQueue(items) ?? (Array.isArray(items) ? items.length : 1);
    if (!added) setProgressText(t("app.enqueueTimelineAlreadyIn"), { autoDismissMs: 2000 });
    return added;
  }, [addToQueue, setProgressText, t]);

  const currentPlayerClipScope = useMemo(
    () => getPlayerClipScope(
      currentParsed?.players,
      currentActivePlayer,
      queuedClientClipUidsForCurrentDemo,
    ),
    [currentActivePlayer, currentParsed, queuedClientClipUidsForCurrentDemo],
  );
  const canAddCurrentPlayerHighlights = currentPlayerClipScope.queueableHighlights.some((clip) => canQueuePosthumous(clip, posthumousChoices));
  const canAddCurrentPlayerFails = currentPlayerClipScope.queueableFails.length > 0;

  const queueItemMetaForPlayer = useCallback((index, playerName) =>
    recordingQueueItemMeta(uploadedDemos?.[index], parsedMatches?.[index], playerName),
  [parsedMatches, uploadedDemos]);

  const queueItemMetaForIndex = useCallback((index) => {
    // The analysis view can default to the local player without a saved tab.
    const shownPlayer = index === currentMatchIndex ? currentActivePlayer : "";
    const player = shownPlayer || activePlayerTabs[index]
      || Object.keys(parsedMatches?.[index]?.players ?? {})[0]
      || selectedPlayers[index]?.[0]
      || "";
    return queueItemMetaForPlayer(index, player);
  }, [activePlayerTabs, currentActivePlayer, currentMatchIndex, parsedMatches, queueItemMetaForPlayer, selectedPlayers]);

  const handleToggleClip = useCallback((clientClipUid) => {
    if (!clientClipUid || queuedClientClipUidsForCurrentDemo.has(clientClipUid)) return;
    const clip = clips.find((candidate) => candidate.client_clip_uid === clientClipUid);
    if (clip && !canQueuePosthumous(clip, posthumousChoices)) return;
    if (clip && isFreezeToDeathCompilation(clip) && !roundMontageCanEnqueue) return;
    setSelectedClientClipUids((previous) => {
      const next = new Set(previous);
      if (next.has(clientClipUid)) next.delete(clientClipUid);
      else next.add(clientClipUid);
      return next;
    });
  }, [
    clips,
    posthumousChoices,
    queuedClientClipUidsForCurrentDemo,
    roundMontageCanEnqueue,
    setSelectedClientClipUids,
  ]);

  const handleSelectAll = useCallback((visible = clips) => {
    setSelectedClientClipUids(new Set(visible.map(c => c.client_clip_uid).filter(uid => selectableClipUids.has(uid))));
  }, [clips, selectableClipUids, setSelectedClientClipUids]);

  const handleDeselectAll = useCallback(() => {
    setSelectedClientClipUids(new Set());
  }, [setSelectedClientClipUids]);

  /** Build queue items for clips, slicing round compilations to the picked rounds. */
  const buildClipQueueItems = useCallback((candidates) => {
    const meta = queueItemMetaForIndex(currentMatchIndex);
    const pickedRounds = [...(freezeToDeathDraft?.picked ?? [])].sort((a, b) => a - b);
    const queueItems = [];
    for (const clip of candidates) {
      if (!canQueuePosthumous(clip, posthumousChoices)) continue;
      const baseItem = {
        ...meta,
        clipId: clip.clip_id,
        clientClipUid: clip.client_clip_uid,
        clipData: withPosthumousChoice(clip, posthumousChoices),
      };
      if (isFreezeToDeathCompilation(clip)) {
        const sliced = sliceFreezeToDeathClipForEnqueue(clip, pickedRounds);
        if (!sliced.ok) return { error: sliced.errorKey, queueItems: [] };
        queueItems.push({
          ...baseItem,
          clientClipUid: sliced.clip.client_clip_uid,
          sourceClientClipUid: clip.client_clip_uid,
          clipData: sliced.clip,
          freezeToDeathQueueRounds: [...pickedRounds],
        });
      } else {
        queueItems.push(baseItem);
      }
    }
    return { error: null, queueItems };
  }, [posthumousChoices, currentMatchIndex, freezeToDeathDraft, queueItemMetaForIndex]);

  const handleAddSelectedToQueue = useCallback((visible = clips) => {
    if (!currentParsed || selectedClientClipUids.size === 0) return;
    const candidates = visible.filter(
      (clip) => clip.client_clip_uid && selectedClientClipUids.has(clip.client_clip_uid)
        && !queuedClientClipUidsForCurrentDemo.has(clip.client_clip_uid),
    );
    const { error, queueItems } = buildClipQueueItems(candidates);
    if (error) {
      setProgressText(t(error));
      return;
    }
    if (!queueItems.length) return;
    const added = enqueue(queueItems);
    setSelectedClientClipUids(new Set());
    if (!added) return;
    const skippedCount = candidates.length - added;
    const skippedHint = skippedCount > 0 ? t("app.enqueueSkippedHint", { n: skippedCount }) : "";
    setProgressText(t("app.enqueueAdded", { n: added }) + skippedHint, {
      autoDismissMs: 2000,
      queueLink: true,
    });
  }, [
    enqueue,
    queuedClientClipUidsForCurrentDemo,
    buildClipQueueItems,
    clips,
    posthumousChoices,
    currentParsed,
    selectedClientClipUids,
    setProgressText,
    setSelectedClientClipUids,
    t,
  ]);

  /** Enqueue one clip straight from its card, without going through the selection. */
  const handleAddClipToQueue = useCallback((clientClipUid) => {
    if (!currentParsed || !clientClipUid || queuedClientClipUidsForCurrentDemo.has(clientClipUid)) return;
    const clip = clips.find((candidate) => candidate.client_clip_uid === clientClipUid);
    if (!clip) return;
    const { error, queueItems } = buildClipQueueItems([clip]);
    if (error) {
      setProgressText(t(error));
      return;
    }
    if (!queueItems.length) return;
    const added = enqueue(queueItems);
    setSelectedClientClipUids((previous) => {
      if (!previous.has(clientClipUid)) return previous;
      const next = new Set(previous);
      next.delete(clientClipUid);
      return next;
    });
    if (!added) return;
    setProgressText(t("app.enqueueAdded", { n: added }), {
      autoDismissMs: 2000,
      queueLink: true,
    });
  }, [
    enqueue,
    buildClipQueueItems,
    clips,
    posthumousChoices,
    currentParsed,
    queuedClientClipUidsForCurrentDemo,
    setProgressText,
    setSelectedClientClipUids,
    t,
  ]);

  const handleAddCurrentPlayerHighlights = useCallback(() => {
    if (!currentParsed || !currentActivePlayer) return;
    const meta = queueItemMetaForPlayer(currentMatchIndex, currentActivePlayer);
    const queueItems = currentPlayerClipScope.queueableHighlights.filter((clip) => canQueuePosthumous(clip, posthumousChoices)).map((clip) => ({
      ...meta,
      clipId: clip.clip_id,
      clientClipUid: clip.client_clip_uid,
      clipData: withPosthumousChoice(clip, posthumousChoices),
    }));
    if (!queueItems.length) {
      setProgressText(t("app.enqueuePlayerHighlightsEmpty", { player: currentActivePlayer }));
      return;
    }
    const added = enqueue(queueItems);
    if (!added) return;
    setProgressText(t("app.enqueuePlayerHighlightsDone", {
      player: currentActivePlayer,
      n: added,
    }), { autoDismissMs: 2000, queueLink: true });
  }, [
    enqueue,
    currentActivePlayer,
    currentMatchIndex,
    currentParsed,
    currentPlayerClipScope,
    posthumousChoices,
    queueItemMetaForPlayer,
    setProgressText,
    t,
  ]);

  const handleAddCurrentPlayerFails = useCallback(() => {
    if (!currentParsed || !currentActivePlayer) return;
    const meta = queueItemMetaForPlayer(currentMatchIndex, currentActivePlayer);
    const queueItems = currentPlayerClipScope.queueableFails.map((clip) => ({
      ...meta,
      clipId: clip.clip_id,
      clientClipUid: clip.client_clip_uid,
      clipData: withPosthumousChoice(clip, posthumousChoices),
    }));
    if (!queueItems.length) {
      setProgressText(t("app.enqueuePlayerFailsEmpty", { player: currentActivePlayer }));
      return;
    }
    const added = enqueue(queueItems);
    if (!added) return;
    setProgressText(t("app.enqueuePlayerFailsDone", {
      player: currentActivePlayer,
      n: added,
    }), { autoDismissMs: 2000, queueLink: true });
  }, [
    enqueue,
    currentActivePlayer,
    currentMatchIndex,
    currentParsed,
    currentPlayerClipScope,
    posthumousChoices,
    queueItemMetaForPlayer,
    setProgressText,
    t,
  ]);

  const addQueueItem = useCallback((clipData, meta) => {
    return enqueue({
      ...meta,
      clipId: clipData.clip_id,
      clientClipUid: clipData.client_clip_uid,
      clipData,
    });
  }, [enqueue]);

  const isAlreadyQueued = useCallback((clipData, meta) => queuedItemsByUid.has(
    queueItemClientUid({
      clientClipUid: clipData.client_clip_uid,
      clipData,
      demoFilename: meta.demoFilename,
      clipId: clipData.clip_id,
    }),
  ), [queuedItemsByUid]);

  const handleAddTimelineEventToQueue = useCallback((event, roundRow) => {
    const hasWindow = (event?.suggested_clip && typeof event.suggested_clip === "object")
      || (event?.start_tick != null && event?.end_tick != null);
    if (!currentParsed || !hasWindow || !canQueuePosthumous(event, posthumousChoices)) return;
    const meta = queueItemMetaForIndex(currentMatchIndex);
    const clipData = buildTimelineEventClipData({
      event,
      mapName: matchMeta?.map_name || "",
      targetPlayer: meta.targetPlayer,
      round: roundRow?.round ?? event?.round,
      t,
      locale,
    });
    if (isAlreadyQueued(clipData, meta)) {
      setProgressText(t("app.enqueueTimelineAlreadyIn"), { autoDismissMs: 2000 });
      return;
    }
    clipData.posthumous_mode = posthumousMode(event, posthumousChoices);
    if (!addQueueItem(clipData, meta)) return;
    setProgressText(t("app.enqueueTimelineDone"), { autoDismissMs: 2000, queueLink: true });
  }, [
    addQueueItem,
    currentMatchIndex,
    currentParsed,
    isAlreadyQueued,
    posthumousChoices,
    locale,
    matchMeta,
    queueItemMetaForIndex,
    setProgressText,
    t,
  ]);

  const handleAddTimelineRoundToQueue = useCallback((roundRow, range) => {
    if (!currentParsed || !roundRow) return;
    const meta = queueItemMetaForIndex(currentMatchIndex);
    const clipData = buildTimelineRoundClipData({
      roundRow,
      mapName: matchMeta?.map_name || "",
      targetPlayer: meta.targetPlayer,
      demoFilename: meta.demoFilename,
      demoPath: meta.demoPath,
      targetSteamId: meta.targetSteamId,
      t,
    });
    if (range?.label) {
      const id = clipData.client_clip_uid + ":" + range.start + ":" + range.end;
      Object.assign(clipData, {
        free_range: range.label, tick_rate: range.rate, free_demo_end: range.demoEnd, clip_id: id, client_clip_uid: id, queue_summary_line: range.label,
        start_tick: range.start, clip_min_tick: range.start, end_tick: range.end, clip_max_tick: range.end,
      });
    }
    if (isAlreadyQueued(clipData, meta)) {
      setProgressText(t("app.enqueueRoundAlreadyIn"), { autoDismissMs: 2000 });
      return;
    }
    if (!addQueueItem(clipData, meta)) return;
    setProgressText(t(range?.label ? "app.enqueueTimelineDone" : "app.enqueueRoundDone"), { autoDismissMs: 2000, queueLink: true });
  }, [
    addQueueItem,
    currentMatchIndex,
    currentParsed,
    isAlreadyQueued,
    posthumousChoices,
    matchMeta,
    queueItemMetaForIndex,
    setProgressText,
    t,
  ]);

  const handleAddTimelineEventsBatchToQueue = useCallback((eventList) => {
    if (!currentParsed || !Array.isArray(eventList) || !eventList.length) return;
    const meta = queueItemMetaForIndex(currentMatchIndex);
    const queueItems = [];
    for (const event of eventList) {
      if (!canQueuePosthumous(event, posthumousChoices)) continue;
      if (!event?.suggested_clip && (event?.start_tick == null || event?.end_tick == null)) continue;
      const clipData = buildTimelineEventClipData({
        event,
        mapName: matchMeta?.map_name || "",
        targetPlayer: meta.targetPlayer,
        round: event.round,
        t,
        locale,
      });
      clipData.posthumous_mode = posthumousMode(event, posthumousChoices);
      if (isAlreadyQueued(clipData, meta)) continue;
      queueItems.push({
        ...meta,
        clipId: clipData.clip_id,
        clientClipUid: clipData.client_clip_uid,
        clipData,
      });
    }
    if (!queueItems.length) {
      setProgressText(t("app.enqueueTimelineBatchAllIn"), { autoDismissMs: 2000 });
      return;
    }
    const added = enqueue(queueItems);
    if (!added) return;
    setProgressText(t("app.enqueueTimelineBatchDone", { n: added }), {
      autoDismissMs: 2000,
      queueLink: true,
    });
  }, [
    enqueue,
    currentMatchIndex,
    currentParsed,
    isAlreadyQueued,
    posthumousChoices,
    locale,
    matchMeta,
    queueItemMetaForIndex,
    setProgressText,
    t,
  ]);

  const handleAddWeaponKillsToQueue = useCallback((clipData) => {
    if (!currentParsed || !clipData?.client_clip_uid || !clipData?.kill_ticks?.length) return;
    const meta = queueItemMetaForIndex(currentMatchIndex);
    if (isAlreadyQueued(clipData, meta)) {
      setProgressText(t("app.enqueueTimelineAlreadyIn"), { autoDismissMs: 2000 });
      return;
    }
    if (!addQueueItem(clipData, meta)) return;
    setProgressText(t("app.enqueueWeaponKillsDone"), { autoDismissMs: 2000, queueLink: true });
  }, [
    addQueueItem,
    currentMatchIndex,
    currentParsed,
    isAlreadyQueued,
    posthumousChoices,
    queueItemMetaForIndex,
    setProgressText,
    t,
  ]);

  const handleDequeueClip = useCallback((clientClipUid) => {
    const item = queuedItemsByUid.get(clientClipUid);
    if (item?.id && removeFromQueue) removeFromQueue(item.id);
    else if (item) removeByClientClipUid(queueItemClientUid(item));
  }, [removeFromQueue, removeByClientClipUid, queuedItemsByUid]);

  const handleRemoveTimelineEventFromQueue = useCallback((event, roundRow) => {
    if (!currentParsed) return;
    const meta = queueItemMetaForIndex(currentMatchIndex);
    const clipData = buildTimelineEventClipData({
      event,
      mapName: matchMeta?.map_name || "",
      targetPlayer: meta.targetPlayer,
      round: roundRow?.round ?? event?.round,
      t,
      locale,
    });
    handleDequeueClip(clipData.client_clip_uid);
  }, [
    currentMatchIndex,
    currentParsed,
    locale,
    matchMeta,
    queueItemMetaForIndex,
    handleDequeueClip,
    t,
  ]);

  const handleRemoveTimelineRoundFromQueue = useCallback((roundRow) => {
    if (!currentParsed || !roundRow) return;
    const meta = queueItemMetaForIndex(currentMatchIndex);
    const clipData = buildTimelineRoundClipData({
      roundRow,
      mapName: matchMeta?.map_name || "",
      targetPlayer: meta.targetPlayer,
      demoFilename: meta.demoFilename,
      demoPath: meta.demoPath,
      targetSteamId: meta.targetSteamId,
      t,
    });
    handleDequeueClip(clipData.client_clip_uid);
  }, [currentMatchIndex, currentParsed, matchMeta, queueItemMetaForIndex, handleDequeueClip, t]);

  return {
    queuedItemsByUid,
    queuedClientClipUidsForCurrentDemo,
    selectableClipUids,
    canAddCurrentPlayerHighlights,
    canAddCurrentPlayerFails,
    handleToggleClip,
    handleSelectAll,
    handleDeselectAll,
    handleAddSelectedToQueue,
    handleAddClipToQueue,
    handleAddCurrentPlayerHighlights,
    handleAddCurrentPlayerFails,
    handleAddTimelineEventToQueue,
    handleAddTimelineRoundToQueue,
    handleAddTimelineEventsBatchToQueue,
    handleAddWeaponKillsToQueue,
    handleDequeueClip,
    handleRemoveTimelineEventFromQueue,
    handleRemoveTimelineRoundFromQueue,
  };
}
