import { Fragment, useState } from "react";
import { Link2, Scissors } from "lucide-react";
import { useT } from "../../i18n/useT";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { manualKillJoins, queueKillLinks } from "../../utils/queueKillSelection";
import { mergedPacingForItem } from "../../utils/recordingQueueDerive";
import { Segmented } from "../../pages/settings/SettingsControls";

export default function QueueKillGrouping({ item, plan, globalPacing, disabled, onChange }) {
  const t = useT();
  const setGrouping = useRecordingQueue((s) => s.setKillGrouping);
  const [start, setStart] = useState(null);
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
    setStart(null);
    setGrouping(item.id, choice);
    onChange();
  }
  function toggle(range) {
    const next = new Set(joined);
    const cut = range.every(({ a, b }) => next.has(a + ":" + b));
    for (const { a, b } of range) {
      if (cut) next.delete(a + ":" + b);
      else next.add(a + ":" + b);
    }
    save([...next]);
  }
  function endpoint(run, index, tick, ordinal, linked) {
    const selected = start?.tick === tick;
    const otherRun = start != null && start.run !== run[0].a;
    return (
      <button type="button" aria-label={t("queue.endpoint", { n: ordinal })} aria-pressed={selected}
        disabled={disabled || otherRun}
        onClick={() => {
          if (selected) return setStart(null);
          if (!start) return setStart({ run: run[0].a, index, tick, ordinal });
          toggle(run.slice(Math.min(index, start.index), Math.max(index, start.index)));
        }}
        className={"grid h-8 w-8 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums transition-colors focus-visible:ring-2 disabled:opacity-40 " +
          (selected ? "border-cs2-accent bg-cs2-accent text-cs2-text-on-accent ring-2 ring-cs2-accent/30"
            : linked ? "border-cs2-accent bg-cs2-accent-soft text-cs2-accent"
            : "border-cs2-border bg-cs2-bg-input text-cs2-text-primary hover:border-cs2-accent hover:text-cs2-accent")}>
        {ordinal}
      </button>
    );
  }
  return (
    <div className="space-y-2 border-b border-cs2-border-subtle pb-3" onKeyDown={(e) => {
      if (e.key === "Escape") setStart(null);
    }}>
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
            {endpoint(run, 0, run[0].a, run[0].from, joined.has(run[0].a + ":" + run[0].b))}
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
                    disabled={disabled} onClick={() => toggle([link])}
                    className={"flex h-9 min-w-10 max-w-24 flex-1 items-center justify-center gap-1 rounded-full transition-colors focus-visible:ring-2 disabled:opacity-60 " +
                      (active ? "text-cs2-accent hover:bg-cs2-accent-soft" : "text-cs2-text-muted hover:bg-cs2-accent-soft hover:text-cs2-accent")}>
                    <span className={"flex-1 border-t " + (active ? "border-solid" : "border-dashed")} />
                    <span className="flex flex-col items-center gap-0.5 text-[10px] tabular-nums">
                      <Icon aria-hidden size={14} />{gap}s
                    </span>
                    <span className={"flex-1 border-t " + (active ? "border-solid" : "border-dashed")} />
                  </button>
                  {endpoint(run, index + 1, b, to, active || (next && joined.has(next.a + ":" + next.b)))}
                </Fragment>
              );
            })}
          </div>
        ))}
      </div>
      <p aria-live="polite" className="text-[11px] leading-relaxed text-cs2-text-secondary">
        {start ? t("queue.pickEnd", { n: start.ordinal }) : t("queue.groupHelp")}
      </p>
    </div>
  );
}
