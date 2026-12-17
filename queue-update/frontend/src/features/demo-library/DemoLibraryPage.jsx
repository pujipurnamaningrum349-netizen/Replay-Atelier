import { WorkspaceLayer } from "../../components/ui/WorkspaceBounds.jsx";
import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import API from "../../api/api";
import { LayoutGrid, List } from "lucide-react";
import PageContainer from "../../components/PageContainer";
import { useAppShell } from "../../context/AppShellContext";
import DemoAdvancedFilters from "./components/DemoAdvancedFilters";
import DemoLibraryQueryBar from "./components/DemoLibraryQueryBar";
import DemoLibraryToolbar, { DemoLibrarySelection } from "./components/DemoLibraryToolbar";
import { LibraryOrganizer, FolderDialog, RemarkDialog } from "./components/LibraryOrganizer";
import DemoWatchPathsModal from "./components/DemoWatchPathsModal";
import DemoPagination from "./components/DemoPagination";
import MatchCard, { MatchListRow } from "./components/MatchCard";
import IngestModal from "./components/IngestModal";
import Modal from "../../components/ui/Modal";
import Button from "../../components/ui/Button";
import {
  demoMatchDateTime,
  sortDemoRows,
} from "../../utils/demoLibraryDisplay";
import { useDemoPlaybackDialog } from "../../hooks/useDemoPlaybackDialog.jsx";
import { useT } from "../../i18n/useT.js";
import { desktopBridge } from "../../desktop/desktopBridge.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import LucasWorkshopBackground from "../cosmetics-workshop/LucasWorkshopBackground.jsx";
import { RecentFootprintsStrip } from "../../components/navigation/FootprintsPanel.jsx";
import { DEFAULT_ADVANCED_FILTERS, hasActiveLibraryFilters } from "./libraryFilters";
import "../cosmetics-workshop/lucasWorkshop.css";

