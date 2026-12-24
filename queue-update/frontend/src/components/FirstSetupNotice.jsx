import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CircleAlert, CircleCheck, Loader2, X } from "lucide-react";
import API from "../api/api";
import { useLocaleStore } from "../i18n/localeStore";
import { hlaeReadiness, HlaeSetupSteps } from "./HlaeSetup";

const seenKey = "atelier.firstSetup.seen";

export default function FirstSetupNotice({ setup, onClose }) {
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [status, setStatus] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const { ready, title, steps } = hlaeReadiness(status, en);
  const tr = (zh, english) => en ? english : zh;
  useEffect(() => {
    try {
      if (!attempt && localStorage.getItem(seenKey)) { onClose(); return; }
    } catch { /* Storage can be unavailable in private windows. */ }
    const controller = new AbortController();
    API.get("/config/quick-check", { signal: controller.signal, timeout: 15000 })
      .then(({ data }) => { if (!controller.signal.aborted) setStatus(data || { failed: true }); })
      .catch(() => { if (!controller.signal.aborted) setStatus({ failed: true }); });
    return () => controller.abort();
  }, [attempt, onClose]);

  useEffect(() => {
    if (!status) return;
    try { localStorage.setItem(seenKey, "1"); } catch { /* Best effort. */ }
    const timer = setTimeout(onClose, ready ? 14000 : 30000);
    return () => clearTimeout(timer);
  }, [status, ready, onClose]);

  const details = [];
  if (ready) {
    details.push(tr("无需安装 OBS。请保持 Steam 登录，打开 Demo，选好片段加入队列，再点「开始录制」。", "No OBS needed. Stay signed in to Steam. Open a demo, queue clips, then select Start recording."));
    if (setup.account) details.push(tr("已选用本机 Steam 账号。", "Local Steam account selected."));
    if (setup.watching) details.push(tr("已开启 Demo 自动导入。", "Demo auto-import is on."));
  }
  if (!setup.saved) details.push(tr("部分设置未能保存，请检查设置。", "Some settings could not be saved. Check your preferences."));

  return (
    <aside role="status" aria-live="polite" className="absolute right-4 top-4 z-40 flex max-h-[calc(100%-2rem)] w-[390px] max-w-[calc(100%-2rem)] items-start gap-3 overflow-y-auto rounded-xl border border-cs2-border bg-cs2-bg-card p-4 shadow-lg">
      {!status ? <Loader2 size={18} className="animate-spin text-cs2-accent" /> : ready
        ? <CircleCheck size={18} className="shrink-0 text-cs2-emerald-on-surface" />
        : <CircleAlert size={18} className="shrink-0 text-cs2-amber-on-surface" />}
      <div className="min-w-0 flex-1 text-xs">
        <strong className="text-sm text-cs2-text-primary">{status ? title : tr("正在检查 HLAE 内录", "Checking HLAE")}</strong>
        {status && <div className="mt-2 space-y-2">
          <HlaeSetupSteps steps={steps} onClose={onClose} />
          {!!details.length && <p className="leading-5 text-cs2-text-secondary">{details.join(en ? " " : "")}</p>}
          <div className="flex flex-wrap gap-4 font-semibold text-cs2-accent">
            {ready ? <Link to="/library" onClick={onClose} className="hover:underline">{tr("打开 Demo 库", "Open demo library")}</Link>
              : <button type="button" className="hover:underline" onClick={() => { setStatus(null); setAttempt(n => n + 1); }}>{tr("重新检测", "Check again")}</button>}
            <Link to="/" onClick={onClose} className="text-cs2-text-secondary hover:underline">{tr("上手指南", "Setup guide")}</Link>
          </div>
        </div>}
      </div>
      <button type="button" aria-label={tr("关闭提示", "Dismiss")} onClick={onClose} className="rounded p-1 text-cs2-text-secondary hover:bg-cs2-bg-hover"><X size={14} /></button>
    </aside>
  );
}
