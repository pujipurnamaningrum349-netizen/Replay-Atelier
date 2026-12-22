import { reportSetting } from "../../stores/settingNotice";
import CancelObsSetup from "./CancelObsSetup";
import { ToolPicker } from "../recordingQueue/RecordingTools";
import { useState } from "react";
import { SettingsGroup, SettingsRow, Switch, Segmented, SelectInput, SettingsButton } from "../../pages/settings/SettingsControls.jsx";
import { useRecordingPreferences, playChime, soundOptions } from "../../stores/recordingPreferences";
import { useLocaleStore } from "../../i18n/localeStore";
import { useAppShell } from "../../context/AppShellContext";
import { useT } from "../../i18n/useT";
import { useObsSetup, selectRecorder, obsSetupMessage, startObsSetup } from "../../stores/obsSetup";
import API from "../../api/api";

export function RecordingPreferences({ hidden, video = false, obs, checking }) {
  const t = useT();
  const setup = useObsSetup();
  const [saveFailed, setSaveFailed] = useState(false);
  const p = useRecordingPreferences();
  const shell = useAppShell();
  const en = useLocaleStore(s=>s.effectiveLocale)==="en";
  const tr = (zh, english) => en ? english : zh;
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [backups,setBackups] = useState(null);
  const [selected,setSelected] = useState("");
  const options = rows => rows.map(([value,zh,english])=>({value,label:tr(zh,english)}));
  const toggle = (id,label,description) => <SettingsRow label={label} description={description}>
    <Switch checked={p[id]} ariaLabel={label} onChange={value=>p.update(id,value,label)}/>
  </SettingsRow>;
  const pick = (id,label,values) => <SettingsRow label={label}>
    <SelectInput ariaLabel={label} value={p[id]} onChange={value=>p.update(id,value,label)} options={options(values)}/>
  </SettingsRow>;
  const perform = async fn => {
    setMessage(""); setBusy(true);
    try { await fn(); } catch (error) {
      const detail = error.response?.data?.detail;
      setMessage(typeof detail === "string" ? detail : tr("操作失败，请检查连接后重试。","Check the connection and try again."));
    } finally { setBusy(false); }
  };
  if (video) {
    if (hidden("录制方式 HLAE OBS 连接 自动配置 校准 备份 还原 录制设置 recording backup")) return null;
    const defaults = shell?.recordingCaptureDefaults;
    const label = tr("默认录制方式","Default recorder");
    return <SettingsGroup title={tr("录制方式","Recording method")}>
      <SettingsRow label={label} description={tr("HLAE 内录无需 OBS，适合高帧率素材，合成需要时间和磁盘空间。OBS 支持自定义场景与音轨，实时录制受电脑负载影响。","HLAE works without OBS. High frame rates need time and disk space. OBS offers custom scenes and audio tracks but depends on real-time performance.")}>
        <Segmented stable ariaLabel={label} disabled={shell.batchRecording} value={defaults?.engine ?? "hlae"}
          options={options([["hlae","HLAE 内录","HLAE"],["obs","OBS","OBS"]])}
          onChange={engine => {
            if (shell.batchRecording || engine === defaults?.engine) return;
            setSaveFailed(false);
            selectRecorder(engine, obs);
            void shell.saveRecordingCaptureDefaults({ ...defaults, engine }).then(() => reportSetting(label)).catch(() => {
              reportSetting(label, "error");
              selectRecorder("hlae");
              setSaveFailed(true);
            });
          }}/>
      </SettingsRow>
      <SettingsRow label={tr("首次使用 OBS","Setting up OBS")}
        description={p.autoConnect
          ? tr("选择 OBS 后自动检测安装、启动并连接。校准前会备份配置，已合适的设置会保留。","Selecting OBS checks the installation, starts and connects to OBS, then backs up the profile before any calibration.")
          : tr("自动连接已关闭。点击右侧按钮，检测安装并按需备份和校准。","Automatic connection is off. Use Set up OBS to check the installation and back up the profile before calibration.")}
        footer={<div role="status" aria-live="polite" className={"flex min-h-6 items-center gap-2 text-xs leading-5 " +
          (saveFailed ? "text-cs2-red-on-surface" : setup.phase==="ready" ? "text-cs2-emerald-on-surface" :
            setup.phase==="idle" || setup.busy ? "text-cs2-text-secondary" : "text-cs2-amber-on-surface")}>
          <span className={"h-1.5 w-1.5 shrink-0 rounded-full bg-current"+(setup.busy ? " animate-pulse" : "")} aria-hidden />
          {saveFailed ? t("obscfg.setup.saveFailed") : setup.phase==="idle"
            ? tr("找不到安装位置时，请在下方选择 obs64.exe。","If OBS is not found, select obs64.exe below.")
            : obsSetupMessage(setup.phase, t)}
        </div>}>
        <SettingsButton disabled={busy || checking || setup.busy || shell.batchRecording}
          onClick={() => { setSaveFailed(false); void startObsSetup({ obs, forceCalibration:true }); }}>
          {tr("检测并配置 OBS","Set up OBS")}
        </SettingsButton>
        <CancelObsSetup/>
      </SettingsRow>
      {toggle("autoConnect",tr("自动连接 OBS","Auto-connect OBS"),tr("在设置或队列中选择 OBS 时，自动查找、启动并连接本机 OBS。","Find, start and connect to OBS when selected in settings or the queue."))}
      {toggle("autoCalibrate",tr("切换到 OBS 时自动校准","Auto-calibrate when switching to OBS"),tr("连接成功后，按需调整专用场景、分辨率、编码和输出模式。高级输出可能切换为简单模式。","After connecting, adjust the recording scene, resolution, encoder and output mode if needed. Advanced output may switch to Simple."))}
      <SettingsRow stacked={backups !== null} label={tr("OBS 配置备份","OBS backups")} description={tr("还原前请关闭 OBS。只还原配置文件，不包含场景集合。","Close OBS before restoring. Backups do not contain scene collections.")}>
        <div className="flex flex-wrap items-center gap-2">
          <SettingsButton disabled={busy || shell.batchRecording} onClick={()=>perform(async()=>{
            const {data}=await API.get("/obs-config/backups");
            setBackups(data.items || []); setSelected(data.items?.[0]?.id ?? "");
          })}>{tr("查看备份","View backups")}</SettingsButton>
          {backups?.length===0 && <span className="text-xs">{tr("暂无备份","No backups")}</span>}
          {backups?.length>0 && <>
            <SelectInput ariaLabel={tr("选择备份","Choose backup")} value={selected} options={backups.map(b=>({value:b.id,label:b.id}))} onChange={setSelected}/>
            <SettingsButton disabled={!selected || busy || shell.batchRecording} onClick={()=> {
              if (window.confirm(tr("确认用所选备份覆盖当前 OBS 配置？","Overwrite the OBS profile with the selected backup?"))) void perform(async()=>{
                await API.post("/obs-config/backups/"+encodeURIComponent(selected)+"/restore");
                setMessage(tr("配置已还原，请重新打开 OBS。","Profile restored. Open OBS again."));
              });
            }}>{tr("还原所选备份","Restore selected")}</SettingsButton>
          </>}
        </div>
        {message && <p role="status" className="mt-2 text-xs text-cs2-amber-on-surface">{message}</p>}
      </SettingsRow>
    </SettingsGroup>;
  }
  return <>
    {!hidden("录制队列 快捷栏 前台 玩家语音 聊天文字 键鼠显示 存活人数 战绩数据 帧率显示 shortcuts voice chat") &&
      <SettingsGroup
        title={tr("录制队列快捷栏","Recording queue shortcuts")}
        description={tr("选择在队列底部显示哪些设置。取消勾选只会隐藏快捷方式。","Choose settings to show in the queue. Unchecking only hides the shortcut.")}
        padded
      >
        <ToolPicker/>
      </SettingsGroup>}
    {!hidden("录制与队列 后台录制 全后台录制 HLAE CS2 自动接续 帧率 FPS HUD 关闭视频 播放器 默认击杀连录 智能合并 重新录制 显示重新录制提示 不再提示 删除旧素材 reminder background playback") && <SettingsGroup title={tr("录制与队列","Recording queue")}>
      {pick("grouping",tr("新片段默认连录方式","Default grouping"),[["auto","智能合并","Smart merge"],["split","全部分开","Separate"],["all","全部连录","Continuous"]])}
      <SettingsRow
        labelId="record-again"
        label={tr("重新录制时是否删除当前素材","Delete old video on Record again")}
        description={tr("决定从「已生成的素材」点击「重新录制」时，是否删除当前那条旧视频文件。源 Demo 始终保留。","Choose whether clicking Record again removes the existing MP4 recording. The source Demo file is never deleted.")}
      >
        <SelectInput
          ariaLabel={tr("重新录制时是否删除当前素材","Delete old video on Record again")}
          value={p.recordAgainDeleteOld}
          onChange={(value) => p.update("recordAgainDeleteOld", value, tr("重录时的素材处理","Record again policy"))}
          options={options([
            ["ask", "每次询问（首次推荐）", "Ask every time (recommended)"],
            ["delete", "自动删除当前旧素材", "Delete old video automatically"],
            ["keep", "保留当前旧素材", "Keep old video"],
          ])}
        />
      </SettingsRow>
      {toggle("showRecordAgainHint",tr("显示重新录制提示","Show record again reminder"),tr("在素材和队列中显示说明，不影响删除确认。","Show the banner in media and the queue without changing deletion prompts."))}
      {toggle("background",tr("默认在后台录制","Record in background"),tr("录制时仍可选片，在顶部查看进度。","Keep browsing and check progress at the top."))}
      {toggle("fullBackground",tr("全后台录制（HLAE 内录）","Full background recording (HLAE)"),tr("同时收起录制进度，CS2 以无边框窗口在其他窗口后静音运行，不影响成片音轨。启动时可能短暂显示，请勿最小化游戏。OBS 仍需前台控制。","Keep progress collapsed, move CS2 behind other windows, and mute its speaker output during capture without affecting output audio. Do not minimize CS2. OBS requires foreground control."))}
      {toggle("autoNext",tr("自动接续","Auto-start next"),tr("当前批次成功、配置恢复后，沿用本次设置录制新加入的片段。失败或停止时保留待录任务。","Use this session’s settings for waiting clips after successful cleanup. Stop on errors."))}
      {toggle("showFps",tr("录制时显示帧率","Show FPS in recordings"),tr("控制 CS2 右上角帧率显示，下次开始录制时生效。不会改变成片帧率。","Show the CS2 frame counter from the next session. Output FPS is unchanged."))}
      {toggle("closeVideoFirst",tr("关窗时优先关闭视频","Close video first"),tr("内置播放器打开时，点击窗口右上角 × 先返回素材列表。","Close the built-in preview before closing the window."))}
    </SettingsGroup>}
    {!hidden("完成提醒 录制完成 提示音 静音 无 音量 声音 托盘 通知 弹窗 sound notifications") && <SettingsGroup title={tr("完成提醒","Recording notifications")}>
      {pick("results",tr("录制结束时","When finished"),[["auto","单条弹窗，多条小窗","Dialog for one, toast for batches"],["banner","小窗提醒","Toast"],["dialog","弹出结果","Results dialog"],["quiet","仅在队列查看","Queue only"]])}
      {toggle("desktop",tr("托盘通知","Tray notifications"),tr("软件收至系统托盘时显示 Windows 通知。","Notify when minimized to the system tray."))}
      {pick("sound",tr("提示音","Sound"),soundOptions)}
      {p.sound !== "none" && <>
        {pick("soundWhen",tr("播放时机","Play sound on"),[["always","成功和失败","Success and failure"],["success","仅成功","Success only"],["failure","仅失败","Failure only"]])}
        <SettingsRow label={tr("提示音量","Volume")}>
          <div className="flex w-60 max-w-full items-center gap-3">
            <input aria-label={tr("提示音量","Volume")} type="range" className="min-w-0 flex-1 accent-cs2-accent"
              min="0" max="100" value={p.volume} onChange={e=>p.update("volume",Number(e.target.value),tr("提示音量","Volume"))}/>
            <span className="w-10 text-right text-xs tabular-nums">{p.volume}%</span>
            <SettingsButton disabled={!p.volume} onClick={()=>playChime()}>{tr("试听","Preview")}</SettingsButton>
          </div>
        </SettingsRow>
      </>}
    </SettingsGroup>}
  </>;
}