export default function DemoLibraryPage() {
  const t = useT();
  const locale = useLocaleStore((state) => state.effectiveLocale);
  const s = useAppShell();

  const [viewMode, setViewMode] = useState("grid"); // "grid" | "list"
  const [folderEditor, setFolderEditor] = useState(null);
  const [remarkEditor, setRemarkEditor] = useState(null);
  const [folderRevision, setFolderRevision] = useState(0);
  const [folderCatalog, setFolderCatalog] = useState({ folders: [], default_folder_id: null, unindexed: 0 });
  const [optimisticFolderIds, setOptimisticFolderIds] = useState({});
  const editFolders = (demo) => setFolderEditor({ ids: demo ? [demo.id] : [...s.selectedLibraryDemoIds], batch: !demo });
  const refresh = () => s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });

  useEffect(() => {
    let active = true;
    API.post("/demo-folders/list", { demo_ids: [] }).then(({ data }) => {
      if (active && Array.isArray(data?.folders)) setFolderCatalog(data);
    }).catch(() => {});
    return () => { active = false; };
  }, [s.demoLibraryItems, folderRevision]);

  useEffect(() => {
    setOptimisticFolderIds({});
  }, [s.demoLibraryItems]);

  const handleQuickFavorite = useCallback(async (demo) => {
    const defaultId = folderCatalog.default_folder_id ?? folderCatalog.folders.find((f) => f.is_default)?.id;
    const current = optimisticFolderIds[demo.id] ?? (Array.isArray(demo.folder_ids) ? demo.folder_ids : []);
    if (defaultId != null) {
      const next = current.includes(defaultId) ? current.filter((id) => id !== defaultId) : [...current, defaultId];
      setOptimisticFolderIds((prev) => ({ ...prev, [demo.id]: next }));
    }
    try {
      await API.post("/demo-folders/edit", { action: "toggle_default", demo_ids: [demo.id] });
      setFolderRevision((v) => v + 1);
      await s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });
    } catch {
      setOptimisticFolderIds((prev) => {
        const next = { ...prev };
        delete next[demo.id];
        return next;
      });
    }
  }, [folderCatalog, optimisticFolderIds, s]);

  const handleToggleDemoFolder = useCallback(async (demo, folderId, included) => {
    const current = optimisticFolderIds[demo.id] ?? (Array.isArray(demo.folder_ids) ? demo.folder_ids : []);
    const next = included
      ? (current.includes(folderId) ? current : [...current, folderId])
      : current.filter((id) => id !== folderId);
    setOptimisticFolderIds((prev) => ({ ...prev, [demo.id]: next }));
    try {
      await API.post("/demo-folders/edit", {
        action: "save",
        demo_ids: [demo.id],
        add: included ? [folderId] : [],
        remove: included ? [] : [folderId],
      });
      setFolderRevision((v) => v + 1);
      await s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });
    } catch {
      setOptimisticFolderIds((prev) => {
        const copy = { ...prev };
        delete copy[demo.id];
        return copy;
      });
    }
  }, [optimisticFolderIds, s]);

  const handleCreateFolderForDemo = useCallback(async (demo, name) => {
    await API.post("/demo-folders/edit", { action: "save", demo_ids: [demo.id], name: name.trim() });
    setFolderRevision((v) => v + 1);
    await s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });
  }, [s]);

  const handleRenameFolder = useCallback(async (folderId, name) => {
    await API.post("/demo-folders/edit", { action: "rename", folder_id: folderId, name: name.trim() });
    setFolderRevision((v) => v + 1);
    await s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });
  }, [s]);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const {key:sortKey,direction:sortDir} = s.libraryOrder ?? {key:"date",direction:"desc"};
  const setSortKey = key => s.setLibraryOrder(prev=>({...prev,key}));
  const setSortDir = direction => s.setLibraryOrder(prev=>({...prev,direction}));
  const progress = s.indexingProgress;
  const en = locale === "en";
  useEffect(()=>{
    const focus = Number(new URLSearchParams(window.location.search).get("demo"));
    if (focus > 0 && Number.isSafeInteger(focus)) {
      s.setFocusDemo?.(focus);
      return ()=>s.setFocusDemo?.(null);
    }
  }, [s.setFocusDemo]);
  const [watchPathsModalOpen, setWatchPathsModalOpen] = useState(false);
  const [ingestModalOpen, setIngestModalOpen] = useState(false);
  const [ownerEditor, setOwnerEditor] = useState(null);
  const [savingOwner, setSavingOwner] = useState(false);
  const openOwnerEditor = (demo) => setOwnerEditor({ id: demo.id, value: demo.owner_steam_id || "", error: false });
  const saveDemoOwner = async (event) => {
    event.preventDefault();
    setSavingOwner(true);
    try {
      await API.patch("/demos/" + ownerEditor.id + "/owner", { owner_steam_id: ownerEditor.value || null });
      setOwnerEditor(null);
      await s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });
    } catch {
      setOwnerEditor((current) => current ? { ...current, error: true } : current);
    } finally {
      setSavingOwner(false);
    }
  };
  const [dateEditor, setDateEditor] = useState(null);
  const [savingDate, setSavingDate] = useState(false);
  const openDateEditor = (demo) => {
    const { label, text } = demoMatchDateTime(demo);
    const value = label === "match.dateTime" ? text.replaceAll("/", "-").replace(" ", "T") : "";
    setDateEditor({ id: demo.id, value, error: false });
  };
  const saveMatchDate = async (event) => {
    event.preventDefault();
    const date = new Date(dateEditor?.value);
    if (!Number.isFinite(date.getTime())) return;
    setSavingDate(true);
    try {
      await API.patch("/demos/" + dateEditor.id + "/match-date", { match_date: date.toISOString() });
      setDateEditor(null);
      await s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });
    } catch {
      setDateEditor((current) => current ? { ...current, error: true } : current);
    } finally {
      setSavingDate(false);
    }
  };

  const [batchDeleteCount, setBatchDeleteCount] = useState(0);
  const [openingDemoId, setOpeningDemoId] = useState(null);
  const openingDemoIdRef = useRef(null);
  const { requestPlayDemo, DemoPlaybackUi } = useDemoPlaybackDialog();

  const expectedPlayers = useMemo(() => {
    const raw = s.expectedParsePlayersText || "";
    return raw.split(/[\n,]+/).map((p) => p.trim()).filter(Boolean);
  }, [s.expectedParsePlayersText]);

  const handleBatchIngest = useCallback(async (ids) => {
    const { data } = await API.post("/demos/batch-ingest", { demo_ids: ids });
    await s.refreshDemoLibrary(s.libraryPage, { manageLoading: false });
    if (!data?.failed?.length) {
      s.setProgressText(t("library.ingestSuccess", { count: data?.ingested ?? ids.length }));
    }
    return data;
  }, [s, t]);


  const handleCardPlay = useCallback((demoId) => {
    const item = s.demoLibraryItems.find((it) => it.id === demoId);
    const label = (item?.display_name && String(item.display_name).trim()) || item?.filename || `#${demoId}`;
    void requestPlayDemo({ id: demoId, label });
  }, [requestPlayDemo, s.demoLibraryItems]);

  const handleOpenAnalysis = useCallback(async (demoId) => {
    if (openingDemoIdRef.current !== null) return;
    openingDemoIdRef.current = demoId;
    setOpeningDemoId(demoId);
    try {
      await s.handleLoadSelectedLibraryDemos([demoId], {
        showLoadingOverlay: false,
      });
    } finally {
      openingDemoIdRef.current = null;
      setOpeningDemoId(null);
    }
  }, [s.handleLoadSelectedLibraryDemos]);

  const handleOpenFile = useCallback(
    async (demoId) => {
      const row = s.demoLibraryItems.find((it) => it.id === demoId);
      let p = row?.path;
      if (!p || typeof p !== "string" || !String(p).trim()) {
        try {
          const { data } = await API.get(`/demos/${demoId}`);
          p = data?.path;
        } catch {
          p = null;
        }
      }
      if (!p || typeof p !== "string" || !String(p).trim()) {
        s.setProgressText(t("library.openFileError"));
        return;
      }
      try {
        await API.post("/reveal-file-in-explorer", { path: String(p).trim() });
      } catch (e) {
        const d = e?.response?.data?.detail;
        const msg = Array.isArray(d)
          ? d.map((x) => (typeof x === "object" && x?.msg ? x.msg : String(x))).join("；")
          : typeof d === "string"
            ? d
            : e?.message || t("library.actionDelete");
        s.setProgressText(t("library.openFileFailPrefix", { msg }));
      }
    },
    [s, t],
  );

  const filteredRows = useMemo(() => {
    let rows = s.demoLibraryItems;
    if (s.focusDemo) return rows.filter(r=>r.id===s.focusDemo);

    // Tag, code and text search runs before pagination on the server.
    return s.libraryOrder ? rows : sortDemoRows(rows,sortKey,sortDir);
  }, [s.demoLibraryItems, s.libraryAdvFilters, s.librarySearchInput, s.librarySearchQ, sortKey, sortDir, s.libraryOrder, s.focusDemo]);

  const onColumnSort = useCallback((col) => {
    setSortKey(col);
    setSortDir(sortKey===col ? (sortDir==="asc"?"desc":"asc") : ["filename","map"].includes(col)?"asc":"desc");
  }, [sortKey,sortDir,s.setLibraryOrder]);

  const handleSelectVisiblePage = useCallback(() => {
    s.setSelectedLibraryDemoIds((prev) => {
      const next = new Set(prev);
      for (const it of filteredRows) {
        next.add(it.id);
      }
      return next;
    });
  }, [filteredRows, s.setSelectedLibraryDemoIds]);

  const onToggleSelect = useCallback(
    (id) => {
      s.setSelectedLibraryDemoIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [s.setSelectedLibraryDemoIds]
  );

  const clearAllFilters = useCallback(() => {
    s.setLibrarySearchInput("");
    s.setLibrarySearchQ("");
    s.setLibraryAdvFilters(prev => ({ ...DEFAULT_ADVANCED_FILTERS, ownerSteamId: prev.ownerSteamId }));
    s.setFocusDemo?.(null);
    setTagsOpen(false);
    setAdvancedOpen(false);
    s.setLibraryPage(1);
  }, [s]);

  const hasQuickOrAdvancedFilters = useMemo(() => {
    return !!(s.librarySearchInput.trim() || hasActiveLibraryFilters({...DEFAULT_ADVANCED_FILTERS,...s.libraryAdvFilters,ownerSteamId:""}));
  }, [s.librarySearchInput,s.libraryAdvFilters]);

  const emptyMessage = useMemo(() => {
    if (s.libraryLoading) return null;
    if (s.demoLibraryItems.length > 0 && filteredRows.length === 0) {
      return t("library.emptyNoMatch");
    }
    if (s.demoLibraryItems.length === 0) {
      if (hasQuickOrAdvancedFilters || s.librarySearchQ) {
        return t("library.emptyNoMatch");
      }
      if (s.libraryAdvFilters.ownerSteamId && !s.focusDemo) {
        return <div className="flex flex-wrap items-center justify-center gap-3 px-3 text-center">
          {en ? "No demos for this account." : "该账号暂无匹配的 Demo"}
          <button type="button" className="text-xs font-semibold text-cs2-accent hover:underline"
            onClick={() => s.setLibraryAdvFilters(prev => ({ ...prev, ownerSteamId: "" }))}>
            {en ? "View all accounts" : "查看全部账号"}
          </button>
        </div>;
      }
      return t("library.emptyNoDemo");
    }
    return null;
  }, [
    s.libraryLoading,
    s.demoLibraryItems.length,
    filteredRows.length,
    hasQuickOrAdvancedFilters,
    s.libraryAdvFilters.ownerSteamId,
    s.setLibraryAdvFilters,
    s.focusDemo,
    en,
    s.librarySearchQ,
    t,
  ]);

  const handleBatchDelete = useCallback(() => {
    const ids = Array.from(s.selectedLibraryDemoIds);
    if (!ids.length) return;
    setBatchDeleteCount(ids.length);
  }, [s]);

  const closeBatchDeleteConfirm = useCallback(() => {
    setBatchDeleteCount(0);
  }, []);

  const confirmBatchDelete = useCallback(() => {
    const ids = Array.from(s.selectedLibraryDemoIds);
    setBatchDeleteCount(0);
    if (!ids.length) return;
    void s.handleLibraryBatchDelete(ids);
  }, [s]);

  const onPageChange = useCallback(
    (page) => {
      s.setLibraryPage(page);
      void s.refreshDemoLibrary(page, { manageLoading: false });
    },
    [s]
  );

  const onRename = useCallback(
    (it) => {
      s.setLibraryRename({
        id: it.id,
        draft: (it.display_name && String(it.display_name).trim()) || "",
      });
    },
    [s]
  );

  const onDeleteRow = useCallback(
    (it) => {
      s.setLibraryDeletePrompt({
        id: it.id,
        label: (it.display_name && String(it.display_name).trim()) || it.filename || `#${it.id}`,
      });
    },
    [s]
  );

  const handleOpenLocalDemo = useCallback(async () => {
    const paths = await desktopBridge?.chooseDemoFiles?.();
    if (paths?.length) await s.handleUpload(paths);
  }, [s]);

  return (
    <div className="lucas-page-backdrop h-full min-h-0 w-full bg-cs2-bg-page">
    <LucasWorkshopBackground locale={locale} />
    <PageContainer className="demo-library-page flex h-full min-h-0 w-full flex-col gap-2.5 overflow-hidden pt-3 min-[1600px]:gap-3 min-[1600px]:pt-4">
      {folderEditor && <FolderDialog ids={folderEditor.ids} onClose={() => setFolderEditor(null)}
        onSaved={(action, id) => {
          setFolderRevision((v) => v + 1);
          if (action === "delete" && String(id) === s.libraryAdvFilters.folder) {
            s.setLibraryAdvFilters((prev) => ({ ...prev, folder: "" }));
          } else void refresh();
          if (action === "save" && folderEditor.ids.length && folderEditor.batch) s.clearLibrarySelection();
        }} />}
      {remarkEditor && <RemarkDialog demo={remarkEditor} onClose={() => setRemarkEditor(null)} onSaved={refresh} />}
      <Modal open={ownerEditor !== null} fillHeight={false} maxWidth="max-w-sm" title={t("library.editOwner")}
        onClose={() => !savingOwner && setOwnerEditor(null)}>
        {ownerEditor && (
          <form className="space-y-3 px-5 py-4" onSubmit={saveDemoOwner}>
            <select aria-label={t("library.accountFilter")} value={ownerEditor.value}
              className="w-full rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-sm text-cs2-text-primary"
              onChange={(event) => setOwnerEditor((current) => ({ ...current, value: event.target.value, error: false }))}>
              <option value="">{t("library.ownerAutomatic")}</option>
              {(s.localSteamAccounts || []).map(({ name, steam_id }) => (
                <option key={steam_id} value={steam_id}>{name}</option>
              ))}
            </select>
            {ownerEditor.error && <p role="alert" className="text-xs text-cs2-text-error">{t("library.ownerSaveError")}</p>}
            <div className="flex justify-end">
              <button type="submit" disabled={savingOwner} className="rounded-md bg-cs2-accent px-3 py-2 text-xs font-semibold text-cs2-text-on-accent disabled:opacity-50">{t("common.save")}</button>
            </div>
          </form>
        )}
      </Modal>
      <Modal open={dateEditor !== null} fillHeight={false} maxWidth="max-w-sm" title={t("match.editDate")} onClose={() => !savingDate && setDateEditor(null)}>
        {dateEditor && (
          <form className="space-y-3 px-5 py-4" onSubmit={saveMatchDate}>
            <input type="datetime-local" required aria-label={t("match.dateTime")} value={dateEditor.value}
              className="w-full rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-sm text-cs2-text-primary"
              onChange={(event) => setDateEditor((current) => ({ ...current, value: event.target.value, error: false }))} />
            {dateEditor.error && <p role="alert" className="text-xs text-cs2-text-error">{t("match.dateSaveError")}</p>}
            <div className="flex justify-end">
              <button type="submit" disabled={savingDate} className="rounded-md bg-cs2-accent px-3 py-2 text-xs font-semibold text-cs2-text-on-accent disabled:opacity-50">{t("common.save")}</button>
            </div>
          </form>
        )}
      </Modal>
      {/* A translucent panel keeps the controls readable over the page background. */}
      <div data-expanded={toolsExpanded || s.selectedLibraryDemoIds.size > 0} className="lib-tools flex shrink-0 flex-col gap-2.5 rounded-xl border border-cs2-border-subtle bg-cs2-bg-card/95 p-3.5 shadow-sm backdrop-blur-md">
      <DemoLibraryToolbar
        compactToggle={!s.selectedLibraryDemoIds.size && <button type="button" aria-expanded={toolsExpanded}
          className="library-compact-toggle rounded-md border border-cs2-border px-2 py-1 text-xs text-cs2-text-secondary hover:text-cs2-accent"
          onClick={() => setToolsExpanded(v => !v)}>
          {toolsExpanded ? (locale === "en" ? "Collapse" : "收起筛选") : (locale === "en" ? "Filters & folders" : "筛选与收藏")}
        </button>}
        onClearQuickFilters={hasQuickOrAdvancedFilters ? clearAllFilters : null}
        onOpenWatchPaths={() => setWatchPathsModalOpen(true)}
        onScan={s.handleScanDemos}
        onOpenIngest={() => setIngestModalOpen(true)}
        onOpenLocalDemo={handleOpenLocalDemo}
        libraryLoading={s.libraryLoading}
        libraryScanning={s.libraryScanning}
        libraryTotal={s.libraryTotal}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
      />

      <RecentFootprintsStrip compact />

      {s.newDownload && (
        <button type="button" className="self-start rounded-md bg-cs2-accent-soft px-3 py-1.5 text-xs font-semibold text-cs2-accent hover:underline"
          onClick={() => {
            clearAllFilters();
            if (s.libraryAdvFilters.ownerSteamId) s.setLibraryAdvFilters({ ...DEFAULT_ADVANCED_FILTERS, ownerSteamId: "" });
            setSortKey("library");
            setSortDir("desc");
          }}>
          {s.libraryAdvFilters.ownerSteamId
            ? (en ? "New Demo · Show all accounts and clear filters for this visit" : "有新 Demo · 临时查看全部账号并清空其他筛选")
            : t("library.newDownload")}
        </button>
      )}
      <LibraryOrganizer tagsOpen={tagsOpen} onToggleTags={() => setTagsOpen(v => !v)} filters={s.libraryAdvFilters} setFilters={s.setLibraryAdvFilters}
        items={s.demoLibraryItems} revision={folderRevision} catalog={folderCatalog} count={s.selectedLibraryDemoIds.size}
        onManage={() => setFolderEditor({ ids: [] })} onCollect={() => editFolders(null)}>
        <DemoLibrarySelection libraryLoading={s.libraryLoading}
          pageSelectableCount={filteredRows.length}
          libraryTotal={s.libraryTotal}
          onSelectPage={handleSelectVisiblePage}
          onSelectAllLibrary={() => void s.selectAllLibraryDemos()}
          selectedCount={s.selectedLibraryDemoIds.size}
          onLoadSelected={() => void s.handleLoadSelectedLibraryDemos()}
          onBatchDelete={handleBatchDelete}
          onClearSelection={s.clearLibrarySelection}
        />
      </LibraryOrganizer>
      <DemoLibraryQueryBar tagsOpen={tagsOpen}
        librarySearchInput={s.librarySearchInput}
        onSearchChange={s.setLibrarySearchInput}
        onSearchSubmit={() => s.handleLibrarySearchSubmit()}
        libraryAdvFilters={s.libraryAdvFilters}
        accounts={s.localSteamAccounts}
        accountPrefs={s.libraryAccounts}
        onAccountError={() => s.setProgressText(t("library.accountSaveError"))}
        setLibraryAdvFilters={s.setLibraryAdvFilters}
        sortKey={sortKey}
        sortDir={sortDir}
        onSortKeyChange={setSortKey}
        onSortDirChange={setSortDir}
        advancedOpen={advancedOpen}
        onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
      />

      {advancedOpen ? <div className="lib-advanced-wrap">
        <DemoAdvancedFilters libraryAdvFilters={s.libraryAdvFilters} setLibraryAdvFilters={s.setLibraryAdvFilters} />
      </div> : null}
      </div>

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-cs2-border-subtle bg-cs2-bg-card shadow-sm">
        {s.focusDemo && <div className="flex shrink-0 items-center justify-between gap-2 border-b border-cs2-border bg-cs2-accent-soft px-4 py-2 text-xs">
          <span>{en?"Showing source Demo · Filters temporarily paused":"已定位素材的源 Demo · 暂时忽略筛选"}</span>
          <button className="font-semibold text-cs2-accent" onClick={()=>{s.setFocusDemo(null); window.history.replaceState(window.history.state,"","/library");}}>{en?"Back to all":"返回原列表"}</button>
        </div>}
        {progress && <div role="status" className="flex shrink-0 items-center gap-3 border-b border-cs2-border px-4 py-2.5 text-xs">
          <span className="font-semibold text-cs2-text-secondary">{progress.remaining ? (en?"Reading demos":"正在读取 Demo") : (en?"Finished":"处理结束")}</span>
          <progress aria-label={en?"Import progress":"入库进度"} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full accent-cs2-accent" value={progress.ids.size-progress.remaining} max={progress.ids.size}/>
          <span className="tabular-nums text-cs2-accent">{progress.ids.size-progress.remaining} / {progress.ids.size}</span>
        </div>}
        <div className="demo-library-results min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4 custom-scrollbar">
          {s.libraryLoading && !s.demoLibraryItems.length ? (
            <div className="flex h-32 flex-col items-center justify-center gap-3 text-cs2-text-muted text-sm"><progress className="h-1.5 w-48 accent-cs2-accent"/>{t("library.loading")}</div>
          ) : filteredRows.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-cs2-text-muted text-sm">{emptyMessage || t("library.noDemo")}</div>
          ) : viewMode === "grid" ? (
            <div className="demo-library-grid grid gap-4">
              {filteredRows.map((it) => {
                const rowDemo = optimisticFolderIds[it.id] ? { ...it, folder_ids: optimisticFolderIds[it.id] } : it;
                return (
                <MatchCard
                  key={it.id}
                  demo={rowDemo}
                  accounts={s.localSteamAccounts}
                  selectedSteamId={s.libraryAdvFilters.ownerSteamId}
                  onEditMatchDate={openDateEditor}
                  onEditOwner={openOwnerEditor}
                  isSelected={s.selectedLibraryDemoIds.has(it.id)}
                  onSelect={(id, checked) => {
                    s.setSelectedLibraryDemoIds((prev) => {
                      const next = new Set(prev);
                      if (checked) next.add(id); else next.delete(id);
                      return next;
                    });
                  }}
                  onPlay={handleCardPlay}
                  onOpenFile={handleOpenFile}
                  onDelete={(id, filename) => s.setLibraryDeletePrompt({ id, label: filename || `#${id}` })}
                  onEditFolders={editFolders}
                  folders={folderCatalog.folders}
                  defaultFolderId={folderCatalog.default_folder_id}
                  onQuickFavorite={handleQuickFavorite}
                  onToggleFolder={handleToggleDemoFolder}
                  onCreateFolder={handleCreateFolderForDemo}
                  onRenameFolder={handleRenameFolder}
                  onEditRemark={setRemarkEditor}
                  onLoad={(id) => void handleOpenAnalysis(id)}
                  isLoading={openingDemoId === it.id}
                  loadDisabled={openingDemoId !== null || it.status === "indexing"}
                  expectedPlayers={expectedPlayers}
                />
                );
              })}
            </div>
          ) : (
            <div className="demo-library-list flex flex-col gap-2">
              {filteredRows.map((it) => {
                const rowDemo = optimisticFolderIds[it.id] ? { ...it, folder_ids: optimisticFolderIds[it.id] } : it;
                return (
                <MatchListRow
                  key={it.id}
                  demo={rowDemo}
                  accounts={s.localSteamAccounts}
                  selectedSteamId={s.libraryAdvFilters.ownerSteamId}
                  onEditMatchDate={openDateEditor}
                  onEditOwner={openOwnerEditor}
                  isSelected={s.selectedLibraryDemoIds.has(it.id)}
                  onSelect={(id, checked) => {
                    s.setSelectedLibraryDemoIds((prev) => {
                      const next = new Set(prev);
                      if (checked) next.add(id); else next.delete(id);
                      return next;
                    });
                  }}
                  onPlay={handleCardPlay}
                  onOpenFile={handleOpenFile}
                  onDelete={(id, filename) => s.setLibraryDeletePrompt({ id, label: filename || `#${id}` })}
                  onEditFolders={editFolders}
                  folders={folderCatalog.folders}
                  defaultFolderId={folderCatalog.default_folder_id}
                  onQuickFavorite={handleQuickFavorite}
                  onToggleFolder={handleToggleDemoFolder}
                  onCreateFolder={handleCreateFolderForDemo}
                  onRenameFolder={handleRenameFolder}
                  onEditRemark={setRemarkEditor}
                  onLoad={(id) => void handleOpenAnalysis(id)}
                  isLoading={openingDemoId === it.id}
                  loadDisabled={openingDemoId !== null || it.status === "indexing"}
                  expectedPlayers={expectedPlayers}
                />
                );
              })}
            </div>
          )}
        </div>

        <div
          data-testid="demo-library-pagination-region"
          className="flex shrink-0 justify-end border-t border-cs2-border bg-cs2-bg-card px-3 py-2"
        >
          <DemoPagination
            libraryPage={s.libraryPage}
            libraryTotalPages={s.libraryTotalPages}
            libraryHasNextPage={s.libraryHasNextPage}
            libraryPageSize={s.libraryPageSize}
            onPageSizeChange={s.setLibraryPageSize}
            libraryJumpDraft={s.libraryJumpDraft}
            onPageChange={onPageChange}
            onJumpDraftChange={s.setLibraryJumpDraft}
            onJumpSubmit={s.handleLibraryPageJump}
          />
        </div>
      </section>

      <Modal
        open={batchDeleteCount > 0}
        onClose={closeBatchDeleteConfirm}
        title={t("library.batchDelete")}
        maxWidth="max-w-md"
        maxHeight="max-h-[70vh]"
        zIndex={110}
        className="!h-auto"
        footer={(
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={closeBatchDeleteConfirm}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" onClick={confirmBatchDelete}>
              {t("common.confirm")}
            </Button>
          </div>
        )}
      >
        <p className="px-5 py-4 text-[12px] leading-relaxed text-cs2-text-secondary">
          {t("library.batchDeleteConfirm", { count: batchDeleteCount })}
        </p>
      </Modal>

      <Modal
        open={Boolean(s.libraryDeletePrompt)}
        onClose={() => s.setLibraryDeletePrompt(null)}
        title={t("library.deleteTitle")}
        maxWidth="max-w-md"
        maxHeight="max-h-[70vh]"
        zIndex={110}
        className="!h-auto"
        footer={(
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => s.setLibraryDeletePrompt(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                const id = s.libraryDeletePrompt?.id;
                if (id != null) void s.handleDeleteDemo(id);
              }}
            >
              {t("common.confirm")}
            </Button>
          </div>
        )}
      >
        <div className="space-y-2 px-5 py-4">
          {s.libraryDeletePrompt?.label ? (
            <p className="font-mono text-[12px] text-cs2-text-secondary">{s.libraryDeletePrompt.label}</p>
          ) : null}
          <p className="text-[12px] leading-relaxed text-cs2-text-secondary">
            {t("library.deleteConfirm")}
          </p>
        </div>
      </Modal>

      <DemoWatchPathsModal
        open={watchPathsModalOpen}
        onClose={() => setWatchPathsModalOpen(false)}
        demoWatchPaths={s.demoWatchPaths}
        demoWatchScanDepth={s.demoWatchScanDepth}
        onDemoWatchPathsChange={s.setDemoWatchPaths}
        onDemoWatchScanDepthChange={s.setDemoWatchScanDepth}
        onSaveConfig={s.handleSaveConfig}
        onScan={s.handleScanDemos}
        onOpenIngest={() => {
          setWatchPathsModalOpen(false);
          setIngestModalOpen(true);
        }}
      />

      <DemoPlaybackUi />

      {s.libraryRename ? (
        <WorkspaceLayer
          className="z-[100] flex items-center justify-center bg-cs2-bg-page/85 px-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="library-rename-title"
          onClick={() => s.setLibraryRename(null)}
        >
          <div
            className="w-full max-w-sm rounded-lg border border-cs2-border bg-cs2-bg-card p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 id="library-rename-title" className="mb-2 text-xs font-semibold text-cs2-text-secondary">
              {t("library.renameTitle")}
            </h4>
            <p className="mb-2 text-[11px] leading-relaxed text-cs2-text-secondary">
              {t("library.renameDesc")}
            </p>
            <input
              type="text"
              className="mb-3 w-full rounded border border-cs2-border bg-cs2-bg-input px-2 py-1.5 font-mono text-[12px] text-cs2-text-primary outline-none focus:border-cs2-accent/50"
              value={s.libraryRename.draft}
              onChange={(e) => s.setLibraryRename((prev) => (prev ? { ...prev, draft: e.target.value } : null))}
              maxLength={512}
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="rounded border border-cs2-border px-2 py-1 text-[11px] text-cs2-text-secondary hover:text-cs2-text-primary"
                onClick={() => s.setLibraryRename(null)}
              >
                {t("library.renameCancel")}
              </button>
              <button
                type="button"
                className="rounded border border-cs2-accent/50 bg-cs2-accent/15 px-2 py-1 text-[11px] font-semibold text-cs2-accent hover:bg-cs2-accent/25"
                onClick={() => void s.handleSaveLibraryRename()}
              >
                {t("library.renameSave")}
              </button>
            </div>
          </div>
        </WorkspaceLayer>
      ) : null}

      <IngestModal
        isOpen={ingestModalOpen}
        onClose={() => setIngestModalOpen(false)}
        onIngest={handleBatchIngest}
      />
    </PageContainer>
    </div>
  );
}
