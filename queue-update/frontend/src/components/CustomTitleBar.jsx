import { useEffect, useState } from "react";
import { ChevronsDown, Copy, Minus, Square, X } from "lucide-react";
import { desktopBridge, isDesktopApp } from "../desktop/desktopBridge";
import { startWindowDrag, toggleWindowSize } from "../desktop/windowDrag";
import { useT } from "../i18n/useT.js";
import { useLocaleStore } from "../i18n/localeStore.js";
import "./customTitleBar.css";

export default function CustomTitleBar({ children }) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [integrated, setIntegrated] = useState(false);
  const t = useT();
  const en = useLocaleStore(state => state.effectiveLocale === "en");
  const host = !isDesktopApp && window.chrome?.webview;

  useEffect(() => {
    if (desktopBridge) {
      void desktopBridge.isMaximized().then(setIsMaximized);
      return desktopBridge.onMaximizeChange(setIsMaximized);
    }
    if (!host) return;
    const receive = ({ data }) => {
      if (data !== "atelier-window|maximized" && data !== "atelier-window|normal") return;
      setIsMaximized(data === "atelier-window|maximized");
      setIntegrated(true);
    };
    host.addEventListener("message", receive);
    host.postMessage("atelier-window|ready");
    return () => {
      host.removeEventListener("message", receive);
      host.postMessage("atelier-window|detach");
    };
  }, [host]);

  // Older desktop hosts keep the system title bar and normal browser navigation.
  if (!isDesktopApp && !integrated) return children ?? null;

  function invoke(command) {
    if (host) return host.postMessage("atelier-window|" + command);
    const action = command === "maximize" ? "toggleMaximize" : command;
    void desktopBridge[action]().catch(error => console.error("Desktop window action failed", error));
  }
  const actions = [
    ...(integrated ? [["tray", en ? "Hide to system tray" : "隐藏到系统托盘", ChevronsDown]] : []),
    ["minimize", t("nav.minimize"), Minus],
    ["maximize", t(isMaximized ? "nav.restore" : "nav.maximize"), isMaximized ? Copy : Square],
    ["close", t("nav.close"), X],
  ];

  return <header className="atelier-caption relative flex shrink-0 items-center border-b border-cs2-border-subtle bg-cs2-bg-card text-cs2-text-primary"
    data-testid="custom-titlebar" data-tauri-drag-region data-webview={integrated || undefined}
    onPointerDown={integrated ? startWindowDrag : undefined}
    onDoubleClick={integrated ? toggleWindowSize : undefined}>
    {children}
    <div className="atelier-caption-drag h-full flex-1" data-tauri-drag-region />
    <div className="atelier-caption-actions flex h-full shrink-0">
      {actions.map(([key, label, Icon]) => (
        <button key={key} type="button" title={label} aria-label={label} data-window-command={key}
          onClick={() => invoke(key)}>
          <Icon size={key === "maximize" ? 13 : 16} strokeWidth={1.65} aria-hidden />
        </button>
      ))}
    </div>
    {integrated && !isMaximized && <div className="atelier-resize-top" aria-hidden
      onMouseDown={event => { if (event.button === 0) invoke("resize-top"); }} />}
  </header>;
}
