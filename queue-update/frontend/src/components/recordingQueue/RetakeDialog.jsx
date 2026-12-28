import { useState, useEffect, useMemo } from "react";
import { Scissors } from "lucide-react";
import Modal from "../ui/Modal";
import API from "../../api/api";
import { useSkyboxResources } from "../../api/skyboxResources";
import { recordingSkyboxDisplayName } from "../../utils/recordingSkybox";
import { getMapAppearanceWarning } from "../../utils/recordingMapAppearance";
import { recordingCuts, retakeItem, validateCut } from "../../utils/retake";
import { useOpenRecordingEditor } from "../../hooks/useOpenRecordingEditor";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { useT } from "../../i18n/useT";
import { useLocaleStore } from "../../i18n/localeStore";

const button = "inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md border border-cs2-border-subtle px-2 text-xs font-semibold text-cs2-text-secondary hover:bg-cs2-bg-hover disabled:opacity-50";
const input = "h-8 min-w-0 w-full rounded-md border border-cs2-border bg-cs2-bg-input px-2 text-xs text-cs2-text-primary focus:border-cs2-accent";
const keyOf = r => r.recorded_clip_id ?? r.id;

export function RetakeButton({records, disabled}) {
  const openEditor = useOpenRecordingEditor();
  return <CutPicker records={records} onSave={openEditor} disabled={disabled} />;
}

export function CutPicker({records, onSave, disabled, original}) {
  const [snapshot,setSnapshot] = useState(null);
  const en = useLocaleStore(s => s.effectiveLocale === "en");
  if (!records.length && !snapshot) return null;
  return <>
    <button type="button" disabled={disabled} className={button} onClick={() => setSnapshot(records)}
      title={en ? "Choose segments and keep the existing videos" : "逐段选择时间、视角和录制参数，保留原成片"}>
      <Scissors size={13}/>{original ? (en ? "Edit cut" : "调整片段") : (en ? "Choose cuts" : "选段重录")}
    </button>
    {snapshot && <RetakeDialog records={snapshot} original={original} en={en}
      onClose={() => setSnapshot(null)} onSave={items => {setSnapshot(null); onSave(items);}}/>}
  </>;
}

export function EditQueuedCut({item,disabled}) {
  const record = {_queueItem:item, id:item.id, demo_end_tick:item.clipData.free_demo_end};
  return <CutPicker records={[record]} original={item} disabled={disabled} onSave={([updated]) => {
    useRecordingQueue.setState(state => ({queue:state.queue.map(q => q.id === item.id ? updated : q)}));
  }}/>;
}

