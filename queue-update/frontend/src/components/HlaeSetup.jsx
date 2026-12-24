import { Link } from "react-router-dom";
import StartSteamButton from "./StartSteamButton.jsx";

export function hlaeReadiness(status, en) {
  const steps = [];
  const tr = (zh, english) => en ? english : zh;
  if (status?.steam_running === false) {
    steps.push({ key: "steam", text: tr("启动 Steam 并登录账号，然后重新检测。", "Start Steam, sign in, then check again.") });
  }
  if (status?.cs2_path_ok === false) {
    steps.push({
      key: "cs2", to: "/settings?tab=paths", action: tr("设置 CS2 路径", "Set CS2 path"),
      text: tr("在「CS2 可执行文件」旁点「检测」，或手动选择 cs2.exe。", "Detect CS2 in path settings or select cs2.exe manually."),
    });
  }
  if (status?.hlae_installed === false || (status?.hlae_installed == null && status?.ffmpeg_ok && status?.hlae_ready === false)) {
    steps.push({ key: "hlae", text: tr("HLAE 组件缺失。请用完整安装包修复回放工坊，确保 tools/HLAE 下有 HLAE.exe 和 x64/AfxHookSource2.dll。",
      "Repair Replay Atelier using the full installer to restore HLAE.exe and x64/AfxHookSource2.dll under tools/HLAE.") });
  }
  if (status?.ffmpeg_ok === false || (status?.hlae_installed && status.hlae_ready === false)) {
    steps.push({
      key: "ffmpeg", to: "/settings?tab=video", action: tr("设置 FFmpeg 路径", "Set FFmpeg path"),
      text: tr("在「FFmpeg 可执行文件」旁点「检测」，或选择与 ffprobe.exe 同目录的 ffmpeg.exe。", "Detect FFmpeg or select ffmpeg.exe in the same folder as ffprobe.exe."),
    });
  }
  const ready = !steps.length && ["steam_running", "cs2_path_ok", "ffmpeg_ok", "hlae_ready"].every(key => status?.[key] === true);
  const title = ready ? tr("HLAE 内录已就绪，可以开始使用", "HLAE is ready to record")
    : steps.length ? tr("HLAE 内录暂未就绪", "HLAE is not ready yet")
    : tr("暂时无法确认 HLAE 内录状态", "Could not verify HLAE readiness");
  return { ready, title, steps };
}

export function HlaeSetupSteps({ steps, onClose, onReady }) {
  if (!steps.length) return null;
  return <ol className="list-decimal space-y-1.5 break-words pl-4 text-xs leading-5 text-cs2-text-secondary">
    {steps.map(({ key, text, to, action }) => <li key={key}>
      {text} {to && <Link to={to} onClick={onClose} className="inline-block font-semibold text-cs2-accent hover:underline">{action}</Link>}
      {key === "steam" && <StartSteamButton onReady={onReady} />}
    </li>)}
  </ol>;
}
