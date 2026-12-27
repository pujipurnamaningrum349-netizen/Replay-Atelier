import { useId, useState } from "react";
import QueueSegmentSettings from "./QueueSegmentSettings";
import { useSegmentEditing } from "./useSegmentEditing.jsx";
import QueueKillGrouping from "./QueueKillGrouping";
import { Check, GripVertical } from "lucide-react";
import SelectMenu from "../ui/SelectMenu";
import { useSafeOptionalAppShell } from "../../utils/safeAppShell.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { omittedQueueKillTicks, queueKillEvents, selectedQueueKillClip } from "../../utils/queueKillSelection.js";
import { usesGroupedReplays } from "../../utils/groupedCompilationReplays";
import { useT } from "../../i18n/useT.js";
import { getRecordingPlanPreview } from "../../utils/recordingPlanPreview";
import { mergedPacingForItem } from "../../utils/recordingQueueDerive";
import { isRoundTimelineRoundClip } from "../../utils/montageUtils";
import { isFreezeToDeathCompilation } from "../../utils/freezeToDeathRoundFilter";
import { Segmented } from "../../pages/settings/SettingsControls";

const COLLAPSED_BLOCKS = 6;

const TONES = {
  pad: "bg-cs2-bg-input text-cs2-text-muted",
  kill: "bg-cs2-accent-soft text-cs2-accent",
  death: "bg-cs2-rose-surface text-cs2-rose-on-surface",
  victim: "bg-cs2-cyan-surface text-cs2-cyan-on-surface",
  killer: "bg-cs2-amber-surface text-cs2-amber-on-surface",
};

