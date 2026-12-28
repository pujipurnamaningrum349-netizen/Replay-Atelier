import { RetakeButton } from "../recordingQueue/RetakeDialog";
import { mediaEdits, rebuildMediaEdit } from "../../utils/recordAgain";
import { useOpenRecordingEditor } from "../../hooks/useOpenRecordingEditor";
import { Link, useInRouterContext } from "react-router-dom";
import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Clock3, Play, Layers3, Folder, Pencil, RotateCcw, Star, Check, Plus } from "lucide-react";
import API, { getRecordedClipStreamUrl } from "../../api/api";
import Modal from "../ui/Modal.jsx";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { clipTypeI18nKey, normalizeClipType } from "../../utils/montageUtils";
import { splitTagEntries, useTagPreferences } from "../../stores/clipTagPreferences.js";
import { recordingSkyboxDisplayName } from "../../utils/recordingSkybox.js";
import { useMediaCollections } from "../../stores/mediaCollections.js";
import CollectionPickerModal from "./CollectionPickerModal.jsx";
import { MontageVideoActions, MontageVideoInfo, OrganizeVideoDialog, VideoPreview } from "./MontageVideoFile.jsx";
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
    {item.planned_segments?.length > 0 && <RetakeButton records={[item]} disabled={loading || deleting}/>}
    <button type="button" disabled={loading || deleting} onClick={restore}
      title={en?"Adjust in the recording queue before starting":"返回录制队列调整，不会自动开录"}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-cs2-border-subtle px-2.5 text-xs font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-accent/55 hover:bg-cs2-accent-soft/60 hover:text-cs2-accent disabled:opacity-70">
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

const DEFAULT_RECORDED_STEM_RE =
  /^(?:\d{8}-\d{6}-[0-9a-f]{6}-HLAE-\d+-\d+fps|HLAE-\d+-\d+fps|\d{4}-\d{2}-\d{2}[ _]\d{2}[-:]\d{2}[-:]\d{2}(?:[ _-]\d+)?)$/i;

/** 提取用户自定义的素材名称；若是系统自动生成的默认文件名则返回空字符串。 */
export function customRecordingName(filename) {
  const raw = String(filename || "").trim();
  if (!raw) return "";
  const dot = raw.lastIndexOf(".");
  const stem = dot > 0 ? raw.slice(0, dot).trim() : raw;
  if (!stem || DEFAULT_RECORDED_STEM_RE.test(stem)) return "";
  return stem;
}

