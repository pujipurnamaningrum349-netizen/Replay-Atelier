import { Fragment } from "react";
import { Link2, Scissors } from "lucide-react";
import { useT } from "../../i18n/useT";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { manualKillJoins, queueKillLinks } from "../../utils/queueKillSelection";
import { mergedPacingForItem } from "../../utils/recordingQueueDerive";
import { Segmented } from "../../pages/settings/SettingsControls";

export default function QueueKillGrouping({
  item,
  plan,
  globalPacing,
  disabled,
  selectedSegment = null,
  segmentPanelId,
  onSelectSegment,
  onChange,
}) {
  const t = useT();
  const setGrouping = useRecordingQueue((s) => s.setKillGrouping);
  const links = queueKillLinks(item);
  if (!links.length) return null;
  const rate = plan?.tick_rate || Number(item.clipData.tick_rate) || 64;
  const threshold = mergedPacingForItem(item, globalPacing).max_gap_sec;
  const manual = manualKillJoins(item, links);
  const joined = new Set();
  if (manual) {
    for (const [a, b] of manual) joined.add(a + ":" + b);
  } else if (plan) {
    for (const shot of plan.active_segments) {
      if (shot.perspective !== "killer" || shot.fragment_tick != null) continue;
      shot.anchor_ticks.slice(1).forEach((tick, i) => joined.add(shot.anchor_ticks[i] + ":" + tick));
    }
  } else {
    for (const { a, b } of links) if (b - a <= rate * threshold) joined.add(a + ":" + b);
  }
  const mode = !manual ? "auto" : item.killGrouping === "all" ? "all" : !joined.size ? "split" : "custom";
  const runs = [];
  for (const link of links) {
    if (runs.at(-1)?.at(-1).b !== link.a) runs.push([]);
    runs.at(-1).push(link);
  }
  function save(choice) {
    setGrouping(item.id, choice);
    onChange();
  }
  function toggle(link) {
    const next = new Set(joined);
    const key = link.a + ":" + link.b;
    if (next.has(key)) next.delete(key);
    else next.add(key);
    save([...next]);
  }
  function segmentKeyForTick(tick) {
    if (!plan?.active_segments) return null;
    const shot = plan.active_segments.find(
      (part) => part.perspective === "killer" && part.fragment_tick == null && part.pacing_key && part.anchor_ticks?.includes(tick),
    );
    return shot ? "montage:" + shot.pacing_key : null;
  }
  function node(tick, ordinal, linked) {
    const segKey = segmentKeyForTick(tick);
    const clickable = Boolean(onSelectSegment && segKey);
    const selected = Boolean(clickable && selectedSegment === segKey);
    const label = t("queue.segmentNode", { n: ordinal });
    const cls = "grid h-8 w-8 shrink-0 select-none place-items-center rounded-full border text-xs font-semibold tabular-nums transition-colors focus-visible:ring-2 " +
      (selected
        ? "border-cs2-accent bg-cs2-accent text-cs2-text-on-accent ring-2 ring-cs2-accent/30"
        : linked
          ? "border-cs2-accent bg-cs2-accent-soft text-cs2-accent" + (clickable ? " hover:ring-2 hover:ring-cs2-accent/25" : "")
          : "border-cs2-border bg-cs2-bg-input text-cs2-text-primary" + (clickable ? " hover:border-cs2-accent hover:text-cs2-accent" : ""));
    if (!clickable) {
      return <span className={cls}>{ordinal}</span>;
    }
    return (
      <button
        type="button"
        aria-label={label}
        aria-pressed={selected}
        aria-expanded={selected}
        aria-controls={segmentPanelId}
        title={label}
        disabled={disabled}
        onClick={() => onSelectSegment(segKey)}
        className={cls + " disabled:opacity-50"}
      >
        {ordinal}
      </button>
    );
  }
  return (
    <div className="space-y-2 border-b border-cs2-border-subtle pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-cs2-text-primary">
          {t(item.keepKillMontage ? "queue.montageGrouping" : "queue.grouping")}
          {mode === "custom" && <span className="ml-2 text-cs2-accent">{t("queue.groupCustom")}</span>}
        </span>
        <Segmented ariaLabel={t("queue.grouping")} value={mode} disabled={disabled}
          onChange={(value) => save(value === "auto" ? null : value === "all" ? "all" : [])}
          options={[
            { value: "auto", label: t("queue.groupAuto"), title: t("queue.groupThreshold", { seconds: threshold }) },
            { value: "split", label: t("queue.groupSplit") },
            { value: "all", label: t("queue.groupAll") },
          ]} />
      </div>
      <div role="group" aria-label={t("queue.groupHelp")} className="flex max-h-36 flex-wrap gap-x-4 gap-y-1 overflow-auto p-1">
        {runs.map((run) => (
          <div key={run[0].a} className="flex min-w-max flex-1 items-center">
            {node(run[0].a, run[0].from, joined.has(run[0].a + ":" + run[0].b))}
            {run.map((link, index) => {
              const { a, b, from, to } = link;
              const active = joined.has(a + ":" + b);
              const Icon = active ? Link2 : Scissors;
              const gap = Number(((b - a) / rate).toFixed(1));
              const hint = t(active ? "queue.unlinkPair" : "queue.linkPair", { from, to, gap });
              const next = run[index + 1];
              return (
                <Fragment key={a}>
                  <button type="button" aria-pressed={active} aria-label={hint} title={hint}
                    disabled={disabled} onClick={() => toggle(link)}
                    className={"flex h-9 min-w-12 max-w-28 flex-1 items-center justify-center gap-1 rounded-full transition-colors focus-visible:ring-2 disabled:opacity-60 " +
                      (active
                        ? "bg-cs2-accent-soft text-cs2-accent hover:ring-1 hover:ring-inset hover:ring-cs2-accent/40"
                        : "text-cs2-text-muted hover:bg-cs2-accent-soft hover:text-cs2-accent")}>
                    <span className={"flex-1 border-t " + (active ? "border-solid border-cs2-accent" : "border-dashed")} />
                    <span className="flex shrink-0 flex-col items-center justify-center gap-0.5 leading-none text-[10px] tabular-nums">
                      <span className="inline-flex items-center gap-0.5">
                        <Icon aria-hidden size={active ? 12 : 14} />
                        {active && <span className="font-semibold">{t("queue.groupMerged")}</span>}
                      </span>
                      <span>{gap}s</span>
                    </span>
                    <span className={"flex-1 border-t " + (active ? "border-solid border-cs2-accent" : "border-dashed")} />
                  </button>
                  {node(b, to, active || (next && joined.has(next.a + ":" + next.b)))}
                </Fragment>
              );
            })}
          </div>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-cs2-text-secondary">
        {t("queue.groupHelp")}
      </p>
    </div>
  );
}
