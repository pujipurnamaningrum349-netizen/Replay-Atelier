import { useEffect, useState } from "react";
import { Film, Play, X } from "lucide-react";
import { Link } from "react-router-dom";
import API, {getRecordedClipStreamUrl} from "../../api/api";
import Modal from "../ui/Modal";

export function useSimilarRecordings(queue) {
  const [matches,setMatches] = useState({});
  const criteria = JSON.stringify(queue.filter(q=>q.demoPath && !q.crossDemoMerge).map(q=>{
    const c = q.clipData || {};
    const omitted = new Set([...(q.omittedKillTicks || []), ...(!q.keepKillMontage ? (q.omittedFragmentTicks || []) : [])]);
    const ticks = (c.kill_ticks || c.death_ticks || [c.death_tick]).filter(t=>Number.isInteger(t) && !omitted.has(t));
    return {key:q.id, demo_path:q.demoPath, player:q.targetPlayer || c.player_name || "",
      steam:String(q.targetSteamId || ""), ticks:ticks.slice(0,2000), start:c.start_tick || 0, end:c.end_tick || 0};
  }));
  useEffect(()=>{
    const ctrl = new AbortController();
    const timer = setTimeout(async ()=>{
      const queries = JSON.parse(criteria);
      const next = {};
      try {
        for (let i=0;i<queries.length;i+=100) {
          const {data} = await API.post("/recorded-clips/similar",queries.slice(i,i+100),{signal:ctrl.signal});
          if (ctrl.signal.aborted) return;
          Object.assign(next,data);
        }
        setMatches(next);
      } catch { if (!ctrl.signal.aborted) setMatches({}); }
    },120);
    return ()=>{clearTimeout(timer);ctrl.abort();};
  },[criteria]);
  return matches;
}

export function SimilarRecordings({matches,en}) {
  const [preview,setPreview] = useState(null);
  const [dismissedKey,setDismissedKey] = useState("");
  const matchKey = (matches || []).map(m=>m.id).join(",");
  if (!matches?.length || dismissedKey === matchKey) return null;
  return <section className="mb-3 space-y-1 rounded-lg border border-cs2-amber-border bg-cs2-amber-surface p-2.5 text-xs text-cs2-amber-on-surface">
    <div className="flex items-center justify-between gap-2">
      <strong>{en ? "Similar footage already recorded" : "此前录过相似片段"}</strong>
      <button type="button" onClick={()=>setDismissedKey(matchKey)}
        aria-label={en ? "Dismiss similar recording notice" : "关闭相似片段提示"}
        title={en ? "Dismiss" : "关闭提示"}
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors hover:bg-black/10">
        <X size={13} aria-hidden />
      </button>
    </div>
    {matches.map(m=><div key={m.id} className="flex items-center gap-3">
      <span className="min-w-0 flex-1 truncate" title={m.path}>{m.path.split(/[\\/]/).pop()}</span>
      <button className="inline-flex shrink-0 items-center gap-1" onClick={()=>setPreview(m)}><Play size={12}/>{en?"Preview":"预览"}</button>
      <Link className="inline-flex shrink-0 items-center gap-1 hover:underline"
        to={"/generated-media?clip=" + encodeURIComponent(m.id)}>
        <Film size={13}/>{en ? "Show in generated media" : "定位到已生成素材"}
      </Link>
    </div>)}
    {preview && <Modal open scope="viewport" title={en?"Previous take":"旧成片预览"} onClose={()=>setPreview(null)} fillHeight={false}>
      <video controls className="max-h-[65vh] w-full" src={getRecordedClipStreamUrl(preview.id)}/>
    </Modal>}
  </section>;
}
