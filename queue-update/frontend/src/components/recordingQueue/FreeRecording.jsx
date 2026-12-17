import { Link } from "react-router-dom";
import { useRef, useState } from "react";
import { ArrowLeft, Plus, Scissors, X } from "lucide-react";
import SelectMenu from "../ui/SelectMenu";
import { useAppShell } from "../../context/AppShellContext";
import { useLocaleStore } from "../../i18n/localeStore";
import "./recordingTools.css";

export function availableRounds(rows, rate) {
  return (Array.isArray(rows) ? rows : []).flatMap(row => {
    const n = Number(row.round_number ?? row.round);
    const start = Number(row.start_tick ?? row.round_start_tick);
    const end = Number(row.record_end_tick ?? row.end_tick ?? row.round_end_tick);
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || !(n > 0) || end - start < rate) return [];
    return [{ row, n, start, end, length: (end - start) / rate }];
  });
}

function clock(seconds) {
  const tenths = Math.round(seconds * 10);
  return String(Math.floor(tenths / 600)).padStart(2,"0") + ":" +
    ((tenths % 600) / 10).toFixed(1).padStart(4,"0");
}

export function freeRange(round, rate, from, to) {
  if (!round || from === "" || to === "" || !(+from >= 0 && +to <= round.length && +to - +from >= 0.99999)) return null;
  const start = round.start + Math.round(+from * rate);
  const end = round.start + Math.round(+to * rate);
  return { start, end, rate, label: clock(+from) + " – " + clock(+to) };
}

export function killRangeSeconds(round, killEvents, fromIndex, toIndex, rate, preSec = 3, postSec = 2) {
  if (!round || !Array.isArray(killEvents) || !killEvents.length || !(rate > 0)) return null;
  const rawStart = Number(fromIndex);
  const rawEnd = Number(toIndex);
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return null;
  const startIdx = Math.max(0, Math.min(killEvents.length - 1, Math.min(rawStart, rawEnd)));
  const endIdx = Math.max(startIdx, Math.min(killEvents.length - 1, Math.max(rawStart, rawEnd)));
  const startTime = (killEvents[startIdx].tick - round.start) / rate;
  const endTime = (killEvents[endIdx].tick - round.start) / rate;
  const maxLen = Math.floor(round.length * 10) / 10;
  const from = Math.max(0, Math.min(maxLen, startTime - preSec)).toFixed(1);
  let to = Math.max(+from, Math.min(maxLen, endTime + postSec)).toFixed(1);
  if (+to - +from < 1) {
    to = Math.min(maxLen, +from + 1).toFixed(1);
  }
  return { from, to, startIdx, endIdx };
}

function roundKillEvents(r) {
  if (!r) return [];
  return (r.row?.events || []).filter(
    e => e.tick >= r.start && e.tick <= r.end && (e.record_type || e.type) === "kill"
  );
}

