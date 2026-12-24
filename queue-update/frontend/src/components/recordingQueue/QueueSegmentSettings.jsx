import { useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { useLocaleStore } from "../../i18n/localeStore";
import { omittedQueueKillTicks } from "../../utils/queueKillSelection.js";
import { useT } from "../../i18n/useT.js";
import { NumberInput, Segmented } from "../../pages/settings/SettingsControls";
import { useRecordingQueue } from "../../stores/recordingQueueStore";

function killLabel(event, t) {
  const { ordinals } = event;
  return t("queue.stripKill", { n: ordinals.length === 1 ? ordinals[0] : ordinals.join("–") });
}

export default function QueueSegmentSettings({ panelId, item, label, segment, plan, events, saveReplayHold, disabled }) {
  const t = useT();
  const en = useLocaleStore((state) => state.effectiveLocale) === "en";
  const update = useRecordingQueue((state) => state.updateQueueEdit);
  const [holdStatus, setHoldStatus] = useState(null);
  const [savedDefaults, setSavedDefaults] = useState({});
  const clearSavedDefault = (statusKey) => {
    setSavedDefaults((prev) => {
      if (!prev[statusKey]) return prev;
      const next = { ...prev };
      delete next[statusKey];
      return next;
    });
  };
  const key = segment.pacing_key;
  const isFragment = segment.fragment_tick != null;
  const pacingField = isFragment ? "fragmentPacing" : "segmentPacing";
  const padding = item[pacingField]?.[key];
  const anchors = new Set(segment.anchor_ticks);
  const activeTicks = new Set(plan.active_segments
    .filter((part) => part.perspective === "killer" && part.pacing_key && part.fragment_tick == null)
    .flatMap((part) => part.anchor_ticks));
  const omitted = new Set(item.keepKillMontage && !isFragment ? [] : omittedQueueKillTicks(item));
  const selectedEvents = events.filter((event) => !omitted.has(event.tick));
  const segmentEvents = events.filter((event) => anchors.has(event.tick));
  const transitions = !isFragment && segment.perspective === "killer"
    ? selectedEvents.slice(0, -1).flatMap((event, i) => {
      const next = selectedEvents[i + 1];
      if (item.killGrouping != null && anchors.has(next.tick)) return [];
      return anchors.has(event.tick) && activeTicks.has(next.tick) ? [[event, next]] : [];
    })
    : [];
  const fields = [
    { key: "pre_sec", globalKey: "pre_first_sec", label: t("queue.segmentPre"), ticks: Math.min(...anchors) - segment.start_tick },
    { key: "post_sec", globalKey: "post_last_sec", label: t("queue.segmentPost"), ticks: segment.end_tick - Math.max(...anchors) },
  ];
  const styles = [
    { value: "none", label: t("queue.transitionNone") },
    { value: "fade_black", label: t("queue.transitionBlack") },
    { value: "fade_white", label: t("queue.transitionWhite") },
  ];
  const unit = t("queue.segmentSeconds");
  const iconBtn = "grid size-7 place-items-center rounded-md text-cs2-text-secondary hover:bg-cs2-accent-soft hover:text-cs2-accent disabled:opacity-50";
  const savedBtn = "grid size-7 place-items-center rounded-md text-cs2-text-success hover:bg-cs2-accent-soft hover:text-cs2-accent disabled:opacity-50";
  return (
    <section id={panelId} aria-label={label} className="space-y-3 rounded-lg border border-cs2-border-subtle bg-cs2-bg-card p-3">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-xs">
        <strong className="text-cs2-accent">{label}</strong>
        {segmentEvents.length > 0 && (
          <>
            <span className="text-cs2-text-secondary">{t("queue.segmentKills")}</span>
            <ul className="flex flex-wrap gap-x-2 gap-y-1 text-cs2-text-primary">
              {segmentEvents.map((event) => (
                <li key={event.tick}>{[killLabel(event, t), ...event.names].join(" · ")}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {fields.map((field) => {
          const available = Math.max(0, Number((field.ticks / plan.tick_rate).toFixed(2)));
          const currentValue = padding?.[field.key] ?? available;
          const edited = padding?.[field.key] != null;
          const statusKey = `${item.id}:${pacingField}:${key}:${field.key}`;
          const isSaved = Boolean(savedDefaults[statusKey]);
          const isDefault = !edited || isSaved;
          const saveLabel = isSaved
            ? (en ? "Saved as default" : "已设为默认")
            : (en ? "Set as default" : "设为默认");
          const resetLabel = t("queue.segmentReset");
          const clearField = () => {
            const latest = useRecordingQueue.getState().queue.find((q) => q.id === item.id)?.[pacingField]?.[key];
            if (!latest) return;
            const next = { ...latest };
            delete next[field.key];
            update(item.id, pacingField, key, Object.keys(next).length ? next : null);
          };
          const save = async () => {
            setHoldStatus({ pending: true });
            try {
              await saveReplayHold({ [field.globalKey]: currentValue });
              clearField();
              setSavedDefaults((prev) => ({ ...prev, [statusKey]: true }));
              setHoldStatus(null);
            } catch {
              setHoldStatus({ error: statusKey });
            }
          };
          return (
            <div key={field.key} className="relative flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-cs2-text-secondary">
                {field.label}
                <NumberInput value={currentValue} ariaLabel={field.label} unit={unit}
                  min={0} max={10} step={0.1} clampOnBlur disabled={disabled}
                  onChange={(value) => {
                    clearSavedDefault(statusKey);
                    update(item.id, pacingField, key, { ...padding, [field.key]: value });
                  }}
                />
              </label>
              <div className="flex shrink-0 items-center gap-1">
                {saveReplayHold && (
                  <button type="button" className={isDefault ? savedBtn : iconBtn}
                    title={isDefault && !isSaved ? t("queue.paceInherited") : saveLabel}
                    aria-label={`${field.label} · ${saveLabel}`}
                    disabled={disabled || holdStatus?.pending}
                    onClick={save}>
                    <Save size={15} aria-hidden />
                  </button>
                )}
                <button type="button" className={iconBtn}
                  title={resetLabel}
                  aria-label={`${field.label} · ${resetLabel}`}
                  disabled={disabled || holdStatus?.pending}
                  onClick={() => {
                    setHoldStatus(null);
                    clearSavedDefault(statusKey);
                    clearField();
                  }}>
                  <RotateCcw size={15} aria-hidden />
                </button>
              </div>
              {holdStatus?.error === statusKey && (
                <span role="alert" className="text-xs text-cs2-fail">{en ? "Save failed" : "保存失败"}</span>
              )}
            </div>
          );
        })}
      </div>
      {transitions.length > 0 && (
        <div className="space-y-2 border-t border-cs2-border-subtle pt-3">
          <h4 className="text-xs font-semibold text-cs2-text-primary">{t("queue.killTransitions")}</h4>
          {transitions.map(([after, before]) => {
            const transitionKey = [after.tick, before.tick].join(":");
            const transition = item.killTransitions?.[transitionKey];
            const title = [killLabel(after, t), killLabel(before, t)].join(" → ");
            const change = (style, duration = transition?.duration_sec ?? 0.4) => {
              update(item.id, "killTransitions", transitionKey, style === "none" ? null : {
                style, duration_sec: duration, after_tick: after.tick, before_tick: before.tick,
              });
            };
            return (
              <div key={transitionKey} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="min-w-24 text-cs2-text-secondary">{title}</span>
                <Segmented options={styles} value={transition?.style ?? "none"} onChange={change}
                  ariaLabel={title} disabled={disabled} />
                {transition && <NumberInput value={transition.duration_sec} min={0.1} max={2} step={0.1}
                  ariaLabel={[title, t("queue.transitionDuration")].join(" ")} unit={unit} clampOnBlur disabled={disabled}
                  onChange={(value) => change(transition.style, value)} />}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
