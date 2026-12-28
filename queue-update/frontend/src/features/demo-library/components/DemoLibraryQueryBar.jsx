import { useState } from "react";
import { useTagPreferences, tagCatalog } from "../../../stores/clipTagPreferences";
import { Filter, Search, Calendar, ArrowUpDown, ChevronDown, ChevronUp, Star } from "lucide-react";
import { MAP_LABELS, DEMO_LIBRARY_MAP_OPTIONS, DEMO_LIBRARY_STATUS_FILTER_OPTIONS } from "../../../constants/demoLibraryFilters";
import { useT } from "../../../i18n/useT.js";
import SelectMenu from "../../../components/ui/SelectMenu";

export default function DemoLibraryQueryBar({
  tagsOpen, librarySearchInput,
  onSearchChange,
  onSearchSubmit,
  libraryAdvFilters,
  accounts = [],
  accountPrefs,
  onAccountError,
  setLibraryAdvFilters,
  sortKey,
  sortDir,
  onSortKeyChange,
  onSortDirChange,
  advancedOpen,
  onToggleAdvanced,
}) {
  const t = useT();
  const [mapZh, setMapZh] = useState(() => {
    try { return localStorage.getItem("atelier.mapLanguage") === "zh"; } catch { return false; }
  });
  const [more, setMore] = useState(false);
  const order = useTagPreferences(s=>s.order);
  const keywords = (librarySearchInput || "").trim().split(/\s+/).filter(Boolean);
  const choices = [...new Set(["五杀","四杀","三杀","手撕大狙","颗秒","枪枪爆头","首杀","爆发刷屏", ...order, ...tagCatalog]
    .map(tag => tag.replace(/^[^\p{L}\d]+/u,"").replace(/ *\(ACE\)/i,"").trim()).filter(Boolean))];
  const selectedId = libraryAdvFilters.ownerSteamId || "";
  const isDefault = !!selectedId && selectedId === accountPrefs?.defaultId;
  const pinLabel = !selectedId ? t("library.chooseAccount") :
    t(isDefault ? "library.unsetDefault" : "library.setDefault");

  const SORT_OPTIONS = [
    { value: "library", label: t("library.sortOptLibrary") },
    { value: "date", label: t("library.sortOptDate") },
    { value: "match", label: t("match.dateTime") },
    { value: "size", label: t("library.sortOptSize") },
    { value: "duration", label: t("library.sortOptDuration") },
    { value: "rounds", label: t("library.sortOptRounds") },
    { value: "map", label: t("library.sortOptMap") },
    { value: "filename", label: t("library.sortOptFilename") },
  ];

  const STATUS_FILTER_LABELS = {
    loaded: t("library.statusFilterLoaded"),
    parsing: t("library.statusFilterParsing"),
    done: t("library.statusFilterDone"),
    error: t("library.statusFilterError"),
  };

  return (
    <div className="demo-library-querybar flex shrink-0 flex-col gap-2">
      {tagsOpen && <section className="lib-tag-picker" aria-label={t("library.tags")}>
        <div className="flex flex-wrap items-center gap-1.5">
          {choices.slice(0, more ? choices.length : 8).map(tag => {
            const key = tag.replace(/\s+/g, "");
            const active = keywords.includes(key);
            const next = (active ? keywords.filter(k=>k!==key) : [...keywords, key]).join(" ");
            return <button key={tag} type="button" disabled={next.length>200}
              aria-pressed={active} onClick={()=>onSearchChange(next)}>{tag}</button>;
          })}
          <button type="button" aria-expanded={more} onClick={()=>setMore(!more)}>{t(more ? "library.lessTags" : "library.moreTags")}</button>
        </div>
        <p className="mt-2 text-xs text-cs2-text-secondary">{t("library.tagHelp")}</p>
      </section>}
      <div className="demo-library-querybar__controls flex min-w-0 flex-wrap items-center gap-2">
        <div className="demo-library-querybar__search relative min-w-0 flex-[1_1_14rem]">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cs2-text-muted" />
          <input
            type="search" maxLength={200}
            enterKeyHint="search"
            placeholder={t("library.searchPlaceholder")}
            className="h-8 w-full rounded-lg border border-cs2-border bg-cs2-bg-input pl-8 pr-2.5 text-[12px] text-cs2-text-primary outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-cs2-text-muted focus:border-cs2-accent focus:ring-2 focus:ring-cs2-accent/15"
            value={librarySearchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onSearchSubmit();
              }
            }}
            aria-label={t("library.searchAriaLabel")}
          />
        </div>

        <SelectMenu
          value={libraryAdvFilters.source ?? ""}
          onChange={(e) => setLibraryAdvFilters((p) => ({ ...p, source: e.target.value }))}
          ariaLabel={t("library.sourceFilter")}
        >
          <option value="">{t("library.sourceAll")}</option>
          <option value="matchmaking">{t("ingest.sourceMatchmaking")}</option>
          <option value="perfect-world">{t("ingest.sourcePerfectWorld")}</option>
          <option value="other">{t("library.sourceOther")}</option>
        </SelectMenu>

        {accounts.length > 0 && (
          <div className="lib-account-filter">
            <SelectMenu
              className="flex-1 min-w-0 h-full"
              triggerClassName="!h-full !border-0 !bg-transparent !rounded-none !ring-0"
              value={selectedId}
              onChange={(e) => {
                const selected = e.target.value;
                setLibraryAdvFilters((current) => ({ ...current, ownerSteamId: selected }));
              }}
              ariaLabel={t("library.accountFilter")}
            >
              <option value="">{t("library.accountAll")}</option>
              {accounts.map(({ steam_id, name, active }) => (
                <option key={steam_id} value={steam_id}>
                  {steam_id === accountPrefs?.defaultId && !isDefault ? t("library.accountDefault", { name }) :
                    active ? t("library.accountActive", { name }) : name}
                </option>
              ))}
            </SelectMenu>
            {accountPrefs && <button type="button" title={pinLabel} aria-label={pinLabel} aria-pressed={isDefault}
              disabled={accountPrefs.saving || !selectedId}
              onClick={async () => {
                if (await accountPrefs.change("default", isDefault ? "" : selectedId)) onAccountError?.();
              }}>
              <Star size={14} aria-hidden fill={isDefault ? "currentColor" : "none"} />
              {selectedId && <span>{t(isDefault ? "library.defaultAccountLabel" : "library.setDefault")}</span>}
            </button>}
          </div>
        )}

        <SelectMenu
          value={libraryAdvFilters.mapName}
          popoverMinWidth={148}
          onChange={(e) => {
            if (e.target.value !== "toggle-language") {
              const mapName = e.target.value;
              setLibraryAdvFilters(p => ({ ...p, mapName }));
              return;
            }
            setMapZh(!mapZh);
            try { localStorage.setItem("atelier.mapLanguage", mapZh ? "en" : "zh"); } catch { /* session only */ }
          }}
          ariaLabel={t("library.mapAriaLabel")}
        >
          <option value="">{t("library.mapAll")}</option>
          {DEMO_LIBRARY_MAP_OPTIONS.map((m) => (
            <option key={m} value={m}>
              {MAP_LABELS[m]?.[mapZh ? 1 : 0] ?? m}
            </option>
          ))}
          <option value="toggle-language">{mapZh ? "English names" : "切换中文地图名"}</option>
        </SelectMenu>

        <SelectMenu
          value={libraryAdvFilters.status}
          onChange={(e) => setLibraryAdvFilters((p) => ({ ...p, status: e.target.value }))}
          ariaLabel={t("library.statusAriaLabel")}
        >
          <option value="all">{t("library.statusAll")}</option>
          {DEMO_LIBRARY_STATUS_FILTER_OPTIONS.map(({ value }) => (
            <option key={value} value={value}>
              {STATUS_FILTER_LABELS[value] ?? value}
            </option>
          ))}
        </SelectMenu>

        <div className="demo-library-querybar__sort flex min-w-0 items-center gap-1.5">
          <ArrowUpDown className="h-3.5 w-3.5 text-cs2-text-muted" aria-hidden />
          <SelectMenu
            className="demo-library-querybar__sort-select min-w-0 flex-1"
            value={sortKey}
            onChange={(e) => {
              const k = e.target.value;
              onSortKeyChange(k);
              onSortDirChange(k === "filename" || k === "map" ? "asc" : "desc");
            }}
            ariaLabel={t("library.sortAriaLabel")}
          >
            {SORT_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectMenu>
          <button
            type="button"
            className="inline-flex h-8 items-center rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 text-[11.5px] font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-accent/45 hover:text-cs2-text-primary active:scale-[0.98]"
            title={sortDir === "asc" ? t("library.sortAscTitle") : t("library.sortDescTitle")}
            onClick={() => onSortDirChange(sortDir === "asc" ? "desc" : "asc")}
          >
            {sortDir === "asc" ? t("library.sortAsc") : t("library.sortDesc")}
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleAdvanced}
          className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-semibold transition-colors active:scale-[0.98] ${
            advancedOpen
              ? "border-cs2-accent/45 bg-cs2-accent-soft text-cs2-accent"
              : "border-cs2-border bg-cs2-bg-input text-cs2-text-secondary hover:border-cs2-accent/45 hover:text-cs2-text-primary"
          }`}
        >
          <Filter className="h-3.5 w-3.5" />
          {t("library.advancedFilters")}
          {advancedOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>


      </div>
        {(tagsOpen || advancedOpen || libraryAdvFilters.dateFrom || libraryAdvFilters.dateTo) && <div className="lib-dates">
        <div className="demo-library-querybar__date-range flex min-w-0 max-w-full items-center gap-1 rounded-md border border-cs2-border bg-cs2-bg-input px-1 py-0.5">
          <Calendar className="h-3 w-3 shrink-0 text-cs2-text-secondary" aria-hidden /><span className="whitespace-nowrap text-xs">{t("library.dateRange")}</span>
          <input
            type="date"
            aria-label={t("library.dateFromAriaLabel")}
            className="min-w-0 flex-1 bg-transparent py-1 font-mono text-[11px] text-cs2-text-secondary outline-none"
            value={libraryAdvFilters.dateFrom}
            onChange={(e) => setLibraryAdvFilters((p) => ({ ...p, dateFrom: e.target.value }))}
          />
          <span className="text-cs2-text-muted">—</span>
          <input
            type="date"
            aria-label={t("library.dateToAriaLabel")}
            className="min-w-0 flex-1 bg-transparent py-1 font-mono text-[11px] text-cs2-text-secondary outline-none"
            value={libraryAdvFilters.dateTo}
            onChange={(e) => setLibraryAdvFilters((p) => ({ ...p, dateTo: e.target.value }))}
          />
        </div>
        {[7,30,90].map(days => <button type="button" key={days} className="lib-control" onClick={()=>{
          const end = new Date(), start = new Date();
          start.setDate(end.getDate() - days + 1);
          const date = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
          setLibraryAdvFilters(p=>({...p, dateFrom:date(start), dateTo:date(end)}));
        }}>{t("library.days", {days})}</button>)}
        {(libraryAdvFilters.dateFrom || libraryAdvFilters.dateTo) && <button type="button" className="lib-control"
          onClick={()=>setLibraryAdvFilters(p=>({...p,dateFrom:"",dateTo:""}))}>{t("library.anyDate")}</button>}
        </div>}

    </div>
  );
}
