import { DEFAULT_REPLAY_HOLD_SEC } from "../../utils/recordingPacing.js";
import { useState as useHoldState } from "react";
import { groupedReplayOption, usesGroupedReplays } from "../../utils/groupedCompilationReplays";
import { AlertTriangle, ChevronDown, ChevronUp, Info, RotateCcw, Save, Monitor, Square, Trash2, Unlink2, X } from "lucide-react";
import { noticeKey, useMissingInputNotice, useQueueNotices } from "../../stores/queueNotices";
import { SimilarRecordings } from "./SimilarRecordings";
import { EditQueuedCut } from "./RetakeDialog";
import { BACKEND_DEFAULT_PACING, useRecordingQueue } from "../../stores/recordingQueueStore";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { weaponUsedTokens } from "../../i18n/weaponNames.js";
import { AiScoreBadge } from "../ClipCard";
import {
  friendlyClipTitleForQueue,
  isRoundTimelineRoundClip,
  isTimelineSourceClip,
} from "../../utils/montageUtils";
import {
  freezeToDeathQueueRoundBadgeText,
  isFreezeToDeathCompilation,
} from "../../utils/freezeToDeathRoundFilter";
import { estimateItemRecordSeconds } from "../../utils/recordingQueueDerive";
import { queueItemPovCapabilities } from "../../utils/queueItemPov";
import { useRoundCompilationPlan } from "../../recording/useRoundCompilationPlans";
import { MAX_RECORDING_MERGE_GAP_SECONDS } from "../../utils/recordingPacing.js";
import RoundCompilationTiming from "./RoundCompilationTiming";
import QueuePlanStrip from "./QueuePlanStrip";
import {
  Chip,
  NumberInput,
  Segmented,
  SettingsBadge,
  SettingsButton,
  SettingsGroup,
  SettingsNote,
  SettingsRow,
  Switch,
} from "../../pages/settings/SettingsControls.jsx";

const PACE_FIELDS = [
  { key: "pre_first_sec", labelKey: "settings.presetPreLabel", descKey: "settings.presetPreDesc", min: 0, max: 20, step: 0.1 },
  { key: "post_last_sec", labelKey: "settings.presetPostLabel", descKey: "settings.presetPostDesc", min: 0, max: 10, step: 0.1 },
  { key: "max_gap_sec", labelKey: "settings.presetGapLabel", descKey: "settings.presetGapDesc", min: 2, max: MAX_RECORDING_MERGE_GAP_SECONDS, step: 0.5 },
];

const MAX_NAME_CHIPS = 8;

