import { useRef, useState } from "react";
import { Loader2, Power } from "lucide-react";
import API from "../api/api.js";
import { useLocaleStore } from "../i18n/localeStore.js";

export default function StartSteamButton({ onReady }) {
  const en = useLocaleStore(state => state.effectiveLocale) === "en";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const starting = useRef(false);
  async function start() {
    if (starting.current) return;
    starting.current = true;
    setBusy(true);
    setMessage("");
    try {
      const { data } = await API.post("/app/start-steam", {}, { timeout: 20000 });
      if (data?.steam_running) {
        if (onReady) await onReady();
        else setMessage(en ? "Steam is open. Sign in and check again." : "Steam 已打开，请登录后重新检测。");
      } else {
        setMessage(en ? "Still waiting for Steam. Sign in and check again." : "暂未检测到 Steam，请等客户端启动并登录后重新检测。");
      }
    } catch {
      setMessage(en ? "Could not start Steam. Open it manually and check again." : "未能启动 Steam，请手动打开后重新检测。");
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2 align-middle">
      <button type="button" onClick={start} disabled={busy} aria-busy={busy}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-cs2-accent/40 bg-cs2-accent/10 px-2.5 text-xs font-semibold text-cs2-accent hover:bg-cs2-accent/20 disabled:cursor-wait">
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Power size={14} aria-hidden />}
        {busy ? (en ? "Starting…" : "启动中…") : (en ? "Start Steam" : "启动 Steam")}
      </button>
      {message && <span role="status" className="text-xs text-cs2-text-secondary">{message}</span>}
    </span>
  );
}
