import { reportSetting } from "../../stores/settingNotice";
import { useRef, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { useRecordingPreferences } from "../../stores/recordingPreferences";
import { useLocaleStore } from "../../i18n/localeStore";
import { normalizePovVoiceMode } from "../../utils/povVoiceMode";
import { inputHudPlacementFromState } from "../../utils/inputHudPlacement";
import { useT } from "../../i18n/useT.js";
import { useSkyboxResources } from "../../api/skyboxResources";
import { useSkyboxFavorites } from "../SkyboxFavorites.jsx";
import { groupSkyboxOptions } from "../RecordingSkyboxControl.jsx";
import {
  DEFAULT_RECORDING_SKYBOX,
  isCustomRecordingSkyboxId,
  normalizeRecordingSkyboxId,
  recordingSkyboxDisplayName,
  recordingSkyboxPreviewUrl,
} from "../../utils/recordingSkybox.js";
import { RAIN_RECORDING_WEATHER_EFFECT, normalizeRecordingWeatherEffectId } from "../../utils/recordingWeatherEffect.js";
import SelectMenu from "../ui/SelectMenu";
import "./recordingTools.css";

function labels(en) {
  return en ? {
    quickVoice:"Player voice", quickChat:"Text chat", quickXray:"X-ray", quickOverhead:"Player overheads", quickTopHud:"Top equipment bar", quickInput:"Input overlay",
    quickCount:"Alive count", quickStats:"KDA / DMG", quickFps:"FPS counter",
  } : {
    quickVoice:"玩家语音", quickChat:"聊天文字", quickXray:"X 光", quickOverhead:"头顶信息", quickTopHud:"顶部装备栏", quickInput:"键鼠显示",
    quickCount:"存活人数", quickStats:"战绩数据", quickFps:"帧率显示",
  };
}

export function ToolPicker() {
  const en = useLocaleStore(st=>st.effectiveLocale)==="en";
  const prefs = useRecordingPreferences();
  return <div className="ra-pins">
    {Object.entries(labels(en)).map(([key,label])=><label key={key}>
      <input type="checkbox" checked={prefs[key]} onChange={e=>prefs.update(key,e.target.checked,(en ? "Shortcut · " : "快捷栏 · ") + label)}/>{label}
    </label>)}
  </div>;
}

export function RecordingTools({ shell, engine, setSaving, trackSave }) {
  const t = useT();
  const prefs = useRecordingPreferences();
  const [error,setError] = useState(false);
  const en = useLocaleStore(st=>st.effectiveLocale)==="en";
  const tr = (zh,english)=>en ? english : zh;
  const l = labels(en);
  const dialog = useRef(null);
  const [pending,setPending] = useState(null);
  const pendingCount = useRef(0);
  const skyboxResources = useSkyboxResources(Boolean(shell.setRecordingSkybox || shell.saveRecordingSkybox)).items;
  const skyboxFavorites = useSkyboxFavorites(st => st.ids);
  const currentSkybox = normalizeRecordingSkyboxId(shell.recordingSkybox);
  const rainSelected = normalizeRecordingWeatherEffectId(shell.recordingWeatherEffect) === RAIN_RECORDING_WEATHER_EFFECT;
  const { options: skyboxOptions, starred: skyboxStarred, solidColor: skyboxSolid, standard: skyboxStandard, custom: skyboxCustom } = groupSkyboxOptions(skyboxResources, skyboxFavorites);
  const selectedSkybox = skyboxOptions.find(item => item.id === currentSkybox);
  const skyboxName = item => recordingSkyboxDisplayName(item.id, item.display_name, t);
  const skyboxPreview = itemValue => {
    const id = normalizeRecordingSkyboxId(itemValue);
    if (id === DEFAULT_RECORDING_SKYBOX) return "";
    return recordingSkyboxPreviewUrl(id, skyboxResources);
  };
  const renderSkyboxThumb = (item, sizeClass = "h-4 w-7") => {
    const url = skyboxPreview(item?.value);
    if (!url) return null;
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        className={`${sizeClass} shrink-0 rounded-[3px] border border-cs2-border-subtle bg-cs2-bg-input object-cover`}
      />
    );
  };
  const renderSkyboxPreviewCard = (item, { selected } = {}) => {
    const url = skyboxPreview(item?.value);
    if (!url) return null;
    return (
      <div data-testid="recording-skybox-hover-preview" className="space-y-1.5">
        <img
          src={url}
          alt={item.label}
          className="aspect-[2/1] w-full rounded-lg border border-cs2-border-subtle bg-cs2-bg-input object-cover"
        />
        <div className="flex items-center justify-between gap-2 px-0.5 text-[11px]">
          <span className="truncate font-semibold text-cs2-text-primary">{item.label}</span>
          <span className="shrink-0 text-cs2-text-muted">
            {selected ? tr("当前使用", "Current") : tr("预览", "Preview")}
          </span>
        </div>
      </div>
    );
  };
  const skyboxGroups = [
    ["★ " + t("settings.skyboxFavorites"), skyboxStarred],
    [t("record.skyboxSolidColorOptions"), skyboxSolid],
    [t("record.skyboxBuiltinOptions"), skyboxStandard],
    [t("record.skyboxCustomOptions"), skyboxCustom],
  ];
  const changeSkybox = async nextValue => {
    const next = normalizeRecordingSkyboxId(nextValue);
    shell.setRecordingSkybox?.(next);
    if (!shell.saveRecordingSkybox) return;
    setError(false);
    const label = tr("天空盒", "Skybox");
    const task = () => shell.saveRecordingSkybox(next);
    const run = trackSave ? trackSave(task) : task();
    try { await run; reportSetting(label); }
    catch { setError(true); reportSetting(label, "error"); }
  };
  const warm = {...shell.savedRecordWarmupDefaults,...pending};
  const pov = !!shell.experimentalPovEnabled;
  const native = engine === "hlae";
  const input = inputHudPlacementFromState(warm.input_hud_enabled ?? (pov || !native),warm.input_hud_position);
  const voice = warm.pov_voice_mode == null && !warm.pov_voice_disabled && !pov && native
    ? "all" : normalizePovVoiceMode(warm.pov_voice_mode, warm.pov_voice_disabled === true);
  // Do not transiently disable dock shortcuts or Start Recording while persisting a toggle.
  const disabled = shell.batchRecording || !shell.savedRecordWarmupDefaults;
  const change = async patch => {
    pendingCount.current += 1;
    setPending(prev => ({ ...(prev ?? {}), ...patch }));
    setError(false);
    const task = () => shell.saveQueueWarmup(patch);
    const run = trackSave ? trackSave(task) : (async () => {
      setSaving?.(true);
      try { await task(); }
      finally { setSaving?.(false); }
    })();
    const name = { pov_voice_mode:l.quickVoice, tv_nochat:l.quickChat, spec_show_xray:l.quickXray,
      show_overhead:l.quickOverhead, spec_stats_enabled:l.quickTopHud, input_hud_enabled:l.quickInput,
      pov_teamcounter_numeric:l.quickCount, combat_stats_hud_enabled:l.quickStats }[Object.keys(patch)[0]];
    try { await run; reportSetting(name); }
    catch { setError(true); reportSetting(name, "error"); }
    finally {
      pendingCount.current -= 1;
      if (pendingCount.current === 0) setPending(null);
    }
  };
  const toggler = (key, checked, onChange, locked = false) => prefs[key] && <label
    title={locked ? tr("需要先在录制设置中开启 POV HUD","Requires POV HUD") : undefined}>
    <input type="checkbox" checked={checked} disabled={disabled || locked} onChange={e=>onChange(e.target.checked)}/>
    {l[key]}{locked && " · POV"}
  </label>;
  const title = tr("自定义快捷栏","Customize shortcuts");
  return <div className="ra-tools">
    {(shell.setRecordingSkybox || shell.saveRecordingSkybox) && <label
      title={t(rainSelected ? "record.skyboxRainSelectable" : "record.skyboxSupportedMaps")}>
      {tr("天空", "Sky")}
      <SelectMenu
        className="w-40"
        triggerClassName="!h-[30px] !px-2 !text-[12px]"
        ariaLabel={t("record.skyboxSelectLabel")}
        value={currentSkybox}
        disabled={shell.batchRecording}
        popoverMinWidth={224}
        renderTriggerPrefix={item => renderSkyboxThumb(item, "h-3.5 w-6")}
        renderOptionPrefix={item => renderSkyboxThumb(item, "h-4 w-7")}
        renderOptionPreview={renderSkyboxPreviewCard}
        onChange={e => void changeSkybox(e.target.value)}
      >
        <option value={DEFAULT_RECORDING_SKYBOX}>
          {t(rainSelected ? "record.skyboxRainDefault" : "record.skyboxDefault")}
        </option>
        {skyboxGroups.filter(([, items]) => items.length).map(([groupLabel, items]) => (
          <optgroup key={groupLabel} label={groupLabel}>
            {items.map(item => <option key={item.id} value={item.id}>{skyboxName(item)}</option>)}
          </optgroup>
        ))}
        {isCustomRecordingSkyboxId(currentSkybox) && !selectedSkybox && (
          <option value={currentSkybox} disabled>{t("record.skyboxMissingCustom")}</option>
        )}
      </SelectMenu>
    </label>}
    {prefs.quickVoice && <label title={tr("使用 Demo 内的语音和说话标识，取决于平台是否提供。","Voice and speaking indicators depend on the demo.")}>
      {l.quickVoice}
      <SelectMenu
        className="w-28"
        triggerClassName="!h-[30px] !px-2.5 !text-[12px]"
        ariaLabel={l.quickVoice}
        value={voice}
        disabled={disabled}
        onChange={e=>change({pov_voice_mode:e.target.value})}
      >
        <option value="mute">{tr("不录制","Off")}</option>
        <option value="team">{tr("仅己方","Team")}</option>
        <option value="enemy">{tr("仅对方","Opponents")}</option>
        <option value="all">{tr("双方","Both")}</option>
      </SelectMenu>
    </label>}
    {toggler("quickChat",warm.tv_nochat === false,v=>change({tv_nochat:!v}))}
    {toggler("quickXray",[true,1,"1"].includes(warm.spec_show_xray),v=>change({spec_show_xray:v}))}
    {toggler("quickOverhead",warm.show_overhead === true,v=>change({show_overhead:v}))}
    {toggler("quickTopHud",warm.spec_stats_enabled === true,v=>change({spec_stats_enabled:v}))}
    {prefs.quickInput && <label>{l.quickInput}
      <SelectMenu
        className="w-32"
        triggerClassName="!h-[30px] !px-2.5 !text-[12px]"
        ariaLabel={l.quickInput}
        value={input}
        disabled={disabled}
        onChange={e=>{
          const v=e.target.value;
          change(v==="hidden" ? {input_hud_enabled:false} : {input_hud_enabled:true,input_hud_position:v});
        }}
      >
        <option value="hidden">{tr("隐藏","Hidden")}</option>
        <option value="bottom_center">{tr("底部中央","Bottom")}</option>
        <option value="minimap_below">{tr("小地图下方","Below map")}</option>
        <option value="weapon_right">{tr("右下方","Right")}</option>
      </SelectMenu>
    </label>}
    {toggler("quickCount",pov && !!warm.pov_teamcounter_numeric,v=>change({pov_teamcounter_numeric:v}),!pov)}
    {toggler("quickStats",pov && warm.combat_stats_hud_enabled!==false,v=>change({combat_stats_hud_enabled:v}),!pov)}
    {toggler("quickFps",prefs.showFps,v=>prefs.update("showFps",v,l.quickFps))}
    {error && <span role="alert">{tr("保存失败，请重试","Could not save. Retry.")}</span>}
    <button className="ra-trigger" onClick={()=>dialog.current.showModal()}><SlidersHorizontal size={14}/>{title}</button>
    <dialog className="ra-modal" aria-label={title} ref={dialog}>
      <header><strong>{title}</strong><button className="ra-icon" onClick={()=>dialog.current.close()} aria-label={tr("关闭","Close")}><X size={17}/></button></header>
      <div className="ra-body">
        <p>{tr("勾选要放在录制队列底部的选项。移除快捷方式不会关闭对应功能。","Choose controls for the recording queue. Hiding a control keeps its value.")}</p>
        <ToolPicker/>
        <p>{tr("快捷栏与录制设置同步，修改会自动保存。玩家语音和聊天文字需 Demo 提供对应数据。","Changes sync with recording settings. Voice and text require data in the demo.")}</p>
      </div>
      <footer><span/><button onClick={()=>dialog.current.close()}>{tr("完成","Done")}</button></footer>
    </dialog>
  </div>;
}
