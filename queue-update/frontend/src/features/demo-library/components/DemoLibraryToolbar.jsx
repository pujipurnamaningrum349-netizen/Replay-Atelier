import { useGlass } from "../../../utils/useGlass";
import { X, Database, FilePlus2, FolderOpen, LayoutGrid, List, Loader2, ScanSearch } from "lucide-react";
import { useT } from "../../../i18n/useT.js";
import DemoBatchActionBar from "./DemoBatchActionBar.jsx";

export default function DemoLibraryToolbar({
  compactToggle,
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
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 text-lg font-bold text-cs2-text-primary" title={t("library.pageSubtitle")}>
          {t("library.pageTitle")}
          <span className="rounded-md bg-cs2-bg-input px-2 py-0.5 text-xs font-medium tabular-nums text-cs2-text-secondary">{libraryTotal ?? "—"}</span>
        </h1>
        {compactToggle}
        {onClearQuickFilters && <button type="button" onClick={onClearQuickFilters}
          className="inline-flex items-center gap-1 text-xs text-cs2-accent hover:underline">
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
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cs2-accent/40 bg-cs2-accent-soft px-2.5 text-[12px] font-semibold text-cs2-accent transition-[background-color,border-color,transform] duration-150 hover:border-cs2-accent/65 hover:brightness-105 active:scale-[0.98] disabled:opacity-45"
          onClick={() => void onScan()}
        >
          {libraryScanning ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden /> : <ScanSearch className="h-3.5 w-3.5 shrink-0" aria-hidden />}
          {libraryScanning ? t("library.btnScanning") : t("library.btnScan")}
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
