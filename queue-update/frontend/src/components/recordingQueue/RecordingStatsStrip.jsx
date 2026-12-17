import { Link } from "react-router-dom";
import { useT } from "../../i18n/useT.js";

/**
 * @param {{
 *   pendingCount: number,
 *   totalEstimateSec: number,
 *   povSegmentCount: number,
 *   demoCount: number,
 *   queueStatusLabel: "待开始" | "录制中" | "已完成",
 *   readyStatusLabel?: string,
 *   showObs?: boolean,
 *   obsConfigured: boolean,
 *   obsEndpointLabel: string,
 *   obsConfigHasIssues: boolean | null,
 * }} props
 */
export default function RecordingStatsStrip({
  pendingCount,
  totalEstimateSec,
  povSegmentCount,
  demoCount,
  queueStatusLabel,
  readyStatusLabel = "",
  showObs = true,
  obsConfigured,
  obsEndpointLabel,
  obsConfigHasIssues,
}) {
  const t = useT();
  let durationNum = "—";
  let durationUnit = "";
  if (totalEstimateSec > 0) {
    if (totalEstimateSec < 60) {
      durationNum = String(Math.max(1,Math.round(totalEstimateSec)));
      durationUnit = "s";
    } else if (totalEstimateSec >= 3600) {
      durationNum = `${Math.floor(totalEstimateSec / 3600)}h${Math.round((totalEstimateSec % 3600) / 60)}m`;
    } else {
      durationNum = String(Math.max(1, Math.round(totalEstimateSec / 60)));
      durationUnit = "m";
    }
  }

  const sep = <span className="h-3.5 w-px shrink-0 bg-cs2-border" aria-hidden />;

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-2">
      <div className="inline-flex items-center gap-2.5">
        <div className="inline-flex h-6 items-center gap-1">
          <span className="text-[16px] font-semibold tracking-tight tabular-nums leading-none text-cs2-accent">{pendingCount}</span>
          <span className="text-[11px] leading-none text-cs2-text-muted">{t("queue.statClips")}</span>
        </div>
        {sep}
        <div className="inline-flex h-6 items-center gap-1">
          <span className="text-[16px] font-semibold tracking-tight tabular-nums leading-none text-cs2-text-primary">{durationNum}</span>
          {durationUnit ? <span className="text-[11px] leading-none text-cs2-text-muted">{durationUnit}</span> : null}
        </div>
        {sep}
        <div className="inline-flex h-6 items-center gap-1">
          <span className="text-[16px] font-semibold tracking-tight tabular-nums leading-none text-cs2-cyan-on-surface">{povSegmentCount}</span>
          <span className="text-[11px] leading-none text-cs2-text-muted">{t("queue.statPlayback")}</span>
        </div>
        {sep}
        <div className="inline-flex h-6 items-center gap-1">
          <span className="text-[16px] font-semibold tracking-tight tabular-nums leading-none text-cs2-text-primary">{demoCount}</span>
          <span className="text-[11px] leading-none text-cs2-text-muted">Demo</span>
        </div>
      </div>
      <div className="inline-flex flex-wrap items-center gap-2">
        <span className="inline-flex h-6 items-center rounded-full bg-cs2-accent px-3 py-1 text-[11px] font-medium leading-none text-white">
          {queueStatusLabel}
        </span>
        {readyStatusLabel ? (
          <span className="inline-flex h-6 items-center rounded-full bg-cs2-highlight px-3 py-1 text-[11px] font-medium leading-none text-white">
            {readyStatusLabel}
          </span>
        ) : null}
        {showObs && <span
          className={
            obsConfigured
              ? "inline-flex h-6 items-center rounded-full bg-cs2-highlight px-3 py-1 text-[11px] font-medium leading-none text-white"
              : "inline-flex h-6 items-center rounded-full bg-cs2-fail px-3 py-1 text-[11px] font-medium leading-none text-white"
          }
        >
          {obsConfigured ? t("queue.obsConfigured") : t("queue.obsNotConfigured")}
        </span>}
        {showObs && obsConfigured && obsConfigHasIssues === true && (
          <Link to="/obs-config-center" className="inline-flex items-center">
            <span className="inline-flex h-6 items-center rounded-full border border-cs2-amber-border bg-cs2-amber-surface px-2 py-0.5 text-[11px] font-medium leading-none text-cs2-amber-on-surface hover:bg-cs2-amber-surface transition-colors">
              {t("queue.obsNeedsFixing")}
            </span>
          </Link>
        )}
      </div>
    </div>
  );
}
