import { pointMenu } from "../ui/workspacePosition";
import { insertIndex, dropAfter, nearestCard } from "../../utils/dropPosition";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GripVertical, RotateCcw } from "lucide-react";
import { useLocaleStore } from "../../i18n/localeStore";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { queueKillEvents, omittedQueueKillTicks } from "../../utils/queueKillSelection";

const scopeOf = s => s.fragment_tick == null ? "montage" : "fragment";
const replay = s => s.source_type === "death"
  ? s.perspective === "killer"
  : (s.perspective === "victim" && !s.posthumous_kill);

export function useSegmentEditing(item, blocks, disabled, clear) {
  const [menu,setMenu] = useState(null);
  const dragged = useRef(null);
  const [over,setOver] = useState(null);
  const en = useLocaleStore(s=>s.effectiveLocale==="en");
  const update = useRecordingQueue(s=>s.updateQueueEdit);
  const toggle = useRecordingQueue(s=>s.toggleQueuedKill);
  const layout = item.segmentLayout || {};
  const segments = blocks.map(b=>b.segment).filter(s=>s?.pacing_key);
  const scopes = item.keepKillMontage ? ["montage","fragment"] : [item.separateKills?"fragment":"montage"];
  const edited = scopes.some(k=>layout[k]?.order?.length || layout[k]?.hidden?.length);
  useEffect(()=>{
    if (!menu) return;
    const close = () => setMenu(null);
    const escape = e => { if (e.key === "Escape") close(); };
    window.addEventListener("pointerdown",close);
    window.addEventListener("workspace-resize",close);
    const wheel = e=>{ if (!e.target.closest?.('[role="menu"]')) close(); };
    window.addEventListener("wheel",wheel,true);
    window.addEventListener("keydown",escape);
    return ()=>{
      window.removeEventListener("pointerdown",close);
      window.removeEventListener("workspace-resize",close);
      window.removeEventListener("wheel",wheel,true);
      window.removeEventListener("keydown",escape);
    };
  },[menu]);
  useEffect(()=>setMenu(null),[item.id, disabled]);
  const save = (scope,patch) => {
    clear();
    setMenu(null);
    update(item.id,"segmentLayout",scope,{...layout[scope],...patch});
  };
  function placement(from,to,after) {
    if (!from || disabled || !to || scopeOf(from)!==scopeOf(to)) return;
    const scope = scopeOf(from);
    const parts = segments.filter(s=>scopeOf(s)===scope);
    const i = parts.indexOf(from), j = parts.indexOf(to);
    if (i<0 || j<0 || i===j) return;
    const trailing = after ?? (i < j);
    let edge=to;
    // Replays move with their standalone file when crossing file boundaries.
    if (scope==="fragment" && from.fragment_tick!==to.fragment_tick) {
      const group = parts.filter(p=>p.fragment_tick===to.fragment_tick);
      edge = trailing ? group[group.length-1] : group[0];
      const ticks = [...new Set(parts.map(s=>s.fragment_tick))];
      const src = ticks.indexOf(from.fragment_tick);
      const dest = insertIndex(src,ticks.indexOf(to.fragment_tick),trailing);
      if (src===dest) return;
      ticks.splice(src,1);
      ticks.splice(dest,0,from.fragment_tick);
      parts.sort((a,b)=>ticks.indexOf(a.fragment_tick)-ticks.indexOf(b.fragment_tick));
    } else {
      const dest=insertIndex(i,j,trailing);
      if (i===dest) return;
      parts.splice(i,1);
      parts.splice(dest,0,from);
    }
    return {scope, order:parts.map(s=>s.pacing_key), key:edge.pacing_key, side:trailing?"right":"left"};
  }
  function move(from,to) {
    const pos=placement(from,to);
    if (pos) save(pos.scope,{order:pos.order});
  }
  const finish=()=>{ setOver(null); dragged.current=null; };
  function dropPosition(e) {
    if (!dragged.current) return;
    e.preventDefault();
    e.stopPropagation();
    const node=nearestCard(e.currentTarget,e.clientX,e.clientY);
    if (!node) return;
    const from=segments.find(p=>p.pacing_key===dragged.current);
    const to=segments.find(p=>p.pacing_key===node.dataset.segment);
    return placement(from,to,dropAfter(e,true,node));
  }
  const strip={
    onDragOver:e=>{
      const pos=dropPosition(e);
      setOver(old=>old?.key===pos?.key && old?.side===pos?.side ? old : pos || {});
    },
    onDragLeave:e=>{ if (!e.currentTarget.contains(e.relatedTarget)) setOver(dragged.current?{}:null); },
    onDrop:e=>{
      const pos=dropPosition(e);
      finish();
      if (pos) save(pos.scope,{order:pos.order});
    },
  };
  const bind = ({segment:s,label}) => !s?.pacing_key || disabled ? {} : {
    draggable:true,
    "data-segment":s.pacing_key,
    "data-moving":dragged.current===s.pacing_key || undefined,
    "data-insert":over?.key===s.pacing_key ? over.side : undefined,
    onDragStart:e=>{
      e.stopPropagation();
      dragged.current=s.pacing_key;
      setOver({});
      e.dataTransfer.effectAllowed="move";
      e.dataTransfer.setData("text/plain",s.pacing_key);
    },
    onDragEnd:finish,
    onContextMenu:e=>{
      e.preventDefault(); e.stopPropagation();
      setMenu({s,label,x:e.clientX,y:e.clientY});
    },
  };
  const choice = "block w-full rounded-md px-2 py-2 text-left hover:bg-cs2-bg-hover disabled:opacity-40";
  const removed = new Set(omittedQueueKillTicks(item));
  const events = queueKillEvents(item.clipData).filter(e=>!removed.has(e.tick));
  const popup = menu && segments.includes(menu.s) && (() => {
    const {s,label,x,y}=menu, scope=scopeOf(s);
    const parts=segments.filter(p=>scopeOf(p)===scope);
    const i=parts.indexOf(s);
    const targets = events.filter(e=>s.anchor_ticks.includes(e.tick));
    const canRemove = targets.length<events.length && !(scope==="montage" && item.keepKillMontage);
    return createPortal(<div role="menu" onPointerDown={e=>e.stopPropagation()} style={pointMenu(x,y,224,224)}
      className="fixed z-[300] max-h-56 w-56 overflow-y-auto rounded-xl border border-cs2-border bg-cs2-bg-card p-1.5 text-xs text-cs2-text-primary shadow-xl">
      <p className="truncate px-2 py-1.5 font-semibold text-cs2-text-muted">{label}</p>
      <button className={choice} disabled={!i} onClick={()=>move(s,parts[i-1])}>{en?"Move earlier":"前移一段"}</button>
      <button className={choice} disabled={i===parts.length-1} onClick={()=>move(s,parts[i+1])}>{en?"Move later":"后移一段"}</button>
      {replay(s) ? <button className={choice+" text-cs2-rose-on-surface"} onClick={()=>{
        save(scope,{hidden:[...(layout[scope]?.hidden??[]),{key:s.pacing_key,label}]});
      }}>{en ? (s.source_type === "death" ? "Remove this killer POV" : "Remove this replay") : (s.source_type === "death" ? "只移除此击杀者视角" : "只移除此受害者视角")}</button> :
      scope==="montage" && item.keepKillMontage ? <p className="p-2 text-cs2-text-muted">{en?"Use separate clips to edit individual kills.":"集锦保留全部击杀，切换为仅集锦可单独移除。"}</p> :
      events.length > 0 ? <>
        {targets.length>1 && <button className={choice} disabled={!canRemove} onClick={()=>{targets.forEach(e=>toggle(item.id,e.tick));clear();setMenu(null);}}>{en?"Remove segment":"移除整段击杀"}</button>}
        {targets.map(e=><button key={e.tick} disabled={events.length<=1} className={choice+" text-cs2-rose-on-surface"} onClick={()=>{toggle(item.id,e.tick);clear();setMenu(null);}}>{en?"Remove kill ":"移除击杀 "}{e.ordinals.join("、")} · {e.names.join("、")}</button>)}
        {events.length<=1 && <p className="p-2 text-cs2-text-muted">{en?"Keep at least one kill":"至少保留一次击杀"}</p>}
      </> : null}
    </div>,document.body);
  })();
  const controls = (segments.length>1 || edited || segments.some(replay)) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-cs2-text-muted">
    <span className="inline-flex items-center gap-1"><GripVertical size={13}/>{en?"Drag to reorder · Right-click to remove":"拖动片段排序 · 右键移除击杀或单个回看"}</span>
    {scopes.map(scope=>layout[scope]?.order?.length>0 && <button key={scope} disabled={disabled} className="text-cs2-accent" onClick={()=>save(scope,{order:[]})}>{scope==="fragment"?(en?"Reset file order":"恢复单片顺序"):(en?"Reset order":"恢复集锦顺序")}</button>)}
    {scopes.flatMap(scope=>(layout[scope]?.hidden??[]).map(h=><button disabled={disabled} key={scope+h.key} className="inline-flex items-center gap-1 rounded border border-cs2-border px-2 py-1 hover:text-cs2-accent" onClick={()=>save(scope,{hidden:layout[scope].hidden.filter(v=>v.key!==h.key)})}>
      <RotateCcw size={11}/>{en?"Restore ":"恢复 "}{h.label}
    </button>))}
    {popup}
  </div>;
  return {bind, strip, controls, summary:edited && segments.length ? (en?"Custom sequence · ":"自定义顺序 · ")+segments.length+(en?" shots · ":" 段 · ")+segments.filter(replay).length+(en?" replays":" 个回看") : null};
}