function seconds(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${Number(n.toFixed(1))}s` : "";
}

function blockPacingKey({ segment }) {
  if (!segment?.pacing_key) return null;
  return (segment.fragment_tick == null ? "montage:" : "fragment:") + segment.pacing_key;
}

/** Turn a recording plan into ordered blocks for the visual strip. */
export function buildPlanBlocks(item, globalPacing, roundPlan, t, showKillSelection = false, editSegments = false) {
  const clip = selectedQueueKillClip(item);
  const killLabel = showKillSelection ? "queue.stripCaptureSegment" : "queue.stripKill";
  const xraySuffix = (seg) => seg?.xray_override == null ? "" : (seg.xray_override ? " · 有 X 光" : " · 无 X 光");
  if (
    (item.separateKills ||
      item.killGrouping != null ||
      (editSegments && roundPlan && roundPlan.status !== "error")) &&
    !roundPlan?.plan
  ) {
    return [];
  }
  if (item.separateKills || (editSegments && roundPlan?.plan?.active_segments?.some((segment) => segment.pacing_key || segment.xray_override != null))) {
    const { active_segments, tick_rate } = roundPlan.plan;
    const killOrdinals = new Map(queueKillEvents(item.clipData).map(({ tick, ordinals }) => [tick, ordinals]));
    return active_segments.map((segment, index) => {
      const duration = (segment.end_tick - segment.start_tick) / tick_rate;
      const ordinals = [...new Set(segment.anchor_ticks)].flatMap((tick) => killOrdinals.get(tick) ?? []);
      const killOrdinal = ordinals.length > 1 ? [ordinals[0], ordinals.at(-1)].join("–") : ordinals[0];
      const isDeath = segment.source_type === "death";
      const isReplay = isDeath ? segment.perspective === "killer" : (segment.perspective === "victim" && !segment.posthumous_kill);
      const tone = isReplay ? (isDeath ? "killer" : "victim") : (isDeath ? "death" : "kill");
      const baseLabel = isReplay
        ? t("queue.stripReplay", { perspective: t(isDeath ? "queue.killerPovLabel" : "queue.victimPovLabel"), name: segment.target_player_name })
        : killOrdinal
          ? (item.keepKillMontage && segment.fragment_tick == null ? t("queue.montagePrefix") : "") + t(isDeath ? "queue.stripDeath" : "queue.stripKill", { n: killOrdinal })
          : isDeath && clip.category === "fail"
            ? t("queue.stripMyDeath")
            : isDeath
              ? t("queue.stripDeath", { n: index + 1 })
              : !isDeath && clip.timeline_record_kind === "kill"
                ? t("queue.stripKill", { n: 1 })
                : t(item.keepKillMontage ? "queue.montageSegment" : "queue.stripCaptureSegment", { n: index + 1 });
      return {
        tone,
        label: baseLabel + xraySuffix(segment),
        sec: seconds(duration),
        flex: Math.max(duration, 2),
        segment: editSegments ? segment : null,
      };
    });
  }
  if (usesGroupedReplays(item)) {
    if (roundPlan?.status !== "ready") return [];
    const { active_segments, tick_rate } = roundPlan.plan;
    const deaths = clip.compilation_kind === "all_deaths";
    const replayPov = deaths ? "killer" : "victim";
    let eventNumber = 0;
    return active_segments.map((segment) => {
      const pov = segment.perspective === replayPov;
      const posthumous = Boolean(segment.posthumous_kill);
      const duration = (segment.end_tick - segment.start_tick) / tick_rate;
      let label;
      if (pov) {
        const perspective = posthumous ? t("queue.posthumousTitle")
          : t(deaths ? "queue.killerPovLabel" : "queue.victimPovLabel");
        const name = segment.target_player_name;
        label = name ? t("queue.stripReplay", { perspective, name }) : perspective;
        if (posthumous) eventNumber += segment.anchor_ticks.length;
      } else {
        const first = eventNumber + 1;
        eventNumber += segment.anchor_ticks.length;
        const n = first === eventNumber ? first : `${first}–${eventNumber}`;
        label = t(deaths ? "queue.stripDeath" : killLabel, { n: showKillSelection ? segment.segment_index + 1 : n });
      }
      return {
        tone: pov ? replayPov : deaths ? "death" : "kill",
        label,
        sec: seconds(duration),
        flex: Math.max(duration, 1),
      };
    });
  }
  if (isFreezeToDeathCompilation(clip)) {
    if (roundPlan?.status !== "ready") return [];
    const { plan } = roundPlan;
    return plan.active_segments.map((segment) => {
      const sec = (segment.end_tick - segment.start_tick) / plan.tick_rate;
      return { tone: "death", label: t("queue.stripRound", { n: segment.round }), sec: seconds(sec), flex: Math.max(sec, 1) };
    });
  }
  if (isRoundTimelineRoundClip(clip)) {
    return [{ tone: "kill", label: clip.free_range || t("queue.stripWholeRound", { n: clip.round ?? "—" }), sec: "", flex: 1 }];
  }
  const plan = getRecordingPlanPreview(item, globalPacing);
  if (!plan) return [{ tone: "kill", label: t("queue.stripClip"), sec: "", flex: 1 }];

  const po = item.pacing_override && typeof item.pacing_override === "object" ? item.pacing_override : {};
  const { pre_first_sec: pre, post_last_sec: post } = mergedPacingForItem(item, globalPacing);
  const victims = (Array.isArray(clip.victims) ? clip.victims : []).map((v) => String(v ?? "").trim()).filter(Boolean);
  const killers = (Array.isArray(clip.killers) ? clip.killers : []).map((v) => String(v ?? "").trim()).filter(Boolean);
  const killerName = String(clip.killer_name ?? "").trim();
  const hold = {...globalPacing,...po};
  const useKiller = plan.variant.includes("killer");
  const povSec = Number((useKiller ? hold.killer_pov_pre_sec : null) ?? hold.victim_pov_pre_sec ?? 1.5)
    + Number((useKiller ? hold.killer_pov_post_sec : null) ?? hold.victim_pov_post_sec ?? 1.5);
  const replayLabel = (name, death) => t("queue.stripReplay", {
    perspective: t(death ? "queue.killerPovLabel" : "queue.victimPovLabel"),
    name,
  });
  const blocks = [{ tone: "pad", label: t("settings.presetPreShort"), sec: seconds(pre), flex: Math.max(pre, 0.6) }];
  const tail = { tone: "pad", label: t("settings.presetPostShort"), sec: seconds(post), flex: Math.max(post, 0.6) };
  const expandXray = (rows, mode = po.xray_split_mode) => {
    if (mode !== "off_then_on" && mode !== "on_then_off") return rows;
    const tags = mode === "off_then_on" ? ["无 X 光", "有 X 光"] : ["有 X 光", "无 X 光"];
    return rows.flatMap((row) => tags.map((tag) => ({ ...row, label: `${row.label} · ${tag}` })));
  };
  switch (plan.variant) {
    case "posthumous_victim_only":
      return victims.slice(0, plan.eventCount).map((name) => ({
        tone: "victim", label: replayLabel(name, false), sec: "", flex: 1,
      }));
    case "fail_victim_only":
    case "fail_victim_killer_pair":
      blocks.push(...expandXray([{ tone: "death", label: t("queue.stripMyDeath"), sec: "", flex: 2 }]), tail);
      if (plan.variant === "fail_victim_killer_pair") {
        blocks.push({ tone: "killer", label: replayLabel(killerName || "—", true), sec: "", flex: povSec });
      }
      return blocks;
    case "kill_victim_interleaved":
    case "death_killer_interleaved": {
      const death = plan.variant === "death_killer_interleaved";
      const others = death ? killers : victims;
      for (let i = 0; i < plan.eventCount; i += 1) {
        blocks.push(...expandXray([{ tone: death ? "death" : "kill", label: t(death ? "queue.stripDeath" : killLabel, { n: i + 1 }), sec: "", flex: 2.5 }]));
        blocks.push(...expandXray([{ tone: death ? "killer" : "victim", label: replayLabel(others[i] || "—", death), sec: "", flex: povSec }], death ? "none" : po.victim_xray_split_mode));
      }
      blocks.push(tail);
      return blocks;
    }
    default: {
      const death = plan.variant.startsWith("death");
      const main = expandXray(Array.from({ length: plan.killerSegCount || 1 }, (_, i) => ({
        tone: death ? "death" : "kill",
        label: t(death ? "queue.stripDeath" : killLabel, { n: i + 1 }),
        sec: "",
        flex: 2.5,
      })));
      blocks.push(...main);
      blocks.push(tail);
      if (plan.variant === "kill_victim_batch" || plan.variant === "death_killer_batch") {
        const others = expandXray((death ? killers : victims).map((name) => ({
          tone: death ? "killer" : "victim",
          label: replayLabel(name, death),
          sec: "",
          flex: povSec,
        })), death ? "none" : po.victim_xray_split_mode);
        blocks.push(...others);
      }
      return blocks;
    }
  }
}

export function planSummaryKey(item, globalPacing) {
  const clip = item?.clipData || {};
  if (usesGroupedReplays(item)) return clip.compilation_kind === "all_deaths" ? "queue.povTimingDeathGroup" : "queue.povTimingGroup";
  if (isFreezeToDeathCompilation(clip)) return "queue.planSummary_rounds";
  if (clip.free_range) return "queue.freeSummary";
  if (isRoundTimelineRoundClip(clip)) return "queue.planSummary_whole_round";
  const plan = getRecordingPlanPreview(item, globalPacing);
  return plan ? `queue.planSummary_${plan.variant}` : "queue.planSummary_default";
}

/**
 * @param {{ item: object, globalPacing: object, roundPlan?: object, estimateSec?: number | null, canSelectKills?: boolean, disabled?: boolean }} props
 */
export default function QueuePlanStrip({ item, globalPacing, roundPlan, estimateSec, saveReplayHold, canSelectKills = false, canEditSegments = false, disabled = false }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const [selectedSegment, setSelectedSegment] = useState(null);
  const segmentPanelId = useId();
  const listId = useId();
  const appShell = useSafeOptionalAppShell();
  const en = useLocaleStore((s) => s.effectiveLocale) === "en";
  const toggleQueuedKill = useRecordingQueue((s) => s.toggleQueuedKill);
  const setKillOutputMode = useRecordingQueue((s) => s.setKillOutputMode);
  const setKillRange = useRecordingQueue((s) => s.setKillRange);
  const events = canSelectKills || canEditSegments ? queueKillEvents(item?.clipData) : [];
  const showKillSelection = canSelectKills && events.length > 1;
  const omitted = new Set(omittedQueueKillTicks(item));
  const includedIndices = events.reduce((acc, ev, idx) => {
    if (!omitted.has(ev.tick)) acc.push(idx);
    return acc;
  }, []);
  const rangeStartIdx = includedIndices.length ? includedIndices[0] : 0;
  const rangeEndIdx = includedIndices.length ? includedIndices.at(-1) : Math.max(0, events.length - 1);
  const canResetToFullKillSpan =
    showKillSelection &&
    (omitted.size > 0 || item.separateKills || item.keepKillMontage || item.killGrouping === "split");
  const totalKills = events.reduce((total, event) => total + event.ordinals.length, 0);
  const includedKills = events.reduce((total, event) => total + (omitted.has(event.tick) ? 0 : event.ordinals.length), 0);
  const outputMode = item.keepKillMontage ? "both" : item.separateKills ? "separate" : "merged";
  const selectionLabel = t(item.separateKills ? "queue.fragmentKillSelection" : "queue.killSelection");
  const blocks = buildPlanBlocks(item, globalPacing, roundPlan, t, showKillSelection, canEditSegments);
  const editing = useSegmentEditing(item, blocks, disabled || roundPlan?.status !== "ready", () => setSelectedSegment(null));
  const selectedBlock = selectedSegment ? blocks.find((block) => blockPacingKey(block) === selectedSegment) : null;
  const clip = selectedQueueKillClip(item);
  const matchingRoundRow =
    clip?.round != null && Array.isArray(appShell?.roundTimeline)
      ? appShell.roundTimeline.find(
          (row) => Number(row?.round_number ?? row?.round) === Number(clip.round),
        )
      : null;
  const hiddenCount = Math.max(0, blocks.length - COLLAPSED_BLOCKS);
  const fitGrid = canEditSegments && blocks.length>=4 && blocks.length<=12;
  const showAll = fitGrid || (expanded && hiddenCount > 0);
  const visibleBlocks = showAll ? blocks : blocks.slice(0, COLLAPSED_BLOCKS);
  const victims = Array.isArray(clip.victims) ? clip.victims.filter(Boolean).length : 0;
  return (
    <div className="space-y-2.5 px-4 py-3.5" data-testid="queue-plan-strip">
      {showKillSelection && (
        <div className="space-y-2 border-b border-cs2-border-subtle pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-cs2-text-primary">{t("queue.killOutputMode")}</span>
            <Segmented ariaLabel={t("queue.killOutputMode")} value={outputMode} disabled={disabled}
              onChange={(mode) => {
                setSelectedSegment(null);
                setKillOutputMode(item.id, mode);
              }}
              options={[
                { value: "merged", label: t("queue.killOutputMerged") },
                { value: "both", label: t("queue.killOutputBoth") },
                { value: "separate", label: t("queue.killOutputSeparate") },
              ]} />
          </div>
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-cs2-border-subtle bg-cs2-bg-input/60 px-2.5 py-1.5 text-xs" data-testid="queue-kill-range-bar">
            <span className="font-medium text-cs2-text-secondary">{en ? "Kill range" : "连续击杀"}</span>
            <SelectMenu
              className="w-28"
              triggerClassName="!h-7 !rounded-md !bg-cs2-bg-card !px-2.5 !text-xs"
              ariaLabel={en ? "From kill" : "起始击杀"}
              value={String(rangeStartIdx)}
              disabled={disabled}
              onChange={(e) => {
                setSelectedSegment(null);
                setKillRange(item.id, Number(e.target.value), rangeEndIdx);
              }}
            >
              {events.map((_, idx) => (
                <option key={idx} value={String(idx)}>
                  {en ? `Kill ${idx + 1}` : `第 ${idx + 1} 杀`}
                </option>
              ))}
            </SelectMenu>
            <span className="text-cs2-text-muted">→</span>
            <SelectMenu
              className="w-36"
              triggerClassName="!h-7 !rounded-md !bg-cs2-bg-card !px-2.5 !text-xs"
              ariaLabel={en ? "To kill" : "结束击杀"}
              value={String(rangeEndIdx)}
              disabled={disabled}
              onChange={(e) => {
                setSelectedSegment(null);
                setKillRange(item.id, rangeStartIdx, Number(e.target.value));
              }}
            >
              {events.map((_, idx) => (
                <option key={idx} value={String(idx)}>
                  {en
                    ? `Kill ${idx + 1}${idx === events.length - 1 ? " (Last)" : ""}`
                    : `第 ${idx + 1} 杀${idx === events.length - 1 ? "（末杀）" : ""}`}
                </option>
              ))}
            </SelectMenu>
            {canResetToFullKillSpan && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  setSelectedSegment(null);
                  setKillRange(item.id, 0, events.length - 1);
                }}
                className="inline-flex h-7 items-center rounded border border-cs2-border bg-cs2-bg-card px-2 text-xs font-medium text-cs2-text-primary transition hover:border-cs2-accent hover:text-cs2-accent disabled:opacity-50"
              >
                {en ? "1st → Last kill" : "第 1 杀 → 末杀"}
              </button>
            )}
            {matchingRoundRow && typeof appShell?.handleAddTimelineRoundToQueue === "function" && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => appShell.handleAddTimelineRoundToQueue(matchingRoundRow)}
                className="ml-auto inline-flex h-7 items-center rounded border border-cs2-accent/40 bg-cs2-accent-soft px-2.5 text-xs font-semibold text-cs2-accent transition hover:border-cs2-accent disabled:opacity-50"
              >
                {en ? "+ Full round" : "+ 录整回合"}
              </button>
            )}
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 text-xs text-cs2-text-secondary">
            <span>{selectionLabel}</span>
            <span aria-live="polite" className="tabular-nums">{t("queue.killSelectionCount", { included: includedKills, total: totalKills })}</span>
          </div>
          <div role="group" aria-label={selectionLabel} className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto p-0.5">
            {events.map(({ tick, ordinals, names }) => {
              const included = !omitted.has(tick);
              const last = included && events.length - omitted.size === 1;
              const n = ordinals.length === 1 ? ordinals[0] : [ordinals[0], ordinals.at(-1)].join("–");
              const label = t("queue.stripKill", { n });
              const namesText = names.join("、");
              const tone = included
                ? "border-cs2-accent/40 bg-cs2-accent-soft text-cs2-accent hover:border-cs2-accent"
                : "border-cs2-border-subtle bg-cs2-bg-input text-cs2-text-muted hover:text-cs2-text-primary";
              return (
                <button
                  key={tick}
                  type="button"
                  aria-label={namesText ? [label, namesText].join(" · ") : label}
                  aria-pressed={included}
                  aria-disabled={last || undefined}
                  disabled={disabled}
                  title={last ? t("queue.killSelectionLast") : namesText || label}
                  onClick={() => !last && toggleQueuedKill(item.id, tick)}
                  className={[
                    "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-[6px] border px-2 text-xs font-semibold",
                    "focus-visible:outline-none disabled:opacity-60",
                    tone, last ? "cursor-default" : "",
                  ].join(" ")}
                >
                  <span aria-hidden="true" className="grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[3px] border border-current">
                    {included && <Check size={10} strokeWidth={3} />}
                  </span>
                  <span className="shrink-0">{label}</span>
                  {namesText && <span className="max-w-32 truncate font-normal">{namesText}</span>}
                </button>
              );
            })}
          </div>
          {item.separateKills && canEditSegments ? (
            <p className="text-xs text-cs2-text-muted">{t("queue.fragmentPaddingHint")}</p>
          ) : null}
        </div>
      )}
      {showKillSelection && canEditSegments && (!item.separateKills || item.keepKillMontage) && (
        <QueueKillGrouping key={outputMode + ":" + [...omitted].join(",")} item={item} plan={roundPlan?.plan} globalPacing={globalPacing}
          disabled={disabled} selectedSegment={selectedSegment} segmentPanelId={segmentPanelId}
          onSelectSegment={(key) => setSelectedSegment((current) => current === key ? null : key)}
          onChange={() => setSelectedSegment(null)} />
      )}
      {(item.separateKills || usesGroupedReplays(item) || (canEditSegments && Boolean(roundPlan))) && !roundPlan?.plan && roundPlan?.status !== "ready" && (
        roundPlan?.status === "error" ? (
          <p role="alert" className="text-xs text-cs2-text-error">
            {t("ftd.planFailed")} <button className="underline" onClick={roundPlan.retry}>{t("ftd.planRetry")}</button>
          </p>
        ) : <p role="status" className="text-xs text-cs2-text-muted">{t("ftd.planLoading")}</p>
      )}
      {blocks.length ? (
        <div className={showAll ? "space-y-2" : "flex w-full gap-1"}>
          <ol id={listId} {...editing.strip} className={showAll
            ? "ra-segments grid grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))] gap-1"
            : "ra-segments flex min-w-0 flex-1 gap-1"}>
            {visibleBlocks.map((block, index) => {
              const key = blockPacingKey(block);
              const draggable = Boolean(key) && !disabled;
              const content = <>
                <span className="pointer-events-none flex items-center justify-between gap-1">
                  <span className="truncate text-[11.5px] font-semibold">{block.label}</span>
                  {draggable && <GripVertical className="h-3 w-3 shrink-0 opacity-40 transition-opacity group-hover:opacity-90" aria-hidden />}
                </span>
                {block.sec && <span className="pointer-events-none truncate font-mono text-[11px] opacity-85">{block.sec}</span>}
              </>;
              const surface = "flex min-h-11 min-w-0 flex-col justify-center rounded-[5px] px-2 py-1 select-none " + TONES[block.tone];
              return (
                <li key={key || index} {...editing.bind(block)} title={block.label} style={showAll ? undefined : { flex: block.flex }} className="group min-w-0 rounded-md [&[draggable=true]>button]:cursor-grab [&[draggable=true]>button]:active:cursor-grabbing">
                  {key ? (
                    <button type="button" aria-expanded={selectedSegment === key} aria-controls={segmentPanelId}
                      onClick={() => setSelectedSegment((current) => current === key ? null : key)}
                      className={surface + " w-full text-left ring-inset transition-[box-shadow,transform] duration-150 hover:-translate-y-px hover:ring-1 focus-visible:ring-2 " + (selectedSegment === key ? "ring-1 ring-current" : "")}>
                      {content}
                    </button>
                  ) : <div className={surface} title={block.label}>{content}</div>}
                </li>
              );
            })}
          </ol>
          {hiddenCount > 0 && !fitGrid && (
            <button
              type="button"
              aria-controls={listId}
              aria-expanded={showAll}
              onClick={() => setExpanded(!showAll)}
              className="ml-auto block shrink-0 rounded-[5px] bg-cs2-bg-input px-2 py-1 text-xs text-cs2-accent hover:underline"
            >
              {showAll ? t("queue.stripCollapse") : t("queue.stripExpand", { n: hiddenCount })}
            </button>
          )}
        </div>
      ) : null}
      {editing.controls}
      {selectedBlock && (
        <QueueSegmentSettings
          key={selectedSegment}
          panelId={segmentPanelId}
          item={item}
          label={selectedBlock.label}
          segment={selectedBlock.segment}
          plan={roundPlan.plan}
          events={events}
          saveReplayHold={saveReplayHold}
          disabled={disabled}
        />
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-cs2-text-secondary">
        <span>{editing.summary || (item.separateKills
          ? t(item.keepKillMontage ? "queue.keepKillMontageSummary" : "queue.separateKillsSummary",
            { n: events.length - omitted.size })
          : item.killGrouping != null ? t("queue.manualSummary")
          : t(planSummaryKey(item, globalPacing), { n: victims }))}</span>
        <span>
          {t("queue.planEstimate", {
            seconds: Number.isFinite(estimateSec) ? Math.round(estimateSec) : "—",
          })}
        </span>
      </div>
    </div>
  );
}
