import { mediaEdits, rebuildMediaEdit } from "../../utils/recordAgain";
import { useOpenRecordingEditor } from "../../hooks/useOpenRecordingEditor";
import { Link, useInRouterContext } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Clock3, Play, Layers3, Folder, RotateCcw } from "lucide-react";
import API, { getRecordedClipStreamUrl } from "../../api/api";
import Modal from "../ui/Modal.jsx";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { clipTypeI18nKey, normalizeClipType } from "../../utils/montageUtils";
import { splitTagEntries, useTagPreferences } from "../../stores/clipTagPreferences.js";
import { recordingSkyboxDisplayName } from "../../utils/recordingSkybox.js";
import { MontageVideoActions, MontageVideoInfo, VideoPreview } from "./MontageVideoFile.jsx";
import { RecordAgainDeleteDialog } from "./RecordAgainPolicyBanner.jsx";
import { useRecordingPreferences } from "../../stores/recordingPreferences";

function RecordAgainButton({item,en,onError,onChanged}) {
  const openRecordingEditor = useOpenRecordingEditor();
  const [loading,setLoading] = useState(false);
  const [pendingItems, setPendingItems] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const current = useRef(null);
  useEffect(()=>()=>current.current?.abort(),[item.id]);

  const [choiceError, setChoiceError] = useState("");
  async function finalizeRestore(items, mode, remember = false) {
    if (deleting) return;
    setChoiceError("");
    if (mode === "delete") {
      setDeleting(true);
      try {
        const { data } = await API.delete("/montage/videos/recorded/" + encodeURIComponent(String(item.id)));
        if (data?.deleted !== true) throw new Error("Deletion unconfirmed");
        onChanged?.({ id: item.id, deleted: true, old_path: data.old_path || item.output_path });
      } catch (error) {
        const detail = error?.response?.data?.detail;
        const message = typeof detail === "string" ? detail : (en ? "Could not delete the old recording. Try again." : "删除旧素材失败，请稍后重试。");
        if (pendingItems) setChoiceError(message);
        else onError(message);
        return;
      } finally {
        setDeleting(false);
      }
    }
    if (remember) useRecordingPreferences.getState().update("recordAgainDeleteOld", mode);
    setPendingItems(null);
    openRecordingEditor(items);
  }

  async function restore() {
    if (current.current || deleting) return;
    const request = new AbortController();
    current.current = request;
    setLoading(true);
    onError("");
    try {
      // A cached edit may outlive its Demo. Verify the source before offering to remove the video.
      const { data } = await API.get("/recorded-clips/"+item.id+"/edit-source", { signal: request.signal });
      if (request.signal.aborted) return;
      if (!data?.path) {
        onError(en ? "Source Demo missing. Import it again." : "找不到原始 Demo，请重新导入后再试。");
        return;
      }
      const cached = mediaEdits(item, data);
      const items = cached?.length
        ? cached.map(q => ({ ...q, demoPath: data.path }))
        : rebuildMediaEdit(item, data);
      if (!items.length) {
        onError(en ? "No editable cuts. Open the source Demo and select the round again." : "未找到可恢复的片段，请点击「定位 Demo」重新选择回合。");
        return;
      }
      const policy = useRecordingPreferences.getState().recordAgainDeleteOld || "ask";
      if (policy === "ask") {
        setPendingItems(items);
        return;
      }
      await finalizeRestore(items, policy);
    } catch (error) {
      if (!request.signal.aborted) onError(error.response?.status===409
        ? (en?"Source Demo missing. Import it again.":"找不到原始 Demo，请重新导入后再试。")
        : (en?"Could not restore the clip. Try again.":"暂时无法恢复片段，请稍后重试。"));
    } finally {
      current.current = null;
      if (!request.signal.aborted) setLoading(false);
    }
  }
  const clipName = item.video_info?.filename || item.output_path?.split(/[\\/]/).pop() || "";
  return <>
    <button type="button" disabled={loading || deleting} onClick={restore}
      title={en?"Adjust in the recording queue before starting":"返回录制队列调整，不会自动开录"}
      className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-accent/35 bg-cs2-accent-soft px-2 text-xs font-semibold text-cs2-accent hover:border-cs2-accent disabled:opacity-70">
      <RotateCcw size={13} aria-hidden="true" className={loading?"animate-spin":""}/>{en?"Record again":"重新录制"}
    </button>
    {pendingItems && <RecordAgainDeleteDialog
      open
      clipName={clipName}
      busy={deleting}
      error={choiceError}
      onCancel={() => { if (!deleting) { setChoiceError(""); setPendingItems(null); } }}
      onChoose={(mode, remember) => void finalizeRestore(pendingItems, mode, remember)}
    />}
  </>;
}

