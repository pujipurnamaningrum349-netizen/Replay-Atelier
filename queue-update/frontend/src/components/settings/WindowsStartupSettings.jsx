import { useEffect, useState } from "react";
import { useLocaleStore } from "../../i18n/localeStore";
import { SettingsButton, SettingsGroup, SettingsNote, SettingsRow, Switch } from "../../pages/settings/SettingsControls.jsx";

export default function WindowsStartupSettings({ hidden }) {
  const en = useLocaleStore(s => s.effectiveLocale === "en");
  const host = window.chrome?.webview;
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!host?.addEventListener) return;
    function receive({ data }) {
      if (typeof data !== "string" || !data.startsWith("atelier-shortcuts|")) return;
      const [, action, enabled, menu] = data.split("|");
      setBusy(false);
      if (enabled === "error") {
        setNotice("error");
        return;
      }
      setState({ startup: enabled === "1", menu: menu === "1" });
      setNotice(action);
    }
    host.addEventListener("message", receive);
    host.postMessage("atelier-shortcuts|get");
    return () => host.removeEventListener("message", receive);
  }, [host]);
  const request = action => {
    setBusy(true);
    host.postMessage("atelier-shortcuts|" + action);
  };
  const title = en ? "Windows startup and shortcuts" : "Windows 启动与快捷方式";
  const startup = en ? "Launch at sign-in" : "开机自启动";
  const menu = en ? "Start menu" : "开始菜单";
  const pin = en ? "Pin to taskbar" : "固定到任务栏";
  if ((!state && notice !== "error") || hidden(title, startup, menu, pin, "自动扫描", "开始屏幕", "Demo", "Auto scan")) return null;
  return <SettingsGroup title={title}>
    <SettingsRow label={startup} description={en
      ? "Launch after signing in. Each launch checks watched folders and keeps watching for new demos."
      : "登录 Windows 后打开回放工坊。每次打开都会自动扫描已添加的 Demo 来源，并持续监测新下载。"}>
      <Switch ariaLabel={startup} checked={state?.startup} disabled={!state || busy}
        onChange={value => request(value ? "enable" : "disable")} />
    </SettingsRow>
    <SettingsRow label={menu} description={en
      ? "Find Replay Atelier in Start. Right-click the shortcut to pin it to Start or the taskbar."
      : "在开始菜单搜索「回放工坊」。要固定到开始屏幕或任务栏，请右键选中它并选择对应操作。"}>
      <div className="flex flex-wrap gap-2">
        <SettingsButton disabled={busy || state?.menu} onClick={() => request("menu")}>
          {state?.menu ? (en ? "Added to Start menu" : "已添加到开始菜单") : (en ? "Add to Start menu" : "添加到开始菜单")}
        </SettingsButton>
        <SettingsButton disabled={busy} onClick={() => request("pin")}>{pin}…</SettingsButton>
      </div>
    </SettingsRow>
    {notice === "pin" && <SettingsNote role="status">{en
      ? "Right-click the selected shortcut. Choose Show more options if needed, then Pin to taskbar."
      : "已定位快捷方式。右键选择「固定到任务栏」，若未显示可先点「显示更多选项」。"}</SettingsNote>}
    {notice === "error" && <SettingsNote tone="rose" role="alert">
      {en ? "Windows could not access the shortcut. Check permissions and try again." : "无法操作 Windows 快捷方式，请检查权限或同名文件。"}
      <SettingsButton variant="ghost" disabled={busy} onClick={() => request("get")}>{en ? "Refresh" : "刷新"}</SettingsButton>
    </SettingsNote>}
  </SettingsGroup>;
}
