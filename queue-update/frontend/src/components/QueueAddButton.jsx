import { Plus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useOptionalAppShell } from "../context/AppShellContext";
import { useRecordingQueue } from "../stores/recordingQueueStore";
import { useT } from "../i18n/useT.js";

const SIZES = {
  md: "h-8 gap-1.5 px-3 text-xs",
  sm: "h-7 gap-1 px-2.5 text-[11.5px]",
};

function QueuedActions({ clipUid, label, onRemove, size, className }) {
  const t = useT();
  const item = useOptionalAppShell()?.queuedItemsByUid?.get(clipUid);
  const focus = "rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cs2-accent/60";
  return (
    <span className={`inline-flex shrink-0 items-stretch gap-1.5 ${className}`}>
      <Link
        to="/queue"
        data-queued="true"
        title={t("analysis.queueOpenTitle")}
        aria-label={t("analysis.queueOpenAria", { label })}
        onClick={event => {
          event.stopPropagation();
          if (item?.id) useRecordingQueue.setState({ focusId: item.id });
        }}
        className={`${focus} inline-flex flex-1 items-center justify-center whitespace-nowrap border-transparent bg-cs2-emerald-surface font-semibold text-cs2-emerald-on-surface hover:border-current ${SIZES[size] ?? SIZES.md}`}
      >
        {label}
      </Link>
      {onRemove && (
        <button
          type="button"
          title={t("analysis.queueRemoveTitle")}
          aria-label={t("analysis.queueRemoveTitle")}
          onClick={event => {
            event.stopPropagation();
            onRemove();
          }}
          className={`${focus} inline-flex shrink-0 items-center justify-center border-transparent bg-cs2-rose-surface text-cs2-rose-on-surface hover:border-current ${size === "sm" ? "w-7" : "w-8"}`}
        >
          <X className="h-4 w-4" strokeWidth={2.25} aria-hidden />
        </button>
      )}
    </span>
  );
}

/**
 * The single "add to recording queue" control used across the analysis views.
 * Queued clips have a navigation link and a separate remove action.
 *
 * @param {{
 *   queued?: boolean,
 *   clipUid?: string,
 *   onAdd?: () => void,
 *   onRemove?: () => void,
 *   label?: string,
 *   size?: "md" | "sm",
 *   solid?: boolean,
 *   disabled?: boolean,
 *   className?: string,
 *   ariaLabel?: string,
 * }} props
 */
export default function QueueAddButton({
  queued = false,
  clipUid,
  onAdd,
  onRemove,
  label,
  size = "md",
  solid = false,
  disabled = false,
  className = "",
  ariaLabel,
}) {
  const t = useT();
  const base = `inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md border font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cs2-accent/60 disabled:cursor-not-allowed disabled:opacity-45 ${SIZES[size] ?? SIZES.md}`;
  if (queued) {
    return (
      <QueuedActions clipUid={clipUid} label={t("analysis.queueAdded")}
        onRemove={onRemove} size={size} className={className} />
    );
  }
  return (
    <button
      type="button"
      data-queued="false"
      disabled={disabled || !onAdd}
      aria-label={ariaLabel}
      onClick={(event) => {
        event.stopPropagation();
        onAdd?.();
      }}
      className={`${base} ${
        solid
          ? "border-cs2-accent bg-cs2-accent text-black hover:brightness-110"
          : "border-cs2-accent/60 bg-transparent text-cs2-accent hover:bg-cs2-accent-soft"
      } ${className}`}
    >
      <Plus className="h-3.5 w-3.5" aria-hidden />
      {label ?? t("analysis.queueAdd")}
    </button>
  );
}