export function RetakeDialog({records, original, onSave, onClose, en}) {
  const t = useT();
  const tr = (zh,english) => en ? english : zh;
  const initial = useMemo(() => records.flatMap(recordingCuts), [records]);
  const [cuts,setCuts] = useState(initial);
  const [index,select] = useState(0);
  const [sources,setSources] = useState({});
  const skies = useSkyboxResources().items;
  const cut = cuts[index];
  const source = sources[keyOf(cut?.record || {})];
  useEffect(() => {
    const request = new AbortController();
    const queue = [...new Map(initial.map(({record:r})=>[keyOf(r),r])).values()];
    async function load() {
      while (queue.length && !request.signal.aborted) {
        const r = queue.shift(), id = keyOf(r);
        let data;
        try {
          if (original || (!r.recorded_clip_id && r._queueItem)) {
            const q = r._queueItem;
            data = {path:q.demoPath, filename:q.demoFilename, meta:q.matchMeta, has_input:q.demoHasPlayerKeyboardInput};
          } else {
            data = (await API.get("/recorded-clips/" + encodeURIComponent(id) + "/edit-source",
              { signal:request.signal, params:{cuts_only:true} })).data;
          }
        } catch { data = null; }
        if (!request.signal.aborted) setSources(prev => ({...prev,[id]:data?.path ? data : null}));
      }
    }
    for (let i=0;i<3;i++) void load();
    return () => request.abort();
  }, [initial,original]);
  const patch = values => setCuts(rows => rows.map((row,i) => i===index ? {...row,...values} : row));
  const selected = cuts.filter(c => c.checked);
  const invalid = selected.find(c => !sources[keyOf(c.record)] || !validateCut(c,sources[keyOf(c.record)]));
  const settings = cut?.settings || {};
  const players = [...(source?.meta?.all_players || [])];
  const same = p => cut?.player.steamid64 ? p.steamid64 === cut.player.steamid64 : p.name === cut?.player.name;
  if (cut && !players.some(same)) players.unshift(cut.player);
  const bool = [[true,tr("开启","On")],[false,tr("关闭","Off")]];
  function field(key,label,options=bool) {
    return <label key={key} className="grid min-w-0 gap-1">{label}
      <select className={input} aria-label={label} value={String(settings[key] ?? "")}
        onChange={e => {
          const next = {...settings};
          const value = options.find(([value]) => String(value) === e.target.value);
          if (value) next[key]=value[0]; else delete next[key];
          patch({settings:next});
        }}>
        <option value="">{tr("跟随队列","Use queue")}</option>
        {options.map(([value,text]) => <option key={String(value)} value={String(value)}>{text}</option>)}
      </select>
    </label>;
  }
  function timeField(key,title) {
    return <div className="min-w-0 space-y-1">
      <div className="flex justify-between">{title}<span className="font-mono">{(cut[key]/cut.rate).toFixed(2)} s</span></div>
      <div className="flex items-center gap-1">
        <button className={button} onClick={() => patch({[key]:Math.max(2,Number(cut[key])-Math.round(cut.rate/2))})}>−0.5</button>
        <input aria-label={title} type="number" step="1" min="2" className={input+" font-mono"} value={cut[key]}
          onChange={e => patch({[key]:e.target.value === "" ? "" : Number(e.target.value)})}/>
        <button className={button} onClick={() => patch({[key]:Number(cut[key])+Math.round(cut.rate/2)})}>+0.5</button>
      </div>
    </div>;
  }
  const warning = getMapAppearanceWarning(settings.appearance || "default",[cut?.map],en);
  const missing = records.length-new Set(initial.map(c=>c.record)).size;
  return <Modal open onClose={onClose} zIndex={160} maxWidth="max-w-4xl" scope="viewport"
    title={tr("逐段调整录制","Edit recording cuts")} icon={<Scissors size={17}/>}
    subtitle={tr("每段单独导出，保留原成片。录制方式沿用队列。","Separate outputs. Originals are kept. The queue selects the recorder.")}
    contentClassName="flex min-h-0 flex-1 flex-col overflow-y-auto sm:flex-row"
    footer={<div className="flex flex-wrap items-center justify-end gap-2 text-xs">
      {invalid && <span role="status" className="mr-auto text-cs2-amber-on-surface">
        #{cuts.indexOf(invalid)+1} · {sources[keyOf(invalid.record)] === undefined ? tr("读取中…","Loading…") :
          !sources[keyOf(invalid.record)] ? tr("找不到源 Demo，请取消勾选或重新导入","Missing Demo. Deselect or reimport.") :
          tr("请检查时间范围和视角","Check range and POV")}</span>}
      <button className={button} onClick={onClose}>{tr("取消","Cancel")}</button>
      <button className="h-8 rounded-md bg-cs2-accent px-4 font-semibold text-cs2-text-on-accent disabled:opacity-40"
        disabled={!selected.length || !!invalid} onClick={()=>onSave(selected.map(c=>retakeItem(c,sources[keyOf(c.record)],original)))}>
        {original ? tr("保存修改","Save") : tr("加入待录","Queue")+" ("+selected.length+")"}
      </button>
    </div>}>
    {!cut ? <p className="p-5 text-sm">{tr("这份旧素材没有分段时间，请使用「重新录制」或定位 Demo。","No cut timing. Use Record again or open the Demo.")}</p> : <>
      {!original && <aside className="max-h-44 shrink-0 overflow-y-auto border-r border-cs2-border-subtle p-3 sm:max-h-none sm:w-56">
        <button className={button+" mb-2 w-full"} onClick={() => setCuts(cuts.map(c=>({...c,checked:selected.length!==cuts.length})))}>
          {selected.length===cuts.length ? tr("全不选","Clear") : tr("全选","Select all")} · {selected.length}/{cuts.length}
        </button>
        {missing>0 && <p className="mb-2 text-xs text-cs2-amber-on-surface">{missing} {tr("条缺少分段时间","without cuts")}</p>}
        {cuts.map((row,i)=><div key={i} className={"mb-1 flex items-center gap-2 rounded-lg border p-2 text-xs "+(i===index?"border-cs2-accent/60 bg-cs2-accent-soft":"border-transparent hover:bg-cs2-bg-hover")}>
          <input type="checkbox" aria-label={tr("选择片段 ","Select cut ")+(i+1)} className="accent-cs2-accent" checked={row.checked}
            onChange={()=>setCuts(rows=>rows.map((r,j)=>i===j?{...r,checked:!r.checked}:r))}/>
          <button type="button" className="min-w-0 flex-1 text-left" aria-pressed={i===index} onClick={()=>select(i)}>
            <span className="block truncate font-semibold">#{i+1} · {row.player.name || row.player.steamid64}</span>
            <span className="mt-1 block truncate text-[11px] text-cs2-text-muted">{row.map} · R{row.round} · {((row.end-row.start)/row.rate).toFixed(1)} s</span>
            <span className="block truncate text-[11px] text-cs2-text-muted">{row.record.video_info?.filename || row.record.demo_filename || row.record._queueItem?.demoFilename}</span>
          </button>
        </div>)}
      </aside>}
      <div className="min-w-0 flex-1 space-y-4 p-4 text-xs text-cs2-text-secondary sm:overflow-y-auto">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="mr-auto text-sm text-cs2-text-primary">#{index+1} · {tr("视角与时间","POV and timing")}</strong>
          <button className={button} onClick={()=>patch({...initial[index],checked:cut.checked})}>{tr("还原本段","Reset cut")}</button>
          {selected.length>1 && cut.checked && <button className={button} onClick={()=>setCuts(rows=>rows.map(r=>r.checked?{...r,settings:{...settings}}:r))}>{tr("同步参数到已选","Copy settings to selected")}</button>}
        </div>
        <select className={input} aria-label={tr("玩家视角","Player POV")} value={players.findIndex(same)} onChange={e=>patch({player:players[Number(e.target.value)]})}>
          {players.map((p,i)=><option key={i} value={i}>{p.name} {p.steamid64 ? " · "+p.steamid64 : ""}</option>)}
        </select>
        <div className="grid gap-3 lg:grid-cols-2">{timeField("start",tr("开始 Tick","Start tick"))}{timeField("end",tr("结束 Tick","End tick"))}</div>
        <div className="flex flex-wrap justify-between gap-2 border-t border-cs2-border-subtle pt-3">
          <strong className="text-sm text-cs2-text-primary">{tr("录制参数","Capture settings")}</strong>
          <button className="text-cs2-accent" onClick={()=>patch({settings:{}})}>{tr("全部跟随队列","Use queue defaults")}</button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {field("appearance",tr("地图材质","Appearance"),[["default",tr("原版","Original")],["waxed_reflection",tr("打蜡","Waxed")],["rain",tr("下雨","Rain")],["snow",tr("下雪","Snow")],["sleet",tr("雨夹雪","Sleet")]])}
          {field("skybox",tr("天空","Sky"),[["default",tr("默认","Default")],...skies.filter(s=>s.id!=="default").map(s=>[s.id,recordingSkyboxDisplayName(s.id,s.display_name,t)])])}
          {field("fps","HLAE FPS",[60,120,144,240].map(v=>[v,v]))}
          {field("frame_layout",tr("输出画面","Layout"),[["source",tr("按分辨率","Source")],["stretch_4_3",tr("4:3 拉伸","Stretch 4:3")]])}
          {field("resolution",tr("分辨率（非拉伸）","Size (source)"),["1280x720","1920x1080","2560x1440","3840x2160","1280x960","1440x1080"].map(v=>[v,v]))}
          {field("pov_voice_mode",tr("玩家语音","Voice"),[["mute",tr("不录制","Mute")],["team",tr("仅己方","Team")],["enemy",tr("仅对方","Enemy")],["all",tr("全部","All")]])}
          {field("spec_show_xray",tr("X 光","X-ray"))}
          {field("tv_nochat",tr("隐藏聊天","Hide chat"))}
          {field("show_overhead",tr("头顶信息","Overheads"))}
          {field("spec_stats_enabled",tr("顶部装备栏","Top equipment"))}
          {field("hud_showtargetid_hide",tr("隐藏目标名","Hide target ID"))}
          {field("show_fps",tr("显示帧率","FPS counter"))}
          {field("pov_enabled",tr("POV 界面","POV HUD"))}
          {field("pov_teamcounter_numeric",tr("POV 人数显示","POV player count"))}
          {field("combat_stats_hud_enabled",tr("POV 战斗统计","POV stats"))}
          {field("input_hud_enabled",tr("键鼠显示","Input HUD"))}
          {field("input_hud_position",tr("键鼠位置","Input position"),[["bottom_center",tr("底部居中","Bottom")],["minimap_below",tr("雷达下方","Below radar")],["weapon_right",tr("武器右侧","Weapon right")]])}
          {field("input_audio_enabled",tr("键鼠音效","Input sounds"))}
        </div>
        {warning && <p role="status" className="text-cs2-amber-on-surface">{warning}</p>}
      </div>
    </>}
  </Modal>;
}
