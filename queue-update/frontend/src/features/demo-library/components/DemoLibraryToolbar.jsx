import { useState } from "react";
import { useGlass } from "../../../utils/useGlass";
import { X, RefreshCw, Database, FilePlus2, FolderOpen, LayoutGrid, List, ScanSearch } from "lucide-react";
import { useT } from "../../../i18n/useT.js";
import DemoBatchActionBar from "./DemoBatchActionBar.jsx";

export default function DemoLibraryToolbar({
  compactToggle,
  onRefresh,
  newDownload,
  newAccounts = [],
  onClearQuickFilters,
  onOpenWatchPaths,
  onScan,
  onOpenIngest,
  onOpenLocalDemo,
  libraryLoading,
  libraryScanning,
  libraryTotal,
  viewMode = "table",
  onViewModeChange,
}) {
  const t = useT();

  const glass = useGlass();
  const names = newAccounts.map(a => a.name || a.steam_id).join("、");
  const notice = [
    names && t("library.newAccount", { names }),
    newDownload && t("library.newDownload"),
  ].filter(Boolean).join(" · ");
  const refreshLabel = t("library.refreshCurrent");
  const [refreshing, setRefreshing] = useState(false);
  const refreshBusy = refreshing || libraryLoading || libraryScanning;
  async function refresh() {
    if (refreshBusy) return;
    setRefreshing(true);
    try { await onRefresh(); }
    finally { setRefreshing(false); }
  }
  const viewBtn = (mode, Icon) => (
    <button
      type="button"
      aria-pressed={viewMode === mode}
      title={mode === "grid" ? t("library.viewGrid") : t("library.viewList")}
      onClick={() => onViewModeChange?.(mode)}
      className={`inline-flex h-[26px] w-7 items-center justify-center rounded-md transition-[background-color,color,box-shadow] duration-150 ${viewMode === mode ? "bg-cs2-bg-card text-cs2-accent shadow-sm" : "text-cs2-text-muted hover:text-cs2-text-primary"}`}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
  return (
    <div className="demo-library-toolbar flex shrink-0 flex-col gap-3">
      <div className="library-title-row flex min-w-0 items-center gap-2">
        <h1 className="flex shrink-0 items-center gap-2 text-lg font-bold text-cs2-text-primary" title={t("library.pageSubtitle")}>
          {t("library.pageTitle")}
          <span className="rounded-md bg-cs2-bg-input px-2 py-0.5 text-xs font-medium tabular-nums text-cs2-text-secondary">{libraryTotal ?? "—"}</span>
        </h1>
        {onRefresh && <>
          <button type="button" onClick={refresh} aria-disabled={!!refreshBusy} aria-busy={refreshing}
            aria-label={refreshLabel} title={[notice, refreshLabel].filter(Boolean).join(" · ")}
            className="relative grid size-7 shrink-0 place-items-center rounded-md border border-cs2-border bg-cs2-bg-input text-cs2-text-secondary transition-colors hover:border-cs2-accent/50 hover:text-cs2-accent">
            <RefreshCw size={14} aria-hidden className="library-refresh-icon" />
            {notice && <span aria-hidden className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-cs2-accent" />}
          </button>
          <span role="status" aria-live="polite" aria-atomic="true" title={notice || undefined}
            className="min-w-0 flex-1 truncate text-xs font-semibold text-cs2-accent">{notice}</span>
        </>}
        {compactToggle}
        {onClearQuickFilters && <button type="button" onClick={onClearQuickFilters}
          className="inline-flex shrink-0 items-center gap-1 text-xs text-cs2-accent hover:underline">
          <X size={13} />{t("library.clearFilters")}
        </button>}
      </div>
      <div className="demo-library-toolbar__actions flex min-w-0 w-full flex-wrap items-center justify-end gap-1.5">
        <div ref={glass} className="ra-glass mr-0.5 flex h-8 items-center rounded-lg border border-cs2-border-subtle bg-cs2-bg-input p-0.5">
          {viewBtn("grid", LayoutGrid)}
          {viewBtn("list", List)}
        </div>
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 text-[12px] font-semibold text-cs2-text-secondary transition-[background-color,border-color,color,transform] duration-150 hover:border-cs2-accent/45 hover:bg-cs2-bg-hover hover:text-cs2-text-primary active:scale-[0.98]"
          onClick={() => onOpenWatchPaths?.()}
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-cs2-accent/90" aria-hidden />
          {t("library.btnWatchPaths")}
        </button>
        <button
          type="button"
          disabled={libraryLoading || libraryScanning}
          aria-busy={!!libraryScanning}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cs2-accent/40 bg-cs2-accent-soft px-2.5 text-[12px] font-semibold text-cs2-accent transition-colors duration-150 hover:border-cs2-accent/65 disabled:cursor-progress"
          onClick={() => void onScan()}
        >
          <ScanSearch className="library-refresh-icon h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{t("library.btnScan")}</span>
          {libraryScanning && <span role="status" className="sr-only">{t("library.btnScanning")}</span>}
        </button>
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 text-[12px] font-semibold text-cs2-text-secondary transition-[background-color,border-color,color,transform] duration-150 hover:border-cs2-accent/45 hover:bg-cs2-bg-hover hover:text-cs2-text-primary active:scale-[0.98] disabled:opacity-45"
          onClick={() => onOpenIngest?.()}
        >
          <Database className="h-3.5 w-3.5 shrink-0 text-cs2-accent/90" aria-hidden />
          {t("library.btnPending")}
        </button>
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 text-[12px] font-semibold text-cs2-text-secondary transition-[background-color,border-color,color,transform] duration-150 hover:border-cs2-accent/45 hover:bg-cs2-bg-hover hover:text-cs2-text-primary active:scale-[0.98]"
          onClick={() => void onOpenLocalDemo?.()}
          title={t("library.btnOpenLocalHint")}
        >
          <FilePlus2 className="h-3.5 w-3.5 shrink-0 text-cs2-text-muted" aria-hidden />
          {t("library.btnOpenLocal")}
        </button>


      </div>
    </div>
  );
}

export function DemoLibrarySelection({
  libraryLoading,
  pageSelectableCount,
  libraryTotal,
  onSelectPage,
  onSelectAllLibrary,
  selectedCount = 0,
  onLoadSelected,
  onBatchDelete,
  onClearSelection,
}) {
  const t = useT();
  return (
    <>
        {selectedCount > 0 ? (
          <DemoBatchActionBar
            count={selectedCount}
            onLoadSelected={onLoadSelected}
            onBatchDelete={onBatchDelete}
            onClearSelection={onClearSelection}
          />
        ) : (
          <>
            <button
              type="button"
              disabled={libraryLoading || pageSelectableCount === 0}
              className="inline-flex h-8 items-center rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 text-[12px] font-semibold text-cs2-text-secondary transition-[background-color,border-color,color,transform] duration-150 hover:border-cs2-accent/45 hover:text-cs2-text-primary active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-35"
              onClick={onSelectPage}
            >
              {t("library.btnSelectPage", { count: pageSelectableCount })}
            </button>
            <button
              type="button"
              disabled={libraryLoading || (libraryTotal != null && libraryTotal === 0)}
              className="inline-flex h-8 items-center rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 text-[12px] font-semibold text-cs2-text-secondary transition-[background-color,border-color,color,transform] duration-150 hover:border-cs2-accent/45 hover:text-cs2-text-primary active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-35"
              onClick={() => void onSelectAllLibrary()}
            >
              {t("library.btnSelectAll", { count: libraryTotal ?? 0 })}
            </button>
          </>
        )}
    </>
  );
}