function localDate(value) {
  const d = new Date(value);
  if (!value || !Number.isFinite(d.valueOf())) return "—";
  const pad = n => String(n).padStart(2, "0");
  return [d.getFullYear(), pad(d.getMonth()+1), pad(d.getDate())].join("-") + " " +
    [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(":");
}

export function recordingTitle(item, en, fallback) {
  const kills = Number(item.kill_count);
  if (!(kills > 0)) return fallback;
  const count = en ? kills + (kills === 1 ? " kill" : " kills") : kills + " 杀";
  if (item.category !== "highlight" || item.source_rounds?.length > 1) return fallback + " · " + count;
  if (kills === 5) return en ? "ACE · 5 kills" : "五杀 (ACE)";
  return en ? count : ["", "单杀", "双杀", "三杀", "四杀"][kills] || count;
}

export default function RecordedVideoRow({ item, categories, onChanged, onDateChanged }) {
  const t = useT();
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [expanded, setExpanded] = useState(false);
  const [seek, setSeek] = useState(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dateError, setDateError] = useState(false);
  const inRouter = useInRouterContext();
  const [restoreError,setRestoreError] = useState("");
  const matchTime = item.match_date ? localDate(item.match_date) : item.estimated_match_date
    ? localDate(item.estimated_match_date).slice(0,16) : (en ? "Unknown" : "未记录");
  async function saveDate(e) {
    e.preventDefault();
    if (saving) return;
    const value = new Date(e.currentTarget.elements.matchTime.value);
    if (!Number.isFinite(value.valueOf())) return setDateError(true);
    setSaving(true);
    try {
      await API.patch("/demos/" + item.library_demo_id + "/match-date", { match_date: value.toISOString() });
      setEditing(false);
      onDateChanged?.();
    } catch { setDateError(true); }
    finally { setSaving(false); }
  }
  const order = useTagPreferences(s => s.order);
  const name = item.video_info?.filename || item.output_path?.split(/[\\/]/).pop();
  const type = t(clipTypeI18nKey(normalizeClipType(item)));
  const title = recordingTitle(item, en, type);
  const tags = (Array.isArray(item.context_tags) ? item.context_tags : [])
    .filter(tag => typeof tag === "string" && tag !== title && !/^(五杀|四杀|三杀|双杀)/.test(tag));
  const { visibleTags, hiddenTags } = splitTagEntries(tags.map(tag => [tag, 1]), order);
  const segments = item.planned_segments?.length || item.segment_results?.length;
  const style = segments > 1 ? (en ? segments + " segments" : segments + " 段拼接")
    : segments === 1 ? (en ? "Continuous" : "连续录制") : "";
  const rounds = Array.isArray(item.source_rounds) ? item.source_rounds : item.round ? [item.round] : [];
  const engine = item.recording_engine?.toUpperCase();
  const label = item.recording_task_at ? (en ? "Task started" : "开始录制") : (en ? "Saved" : "保存于");
  const markers = Array.isArray(item.kill_markers)
    ? item.kill_markers.filter(m => m && Number.isFinite(Number(m.video_sec)))
    : [];
  const scene = [
    item.skybox_id && item.skybox_id !== "default" && recordingSkyboxDisplayName(item.skybox_id, item.skybox_name, t),
    item.map_material_id === "waxed_reflection" && t("record.mapMaterialWaxedReflection"),
    item.weather_effect_id === "rain" && (en ? "Rain" : "下雨"),
  ].filter(Boolean).join(" · ");
  const details = [
    ["Demo", item.demo_filename || item.demo_path],
    [en ? "Saved" : "保存时间", localDate(item.created_at)],
    [en ? "Type" : "片段类型", type],
    [en ? "Scene settings" : "场景设置", scene || (item.skybox_id === "default" && (en ? "Map defaults" : "地图默认"))],
    ["HUD", typeof item.pov_hud_enabled === "boolean" ? (item.pov_hud_enabled ? (en ? "On" : "开启") : (en ? "Off" : "关闭")) : ""],
    [en ? "File" : "文件位置", item.output_path],
    [en ? "Tags" : "片段标签", [...visibleTags, ...hiddenTags].map(([tag]) => tag).join("　")],
    [en ? "Victims" : "击杀目标", !markers.length && Array.isArray(item.victims) && item.victims.join("、")],
  ];
  return (
    <article className="min-w-0 rounded-xl border border-cs2-border-subtle bg-cs2-bg-hover px-4 py-3 text-cs2-text-primary" data-media-id={item.id}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="rounded-md bg-cs2-accent/10 px-2 py-1 text-sm font-bold text-cs2-accent">{title}</h3>
          {item.player_name && <strong className="max-w-52 truncate text-sm" title={item.player_name}>{item.player_name}</strong>}
          <span className="text-xs text-cs2-text-secondary">{[item.map_name, rounds.length && rounds.length <= 4 ? rounds.map(r => en ? "R" + r : "第 " + r + " 回合").join(" / ") : ""].filter(Boolean).join(" · ")}</span>
          {visibleTags.slice(0,2).map(([tag]) => <span key={tag} className="rounded border border-cs2-border px-1.5 py-0.5 text-[11px] text-cs2-text-secondary">{tag}</span>)}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-cs2-text-secondary">
          <span className="flex items-center gap-1.5">{en ? "Match time" : "比赛时间"} {matchTime}
            {item.library_demo_id && <button type="button" title={t("match.editDate")} className="text-cs2-accent hover:underline"
              onClick={() => { setDateError(false); setEditing(true); }}>
              {item.match_date ? (en ? "Edit" : "修改") : (en ? "Add" : "补录")}
            </button>}
          </span>
          <span className="flex items-center gap-1.5"><Clock3 size={13} />{label} {localDate(item.recording_task_at || item.created_at)}</span>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0 flex-[1_1_19rem]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {(engine || style) && <span className="flex items-center gap-1 text-[11px] font-semibold text-cs2-text-secondary"><Layers3 size={13} />{[engine, style].filter(Boolean).join(" · ")}</span>}
            <MontageVideoInfo item={item} showName={false} showDate={false} />
          </div>
          <div className="mt-1.5 flex min-w-0 items-center gap-2 text-xs">
            {item.video_category && <span className="inline-flex max-w-[45%] items-center gap-1 rounded-md bg-cs2-accent-soft px-1.5 py-0.5 text-cs2-accent" title={item.output_path}>
              <Folder size={13} className="shrink-0"/><span className="truncate">{item.video_category}</span>
            </span>}
            <span className="truncate font-medium text-cs2-text-secondary" title={item.output_path}>{name}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {inRouter && <RecordAgainButton item={item} en={en} onError={setRestoreError} onChanged={onChanged} />}
          {inRouter && item.library_demo_id && <Link to={"/library?demo="+item.library_demo_id}
            className="rounded-md border border-cs2-border-subtle px-2.5 py-1 text-xs font-semibold text-cs2-text-secondary hover:border-cs2-accent hover:text-cs2-accent">{en?"Source demo":"定位 Demo"}</Link>}
          <MontageVideoActions item={item} kind="recorded" categories={categories} onChanged={onChanged} playOnOpen />
          <button type="button" className="flex items-center gap-1 rounded px-1 py-1 text-xs text-cs2-text-secondary hover:text-cs2-accent"
            aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? (en ? "Less" : "收起") : (en ? "Details" : "详情")}<ChevronDown size={14} className={expanded ? "rotate-180" : ""} />
          </button>
        </div>
      </div>
      {restoreError && <p role="alert" className="mt-2 text-right text-xs text-cs2-amber-on-surface">{restoreError}</p>}
      {expanded && <div className="mt-3 space-y-3 border-t border-cs2-border pt-3 text-xs">
        {markers.length > 0 && <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-cs2-text-secondary">{en ? "Jump to kill" : "定位击杀"}</span>
          {markers.map((m,i) => <button key={i} type="button" onClick={() => setSeek(Math.max(0, m.video_sec - 1))}
            className="flex max-w-full items-center gap-1 rounded-md border border-cs2-border bg-cs2-bg-card px-2 py-1.5 hover:border-cs2-accent">
            <Play size={11} className="shrink-0 text-cs2-accent" /><span className="tabular-nums text-cs2-accent">{Number(m.video_sec).toFixed(1)}s</span>
            <span className="truncate">{m.victim || "#" + (i+1)}</span>
          </button>)}
        </div>}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[11px]">
          {details.filter(([,v]) => v).map(([k,v]) => <div key={k} className="contents"><dt className="text-cs2-text-muted">{k}</dt><dd className="break-all text-cs2-text-secondary">{v}</dd></div>)}
        </dl>
      </div>}
      {editing && <Modal open fillHeight={false} maxWidth="max-w-sm" title={t("match.editDate")} onClose={() => !saving && setEditing(false)}>
        <form className="space-y-3 px-5 py-4" onSubmit={saveDate}>
          <p className="text-xs text-cs2-text-secondary">{en ? "Updates the Demo and all related recordings." : "修改会同步到 Demo 库和这场比赛的所有录制素材。"}</p>
          <input type="datetime-local" name="matchTime" required step="1" aria-label={t("match.dateTime")}
            defaultValue={item.match_date ? matchTime.replace(" ", "T") : ""}
            className="w-full rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-sm" />
          {dateError && <p role="alert" className="text-xs text-cs2-rose-on-surface">{t("match.dateSaveError")}</p>}
          <div className="flex justify-end"><button disabled={saving} className="rounded-md bg-cs2-accent px-3 py-2 text-xs font-semibold text-cs2-text-on-accent">{t("common.save")}</button></div>
        </form>
      </Modal>}
      {seek !== null && <VideoPreview name={name} url={getRecordedClipStreamUrl(item.id) + "#t=" + seek} onClose={() => setSeek(null)} autoPlay />}
    </article>
  );
}