function RenameVideoDialog({ item, filename, onSave, onClose }) {
  const en = useLocaleStore((s) => s.effectiveLocale) === "en";
  const lastDot = filename.lastIndexOf(".");
  const suffix = lastDot > 0 ? filename.slice(lastDot) : "";
  const [name, setName] = useState(lastDot > 0 ? filename.slice(0, lastDot) : filename);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(e) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave(clean);
      onClose();
    } catch (err) {
      const detail = err?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : (en ? "Rename failed" : "重命名失败，请稍后重试"));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal open fillHeight={false} maxWidth="max-w-sm" title={en ? "Rename video" : "命名视频"} onClose={() => !saving && onClose()}>
      <form className="space-y-3 px-5 py-4" onSubmit={submit}>
        <label className="block space-y-1 text-xs font-medium text-cs2-text-secondary">
          <span>{en ? "Display / file name" : "视频名称"}</span>
          <span className="flex items-center gap-2">
            <input
              required
              autoFocus
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-md border border-cs2-border bg-cs2-bg-input px-2.5 py-2 text-sm text-cs2-text-primary focus:border-cs2-accent focus:outline-none"
            />
            {suffix && <span className="shrink-0 select-none text-cs2-text-muted">{suffix}</span>}
          </span>
        </label>
        {error && <p role="alert" className="text-xs text-cs2-rose-on-surface">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-md border border-cs2-border px-3 py-1.5 text-xs text-cs2-text-secondary hover:bg-cs2-bg-hover"
          >
            {en ? "Cancel" : "取消"}
          </button>
          <button
            type="submit"
            disabled={saving || !name.trim()}
            className="rounded-md bg-cs2-accent px-3 py-1.5 text-xs font-bold text-cs2-text-on-accent hover:bg-cs2-accent-light disabled:opacity-50"
          >
            {en ? "Save" : "保存"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CollectionQuickButton({ clipId, videoCategory, en, onOpenModal }) {
  const collections = useMediaCollections((s) => s.collections);
  const toggleClipInCollection = useMediaCollections((s) => s.toggleClipInCollection);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState(null);
  const triggerRef = useRef(null);
  const enterTimer = useRef(null);
  const leaveTimer = useRef(null);

  useEffect(() => () => {
    if (enterTimer.current) clearTimeout(enterTimer.current);
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const cid = String(clipId);
  const clipCollections = collections.filter((col) => col.clipIds.includes(cid));
  const isCollected = clipCollections.length > 0;

  const openPopover = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    // 上方空间不足时自动改为向下弹出，并经由 Portal 脱离列表 overflow 裁切。
    const placeBelow = rect.top < 210;
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - 208));
    setAnchor(
      placeBelow
        ? { top: rect.bottom, left, placeBelow: true }
        : { bottom: window.innerHeight - rect.top, left, placeBelow: false },
    );
    setOpen(true);
  };

  const handleEnter = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    enterTimer.current = setTimeout(openPopover, 160);
  };
  const handleLeave = () => {
    if (enterTimer.current) clearTimeout(enterTimer.current);
    leaveTimer.current = setTimeout(() => setOpen(false), 200);
  };

  return (
    <div className="relative inline-flex items-center gap-2" onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setOpen(false);
          onOpenModal();
        }}
        aria-pressed={isCollected}
        aria-label={isCollected ? (en ? "Collected" : "已收藏") : (en ? "Collect" : "收藏")}
        title={isCollected ? (en ? "Hover to toggle or click to manage" : "悬停快捷选择收藏夹，点击管理") : (en ? "Hover to pick a collection or click to manage" : "悬停快捷选择收藏夹，点击新建/管理")}
        className={
          "inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors " +
          (isCollected
            ? "border-cs2-accent/50 bg-cs2-accent-soft text-cs2-accent"
            : "border-cs2-border-subtle bg-cs2-bg-card text-cs2-text-secondary hover:border-cs2-accent hover:bg-cs2-accent-soft hover:text-cs2-accent")
        }
      >
        <Star size={12} className={isCollected ? "fill-current" : ""} aria-hidden />
        <span>
          {isCollected
            ? (clipCollections.length === 1 ? clipCollections[0].name : (en ? `${clipCollections.length} lists` : `已收藏 ×${clipCollections.length}`))
            : (en ? "Save" : "收藏")}
        </span>
      </button>
      {open && anchor && typeof document !== "undefined" && createPortal(
        <div
          role="menu"
          aria-label={en ? "Quick save to collection" : "快捷选择收藏夹"}
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
          style={{
            position: "fixed",
            left: anchor.left,
            ...(anchor.placeBelow ? { top: anchor.top } : { bottom: anchor.bottom }),
            zIndex: 180,
          }}
          className={anchor.placeBelow ? "w-52 pt-1.5" : "w-52 pb-1.5"}
        >
          <div className="overflow-hidden rounded-lg border border-cs2-border bg-cs2-bg-card shadow-xl">
            <div className="border-b border-cs2-border-subtle px-2.5 py-1.5 text-[10.5px] font-semibold text-cs2-text-muted">
              {en ? "Save to collection" : "选择加入收藏夹"}
            </div>
            <ul className="max-h-48 overflow-y-auto p-1">
              {collections.map((col) => {
                const checked = col.clipIds.includes(cid);
                return (
                  <li key={col.id}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleClipInCollection(col.id, cid);
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-cs2-bg-hover"
                    >
                      <span
                        className={
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors " +
                          (checked
                            ? "border-cs2-accent bg-cs2-accent text-white"
                            : "border-cs2-border bg-cs2-bg-input text-transparent")
                        }
                      >
                        <Check size={11} strokeWidth={3} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium text-cs2-text-primary">{col.name}</span>
                      <span className="shrink-0 font-mono text-[10px] text-cs2-text-muted">{col.clipIds.length}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onOpenModal();
              }}
              className="flex w-full items-center gap-1.5 border-t border-cs2-border-subtle px-2.5 py-1.5 text-[11px] font-semibold text-cs2-accent hover:bg-cs2-accent-soft"
            >
              <Plus size={12} aria-hidden />
              {en ? "New collection" : "新建收藏夹…"}
            </button>
          </div>
        </div>,
        document.body,
      )}
      {videoCategory && !clipCollections.some((c) => c.name === videoCategory) && (
        <span className="inline-flex max-w-[45%] items-center gap-1 rounded-md bg-cs2-bg-input px-1.5 py-0.5 text-[11px] text-cs2-text-secondary">
          <Folder size={12} className="shrink-0" /><span className="truncate">{videoCategory}</span>
        </span>
      )}
    </div>
  );
}

