import usePopup from "../../../components/ui/usePopup";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pin, EyeOff, Tags, Bookmark, Star, Check, Folder, FolderPlus, Folders, MessageSquare, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import API from "../../../api/api";
import { useT } from "../../../i18n/useT";
import { useLocaleStore } from "../../../i18n/localeStore";
import Modal from "../../../components/ui/Modal";
import SelectMenu from "../../../components/ui/SelectMenu";
import "./libraryOrganizer.css";

const control = "lib-control";
const field = "w-full rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-sm text-cs2-text-primary outline-none focus:border-cs2-accent";
async function listFolders(ids) {
  const { data } = await API.post("/demo-folders/list", { demo_ids: ids });
  if (!Array.isArray(data?.folders)) throw new Error("Invalid folder list");
  return data;
}

export function LibraryOrganizer({ filters, setFilters, items, count, onManage, onCollect, children, revision, tagsOpen, onToggleTags, catalog = null }) {
  const t = useT();
  const [fetched, setFetched] = useState({ folders: [] });
  const [failed, setFailed] = useState(false);
  const { folder, streaks = [], noted } = filters;
  const change = (patch) => setFilters((old) => ({ ...old, ...patch }));
  useEffect(() => {
    if (catalog) return undefined;
    let active = true;
    listFolders([]).then((result) => {
      if (active) { setFetched(result); setFailed(false); }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [catalog, items, revision]);
  const data = catalog || fetched;
  return (
    <div className="lib-organizer" data-selected={count > 0}>
      <div className="lib-folder-select">
        <Folder size={15} aria-hidden />
        <SelectMenu
          className="flex-1 min-w-0 h-full"
          triggerClassName="!h-full !border-0 !bg-transparent !rounded-none !px-1 !ring-0"
          ariaLabel={t("library.folders")}
          value={folder || ""}
          onChange={e => change({ folder: e.target.value })}
        >
          <option value="">{t("library.allDemos")}</option>
          <option value="pinned">{t("library.pinned")}</option>
          <option value="hidden">{t("library.hidden")}</option>
          <option value="saved">{t("library.saved")}</option>
          <option value="unsaved">{t("library.unsaved")}</option>
          {data.folders.length > 0 && <optgroup label={t("library.folders")}>
            {data.folders.map(f => <option key={f.id} value={f.id}>{f.hidden ? "[" + t("library.hidden") + "] " : ""}{f.name} ({f.total})</option>)}
          </optgroup>}
        </SelectMenu>
      </div>
      <button type="button" className={control} onClick={onManage}>
        <Folders size={14} />{t("library.manageFolders")}
      </button>
      <button type="button" className={control} aria-expanded={tagsOpen} aria-pressed={tagsOpen} onClick={onToggleTags}>
        <Tags size={14}/>{t("library.tags")}
      </button>
      <div className="lib-streaks" role="group" aria-label={t("library.streaks")} title={t("library.streakHelp")}>
        <span>{t("library.streaks")}</span>
        {[3,4,5].map(n => (
          <button key={n} type="button" aria-pressed={streaks.includes(n)} onClick={() => change({
            streaks: streaks.includes(n) ? streaks.filter(x => x !== n) : [...streaks,n].sort(),
          })}>{t("library.streak", { n })}</button>
        ))}
      </div>
      <button type="button" className={control} aria-pressed={Boolean(noted)} onClick={() => change({ noted: !noted })}>
        <MessageSquare size={14} />{t("library.noted")}
      </button>
      {folder === "hidden" && <span className="text-xs text-cs2-text-secondary">{t("library.hiddenHint")}</span>}
      {failed && <span role="alert" className="text-xs text-cs2-red-on-surface">{t("library.folderError")}</span>}
      {data.unindexed > 0 && <span className="text-[11px] text-cs2-text-muted">{t("library.unindexed", { n: data.unindexed })}</span>}
      <div className="lib-batch">
        {children}
        <button type="button" className="lib-control lib-primary" disabled={!count} onClick={onCollect}
        title={count ? undefined : t("library.selectFirst")}>
        <FolderPlus size={15} />{t("library.collect")}
        </button>
      </div>
    </div>
  );
}

export function BookmarkButton({ demo, onEditFolders }) {
  const t = useT();
  const saved = demo.folder_ids?.length > 0;
  const title = t(saved ? "library.editFolders" : "library.collect");
  return <button type="button" className="lib-bookmark" data-saved={saved} title={title} aria-label={title}
    onClick={e => { e.stopPropagation(); onEditFolders(demo); }}>
    <Bookmark size={16} fill={saved ? "currentColor" : "none"} />
  </button>;
}

export function QuickStarButton({
  demo,
  folders = [],
  defaultFolderId = null,
  onQuickFavorite,
  onToggleFolder,
  onCreateFolder,
  onRenameFolder,
  onEditFolders,
}) {
  const en = useLocaleStore((s) => s.effectiveLocale === "en");
  const anchorRef = useRef(null);
  const openTimer = useRef(null);
  const closeTimer = useRef(null);
  const [open, setOpen] = useState(false);
  const coords = usePopup(open, anchorRef, 288, Math.min(420, 205 + folders.length * 38), "end");
  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const folderIds = Array.isArray(demo.folder_ids) ? demo.folder_ids : [];
  const resolvedDefaultId = defaultFolderId ?? folders.find((f) => f.is_default)?.id ?? null;
  const defaultFolder = folders.find((f) => f.id === resolvedDefaultId) || folders.find((f) => f.is_default);
  const defaultName = defaultFolder?.name || (en ? "Favorites" : "默认收藏夹");
  const inDefault = resolvedDefaultId != null && folderIds.includes(resolvedDefaultId);
  const anySaved = folderIds.length > 0;
  const lockedOpen = renamingId != null || newName.trim().length > 0;

  const clearTimers = () => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
  };

  useEffect(() => () => clearTimers(), []);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (anchorRef.current?.contains(event.target)) return;
      if (event.target.closest?.('[data-star-popover="true"]')) return;
      setOpen(false);
      setRenamingId(null);
      setError("");
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        setRenamingId(null);
        setError("");
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const scheduleOpen = () => {
    clearTimeout(closeTimer.current);
    if (open) return;
    openTimer.current = setTimeout(() => {
      
      setOpen(true);
    }, 160);
  };

  const scheduleClose = () => {
    clearTimeout(openTimer.current);
    if (lockedOpen) return;
    closeTimer.current = setTimeout(() => {
      setOpen(false);
      setRenamingId(null);
      setError("");
    }, 220);
  };

  const submitRename = async (folderId) => {
    const clean = renameDraft.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError("");
    try {
      await onRenameFolder?.(folderId, clean);
      setRenamingId(null);
    } catch (e) {
      setError(e?.response?.status === 409 ? (en ? "Folder name already exists" : "收藏夹名称已存在") : (en ? "Rename failed" : "改名失败，请重试"));
    } finally {
      setBusy(false);
    }
  };

  const submitCreateAndAdd = async (e) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError("");
    try {
      await onCreateFolder?.(demo, clean);
      setNewName("");
    } catch (err) {
      setError(err?.response?.status === 409 ? (en ? "Folder name already exists" : "收藏夹名称已存在") : (en ? "Create failed" : "创建失败，请重试"));
    } finally {
      setBusy(false);
    }
  };

  const starLabel = inDefault
    ? (en ? `Remove from ${defaultName}` : `取消「${defaultName}」收藏（悬停分夹）`)
    : (en ? `Quick star to ${defaultName}` : `一键收藏到「${defaultName}」（悬停分夹）`);

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className="lib-star"
        data-saved={anySaved}
        data-default={inDefault}
        data-testid={`demo-quick-star-${demo.id}`}
        aria-label={starLabel}
        aria-expanded={open}
        title={starLabel}
        disabled={demo.status === "pending" || demo.status === "indexing"}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onClick={(e) => {
          e.stopPropagation();
          void onQuickFavorite?.(demo);
        }}
      >
        <Star size={16} fill={anySaved ? "currentColor" : "none"} />
      </button>
      {open && coords && createPortal(
        <div
          data-star-popover="true"
          role="dialog"
          aria-label={en ? "Favorite folders" : "收藏夹"}
          onClick={(e) => e.stopPropagation()}
          onMouseEnter={() => clearTimeout(closeTimer.current)}
          onMouseLeave={scheduleClose}
          style={coords}
          className="ra-select-popover fixed z-[260] overflow-y-auto rounded-xl border border-cs2-border-subtle p-2.5 text-xs text-cs2-text-primary shadow-2xl"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
            <span className="font-semibold text-cs2-text-primary">
              {en ? "Favorites" : "收藏夹分类"}
            </span>
            <span className="truncate text-[10.5px] text-cs2-text-muted">
              {en ? `Click star → ${defaultName}` : `点击星星进「${defaultName}」`}
            </span>
          </div>

          <div className="max-h-48 space-y-0.5 overflow-y-auto pr-0.5 custom-scrollbar">
            {folders.map((f) => {
              const checked = folderIds.includes(f.id);
              const isRenaming = renamingId === f.id;
              return (
                <div
                  key={f.id}
                  className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-cs2-bg-hover/80"
                >
                  {isRenaming ? (
                    <form
                      className="flex min-w-0 flex-1 items-center gap-1"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        void submitRename(f.id);
                      }}
                    >
                      <input
                        autoFocus
                        value={renameDraft}
                        maxLength={48}
                        aria-label={en ? "Rename folder" : "收藏夹改名"}
                        onChange={(ev) => setRenameDraft(ev.target.value)}
                        onKeyDown={(ev) => {
                          if (ev.key === "Escape") {
                            ev.stopPropagation();
                            setRenamingId(null);
                            setError("");
                          }
                        }}
                        className="h-7 min-w-0 flex-1 rounded-md border border-cs2-accent bg-cs2-bg-input px-2 text-xs text-cs2-text-primary outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy || !renameDraft.trim()}
                        className="rounded-md bg-cs2-accent px-2 py-1 text-[11px] font-semibold text-cs2-text-on-accent disabled:opacity-50"
                      >
                        {en ? "Save" : "确定"}
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        disabled={busy}
                        onClick={() => void onToggleFolder?.(demo, f.id, !checked)}
                        className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left"
                      >
                        <span
                          className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${
                            checked
                              ? "border-cs2-accent bg-cs2-accent text-cs2-text-on-accent"
                              : "border-cs2-text-muted/70 bg-transparent"
                          }`}
                        >
                          {checked && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-medium text-cs2-text-primary" title={f.name}>
                          {f.name}
                        </span>
                        {Boolean(f.is_default) && (
                          <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-500">
                            {en ? "Default" : "默认"}
                          </span>
                        )}
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-cs2-text-muted">
                          {f.total}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={en ? `Rename ${f.name}` : `重命名 ${f.name}`}
                        title={en ? "Rename folder" : "改名"}
                        onClick={() => {
                          setRenamingId(f.id);
                          setRenameDraft(f.name);
                          setError("");
                        }}
                        className="shrink-0 rounded p-1 text-cs2-text-muted hover:bg-cs2-bg-input hover:text-cs2-accent"
                      >
                        <Pencil size={12} />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={submitCreateAndAdd} className="mt-2 flex items-center gap-1.5 border-t border-cs2-border-subtle pt-2">
            <input
              value={newName}
              maxLength={48}
              disabled={busy}
              aria-label={en ? "New folder name" : "新建收藏夹名称"}
              placeholder={en ? "New folder name..." : "输入新名称并加入..."}
              onChange={(e) => setNewName(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-cs2-border bg-cs2-bg-input px-2 text-xs text-cs2-text-primary outline-none focus:border-cs2-accent"
            />
            <button
              type="submit"
              disabled={busy || !newName.trim()}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-cs2-accent px-2 text-[11px] font-semibold text-cs2-text-on-accent hover:brightness-110 disabled:opacity-50"
            >
              <Plus size={12} />
              {en ? "Add" : "新建加入"}
            </button>
          </form>

          {error && <p role="alert" className="mt-1.5 text-[11px] text-cs2-red-on-surface">{error}</p>}

          {onEditFolders && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onEditFolders(demo);
              }}
              className="mt-1.5 block w-full rounded-md px-1.5 py-1 text-left text-[11px] text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-accent"
            >
              {en ? "More options (pin / code / hide)..." : "更多整理（置顶 / 编号 / 隐藏）…"}
            </button>
          )}
        </div>,
        document.body
      )}
    </>
  );
}

function Editor({ title, icon, children, busy, onClose, error, onSubmit, label, disabled, danger }) {
  const t = useT();
  useEffect(() => {
    const handle = (e) => { if (!busy && e.key === "Escape") onClose(); };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [busy, onClose]);
  return createPortal(
    <Modal open title={title} icon={icon} onClose={onClose} closable={!busy} maxWidth="max-w-md" fillHeight={false}>
      <form onSubmit={e => { e.preventDefault(); if (!busy && !disabled) void onSubmit(); }}>
        <fieldset disabled={busy} className="min-w-0 max-h-[65vh] overflow-y-auto space-y-3 p-5 text-xs text-cs2-text-secondary">
          {children}
          {error && <p role="alert" className="text-cs2-red-on-surface">{error}</p>}
        </fieldset>
        <div className="flex justify-end gap-2 border-t border-cs2-border-subtle px-5 py-3">
          <button type="button" className={control} disabled={busy} onClick={onClose}>{t("match.remarkCancel")}</button>
          <button type="submit" className={danger ? "lib-control lib-danger" : "lib-control lib-primary"}
            disabled={disabled || busy}>{busy ? "…" : label}</button>
        </div>
      </form>
    </Modal>, document.body);
}

export function RemarkDialog({ demo, onClose, onSaved }) {
  const t = useT();
  const [value, setValue] = useState(demo.remark || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await API.patch("/demos/" + demo.id + "/remark", { remark: value.trim() });
      onClose();
      void onSaved();
    } catch {
      setError(t("library.noteError"));
      setBusy(false);
    }
  }
  return <Editor title={t("match.btnRemark")} icon={<MessageSquare size={17}/>} busy={busy} error={error}
    onClose={onClose} onSubmit={save} label={t("match.remarkSave")}>
    <p className="truncate" title={demo.filename}>{demo.display_name || demo.filename}</p>
    <textarea autoFocus aria-label={t("match.btnRemark")} className={field + " min-h-32 resize-y leading-relaxed"}
      value={value} maxLength={2000} onChange={e => setValue(e.target.value)}
      onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !busy) void save(); }}
      placeholder={t("match.remarkPlaceholder")} />
    <div className="flex justify-between text-[11px] text-cs2-text-muted"><span>Ctrl + Enter</span><span>{value.length} / 2000</span></div>
  </Editor>;
}

export function FolderDialog({ ids, onClose, onSaved }) {
  const t = useT();
  const [folders, setFolders] = useState(null);
  const [changes, setChanges] = useState({});
  const [summary, setSummary] = useState({});
  const [patch, setPatch] = useState({});
  const [folderHidden, setFolderHidden] = useState(false);
  function flag(key, title, Icon) {
    const count = summary[key] ?? 0;
    const original = count === ids.length ? true : count ? "mixed" : false;
    const state = patch[key] ?? original;
    return <button type="button" className="lib-control" aria-pressed={state} disabled={!folders}
      onClick={() => {
        const next = { ...patch, [key]: state !== true };
        if (next[key] === original) delete next[key];
        setPatch(next);
      }}>
      <Icon size={15}/>{title}{state === "mixed" ? <Minus size={14}/> : state && <Check size={14}/>}
    </button>;
  }
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const picking = ids.length > 0;
  const deleting = editing?.action === "delete";
  useEffect(() => {
    let active = true;
    listFolders(ids).then(data => { if (active) { setSummary(data); setFolders(data.folders); } })
      .catch(() => { if (active) setError(t("library.folderError")); });
    return () => { active = false; };
  }, [ids]);
  function begin(action, folder) {
    setFolderHidden(Boolean(folder?.hidden));
    setEditing(folder ? { action, folder } : null);
    setName(action === "rename" ? folder.name : "");
    setError("");
  }
  async function save() {
    setBusy(true);
    const action = editing?.action || "save";
    const folder_id = editing?.folder.id;
    const changed = value => Object.keys(changes).filter(id => changes[id] === value).map(Number);
    try {
      await API.post("/demo-folders/edit", { action, folder_id, name: name.trim(), demo_ids: ids,
        ...patch, folder_hidden: folderHidden, add: changed(true), remove: changed(false) });
      onSaved(action, folder_id);
      if (picking) return onClose();
      begin(null, null);
      setFolders((await listFolders(ids)).folders);
    } catch (e) {
      setError(t(e.response?.status === 409 ? "library.duplicateFolder" : "library.folderError"));
    } finally { setBusy(false); }
  }
  const title = editing ? t(deleting ? "library.deleteFolder" : "library.renameFolder")
    : picking ? t("library.collectCount", { n: ids.length }) : t("library.manageFolders");
  return <Editor title={title} icon={<Folders size={18}/>} busy={busy} error={error} danger={deleting}
    onClose={editing ? () => begin(null, null) : onClose} onSubmit={save}
    disabled={!folders || (!deleting && !name.trim() && !Object.keys(changes).length && !Object.keys(patch).length)}
    label={t(deleting ? "library.deleteFolder" : picking && name.trim() ? "library.createAndCollect"
      : !editing && !picking ? "library.createFolder" : "match.remarkSave")}>
    {deleting && <p className="break-words leading-relaxed">{t("library.confirmFolder", { name: editing.folder.name })}</p>}
    {!editing && <>
      {picking && <>
        <div className="lib-actions">
          {flag("pinned", t("library.pinAction"), Pin)}
          {flag("hidden", t("library.hideAction"), EyeOff)}
        </div>
        <p className="leading-5">{t("library.organizeHint")}</p>
        {ids.length === 1 && <label className="flex items-center gap-3">
          <span className="shrink-0 font-semibold text-cs2-text-primary">{t("library.code")}</span>
          <input className={field} value={patch.code ?? summary.code ?? ""} maxLength={32} disabled={!folders}
            aria-label={t("library.code")} placeholder={t("library.codeHint")}
            onChange={e => setPatch({ ...patch, code: e.target.value })}/>
        </label>}
        <div className="border-t border-cs2-border-subtle pt-3 font-semibold text-cs2-text-primary">{t("library.folders")}</div>
        <p>{t("library.pickHint")}</p>
      </>}
      <div className="max-h-[24vh] overflow-y-auto rounded-lg border border-cs2-border-subtle">
        {folders?.length === 0 && <p className="p-5 text-center">{t("library.firstFolder")}</p>}
        {folders?.map(f => {
          const initial = f.selected === ids.length ? true : f.selected ? "mixed" : false;
          const state = changes[f.id] ?? initial;
          const CheckIcon = state === "mixed" ? Minus : Check;
          const caption = <><Folder size={15} className="shrink-0 text-cs2-accent"/>
            <span className="min-w-0 flex-1 truncate text-left text-cs2-text-primary" title={f.name}>{f.name}</span>
            {Boolean(f.is_default) && <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-500">默认</span>}
            {!!f.hidden && <span className="inline-flex items-center gap-1 text-cs2-amber-on-surface"><EyeOff size={13}/>{t("library.hidden")}</span>}
            <span className="tabular-nums text-cs2-text-muted">{f.total}</span></>;
          if (picking) return <button key={f.id} type="button" role="checkbox" aria-checked={state}
            className="lib-folder-row hover:bg-cs2-bg-hover" onClick={() => {
              const next = { ...changes };
              const target = state !== true;
              if (target === initial) delete next[f.id];
              else next[f.id] = target;
              setChanges(next);
            }}>
            <span className={"grid h-4 w-4 shrink-0 place-items-center rounded border " +
              (state ? "border-cs2-accent bg-cs2-accent text-cs2-text-on-accent" : "border-cs2-text-muted")}>
              {state && <CheckIcon size={12} />}</span>{caption}
          </button>;
          return <div className="lib-folder-row" key={f.id}>{caption}
            <button type="button" title={t("library.renameFolder")+" · "+t("library.hiddenFolder")} className="rounded p-1.5 hover:bg-cs2-bg-hover" onClick={() => begin("rename", f)}><Pencil size={14}/></button>
            {!f.is_default && <button type="button" title={t("library.deleteFolder")} className="rounded p-1.5 hover:text-cs2-red-on-surface" onClick={() => begin("delete", f)}><Trash2 size={14}/></button>}
          </div>;
        })}
      </div>
    </>}
    {!deleting && <label className="flex items-center gap-2">
      {!editing && <Plus size={16} className="shrink-0" />}
      <input autoFocus={!picking || !folders?.length} className={field} maxLength={48} value={name}
        aria-label={t("library.folderName")} placeholder={t("library.folderName")} onChange={e => setName(e.target.value)}/>
    </label>}
    {!deleting && (!picking || name.trim()) && <div>
      <label className="flex items-center gap-2 text-[13px] font-medium text-cs2-text-primary">
        <input type="checkbox" className="accent-cs2-accent" checked={folderHidden} onChange={e => setFolderHidden(e.target.checked)}/>
        {t("library.hiddenFolder")}
      </label>
      <p className="mt-1 pl-5 leading-5">{t("library.folderHint")}</p>
    </div>}
  </Editor>;
}
