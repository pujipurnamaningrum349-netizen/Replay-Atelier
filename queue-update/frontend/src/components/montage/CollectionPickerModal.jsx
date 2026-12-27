import { useState } from "react";
import { Check, FolderPlus, Plus, Star, X } from "lucide-react";
import { useMediaCollections } from "../../stores/mediaCollections.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import { WorkspaceLayer } from "../ui/WorkspaceBounds.jsx";

/**
 * 抖音同款「收藏夹」选择弹窗：支持单条多选切换、批量加入收藏夹、就地新建收藏夹。
 */
export default function CollectionPickerModal({ clipIds = [], onClose, onDone }) {
  const en = useLocaleStore((s) => s.effectiveLocale) === "en";
  const collections = useMediaCollections((s) => s.collections);
  const createCollection = useMediaCollections((s) => s.createCollection);
  const toggleClipInCollection = useMediaCollections((s) => s.toggleClipInCollection);
  const addClipsToCollection = useMediaCollections((s) => s.addClipsToCollection);
  const [newName, setNewName] = useState("");

  const ids = (clipIds || []).map(String).filter(Boolean);
  const isBatch = ids.length > 1;
  const singleId = ids.length === 1 ? ids[0] : null;

  const handleToggleOrAdd = (colId, colName) => {
    if (singleId) {
      toggleClipInCollection(colId, singleId);
      return;
    }
    addClipsToCollection(colId, ids);
    onDone?.(en ? `Added ${ids.length} clip(s) to "${colName}"` : `已将 ${ids.length} 条素材加入收藏夹「${colName}」`);
    onClose?.();
  };

  const handleCreate = (e) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    const id = createCollection(clean);
    setNewName("");
    if (id && ids.length) {
      addClipsToCollection(id, ids);
      if (isBatch) {
        onDone?.(en ? `Added ${ids.length} clip(s) to "${clean}"` : `已新建「${clean}」并加入 ${ids.length} 条素材`);
        onClose?.();
      }
    }
  };

  return (
    <WorkspaceLayer className="z-[210] flex items-center justify-center bg-black/60 px-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={en ? "Collections" : "加入收藏夹"}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-xl border border-cs2-border bg-cs2-bg-card shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-cs2-border px-4 py-3">
          <h3 className="flex items-center gap-2 text-sm font-bold text-cs2-text-primary">
            <Star className="h-4 w-4 fill-cs2-accent text-cs2-accent" aria-hidden />
            {isBatch
              ? (en ? `Add ${ids.length} clips to collection` : `将 ${ids.length} 条素材加入收藏夹`)
              : (en ? "Save to collections" : "收藏到收藏夹")}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={en ? "Close" : "关闭"}
            className="rounded p-1 text-cs2-text-muted hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="max-h-64 divide-y divide-cs2-border-subtle overflow-y-auto px-2 py-1">
          {collections.map((col) => {
            const checked = singleId
              ? col.clipIds.includes(singleId)
              : ids.length > 0 && ids.every((id) => col.clipIds.includes(id));
            return (
              <li key={col.id}>
                <button
                  type="button"
                  onClick={() => handleToggleOrAdd(col.id, col.name)}
                  className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-cs2-bg-hover"
                >
                  <span
                    className={
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors " +
                      (checked
                        ? "border-cs2-accent bg-cs2-accent text-white"
                        : "border-cs2-border bg-cs2-bg-input text-transparent")
                    }
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-cs2-text-primary">{col.name}</span>
                    <span className="block text-[11px] text-cs2-text-muted">
                      {en ? `${col.clipIds.length} clips` : `${col.clipIds.length} 条素材`}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <form onSubmit={handleCreate} className="flex items-center gap-2 border-t border-cs2-border px-3 py-2.5">
          <FolderPlus className="h-4 w-4 shrink-0 text-cs2-text-muted" aria-hidden />
          <input
            type="text"
            maxLength={32}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={en ? "New collection name…" : "新建收藏夹（如：残局神操作）"}
            className="h-8 min-w-0 flex-1 rounded-md border border-cs2-border bg-cs2-bg-input px-2.5 text-xs text-cs2-text-primary outline-none focus:border-cs2-accent"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-cs2-accent px-2.5 text-xs font-bold text-white hover:bg-cs2-accent-light disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {en ? "Create" : "新建"}
          </button>
        </form>
      </div>
    </WorkspaceLayer>
  );
}
