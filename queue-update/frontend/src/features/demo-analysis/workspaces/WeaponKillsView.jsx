import { useEffect, useMemo, useState } from "react";
import { CheckSquare, Crosshair, Layers, Plus } from "lucide-react";
import KillfeedEventRow from "./timeline/KillfeedEventRow";
import QueueAddButton from "../../../components/QueueAddButton";
import { useT } from "../../../i18n/useT.js";
import { useLocaleStore } from "../../../i18n/localeStore.js";
import { buildTimelineEventClipData } from "../../../utils/timelineQueue.js";
import {
  buildWeaponKillCompilationClipData,
  groupTimelineKillsByWeapon,
} from "../../../utils/weaponKillCompilations.js";

/**
 * Group timeline kills by weapon and enqueue each weapon as one compilation.
 */
export default function WeaponKillsView({
  roundTimeline,
  focusedPlayer = "",
  demoFilename = "",
  mapName = "",
  queuedClientClipUids,
  onAdd,
  onRemove,
  onAddEvent,
  onAddEventsBatch,
  onRemoveEvent,
  suppressSummaryHeader = false,
}) {
  const t = useT();
  const locale = useLocaleStore((state) => state.locale);
  const en = locale === "en";
  const [activeWeaponKey, setActiveWeaponKey] = useState("");
  const [selectedEventKeys, setSelectedEventKeys] = useState(() => new Set());
  const groups = useMemo(
    () => groupTimelineKillsByWeapon(roundTimeline, locale),
    [roundTimeline, locale],
  );
  const clips = useMemo(
    () => groups.map((group) => ({
      group,
      clipData: buildWeaponKillCompilationClipData({
        events: group.events,
        weaponKey: group.weaponKey,
        weaponName: group.weaponName,
        mapName,
        targetPlayer: focusedPlayer,
        demoFilename,
        t,
        locale,
      }),
      eventItems: group.events.map((event) => ({
        event,
        clipData: buildTimelineEventClipData({
          event,
          mapName,
          targetPlayer: focusedPlayer,
          round: event?.round,
          t,
          locale,
        }),
      })),
    })).filter((item) => item.clipData),
    [groups, mapName, focusedPlayer, demoFilename, t, locale],
  );
  const totalKills = groups.reduce((sum, group) => sum + group.killCount, 0);
  const resolvedWeaponKey = clips.some((item) => item.group.weaponKey === activeWeaponKey)
    ? activeWeaponKey
    : clips[0]?.group.weaponKey || "";
  const activeClip = clips.find((item) => item.group.weaponKey === resolvedWeaponKey) || null;

  useEffect(() => {
    setActiveWeaponKey("");
    setSelectedEventKeys(new Set());
  }, [focusedPlayer, demoFilename]);

  useEffect(() => {
    setSelectedEventKeys(new Set());
  }, [resolvedWeaponKey]);

  return (
    <div className="space-y-4">
      {!suppressSummaryHeader && (
        <div className="flex flex-wrap items-center gap-2">
          <Crosshair className="h-4 w-4 text-cs2-accent" />
          <h2 className="text-sm font-bold uppercase tracking-wide">{t("weaponKills.title")}</h2>
          <span className="ml-auto text-[12px] font-mono text-cs2-text-secondary">
            {t("weaponKills.summary", { weapons: groups.length, kills: totalKills })}
          </span>
        </div>
      )}

      {clips.length ? (
        <>
          <div
            role="tablist"
            aria-label={t("weaponKills.title")}
            className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2"
          >
            {clips.map(({ group, clipData }) => {
              const active = group.weaponKey === resolvedWeaponKey;
              const queued = Boolean(queuedClientClipUids?.has(clipData.client_clip_uid));
              return (
                <button
                  key={group.weaponKey}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-active={active ? "true" : "false"}
                  onClick={() => setActiveWeaponKey(group.weaponKey)}
                  className="analysis-mode-card !grid-cols-[minmax(0,1fr)_auto] !min-h-[56px] text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold">{group.weaponName}</span>
                    <span className="block text-[11.5px] font-normal text-cs2-text-muted">
                      {t("weaponKills.cardMeta", { kills: group.killCount, rounds: group.roundCount })}
                    </span>
                  </span>
                  {queued ? (
                    <span className="rounded bg-cs2-emerald-surface px-1.5 py-0.5 text-[10px] font-semibold text-cs2-emerald-on-surface">
                      {t("weaponKills.queued")}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="grid items-start gap-5">
            {[activeClip].filter(Boolean).map(({ group, clipData, eventItems }) => {
              const queued = Boolean(queuedClientClipUids?.has(clipData.client_clip_uid));
              const victims = [...new Set(
                group.events.map((event) => String(event?.victim_name || "").trim()).filter(Boolean),
              )];
              return (
                <article
                  key={group.weaponKey}
                  className="overflow-hidden rounded-xl border border-cs2-border bg-cs2-bg-card"
                >
                  <div className="flex items-start gap-3.5 border-b border-cs2-border px-5 py-4">
                    <div className="mt-0.5 rounded-lg border border-cs2-accent/30 bg-cs2-accent/10 p-2 text-cs2-accent">
                      <Crosshair className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-sm font-bold text-cs2-text-primary">{group.weaponName}</h3>
                        <span className="rounded border border-cs2-emerald-border bg-cs2-emerald-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cs2-emerald-on-surface">
                          {t("weaponKills.killBadge", { n: group.killCount })}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-cs2-text-muted">
                        {t("weaponKills.groupMeta", { rounds: group.roundCount, victims: victims.length })}
                      </p>
                    </div>
                    <QueueAddButton
                      solid
                      queued={queued}
                      clipUid={clipData.client_clip_uid}
                      label={t("weaponKills.addGroup")}
                      onAdd={onAdd ? () => onAdd(clipData) : undefined}
                      onRemove={onRemove ? () => onRemove(clipData.client_clip_uid) : undefined}
                    />
                  </div>

                  <div className="px-4 py-4">
                    {(() => {
                      const eventKey = (ev) => String(ev?.id || `${ev?.round}-${ev?.tick}`);
                      const recordable = eventItems.filter(({ event }) => Boolean(event?.can_record));
                      const selectedItems = recordable.filter(({ event }) => selectedEventKeys.has(eventKey(event)));
                      const selectedUnqueued = selectedItems.filter(
                        ({ clipData: ec }) => !queuedClientClipUids?.has(ec.client_clip_uid),
                      );
                      const allSelected = recordable.length > 0 && selectedItems.length === recordable.length;
                      const toggleAll = () => {
                        if (allSelected) setSelectedEventKeys(new Set());
                        else setSelectedEventKeys(new Set(recordable.map(({ event }) => eventKey(event))));
                      };
                      const batchAddIndividual = () => {
                        if (!selectedUnqueued.length) return;
                        const eventsToEnqueue = selectedUnqueued.map(({ event }) => ({
                          ...event,
                          round: Number(event?.round) || 0,
                        }));
                        if (onAddEventsBatch) {
                          onAddEventsBatch(eventsToEnqueue);
                        } else if (onAddEvent) {
                          for (const ev of eventsToEnqueue) {
                            onAddEvent(ev, { round: ev.round, round_number: ev.round });
                          }
                        }
                        setSelectedEventKeys(new Set());
                      };
                      const batchAddMerged = () => {
                        if (!onAdd || !selectedItems.length) return;
                        if (selectedItems.length === eventItems.length) {
                          onAdd(clipData);
                          setSelectedEventKeys(new Set());
                          return;
                        }
                        const pickedEvents = selectedItems.map(({ event }) => event);
                        const subset = buildWeaponKillCompilationClipData({
                          events: pickedEvents,
                          weaponKey: group.weaponKey,
                          weaponName: group.weaponName,
                          mapName,
                          targetPlayer: focusedPlayer,
                          demoFilename,
                          t,
                          locale,
                        });
                        if (subset) {
                          const ticksKey = pickedEvents.map((ev) => Number(ev.tick)).filter(Number.isFinite).join("-");
                          onAdd({
                            ...subset,
                            client_clip_uid: `${subset.client_clip_uid}:sel:${ticksKey}`,
                          });
                        }
                        setSelectedEventKeys(new Set());
                      };
                      return (
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cs2-border-subtle bg-cs2-bg-input/50 px-3 py-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              disabled={!recordable.length}
                              onClick={toggleAll}
                              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-cs2-border bg-cs2-bg-card px-2.5 text-xs font-medium text-cs2-text-primary transition-colors hover:border-cs2-accent/50 hover:text-cs2-accent disabled:opacity-45"
                            >
                              <CheckSquare className="h-3.5 w-3.5" aria-hidden />
                              {allSelected ? (en ? "Clear selection" : "取消全选") : (en ? "Select all" : "全选本组")}
                            </button>
                            <span className="tabular-nums text-cs2-text-secondary">
                              {selectedItems.length > 0
                                ? (en ? `${selectedItems.length} / ${recordable.length} selected` : `已选 ${selectedItems.length} / ${recordable.length} 条`)
                                : t("weaponKills.singleKillHintShort")}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onAdd && selectedItems.length > 0 && selectedItems.length < eventItems.length ? (
                              <button
                                type="button"
                                onClick={batchAddMerged}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-border bg-cs2-bg-card px-2.5 text-xs font-semibold text-cs2-text-primary transition-colors hover:border-cs2-accent hover:text-cs2-accent"
                              >
                                <Layers className="h-3.5 w-3.5" aria-hidden />
                                {en ? `Merge selected (${selectedItems.length})` : `合并已选入队 (${selectedItems.length})`}
                              </button>
                            ) : null}
                            {(onAddEventsBatch || onAddEvent) ? (
                              <button
                                type="button"
                                disabled={!selectedUnqueued.length}
                                onClick={batchAddIndividual}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-cs2-accent px-3 text-xs font-semibold text-cs2-text-on-accent transition-opacity hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden />
                                {en
                                  ? `Batch add (${selectedUnqueued.length})`
                                  : `批量加入 (${selectedUnqueued.length})`}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })()}
                    <div className="flex max-h-[460px] flex-col gap-2 overflow-y-auto pr-1.5">
                      {eventItems.map(({ event, clipData: eventClipData }) => {
                        const key = String(event?.id || `${event?.round}-${event?.tick}`);
                        const eventQueued = Boolean(
                          queuedClientClipUids?.has(eventClipData.client_clip_uid),
                        );
                        const roundRow = {
                          round: Number(event?.round) || 0,
                          round_number: Number(event?.round) || 0,
                        };
                        return (
                          <KillfeedEventRow
                            key={key}
                            event={event}
                            focusedPlayer={focusedPlayer}
                            roundNumber={Number(event?.round)}
                            queued={eventQueued}
                            clipUid={eventClipData.client_clip_uid}
                            selectable
                            selected={selectedEventKeys.has(key)}
                            onToggleSelect={(checked) => {
                              setSelectedEventKeys((prev) => {
                                const next = new Set(prev);
                                if (checked) next.add(key);
                                else next.delete(key);
                                return next;
                              });
                            }}
                            showAddAction
                            spacious
                            onRowClick={
                              !eventQueued && onAddEvent
                                ? () => onAddEvent(event, roundRow)
                                : undefined
                            }
                            onRowRemove={
                              eventQueued && onRemoveEvent
                                ? () => onRemoveEvent(event, roundRow)
                                : undefined
                            }
                          />
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-dashed border-cs2-border py-12 text-center text-[13px] text-cs2-text-muted">
          {t("weaponKills.empty")}
        </div>
      )}
    </div>
  );
}
