import { useState } from "react";
import { Info, RotateCcw, Trash2 } from "lucide-react";
import { Link, useInRouterContext } from "react-router-dom";
import Modal from "../ui/Modal.jsx";
import { useLocaleStore } from "../../i18n/localeStore";
import { useRecordingPreferences } from "../../stores/recordingPreferences";

export function RecordAgainPolicyBanner({ className = "", testId = "record-again-policy-banner" }) {
  const en = useLocaleStore((s) => s.effectiveLocale === "en");
  const policy = useRecordingPreferences((s) => s.recordAgainDeleteOld || "ask");
  const inRouter = useInRouterContext();
  const visible = useRecordingPreferences(s => s.showRecordAgainHint);
  const update = useRecordingPreferences(s => s.update);
  if (visible === false) return null;

  const text = policy === "delete"
    ? (en
      ? "Record again rule: Automatically deletes the current recorded MP4 (source Demo stays intact)."
      : "重新录制提示：当前默认会在点击「重新录制」时自动删除这条已录制素材（旧成片文件及记录），源 Demo 始终保留。")
    : policy === "keep"
      ? (en
        ? "Record again rule: Keeps the current recorded MP4 and places the clip back in the queue."
        : "重新录制提示：当前默认会保留这条已录制素材，仅将片段放回录制队列调整参数。")
      : (en
        ? "Record again rule: Asks whether to delete the current recorded MP4 before re-recording (source Demo stays intact)."
        : "重新录制提示：每次点击「重新录制」都会先询问是否删除当前已录制素材（仅移除旧成片，源 Demo 始终保留）。");

  return (
    <div
      role="status"
      data-testid={testId}
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11.5px] ${
        policy === "delete"
          ? "border-cs2-amber-border/60 bg-cs2-amber-surface/55 text-cs2-amber-on-surface"
          : "border-cs2-border-subtle bg-cs2-bg-input/55 text-cs2-text-secondary"
      } ${className}`}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Info className="h-3.5 w-3.5 shrink-0 text-cs2-accent" aria-hidden />
        <span>{text}</span>
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <button type="button" className="rounded px-1 py-1 font-medium hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
          onClick={() => update("showRecordAgainHint", false, ["已隐藏重录提示", "Reminder hidden"])}>
          {en ? "Don’t show again" : "不再提示"}
        </button>
        {inRouter ? (
        <Link
          to="/settings?tab=general&section=record-again"
          className="shrink-0 font-semibold text-cs2-accent hover:underline"
        >
          {en ? "Change default in Settings" : "去设置修改默认"}
        </Link>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Prompt asking the user whether to delete the current recorded video before re-recording.
 */
export function RecordAgainDeleteDialog({
  open,
  clipName = "",
  busy = false,
  error = "",
  onCancel,
  onChoose,
}) {
  const en = useLocaleStore((s) => s.effectiveLocale === "en");
  const [rememberDefault, setRememberDefault] = useState(false);

  return (
    <Modal
      open={open}
      scope="workspace"
      onClose={() => {
        if (!busy) onCancel?.();
      }}
      closable={!busy}
      fillHeight={false}
      maxWidth="max-w-md"
      zIndex={170}
      icon={<RotateCcw className="h-4 w-4 text-cs2-accent" />}
      title={en ? "Delete current video before re-recording?" : "重新录制前，是否删除当前素材？"}
      subtitle={clipName || undefined}
    >
      <div className="space-y-3.5 px-5 py-4 text-xs text-cs2-text-secondary">
        <p className="leading-relaxed">
          {en
            ? "Adjust the clip in the queue before starting. Deleting the old video and its history entry is permanent. The source Demo is kept."
            : "片段会放回队列供你调整，点击「开始录制」后才会开录。选择删除会立即移除旧视频和素材记录，无法撤销。原始 Demo 始终保留。"}
        </p>

        {error && <p role="alert" className="text-cs2-red-on-surface">{error}</p>}
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-cs2-border-subtle bg-cs2-bg-input/60 px-3 py-2 text-[11.5px] text-cs2-text-primary">
          <input
            type="checkbox"
            className="mt-0.5 accent-cs2-accent"
            checked={rememberDefault}
            disabled={busy}
            onChange={(e) => setRememberDefault(e.target.checked)}
          />
          <span>
            {en
              ? "Set as default choice (you can still see the rule hint and change it anytime in Settings)."
              : "记住我的选择，可在「设置 → 通用 → 录制与队列」更改"}
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onCancel?.()}
            className="rounded-lg border border-cs2-border px-3 py-1.5 text-xs font-medium text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary disabled:opacity-50"
          >
            {en ? "Cancel" : "取消"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onChoose?.("keep", rememberDefault)}
            className="rounded-lg bg-cs2-accent px-3 py-1.5 text-xs font-semibold text-cs2-text-on-accent hover:brightness-110 disabled:opacity-50"
          >
            {en ? "Keep & re-record" : "保留当前素材并重录"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onChoose?.("delete", rememberDefault)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cs2-red-border px-3 py-1.5 text-xs font-medium text-cs2-red-on-surface hover:bg-cs2-red-surface disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            {en ? "Delete & re-record" : "删除当前素材并重录"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