export default function FreeRecording({ player }) {
  const s = useAppShell();
  const en = useLocaleStore(st => st.effectiveLocale) === "en";
  const tr = (zh, english) => en ? english : zh;
  const rate = Number(s.matchMeta?.tick_rate) || 64;
  const source = availableRounds(s.roundTimeline, rate);
  const demoEnd = Number(s.matchMeta?.demo_end_tick) || Math.max(0, ...source.map(r=>r.end));
  // Reserve the same EOF safety margin as the recording planner.
  const rounds = source.map(r => {
    const end = Math.min(r.end,demoEnd - Math.floor(1.5 * rate));
    return { ...r, end, length:(end-r.start)/rate };
  }).filter(r=>r.length>=1);
  const dialog = useRef(null);
  const [number,setNumber] = useState(null);
  const round = rounds.find(r => r.n === number);
  const [from,setFrom] = useState(0);
  const [to,setTo] = useState(0);
  const [killFromIdx,setKillFromIdx] = useState(0);
  const [killToIdx,setKillToIdx] = useState(0);
  const range = freeRange(round,rate,from,to);
  const title = tr("自由录制","Free recording");
  const name = player || s.matchMeta?.target_player || s.currentActivePlayer;
  const killEvents = roundKillEvents(round);
  const select = r => {
    const kills = roundKillEvents(r);
    setNumber(r.n);
    setFrom(0);
    setTo(Math.floor(r.length * 10) / 10);
    setKillFromIdx(0);
    setKillToIdx(Math.max(0, kills.length - 1));
  };
  const applyKillRange = (targetRound, sIdx, eIdx) => {
    const kills = roundKillEvents(targetRound);
    const computed = killRangeSeconds(targetRound, kills, sIdx, eIdx, rate);
    if (!computed) return;
    setNumber(targetRound.n);
    setFrom(computed.from);
    setTo(computed.to);
    setKillFromIdx(computed.startIdx);
    setKillToIdx(computed.endIdx);
  };
  const enqueueFullRound = targetRound => {
    if (!targetRound?.row) return;
    s.handleAddTimelineRoundToQueue(targetRound.row);
    dialog.current?.close();
  };
  const events = (round?.row.events || []).filter(e => e.tick >= round.start && e.tick <= round.end && ["kill","death"].includes(e.record_type || e.type));
  const percent = v => Math.min(100, Math.max(0, Number(v || 0) / round.length * 100)) + "%";
  const field = (label, value, set) => <label className="ra-time">{label}
    <input type="number" min="0" max={round.length} step="0.1" value={value}
      onChange={e=>set(e.target.value)} />{tr("秒","s")}</label>;
  return <>
    <button className="ra-trigger" type="button" onClick={()=>{setNumber(null);dialog.current.showModal();}}>
      <Scissors size={14}/>{title}
    </button>
    <dialog ref={dialog} className="ra-modal" aria-label={title}>
      <header>
        {round && <button type="button" className="ra-trigger" onClick={()=>setNumber(null)}><ArrowLeft size={14}/>{tr("重选回合","Rounds")}</button>}
        <strong>{title}</strong>
        <button className="ra-icon" aria-label={tr("关闭","Close")} onClick={()=>dialog.current.close()}><X size={18}/></button>
      </header>
      {!rounds.length ? <div className="ra-body">
        <p>{tr("请先在 Demo 分析中选择玩家并完成解析。","Select and analyze a player in Demo Analysis first.")}</p>
        <Link className="ra-trigger" to="/library" onClick={()=>dialog.current.close()}>{tr("前往 Demo 库","Open Demo library")}</Link>
      </div> : <div className="ra-body">
        <div className="ra-context">{s.matchMeta?.map_name}　·　{name}　·　{s.currentFilename}</div>
        {!round ? <>
          <h3>{tr("1 / 2　选择回合","1 / 2　Select a round")}</h3>
          <div className="ra-rounds">
            {rounds.map(r=>{
              const rKills = roundKillEvents(r);
              return <div key={r.n} className="ra-round-card">
                <button type="button" className="ra-round-main" onClick={()=>select(r)}>
                  <strong>{en ? "Round " + r.n : "第 " + r.n + " 回合"}</strong>
                  <span>{Math.round(r.length)}s　{r.row.player_stats?.kills ?? r.row.summary?.kills ?? rKills.length}{tr(" 杀"," K")}</span>
                </button>
                <div className="ra-round-actions">
                  <button type="button" className="ra-mini-btn" onClick={()=>enqueueFullRound(r)}>{tr("录整回合","Full round")}</button>
                  {rKills.length >= 2 && <button type="button" className="ra-mini-btn" onClick={()=>applyKillRange(r, 0, rKills.length - 1)}>{tr("第1杀→末杀","1st→Last")}</button>}
                </div>
              </div>;
            })}
          </div>
        </> : <>
          <h3>{en ? "2 / 2　Round " + number + " · Select a range" : "2 / 2　第 " + number + " 回合 · 选择录制区间"}</h3>
          <p>{tr("从本回合可操作时开始计时。拖动两端或输入秒数，最短 1 秒。","Time starts when the round goes live. Drag both handles or enter seconds. Minimum 1 second.")}</p>
          <div className="ra-track">
            <div style={{left:percent(from),right:"calc(100% - "+percent(to)+")"}}/>
            {events.map((e,i)=><i key={i} style={{left:percent((e.tick-round.start)/rate)}}/>)}
            {[true,false].map(left=><input type="range" key={String(left)} min={0} max={Math.floor(round.length*10)/10} step={0.1}
              aria-label={left ? tr("拖动起点","Drag start") : tr("拖动终点","Drag end")}
              value={left ? from : to} style={{zIndex:left && +from>round.length/2 ? 3 : 2}}
              onChange={e=>left ? setFrom(Math.min(+e.target.value,Math.max(0,+to-1)).toFixed(1)) :
                setTo(Math.max(+e.target.value,Math.min(Math.floor(round.length*10)/10,+from+1)).toFixed(1))} />)}
          </div>
          <div className="ra-times"><span>00:00.0</span><span>{clock(round.length)}</span></div>
          <div className="ra-fields">
            {field(tr("开始","Start"),from,setFrom)}<span>–</span>{field(tr("结束","End"),to,setTo)}
            <button type="button" className="ra-trigger" onClick={()=>select(round)}>{tr("整回合","Full round")}</button>
            {killEvents.length >= 2 && <button type="button" className="ra-trigger" onClick={()=>applyKillRange(round, 0, killEvents.length - 1)}>{tr("第 1 杀 → 末杀","1st → Last kill")}</button>}
          </div>
          {killEvents.length >= 2 && <div className="ra-fields" data-testid="free-kill-range-bar">
            <span className="text-xs font-medium text-cs2-text-secondary">{tr("连续击杀区间","Kill span")}</span>
            <SelectMenu
              className="w-28"
              triggerClassName="!h-[30px] !px-2.5 !text-[12px]"
              ariaLabel={tr("起始击杀","From kill")}
              value={String(Math.min(killFromIdx, killEvents.length - 1))}
              onChange={e=>applyKillRange(round, Number(e.target.value), killToIdx)}
            >
              {killEvents.map((_, idx) => <option key={idx} value={String(idx)}>{en ? `Kill ${idx + 1}` : `第 ${idx + 1} 杀`}</option>)}
            </SelectMenu>
            <span>→</span>
            <SelectMenu
              className="w-36"
              triggerClassName="!h-[30px] !px-2.5 !text-[12px]"
              ariaLabel={tr("结束击杀","To kill")}
              value={String(Math.min(killToIdx, killEvents.length - 1))}
              onChange={e=>applyKillRange(round, killFromIdx, Number(e.target.value))}
            >
              {killEvents.map((_, idx) => <option key={idx} value={String(idx)}>{en ? `Kill ${idx + 1}${idx === killEvents.length - 1 ? " (Last)" : ""}` : `第 ${idx + 1} 杀${idx === killEvents.length - 1 ? "（末杀）" : ""}`}</option>)}
            </SelectMenu>
          </div>}
          {events.some(e=>(e.record_type || e.type)==="death" && +to>(e.tick-round.start)/rate+2) &&
            <p className="text-cs2-amber-on-surface">{tr("所选区间包含死亡后的画面，视角可能切换到队友。","The selection extends beyond death and may switch to a teammate.")}</p>}
          {!!events.length && <><p>{tr("快速定位 · 点击事件选取前 3 秒到后 2 秒，可继续微调。","Select an event for 3s before and 2s after, then fine-tune.")}</p>
            <div className="ra-fields">{events.map((e,i)=>{
              const time=(e.tick-round.start)/rate;
              const type=e.record_type || e.type;
              return <button type="button" className="ra-trigger" key={i} onClick={()=>{
                setFrom(Math.max(0,time-3).toFixed(1));
                setTo(Math.min(Math.floor(round.length*10)/10,time+2).toFixed(1));
              }}>{clock(time)} · {type==="kill"?tr("击杀","Kill"):type==="death"?tr("死亡","Death"):tr("事件","Event")}</button>;
            })}</div></>}
          </>}
      </div>}
      {round && <footer><span aria-live="polite">{range ? range.label + "　·　" + (+to-+from).toFixed(1) + "s" : tr("请检查起止时间，至少选择 1 秒。","Check the range. Select at least 1 second.")}</span>
        <div className="ra-fields">
          <button type="button" className="ra-trigger" onClick={()=>enqueueFullRound(round)}>{tr("录整回合","Full round")}</button>
          <button type="button" disabled={!range} onClick={()=>{if(range){s.handleAddTimelineRoundToQueue(round.row,{...range,demoEnd});dialog.current.close();}}}><Plus size={15}/>{tr("加入队列","Add to queue")}</button>
        </div>
      </footer>}
    </dialog>
  </>;
}