function RecordedVideoRow({ item, categories, onChanged, onDateChanged, selected = false, onToggleSelect, located = false }) {
  const rowRef = useRef(null);
  useEffect(() => {
    if (located) rowRef.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }, [located]);
  const t = useT();
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [expanded, setExpanded] = useState(false);
  const [seek, setSeek] = useState(null);
  const [editing, setEditing] = useState(false);
  const [organizing, setOrganizing] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const collections = useMediaCollections((s) => s.collections);
  const clipCollections = collections.filter((col) => col.clipIds.includes(String(item.id)));
  const isCollected = clipCollections.length > 0;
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
  const customName = customRecordingName(name);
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
    item.weather_effect_id === "snow" && t("record.weatherEffectSnow"),
    item.weather_effect_id === "sleet" && t("record.weatherEffectSleet"),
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
    <article ref={rowRef} aria-current={located ? "location" : undefined} data-media-id={item.id}
      className={"min-w-0 rounded-xl border px-4 py-3 text-cs2-text-primary transition-colors " +
        (located ? "ring-2 ring-cs2-accent " : "") +
        (selected || located ? "border-cs2-accent bg-cs2-accent-soft/30" : "border-cs2-border-subtle bg-cs2-bg-hover")}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {onToggleSelect && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(item.id)}
              aria-label={en ? "Select clip" : "选择素材"}
              className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-cs2-accent"
            />
          )}
          {customName ? (
            <>
              <h3 className="max-w-full truncate text-base font-bold text-cs2-text-primary" title={name}>
                {customName}
              </h3>
              {onChanged && item.output_path && item.video_info?.exists !== false && (
                <button
                  type="button"
                  onClick={() => setOrganizing(true)}
                  title={en ? "Rename" : "修改名称"}
                  aria-label={en ? "Rename" : "命名"}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-cs2-border-subtle px-1.5 text-[11px] font-medium text-cs2-text-secondary transition-colors hover:border-cs2-accent hover:bg-cs2-accent-soft hover:text-cs2-accent"
                >
                  <Pencil size={12} aria-hidden />
                  <span>{en ? "Rename" : "命名"}</span>
                </button>
              )}
              <span className="rounded-md bg-cs2-accent/10 px-2 py-0.5 text-xs font-semibold text-cs2-accent">{title}</span>
            </>
          ) : (
            <>
              <h3 className="rounded-md bg-cs2-accent/10 px-2 py-1 text-sm font-bold text-cs2-accent">{title}</h3>
              {onChanged && item.output_path && item.video_info?.exists !== false && (
                <button
                  type="button"
                  onClick={() => setOrganizing(true)}
                  title={en ? "Rename" : "修改名称"}
                  aria-label={en ? "Rename" : "命名"}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-cs2-border-subtle px-1.5 text-[11px] font-medium text-cs2-text-secondary transition-colors hover:border-cs2-accent hover:bg-cs2-accent-soft hover:text-cs2-accent"
                >
                  <Pencil size={12} aria-hidden />
                  <span>{en ? "Rename" : "命名"}</span>
                </button>
              )}
            </>
          )}
          {item.player_name && <strong className={customName ? "max-w-52 truncate text-xs font-medium text-cs2-text-secondary" : "max-w-52 truncate text-sm"} title={item.player_name}>{item.player_name}</strong>}
          <span className="text-xs text-cs2-text-secondary">{[item.map_name, rounds.length && rounds.length <= 4 ? rounds.map(r => en ? "R" + r : "第 " + r + " 回合").join(" / ") : ""].filter(Boolean).join(" · ")}</span>
          {visibleTags.slice(0,2).map(([tag]) => <span key={tag} className="rounded border border-cs2-border px-1.5 py-0.5 text-[11px] text-cs2-text-secondary">{tag}</span>)}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-cs2-text-secondary">
          {item.match_date || item.estimated_match_date ? (
            <span className="flex items-center gap-1.5">{en ? "Match time" : "比赛时间"} {matchTime}</span>
          ) : null}
          <span className="flex items-center gap-1.5"><Clock3 size={13} />{label} {localDate(item.recording_task_at || item.created_at)}</span>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0 flex-[1_1_19rem]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {(engine || style) && <span className="flex items-center gap-1 text-[11px] font-semibold text-cs2-text-secondary"><Layers3 size={13} />{[engine, style].filter(Boolean).join(" · ")}</span>}
            <MontageVideoInfo item={item} showName={false} showDate={false} />
          </div>
          <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <CollectionQuickButton
              clipId={item.id}
              videoCategory={item.video_category}
              en={en}
              onOpenModal={() => setCollecting(true)}
            />
            {!customName && <span className="truncate font-medium text-cs2-text-secondary" title={item.output_path}>{name}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <MontageVideoActions
            item={item}
            kind="recorded"
            categories={categories}
            onChanged={onChanged}
            playOnOpen
            showOrganize={false}
            extraLocateAction={inRouter && item.library_demo_id ? (
              <Link
                to={"/library?demo=" + item.library_demo_id}
                className="inline-flex h-7 shrink-0 items-center rounded-md border border-cs2-border-subtle px-2.5 text-xs font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-border-focus hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
              >
                {en ? "Source demo" : "定位 Demo"}
              </Link>
            ) : null}
            extraSecondaryAction={inRouter ? (
              <RecordAgainButton item={item} en={en} onError={setRestoreError} onChanged={onChanged} />
            ) : null}
          />
          <button type="button" className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-cs2-text-secondary hover:text-cs2-accent"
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
      {organizing && (
        <RenameVideoDialog
          item={item}
          filename={name || ""}
          onSave={async (newName) => {
            const { data } = await API.post("/montage/videos/recorded/" + encodeURIComponent(String(item.id)) + "/organize", {
              name: newName,
              category: item.video_category || "",
            });
            onChanged?.(data);
          }}
          onClose={() => setOrganizing(false)}
        />
      )}
      {collecting && (
        <CollectionPickerModal clipIds={[item.id]} onClose={() => setCollecting(false)} />
      )}
    </article>
  );
}

export default memo(RecordedVideoRow);
