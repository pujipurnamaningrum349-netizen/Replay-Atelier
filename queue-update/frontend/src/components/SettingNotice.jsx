import { useEffect } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, CircleAlert } from "lucide-react";
import { useLocaleStore } from "../i18n/localeStore";
import { useSettingNotice } from "../stores/settingNotice";

export default function SettingNotice() {
  const notice = useSettingNotice(s => s.notice);
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const ok = notice?.result === "saved";
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      if (useSettingNotice.getState().notice === notice) useSettingNotice.setState({ notice: null });
    }, ok ? 1800 : 4000);
    return () => clearTimeout(timer);
  }, [notice, ok]);
  if (!notice) return null;
  const label = Array.isArray(notice.label) ? notice.label[en ? 1 : 0] : notice.label;
  const message = ok ? (en ? "Saved" : "已保存")
    : notice.result === "session" ? (en ? "This session only" : "仅本次生效，未能保存")
    : (en ? "Save failed. Try again." : "保存失败，请重试");
  const Icon = ok ? CircleCheck : CircleAlert;
  const dialogs = document.querySelectorAll("dialog[open]");
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-14 z-[10000] flex justify-center px-4"
      role={ok ? "status" : "alert"} aria-atomic="true">
      <div className="flex max-w-full items-center gap-2 rounded-full border border-cs2-border bg-cs2-bg-elevated px-4 py-2 text-[13px] font-medium text-cs2-text-primary shadow-lg">
        <Icon aria-hidden size={16} className={ok ? "shrink-0 text-cs2-emerald-on-surface" : "shrink-0 text-cs2-rose-on-surface"} />
        <span className="truncate">{label} · {message}</span>
      </div>
    </div>,
    dialogs[dialogs.length - 1] || document.body,
  );
}
