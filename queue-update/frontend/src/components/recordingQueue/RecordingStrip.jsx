import { Link } from "react-router-dom";
import { X, Radio, CircleCheck, CircleAlert } from "lucide-react";
import { useRecordingPreferences } from "../../stores/recordingPreferences";
import { useLocaleStore } from "../../i18n/localeStore";

export default function RecordingStrip({ engine, count, waiting, notice, dismiss, open, stopping, hasResult }) {
  const p = useRecordingPreferences();
  const en = useLocaleStore(s=>s.effectiveLocale)==="en";
  if (!engine && (!notice || notice.hidden)) return null;
  const action = "shrink-0 rounded-md px-2 py-1 font-semibold text-cs2-accent hover:bg-cs2-accent/10";
  return <div role="status" className={"flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-cs2-border bg-cs2-bg-card px-4 text-xs text-cs2-text-secondary " +
    (engine ? "border-b py-1.5" : "fixed right-5 top-5 z-[130] max-w-[calc(100vw-2.5rem)] rounded-xl border py-3 shadow-xl")}>
    {engine ? <>
      <Radio size={15} className="animate-pulse text-cs2-accent"/>
      <strong className="text-cs2-text-primary">{engine.toUpperCase()} · {stopping ? (en?"Stopping":"正在停止") : (en?"Recording":"正在录制")} × {count}</strong>
      <Link className="hover:text-cs2-accent" to="/queue">{en?"Waiting":"待录"} {waiting}</Link>
      <label className={"ml-auto flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 transition-colors " + (p.autoNext ? "bg-cs2-accent/15 font-semibold text-cs2-accent" : "text-cs2-text-secondary hover:text-cs2-text-primary")}><input type="checkbox" className="accent-cs2-accent" checked={p.autoNext} onChange={e=>p.update("autoNext",e.target.checked)}/>{en?"Auto-start next":"自动接续"}</label>
      <button className={action} onClick={open}>{en?"Progress":"查看进度"}</button>
    </> : <>
      {notice.outcome==="success" ? <CircleCheck size={15} className="text-cs2-emerald-on-surface"/> : <CircleAlert size={15} className="text-cs2-amber-on-surface"/>}
      <strong className="text-cs2-text-primary">{(en ? {success:"Finished",failure:"Check recording",stopped:"Stopped"} : {success:"录制完成",failure:"录制需要检查",stopped:"录制已停止"})[notice.outcome]}</strong>
      <span>{en?"Saved":"已保存"} {notice.saved} · {en?"Waiting":"待录"} {waiting}</span>
      {notice.stockWeatherCount > 0 && (
        <span className="text-cs2-amber-on-surface">{en ? `Default weather used for ${notice.stockWeatherCount}` : `${notice.stockWeatherCount} 条使用原版天气`}</span>
      )}
      <span className="ml-auto"/>
      {notice.saved > 0 && <Link to="/generated-media" onClick={dismiss} className={action}>{en?"Videos":"查看素材"}</Link>}
      {hasResult ? <button onClick={open} className={action}>{en?"Results":"查看结果"}</button> : <Link className={action} to="/queue">{en?"Queue":"查看队列"}</Link>}
      <button className="rounded p-1 hover:bg-cs2-bg-hover" onClick={dismiss} aria-label={en?"Dismiss":"关闭提醒"}><X size={15}/></button>
    </>}
  </div>;
}
