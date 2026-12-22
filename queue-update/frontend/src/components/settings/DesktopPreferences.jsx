import { reportSetting } from "../../stores/settingNotice";
import { useEffect, useState, useRef } from "react";
import { create } from "zustand";
import { useLocaleStore } from "../../i18n/localeStore";
import { Segmented, SettingsGroup, SettingsRow } from "../../pages/settings/SettingsControls.jsx";

const key = "atelier.player.v1";
function initialPlayer() {
  try { return localStorage.getItem(key) === "system" ? "system" : "builtin"; }
  catch { return "builtin"; }
}

export const usePlayerPreference = create(set => ({
  player: initialPlayer(),
  choose: player => {
    set({ player });
    const label = ["视频播放器", "Video player"];
    try { localStorage.setItem(key, player); reportSetting(label); }
    catch { reportSetting(label, "session"); }
  },
}));

export function PlayerChoice({ compact = false }) {
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const { player, choose } = usePlayerPreference();
  const options = [
    { value: "builtin", label: en ? "Built-in player" : "内置播放器" },
    { value: "system", label: en ? "System default" : "系统默认播放器" },
  ];
  const label = en ? "Video player" : "视频播放器";
  if (compact) return (
    <div className="flex items-center gap-2">
      <span className="text-cs2-text-muted">{en ? "Player" : "播放器"}</span>
      <Segmented ariaLabel={label} value={player} onChange={choose}
        options={[{value:"builtin",label:en?"Built-in":"内置"},{value:"system",label:en?"System":"系统默认"}]}/>
    </div>
  );
  return <Segmented ariaLabel={label} value={player} onChange={choose} options={options} />;
}

export default function DesktopPreferences({ hidden }) {
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const view = window.chrome?.webview;
  const pending = useRef(new Set());
  const request = (name, value) => {
    pending.current.add(name);
    view.postMessage(name + "|" + value);
  };
  const [mode, setMode] = useState(null);
  const [failed, setFailed] = useState(false);
  const [renderer, setRenderer] = useState(null);
  useEffect(() => {
    if (!view?.addEventListener) return;
    const receive = e => {
      if (typeof e.data !== "string") return;
      const [name, value, state, current] = e.data.split("|");
      if (name === "atelier-render" && ["auto", "software"].includes(value)) {
        if (pending.current.delete(name)) reportSetting(["界面渲染", "Rendering"], state === "ok" ? "saved" : "error");
        setRenderer({ value, failed: state !== "ok", pending: current !== value });
        return;
      }
      if (name !== "atelier-close-mode" || !["ask", "tray", "exit"].includes(value)) return;
      if (pending.current.delete(name)) reportSetting(["关闭窗口方式", "Window close action"], state === "ok" ? "saved" : "error");
      setMode(value);
      setFailed(state !== "ok");
    };
    view.addEventListener("message", receive);
    view.postMessage("atelier-close-mode|get");
    view.postMessage("atelier-render|get");
    return () => view.removeEventListener("message", receive);
  }, [view]);
  const title = en ? "Window and playback" : "窗口与播放";
  const close = en ? "When closing the window" : "关闭窗口时";
  const player = en ? "Video player" : "视频播放器";
  const options = [
    { value: "ask", label: en ? "Ask every time" : "每次询问" },
    { value: "tray", label: en ? "Run in background" : "后台运行" },
    { value: "exit", label: en ? "Exit" : "彻底退出" },
  ];
  const hideClose = !mode || hidden(title, close, "托盘", ...options.map(o=>o.label));
  const hidePlayer = hidden(title, player, "内置播放器", "系统默认播放器", "System default");
  const rendering = en ? "Interface rendering" : "界面渲染";
  const hideRender = !renderer || hidden(title, rendering, "黑屏", "闪烁", "兼容模式", "GPU", "Compatibility");
  if (hideClose && hidePlayer && hideRender) return null;
  return <SettingsGroup title={title}>
    {!hideClose && <SettingsRow label={close} description={failed
      ? (en ? "Could not save. Try again." : "未能保存关闭偏好，请重试。")
      : (en ? "Click the tray icon to restore the window. Right-click it to exit." : "后台运行时继续录制和导入 Demo。点击托盘图标恢复窗口，右键可退出。")}>
      <Segmented ariaLabel={close} value={mode} onChange={value => request("atelier-close-mode", value)} options={options} />
    </SettingsRow>}
    {!hidePlayer && <SettingsRow label={player} description={en
      ? "Used for saved videos. Timeline jumps use the built-in preview."
      : "用于播放已生成的素材和合辑。定位击杀时仍用内置播放器精确跳转。"}>
      <PlayerChoice />
    </SettingsRow>}
    {!hideRender && <SettingsRow label={rendering} description={
      en ? "Try compatibility mode if the window flickers or goes black. It may use more CPU. Recording encoders are unchanged."
        : "如果窗口闪烁或黑屏，可尝试兼容模式。仅影响软件界面，可能增加 CPU 占用，不更改录制编码器。"
    } footer={(renderer.pending || renderer.failed) && <p role="status" className="text-xs text-cs2-amber-on-surface">
      {renderer.failed ? (en ? "Could not save. Try again." : "未能保存，请重试。")
        : (en ? "Fully quit and reopen Replay Atelier to apply." : "彻底退出并重新打开回放工坊后生效。")}
    </p>}>
      <Segmented stable ariaLabel={rendering} value={renderer.value}
        onChange={value => request("atelier-render", value)}
        options={[{value:"auto", label:en?"Auto":"自动"}, {value:"software", label:en?"Compatibility":"兼容模式"}]}/>
    </SettingsRow>}
  </SettingsGroup>;
}