function finite(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Category key and badge tone shared by the queue row and the editor header. */
export function queueItemCategory(clip) {
  if (isTimelineSourceClip(clip)) return { key: "queue.rowCatTimeline", tone: "cyan" };
  switch (clip?.category) {
    case "highlight": return { key: "queue.rowCatHighlight", tone: "emerald" };
    case "fail": return { key: "queue.rowCatFail", tone: "rose" };
    case "meme_death": return { key: "queue.rowCatMemeDeath", tone: "neutral" };
    case "compilation": return { key: "queue.rowCatCompilation", tone: "amber" };
    default: return { key: "queue.rowCatDefault", tone: "neutral" };
  }
}

/** "第 12 回合 · 7:5" style label; merged kill compilations and round compilations list their rounds. */
export function queueItemRoundLabel(item, clip, t) {
  if (isFreezeToDeathCompilation(clip)) return freezeToDeathQueueRoundBadgeText(item, clip, t) || "";
  if (clip?.merged_from_count > 1 && Array.isArray(clip?.source_rounds)) {
    const rounds = [...new Set(clip.source_rounds.map(Number).filter((r) => Number.isFinite(r) && r > 0))].sort((a, b) => a - b);
    if (rounds.length > 1) return t("queue.roundLabel", { n: rounds.join("、") });
    if (rounds.length === 1) return t("queue.roundLabel", { n: rounds[0] });
  }
  if (clip?.round == null) return "";
  const round = t("queue.roundLabel", { n: clip.round });
  return clip.score_own != null && clip.score_opp != null ? `${round} · ${clip.score_own}:${clip.score_opp}` : round;
}

/** True when the item overrides any of the clip pacing values. */
export function queueItemHasPacingOverride(item) {
  const po = item?.pacing_override || {};
  return PACE_FIELDS.some((field) => finite(po[field.key]) !== undefined);
}

function NameChips({ names, tone }) {
  const shown = names.slice(0, MAX_NAME_CHIPS);
  return (
    <span className="flex min-w-0 flex-1 flex-wrap justify-end gap-1.5">
      {shown.map((name, index) => (
        <span
          key={`${name}-${index}`}
          title={name}
          className={`inline-flex h-6 max-w-full items-center truncate rounded-[5px] px-2 text-xs font-medium ${
            tone === "killer" ? "bg-cs2-amber-surface text-cs2-amber-on-surface" : "bg-cs2-cyan-surface text-cs2-cyan-on-surface"
          }`}
        >
          {name}
        </span>
      ))}
      {names.length > shown.length ? <Chip>+{names.length - shown.length}</Chip> : null}
    </span>
  );
}

/**
 * Editor for the selected queue item: preview of the recording order, pacing
 * that can be overridden per clip, and replay (POV) choices.
 *
 * @param {{
 *   selectedItem: import("../../stores/recordingQueueStore").RecordingQueueItem | null,
 *   onPrev?: () => void,
 *   onNext?: () => void,
 *   onRemove?: () => void,
 *   hasPrev?: boolean,
 *   hasNext?: boolean,
 *   disabled?: boolean,
 *   canSelectKills?: boolean,
 * }} props
 */
export default function QueueInspectorPanel({
  selectedItem,
  similar,
  saveReplayHold,
  onPrev,
  onNext,
  onRemove,
  onUnmerge,
  onAbort,
  abortRequested = false,
  activeRecording = false,
  hasPrev = false,
  hasNext = false,
  disabled = false,
  canSelectKills = false,
  canEditSegments = false,
}) {
  const t = useT();
  const locale = useLocaleStore((s) => s.locale);
  const globalPacing = useRecordingQueue((s) => s.globalPacing);
  const updateItemPacing = useRecordingQueue((s) => s.updateItemPacing);
  const clearItemPacingKeys = useRecordingQueue((s) => s.clearItemPacingKeys);
  const reorderCrossDemoChild = useRecordingQueue((s) => s.reorderCrossDemoChild);
  const removeCrossDemoChild = useRecordingQueue((s) => s.removeCrossDemoChild);
  const [holdStatus,setHoldStatus] = useHoldState(null);
  const [savedDefaults, setSavedDefaults] = useHoldState({});
  const clearSavedDefault = (key) => {
    setSavedDefaults((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };
  const roundPlan = useRoundCompilationPlan(selectedItem);
  const inputMissing = useMissingInputNotice(selectedItem);
  const dismiss = useQueueNotices((s) => s.dismiss);
  const setHideInputNotice = useQueueNotices((s) => s.setHidden);

  if (!selectedItem) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center px-6 text-center">
        <Monitor className="mb-2 h-8 w-8 text-cs2-text-muted" aria-hidden />
        <p className="text-[13px] font-semibold text-cs2-text-secondary">{t("queue.inspectorSelectPrompt")}</p>
        <p className="mt-1 text-xs text-cs2-text-muted">{t("queue.inspectorSelectHint")}</p>
      </div>
    );
  }

  const item = selectedItem;
  const clip = item.clipData || {};
  const po = item.pacing_override && typeof item.pacing_override === "object" ? item.pacing_override : {};
  const gp = globalPacing || {};
  const category = queueItemCategory(clip);
  const playerName = String(item.targetPlayer || clip.player_name || "").trim();
  const mapName = String(clip.map_name || clip.map || "").trim();
  const weapon = weaponUsedTokens(clip.weapon_used, locale)[0];
  const meta = [playerName, mapName, queueItemRoundLabel(item, clip, t), weapon].filter(Boolean).join(" · ");
  const hideAi = isTimelineSourceClip(clip) || clip.category === "compilation";
  const estSec = roundPlan?.plan?.estimated_duration_sec ?? estimateItemRecordSeconds(item, gp, roundPlan);
  const roundCompilation = isFreezeToDeathCompilation(clip);
  const wholeRound = isRoundTimelineRoundClip(clip);
  const pov = queueItemPovCapabilities(clip);
  const commit = (partial) => updateItemPacing(item.id, partial);

  const victimOn = pov.canVictimPov && Boolean(po.victim_pov);
  const killerOn = pov.canKillerPov && Boolean(po.killer_pov);
  const vicPre = finite(po.victim_pov_pre_sec) ?? finite(gp.victim_pov_pre_sec) ?? DEFAULT_REPLAY_HOLD_SEC;
  const vicPost = finite(po.victim_pov_post_sec) ?? finite(gp.victim_pov_post_sec) ?? DEFAULT_REPLAY_HOLD_SEC;
  const killPre = finite(po.killer_pov_pre_sec) ?? finite(gp.killer_pov_pre_sec) ?? vicPre;
  const killPost = finite(po.killer_pov_post_sec) ?? finite(gp.killer_pov_post_sec) ?? vicPost;
  const killerDesc = pov.canKillerPov
    ? pov.isDeathCompilation
      ? t("queue.killerPovRowDescDeaths")
      : t("queue.killerPovRowDesc", { name: pov.killers[0] })
    : pov.noKillerSource
      ? t("queue.noKillerPovReason")
      : t("queue.killerPovRowUnavailable");

  const groupOption = groupedReplayOption(clip);
  const groupedReplay = usesGroupedReplays(item);
  const groupDescription = pov.isDeathCompilation ? "queue.povTimingDeathGroupDesc" : "queue.povTimingGroupDesc";
  const setReplayTiming = (value) => {
    const timing = { pov_interleaved: value === true };
    if (groupOption) timing[groupOption] = value === "group";
    commit(timing);
  };
  const timingRow = (deaths) => (
    <SettingsRow indent label={t("queue.povTimingLabel")} description={t(groupedReplay ? groupDescription : po.pov_interleaved ? "queue.povTimingEachDesc" : "queue.povTimingBatchDesc")}>
      <Segmented
        ariaLabel={t("queue.povTimingLabel")}
        value={groupedReplay ? "group" : Boolean(po.pov_interleaved)}
        disabled={disabled}
        onChange={setReplayTiming}
        options={[
          { value: true, label: t(deaths ? "queue.povTimingEachDeath" : "queue.povTimingEachKill") },
          ...(groupOption ? [{ value: "group", label: t(deaths ? "queue.povTimingDeathGroup" : "queue.povTimingGroup") }] : []),
          { value: false, label: t(deaths ? "queue.povTimingAfterDeaths" : "queue.povTimingAfterKills") },
        ]}
      />
    </SettingsRow>
  );

  const pacingActions = (patch, edited, statusKey, description) => {
    const isSaved = Boolean(savedDefaults[statusKey]);
    const isDefault = !edited || isSaved;
    const saveLabel = isSaved
      ? (locale === "en" ? "Saved as default" : "已设为默认")
      : (locale === "en" ? "Set as default" : "设为默认");
    const resetLabel = t("queue.paceReset");
    const inherited = t("queue.paceInherited");
    const keys = Object.keys(patch);
    const save = async () => {
      setHoldStatus({ pending: true });
      try {
        await saveReplayHold(patch);
        const saved = useRecordingQueue.getState().queue.find(q => q.id === item.id);
        if (saved?.pacing_override === po) clearItemPacingKeys(item.id, keys);
        setSavedDefaults((prev) => ({ ...prev, [statusKey]: true }));
        setHoldStatus(null);
      } catch {
        setHoldStatus({ error: statusKey });
      }
    };
    const button = "grid size-7 place-items-center rounded-md text-cs2-text-secondary hover:bg-cs2-accent-soft hover:text-cs2-accent disabled:opacity-50";
    const savedButton = "grid size-7 place-items-center rounded-md text-cs2-text-success hover:bg-cs2-accent-soft hover:text-cs2-accent disabled:opacity-50";
    return (
      <div className="relative flex w-[60px] shrink-0 items-center justify-end gap-1">
        {saveReplayHold && (
          <button type="button" className={isDefault ? savedButton : button} title={isDefault && !isSaved ? inherited : saveLabel} aria-label={saveLabel}
            disabled={disabled || holdStatus?.pending} onClick={save}>
            <Save size={15} aria-hidden />
          </button>
        )}
        <button type="button" className={button} title={[resetLabel, edited ? description : inherited].filter(Boolean).join(" · ")}
          aria-label={resetLabel} disabled={disabled || holdStatus?.pending}
          onClick={() => { setHoldStatus(null); clearSavedDefault(statusKey); clearItemPacingKeys(item.id, keys); }}>
          <RotateCcw size={15} aria-hidden />
          {edited && description && <span className="sr-only">{description}</span>}
          {!edited && !isSaved && <span className="sr-only">{inherited}</span>}
        </button>
        {holdStatus?.error === statusKey && (
          <span role="alert" className="absolute right-0 top-full whitespace-nowrap text-xs text-cs2-fail">{locale === "en" ? "Save failed" : "保存失败"}</span>
        )}
      </div>
    );
  };

  const holdRow = (preKey, postKey, pre, post, preLabelKey, postLabelKey) => {
    const edited = po[preKey] != null || po[postKey] != null;
    const statusKey = item.id + preKey;
    return (
      <SettingsRow indent label={t("settings.presetHoldLabel")} description={t("queue.povHoldDesc")}>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
          <div className="flex shrink-0 items-center justify-end gap-2 @min-[560px]/setting:w-[196px]">
            <NumberInput
              key={`${item.id}:${preKey}`}
              ariaLabel={t(preLabelKey)}
              min={0}
              max={5}
              step={0.1}
              unit={t("settings.unitSeconds")}
              value={pre}
              defaultValue={finite(gp[preKey]) ?? (preKey === "killer_pov_pre_sec" ? vicPre : DEFAULT_REPLAY_HOLD_SEC)}
              disabled={disabled}
              inputClassName="w-11 text-right"
              onChange={(n) => { if (typeof n === "number") { clearSavedDefault(statusKey); commit({ [preKey]: clamp(n, 0, 5) }); } }}
            />
            <NumberInput
              key={`${item.id}:${postKey}`}
              ariaLabel={t(postLabelKey)}
              min={0}
              max={5}
              step={0.1}
              unit={t("settings.unitSeconds")}
              value={post}
              defaultValue={finite(gp[postKey]) ?? (postKey === "killer_pov_post_sec" ? vicPost : DEFAULT_REPLAY_HOLD_SEC)}
              disabled={disabled}
              inputClassName="w-11 text-right"
              onChange={(n) => { if (typeof n === "number") { clearSavedDefault(statusKey); commit({ [postKey]: clamp(n, 0, 5) }); } }}
            />
          </div>
          {pacingActions({ [preKey]: pre, [postKey]: post }, edited, statusKey)}
        </div>
      </SettingsRow>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="queue-task-editor">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-cs2-border-subtle px-5 py-4">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-[17px] font-bold text-cs2-text-primary">
            <SettingsBadge tone={category.tone}>{t(category.key)}</SettingsBadge>
            <span className="min-w-0 break-words">{friendlyClipTitleForQueue(clip, t)}</span>
          </h2>
          {meta ? <p className="mt-1 text-xs text-cs2-text-muted">{meta}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {hideAi ? null : <AiScoreBadge score={clip.ai_score} />}
          {item.mergedFromCount > 1 && onUnmerge ? (
            <SettingsButton
              icon={Unlink2}
              disabled={disabled}
              title={`将此融合条目拆回 ${item.mergedFromCount} 条独立视频任务`}
              onClick={onUnmerge}
              className={item.crossDemoMerge
                ? "!border-cs2-violet-border !bg-cs2-violet-surface/70 !text-cs2-violet-on-surface"
                : "!border-cs2-accent/50 !bg-cs2-accent-soft !text-cs2-accent"}
            >
              {`拆回 ${item.mergedFromCount} 个独立视频`}
            </SettingsButton>
          ) : null}
          <SettingsButton iconOnly icon={ChevronUp} aria-label={t("queue.editorPrev")} title={t("queue.editorPrev")} disabled={!hasPrev} onClick={onPrev} />
          <SettingsButton iconOnly icon={ChevronDown} aria-label={t("queue.editorNext")} title={t("queue.editorNext")} disabled={!hasNext} onClick={onNext} />
          {activeRecording ? (
            <SettingsButton
              variant="danger"
              icon={Square}
              disabled={abortRequested || !onAbort}
              onClick={() => void onAbort?.()}
            >
              {abortRequested ? (locale === "en" ? "Stopping…" : "正在中断…") : (locale === "en" ? "Interrupt" : "中断录制")}
            </SettingsButton>
          ) : (
            <SettingsButton variant="danger" icon={Trash2} disabled={disabled} onClick={onRemove}>
              {t("queue.editorRemove")}
            </SettingsButton>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-5" style={{ scrollbarGutter: "stable" }}>
        {activeRecording ? (
          <div className="mb-4">
            <SettingsNote tone="info" icon={Info}>
              {locale === "en"
                ? "This clip is currently recording. Settings below are read-only; you can interrupt the active batch at any time."
                : "该任务正在录制中，以下参数仅供查看。如需修改或取消，可点击右上角「中断录制」。"}
            </SettingsNote>
          </div>
        ) : null}
        {!activeRecording && <SimilarRecordings key={item.id} matches={similar} en={locale==="en"}/>}
        {clip.free_range && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cs2-border-subtle px-3 py-2 text-xs">
          <span>{clip.start_tick} – {clip.end_tick} Tick · {item.targetPlayer}</span>
          <EditQueuedCut key={item.id} item={item} disabled={disabled}/>
        </div>}
        {item.crossDemoMerge && Array.isArray(item.mergedFromItems) ? (
          <div className="space-y-4">
            <SettingsNote tone="info" icon={Info}>
              {locale === "en"
                ? `Cross-demo stitch (${item.mergedFromItems.length} clips). Each clip is recorded in order, then stitched into 1 MP4 (original clips are also kept).`
                : `跨局拼接（共 ${item.mergedFromItems.length} 段）：录制时将按下方顺序依次录制各 Demo 片段，完成后自动无缝拼接为 1 个 MP4（同时保留原始分段）。想分开录请点右上角「拆回 ${item.mergedFromItems.length} 个独立视频」。`}
            </SettingsNote>
            <SettingsGroup
              title={locale === "en" ? "Stitch order" : "跨局拼接顺序"}
              description={locale === "en" ? "Adjust order or remove a segment." : "可上下调整播放顺序，或单独移出某一段（只剩 1 段会自动还原）。"}
              padded={false}
              bodyClassName="divide-y divide-cs2-border-subtle overflow-hidden rounded-[10px] border border-cs2-border-subtle bg-cs2-bg-card"
            >
              {item.mergedFromItems.map((child, idx) => {
                const cClip = child.clipData || {};
                const cMap = String(cClip.map_name || cClip.map || "").trim();
                const cPlayer = String(child.targetPlayer || cClip.player_name || "").trim();
                const cRound = queueItemRoundLabel(child, cClip, t);
                const cEst = estimateItemRecordSeconds(child, gp, null);
                return (
                  <div key={child.id} className="flex items-center gap-3 px-3.5 py-2.5 text-xs">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-cs2-violet-surface font-mono text-[11px] font-bold text-cs2-violet-on-surface">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-cs2-text-primary">{friendlyClipTitleForQueue(cClip, t)}</p>
                      <p className="mt-0.5 truncate text-[11px] text-cs2-text-muted">
                        {[cPlayer, cMap, cRound, child.demoFilename].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-cs2-text-secondary">
                      {Number.isFinite(cEst) ? t("queue.approxSeconds", { seconds: Math.round(cEst) }) : "—"}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <SettingsButton
                        iconOnly
                        icon={ChevronUp}
                        aria-label={locale === "en" ? "Move up" : "上移"}
                        disabled={disabled || idx === 0}
                        onClick={() => reorderCrossDemoChild(item.id, idx, idx - 1)}
                      />
                      <SettingsButton
                        iconOnly
                        icon={ChevronDown}
                        aria-label={locale === "en" ? "Move down" : "下移"}
                        disabled={disabled || idx === item.mergedFromItems.length - 1}
                        onClick={() => reorderCrossDemoChild(item.id, idx, idx + 1)}
                      />
                      <SettingsButton
                        iconOnly
                        icon={X}
                        aria-label={locale === "en" ? "Remove segment" : "移出此段"}
                        disabled={disabled}
                        onClick={() => removeCrossDemoChild(item.id, child.id)}
                      />
                    </div>
                  </div>
                );
              })}
            </SettingsGroup>
          </div>
        ) : (
        <>
        {item.mergedFromCount > 1 ? (
          <div className="mb-5 overflow-hidden rounded-[10px] border border-cs2-accent/35">
            <SettingsNote tone="amber" icon={Info}>
              {locale === "en"
                ? `Merged from ${item.mergedFromCount} same-demo clips. "Save mode" below controls which MP4s are exported; click "Split into ${item.mergedFromCount} videos" above to restore separate queue entries.`
                : `已由 ${item.mergedFromCount} 条同局视频融合：下方「保存方式」只控制录制时额外导出哪些 MP4；如果想拆回多条独立队列任务，请点右上角「拆回 ${item.mergedFromCount} 个独立视频」。`}
            </SettingsNote>
          </div>
        ) : null}
        {inputMissing ? (
          <div className="mb-7 overflow-hidden rounded-[10px] border border-cs2-border-subtle" data-testid="queue-input-hud-warning-detail">
            <SettingsNote tone="amber" icon={AlertTriangle}>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="min-w-0 flex-[1_1_15rem]">
                  <p className="font-semibold">{t("queue.inputHudMissingTitle")}</p>
                  <p>{t("queue.inputHudMissingBody")} · {t("queue.inputHudMissingHint")}</p>
                </div>
                <div className="ml-auto -mr-1 flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => setHideInputNotice(true)}
                    title={t("queue.neverRemindHint")}
                    className="h-7 whitespace-nowrap rounded-md px-2 text-xs font-medium hover:bg-current/10 hover:underline focus-visible:ring-2">
                    {t("queue.neverRemind")}
                  </button>
                  <span aria-hidden className="h-3.5 w-px bg-current opacity-25" />
                  <button type="button" onClick={() => dismiss(noticeKey(item))}
                    aria-label={t("queue.dismissInput")} title={t("queue.dismissInput")}
                    className="grid h-7 w-7 place-items-center rounded-md hover:bg-current/10 focus-visible:ring-2">
                    <X size={15} aria-hidden />
                  </button>
                </div>
              </div>
            </SettingsNote>
          </div>
        ) : null}

        <SettingsGroup title={t("queue.editorPreviewTitle")} description={t("queue.editorPreviewDesc")} padded={false} bodyClassName="overflow-hidden rounded-[10px] border border-cs2-border-subtle bg-cs2-bg-card">
          <QueuePlanStrip key={item.id} item={item} globalPacing={gp} roundPlan={roundPlan} estimateSec={estSec} saveReplayHold={saveReplayHold} canSelectKills={canSelectKills} canEditSegments={canEditSegments} disabled={disabled} />
        </SettingsGroup>

        {roundCompilation ? (
          <SettingsGroup title={t("queue.editorRoundPacingTitle")} description={t("queue.editorRoundPacingDesc")} padded>
            <RoundCompilationTiming item={item} updateItemPacing={updateItemPacing} />
          </SettingsGroup>
        ) : wholeRound ? null : (
          <SettingsGroup title={t("queue.editorPacingTitle")} description={t("queue.editorPacingDesc")}>
            {PACE_FIELDS.filter((field) => field.key !== "max_gap_sec" || (!pov.posthumous && item.killGrouping == null)).map((baseField) => {
              const field = pov.posthumous && baseField.key === "post_last_sec" ? { ...baseField, max: 1.5 } : baseField;
              const own = finite(po[field.key]);
              const fallback = Math.min(finite(gp[field.key]) ?? BACKEND_DEFAULT_PACING[field.key], field.max);
              const currentValue = Math.min(own ?? fallback, field.max);
              const edited = own !== undefined;
              const statusKey = item.id + field.key;
              return (
                <SettingsRow key={field.key} label={t(field.labelKey)} description={t(field.descKey)}>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
                    <div className="flex shrink-0 items-center justify-end gap-2 @min-[560px]/setting:w-[196px]">
                      <NumberInput
                        key={`${item.id}:${field.key}`}
                        clampOnBlur
                        ariaLabel={t(field.labelKey)}
                        min={field.min}
                        max={field.max}
                        step={field.step}
                        unit={t("settings.unitSeconds")}
                        value={currentValue}
                        defaultValue={fallback}
                        disabled={disabled}
                        onChange={(n) => {
                          if (typeof n === "number" && Number.isFinite(n)) {
                            clearSavedDefault(statusKey);
                            commit({ [field.key]: clamp(n, field.min, field.max) });
                          }
                        }}
                      />
                    </div>
                    {pacingActions({ [field.key]: currentValue }, edited, statusKey, t("queue.paceEdited", { value: fallback }))}
                  </div>
                </SettingsRow>
              );
            })}
          </SettingsGroup>
        )}

        {!clip.free_range && <SettingsGroup title={t(pov.posthumous ? "queue.posthumousPerspective" : "queue.editorPovTitle")} description={pov.posthumous ? undefined : t("queue.editorPovDesc")} testId="queue-editor-pov">
          {pov.locked ? (
            <SettingsNote icon={Info}>
              {t(pov.posthumous ? "queue.posthumousLocked" : wholeRound ? "queue.povLockedWholeRound" : "queue.povLockedRounds")}
              {pov.posthumous ? <NameChips names={pov.victims} tone="victim" /> : null}
            </SettingsNote>
          ) : (
            <>
              <SettingsRow
                label={t("queue.victimPovRow")}
                description={pov.canVictimPov ? t("queue.victimPovRowDesc") : t("queue.victimPovRowUnavailable")}
                disabled={!pov.canVictimPov}
              >
                <Switch
                  ariaLabel={t("queue.victimPovRow")}
                  checked={victimOn}
                  disabled={disabled || !pov.canVictimPov}
                  onChange={(on) => commit({ victim_pov: on })}
                />
              </SettingsRow>
              {victimOn ? (
                <>
                  <div className="flex min-h-[52px] items-center justify-between gap-6 py-3 pl-10 pr-4">
                    <span className="shrink-0 whitespace-nowrap text-[13px] font-medium text-cs2-text-primary">{t("queue.povVictimsLabel")}</span>
                    <NameChips names={[...new Set(roundPlan?.plan?.active_segments
                      ?.filter(s=>s.perspective==="victim" && !s.posthumous_kill)
                      .map(s=>s.target_player_name) ?? pov.victims)]} tone="victim" />
                  </div>
                  {timingRow(false)}
                  {holdRow("victim_pov_pre_sec", "victim_pov_post_sec", vicPre, vicPost, "queue.victimHoldBefore", "queue.victimHoldAfter")}
                  <SettingsRow
                    indent
                    label={locale === "en" ? "Victim X-ray dual pass" : "受害者 X 光双录"}
                    description={locale === "en"
                      ? "Record victim POV both without X-ray and with X-ray."
                      : "将受害者视角分别按无 X 光与有 X 光录制两遍。"}
                  >
                    <Switch
                      ariaLabel={locale === "en" ? "Victim X-ray dual pass" : "受害者 X 光双录"}
                      checked={po.victim_xray_split_mode === "off_then_on" || po.victim_xray_split_mode === "on_then_off"}
                      disabled={disabled}
                      onChange={(on) => commit({ victim_xray_split_mode: on ? "off_then_on" : "none" })}
                    />
                  </SettingsRow>
                  {po.victim_xray_split_mode === "off_then_on" || po.victim_xray_split_mode === "on_then_off" ? (
                    <SettingsRow
                      indent
                      label={locale === "en" ? "Victim X-ray order" : "受害者双录顺序"}
                      description={locale === "en"
                        ? "Choose whether the clean view or X-ray comes first for victim POV."
                        : "选择受害者视角先正常画面还是先 X 光透视画面。"}
                    >
                      <Segmented
                        ariaLabel={locale === "en" ? "Victim X-ray order" : "受害者双录顺序"}
                        value={po.victim_xray_split_mode}
                        disabled={disabled}
                        onChange={(mode) => commit({ victim_xray_split_mode: mode })}
                        options={[
                          { value: "off_then_on", label: locale === "en" ? "No X-ray → X-ray" : "先无 X 光后有 X 光" },
                          { value: "on_then_off", label: locale === "en" ? "X-ray → No X-ray" : "先有 X 光后无 X 光" },
                        ]}
                      />
                    </SettingsRow>
                  ) : null}
                </>
              ) : null}

              <SettingsRow label={t("queue.killerPovRow")} description={killerDesc} disabled={!pov.canKillerPov}>
                <Switch
                  ariaLabel={t("queue.killerPovRow")}
                  checked={killerOn}
                  disabled={disabled || !pov.canKillerPov}
                  onChange={(on) => commit({ killer_pov: on })}
                />
              </SettingsRow>
              {killerOn ? (
                <>
                  <div className="flex min-h-[52px] items-center justify-between gap-6 py-3 pl-10 pr-4">
                    <span className="shrink-0 whitespace-nowrap text-[13px] font-medium text-cs2-text-primary">{t("queue.povKillersLabel")}</span>
                    <NameChips names={pov.killers} tone="killer" />
                  </div>
                  {pov.isDeathCompilation ? timingRow(true) : null}
                  {holdRow("killer_pov_pre_sec", "killer_pov_post_sec", killPre, killPost, "queue.killerHoldBefore", "queue.killerHoldAfter")}
                </>
              ) : null}

              <SettingsRow
                label={locale === "en" ? "Dual X-ray pass" : "X 光双录对比"}
                description={locale === "en"
                  ? "Record each kill separately without X-ray and with X-ray, then combine into one video."
                  : "将击杀分别按无 X 光与有 X 光录制两遍，自动合并到一个成片里。"}
              >
                <Switch
                  ariaLabel={locale === "en" ? "Dual X-ray pass" : "X 光双录对比"}
                  checked={po.xray_split_mode === "off_then_on" || po.xray_split_mode === "on_then_off"}
                  disabled={disabled}
                  onChange={(on) => commit({ xray_split_mode: on ? "off_then_on" : "none" })}
                />
              </SettingsRow>
              {po.xray_split_mode === "off_then_on" || po.xray_split_mode === "on_then_off" ? (
                <SettingsRow
                  indent
                  label={locale === "en" ? "Pass order" : "录制顺序"}
                  description={locale === "en"
                    ? "Choose whether the clean view or the X-ray view comes first in the combined video."
                    : "选择先出现正常画面还是先出现 X 光透视画面。"}
                >
                  <Segmented
                    ariaLabel={locale === "en" ? "Dual X-ray order" : "X 光双录顺序"}
                    value={po.xray_split_mode}
                    disabled={disabled}
                    onChange={(mode) => commit({ xray_split_mode: mode })}
                    options={[
                      { value: "off_then_on", label: locale === "en" ? "No X-ray → X-ray" : "先无 X 光后有 X 光" },
                      { value: "on_then_off", label: locale === "en" ? "X-ray → No X-ray" : "先有 X 光后无 X 光" },
                    ]}
                  />
                </SettingsRow>
              ) : null}
            </>
          )}
        </SettingsGroup>}
        </>
        )}
      </div>
    </div>
  );
}
