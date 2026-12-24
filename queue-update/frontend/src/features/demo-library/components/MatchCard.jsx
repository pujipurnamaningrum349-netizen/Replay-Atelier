import React from "react";
import { BookmarkButton, QuickStarButton } from "./LibraryOrganizer";
import { classifyDemoStatus, demoMatchDateTime, formatLibraryAddedAt } from "../../../utils/demoLibraryDisplay";
import {
  Pin, EyeOff, CirclePlay,
  FolderOpen,
  Clock,
  Trophy,
  MessageSquare,
  CheckCircle2,
  ExternalLink,
  Pencil,
  Trash,
  Sparkles,
  Loader2,
} from "lucide-react";
import { findLocalDemoPlayer } from "../../../utils/playerIdentity.js";

function KillTags({ demo }) {
  const t = useT();
  return <div className="lib-tags">
    {[3, 4, 5].map((n, i) => {
      const count = demo[["three_k_count", "four_k_count", "five_k_count"][i]]
        ?? demo.result?.clips?.filter(c => c.category === "highlight" && Math.min(5, c.kill_count) === n).length;
      if (!count) return null;
      const title = demo.round_highlights?.filter(h => Math.min(5, h.kills) === n)
        .map(h => t("library.hitRound", h)).join("\n");
      return <span key={n} data-kills={n} title={title}>{t("library.streak", { n })} ×{count}</span>;
    })}
  </div>;
}

function LibraryDetails({ demo, onEditFolders }) {
  const t = useT();
  const matches = demo.clip_matches || [];
  const hidden = !!(demo.library_hidden || demo.hidden_by);
  if (!demo.library_code && !demo.library_pinned && !hidden && !matches.length) return null;
  const hit = m => t("library.matched", {round: m.round}) + " · " + m.tags.join(" ");
  const reason = demo.hidden_by ? t("library.hiddenBy") + " · " + demo.hidden_by : t("library.hidden");
  return <div className="lib-details">
    {!!(demo.library_code || demo.library_pinned || hidden) && <button type="button"
      title={[hidden && reason, !!demo.library_pinned && t("library.pinned"), demo.library_code].filter(Boolean).join(" · ")}
      onClick={e=>{e.stopPropagation(); onEditFolders(demo);}}>
      {hidden && <EyeOff size={13} aria-label={reason}/>}
      {!!demo.library_pinned && <Pin size={13} aria-label={t("library.pinned")}/>}
      <span className="truncate">{demo.library_code || (hidden ? t("library.hidden") : t("library.pinned"))}</span>
    </button>}
    {!!matches.length && <span title={matches.map(hit).join("\n")} className="flex min-w-0 items-center gap-1">
      <span className="truncate">{hit(matches[0])}</span>
      {matches.length>1 && <b>+{matches.length-1}</b>}
    </span>}
  </div>;
}

function NoteButton({ demo, onEditRemark }) {
  const t = useT();
  return <button type="button" className="lib-note" data-noted={!!demo.remark}
    title={demo.remark || t("match.btnRemark")} aria-label={t("match.btnRemark")}
    onClick={e => { e.stopPropagation(); onEditRemark(demo); }}>
    <MessageSquare size={13} className="shrink-0" />
    <span className="truncate">{demo.remark || t("match.remarkClickAdd")}</span>
  </button>;
}
import { useT } from "../../../i18n/useT.js";

/**
 * 格式化分钟数为 xx min
 */
function formatDuration(mins) {
  if (mins == null) return "-- min";
  return `${Math.round(mins)} min`;
}

function MatchDateTime({ demo, className = "", onEdit }) {
  const t = useT();
  const { label, text, dateTime } = demoMatchDateTime({...demo, match_date:demo.match_date || demo.estimated_match_date});
  const libraryDate = formatLibraryAddedAt(demo.added_at);
  return (
    <div className={"flex flex-wrap items-center gap-x-1 whitespace-nowrap leading-tight tabular-nums " + className}>
      <span>{t(label)}</span>
      {dateTime && <time dateTime={dateTime}>{text}</time>}
      {label === "match.dateUnavailable" && libraryDate !== "—" && (
        <time className="opacity-75" dateTime={demo.added_at}>{t("match.libraryDate", { date: libraryDate })}</time>
      )}
      {onEdit && (
        <button type="button" aria-label={t("match.editDate")} title={t("match.editDate")}
          className="inline-flex shrink-0 items-center justify-center rounded px-0.5 hover:text-cs2-accent focus-visible:outline-none"
          onClick={(event) => { event.stopPropagation(); onEdit(demo); }}>
          <Pencil size={10} aria-hidden />
        </button>
      )}
    </div>
  );
}

function MatchAccounts({ demo, accounts = [], onEdit, className = "" }) {
  const t = useT();
  if (!accounts.length) return null;
  const names = accounts.filter(({ steam_id }) => findLocalDemoPlayer(demo.players, steam_id))
    .map(({ name }) => name);
  const owner = demo.owner_steam_id;
  const name = accounts.find(({ steam_id }) => steam_id === owner)?.name ?? owner;
  const label = owner ? t("library.accountOwnedBy", { name })
    : names.length ? t("library.accountMatch", { names: names.join(" · ") }) : t("library.accountNoMatch");
  const classes = `inline-flex w-fit max-w-full items-center gap-1 rounded text-[10px] font-medium leading-tight text-cs2-text-secondary ${className}`;
  if (!onEdit) return <span className={classes}>{label}</span>;
  return (
    <button type="button" aria-label={t("library.editOwner")} title={label}
      className={classes + " hover:text-cs2-accent focus-visible:outline-none"}
      onClick={(event) => { event.stopPropagation(); onEdit(demo); }}>
      <span className="truncate">{label}</span><Pencil size={10} className="shrink-0" aria-hidden />
    </button>
  );
}

function MatchPlayerStats({ demo, accounts = [], selectedSteamId }) {
  const t = useT();
  const focus = demo.owner_steam_id || selectedSteamId;
  const names = focus && !accounts.some(({ steam_id }) => steam_id === focus)
    ? [...accounts, { steam_id: focus, name: focus }]
    : accounts;
  const lines = names.filter(({ steam_id }) => !focus || focus === steam_id).flatMap(({ steam_id, name }) => {
    const player = findLocalDemoPlayer(demo.players, steam_id);
    const kda = [player?.kills, player?.deaths, player?.assists];
    if (!kda.every((stat) => typeof stat === "number" && Number.isFinite(stat))) return [];
    return [{ steam_id, name, kda }];
  });
  if (!lines.length) return null;
  return (
    <ul className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-[10px] text-cs2-text-secondary"
      aria-label={t("library.accountStats")}>
      {lines.map(({ steam_id, name, kda: [kills, deaths, assists] }) => (
        <li key={steam_id} title={t("library.kdaFull", { kills, deaths, assists })}
          className="inline-flex max-w-full items-center gap-1.5">
          <span className="truncate">{name}</span>
          <span className="shrink-0 font-mono font-semibold tabular-nums text-cs2-text-primary">
            {kills}/{deaths}/{assists} <span className="font-normal text-cs2-text-muted">K/D/A</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

const SOURCE_LOGOS = {
  "Faceit": { light: "/images/sources/faceit-black.png", dark: "/images/sources/faceit-white.png" },
  "5E": { light: "/images/sources/5eplay.png", dark: "/images/sources/5eplay.png" },
  "Perfect World": { light: "/images/sources/perfectworld-black.png", dark: "/images/sources/perfectworld-white.png" },
  "Matchmaking": { light: "/images/sources/valve-black.png", dark: "/images/sources/valve-white.png" },
  "ESL": { light: "/images/sources/esl-black.png", dark: "/images/sources/esl-white.png" },
  "ESEA": { light: "/images/sources/esea-black.png", dark: "/images/sources/esea-white.png" },
  "Blast": { light: "/images/sources/blast.png", dark: "/images/sources/blast.png" },
  "Local/Other": { light: "/images/sources/unknown.png", dark: "/images/sources/unknown.png" },
};

const SOURCE_LABELS = {
  "Matchmaking": "ingest.sourceMatchmaking",
  "Perfect World": "ingest.sourcePerfectWorld",
  "Local/Other": "library.sourceOther",
};

function demoSourceLabel(source, t) {
  const key = SOURCE_LABELS[source || "Local/Other"];
  return key ? t(key) : source;
}

function SourceLogo({ source, className = "" }) {
  const logos = SOURCE_LOGOS[source] || SOURCE_LOGOS["Local/Other"];
  if (logos.light === logos.dark) {
    return <img src={logos.light} alt="" aria-hidden="true" className={className} />;
  }
  return (
    <>
      <img src={logos.light} alt="" aria-hidden="true" className={`${className} match-source-logo--light`} />
      <img src={logos.dark} alt="" aria-hidden="true" className={`${className} match-source-logo--dark`} />
    </>
  );
}

/**
 * 列表模式下的行展示
 */
export function MatchListRow({
  demo,
  accounts,
  onEditMatchDate,
  onEditOwner,
  selectedSteamId,
  isSelected,
  onSelect,
  onPlay,
  onOpenFile,
  onDelete,
  onEditRemark,
  onEditFolders,
  folders = [],
  defaultFolderId = null,
  onQuickFavorite,
  onToggleFolder,
  onCreateFolder,
  onRenameFolder,
  onLoad,
  isLoading = false,
  loadDisabled = false,
  expectedPlayers = [],
}) {
  const t = useT();

  const result = demo.result || {};
  const matchMeta = result.match_meta || {
    map_name: demo.map_name,
    team_a_score: demo.team_a_score,
    team_b_score: demo.team_b_score,
    team_a_name: demo.team_a_name,
    team_b_name: demo.team_b_name,
    total_rounds: demo.total_rounds,
    duration_mins: demo.duration_mins,
    match_date: demo.match_date,
  };

  const mapName = matchMeta.map_name || "unknown";
  const players = demo.players || [];
  const teamA = players.filter(p => p.team_number === 2 || p.team === 2 || p.team === "TERRORIST");
  const teamB = players.filter(p => p.team_number === 3 || p.team === 3 || p.team === "CT");

  const isHighlighted = (name) => {
    if (!name) return false;
    const n = name.toLowerCase();
    return expectedPlayers.some(p => p.toLowerCase() === n || n.includes(p.toLowerCase()));
  };
  const isAnalyzedPlayer = (name) =>
    !!result.players?.[name] ||
    (Array.isArray(demo.analyzed_targets) && demo.analyzed_targets.includes(name)) ||
    demo.primary_target === name;

  const listStatus = classifyDemoStatus(demo);
  const listStatusLabel = t(listStatus.labelKey, listStatus.labelParams);
  const listStatusTooltip = listStatus.tooltipKey
    ? t(listStatus.tooltipKey, listStatus.tooltipParams)
    : listStatus.tooltip;
  const listStatusDot =
    listStatus.kind === "done"
      ? "bg-cs2-highlight"
      : listStatus.kind === "error"
        ? "bg-cs2-fail"
        : listStatus.kind === "parsing"
          ? "bg-cs2-accent"
          : listStatus.kind === "pending"
            ? "bg-cs2-amber-on-surface"
            : listStatus.kind === "loaded"
              ? "bg-cs2-cyan-on-surface"
              : "bg-cs2-text-muted";
  const listStatusText =
    listStatus.kind === "done"
      ? "text-cs2-emerald-on-surface"
      : listStatus.kind === "error"
        ? "text-cs2-red-on-surface"
        : listStatus.kind === "parsing"
          ? "text-cs2-accent"
          : listStatus.kind === "pending"
            ? "text-cs2-amber-on-surface"
            : listStatus.kind === "loaded"
              ? "text-cs2-cyan-on-surface"
              : "text-cs2-text-secondary";

  if (demo.status === "indexing") return (
    <div aria-busy="true" className="match-list-row flex items-center gap-3 rounded-lg border border-cs2-border bg-cs2-bg-card px-4 py-4 text-xs">
      <Loader2 className="size-4 animate-spin text-cs2-accent"/><span>{t("library.indexing")}</span>
      <span className="min-w-0 flex-1 truncate">{demo.display_name || demo.filename}</span>
      <progress aria-label={t("library.indexing")} className="h-1 w-1/4 accent-cs2-accent"/>
    </div>
  );
  return (
    <div
      className={`match-list-row group relative flex min-w-0 items-center gap-4 rounded-lg border px-4 py-2 transition-all ${loadDisabled ? 'cursor-wait' : 'cursor-pointer'} ${isSelected ? 'border-cs2-accent bg-cs2-accent/5 shadow-md shadow-cs2-accent/5' : 'border-cs2-border bg-cs2-bg-card/40 hover:border-cs2-border'}`}
      onClick={() => !loadDisabled && onLoad?.(demo.id)}
      aria-busy={isLoading}
    >
      {isLoading ? (
        <div className="delayed-feedback absolute inset-0 z-20 flex items-center justify-center gap-2 rounded-lg bg-cs2-bg-card/90 text-[11px] font-bold text-cs2-accent backdrop-blur-[1px]" onClick={(event) => event.stopPropagation()}>
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("app.libraryLoadingDemo")}
        </div>
      ) : null}
      {/* 1. 勾选 */}
      <div onClick={e => e.stopPropagation()} className="shrink-0 flex items-center gap-1">
        <input
          type="checkbox"
          aria-label={demo.filename}
          checked={isSelected}
          onChange={(e) => onSelect(demo.id, e.target.checked)}
          className="h-4 w-4 rounded border-cs2-border bg-cs2-bg-input/70 text-cs2-accent focus:ring-offset-0"
        />
        <QuickStarButton
          demo={demo}
          folders={folders}
          defaultFolderId={defaultFolderId}
          onQuickFavorite={onQuickFavorite}
          onToggleFolder={onToggleFolder}
          onCreateFolder={onCreateFolder}
          onRenameFolder={onRenameFolder}
          onEditFolders={onEditFolders}
        />
        <BookmarkButton demo={demo} onEditFolders={onEditFolders} />
      </div>

      <div className="lib-map-cell">
      <div className="match-list-row__map flex min-w-0 items-center gap-3 w-[180px] shrink-0">
        <div className="flex h-9 w-14 shrink-0 items-center justify-center overflow-hidden rounded bg-cs2-bg-input/70 border border-cs2-border relative">
          <img
            src={`/images/maps/${mapName}.webp`}
            alt={mapName}
            className="h-full w-full object-cover opacity-60"
            onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = "/images/maps/thumbnail_unknown.webp"; }}
          />
          <span className="absolute text-[10px] font-black text-cs2-text-primary uppercase italic tracking-tighter drop-shadow-md">
            {mapName.replace('de_', '').replace('cs_', '').slice(0, 3)}
          </span>
        </div>
        <div className="flex flex-col min-w-0">
          <span className="text-xs font-black text-cs2-text-primary uppercase truncate tracking-tight">
            {mapName.replace('de_', '').replace('cs_', '')}
          </span>
          <div className="flex items-center gap-1 opacity-60">
            <SourceLogo source={demo.source} className="h-2.5 object-contain" />
            <span className="text-[9px] font-bold uppercase truncate">{demoSourceLabel(demo.source, t)}</span>
          </div>
        </div>
      </div>

        <div className="match-list-row__details-actions flex items-center justify-between" onClick={e => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => !loadDisabled && onLoad?.(demo.id)}
            disabled={loadDisabled}
            className="p-2 text-cs2-accent hover:bg-cs2-accent/10 rounded-md transition-colors"
            title={t("library.loadOne")}
            aria-label={t("library.loadOne")}
          >
            <ExternalLink className="h-4 w-4" />
          </button>
          <button onClick={() => onPlay(demo.id)} className="p-2 text-cs2-emerald-on-surface hover:bg-cs2-emerald-surface rounded-md transition-colors" title={t("match.btnPlayCs2")}>
            <CirclePlay className="h-4 w-4" strokeWidth={1.8} />
          </button>
          <button onClick={() => onOpenFile(demo.id)} className="p-2 text-cs2-cyan-on-surface hover:bg-cs2-cyan-surface rounded-md transition-colors" title={t("match.btnLocate")}>
            <FolderOpen className="h-4 w-4" strokeWidth={1.8} />
          </button>
          <button onClick={() => onDelete(demo.id, demo.filename)} className="p-2 text-cs2-red-on-surface hover:bg-cs2-red-surface rounded-md transition-colors" title={t("match.btnDelete")}>
            <Trash className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>
      </div>
      {/* 3. 核心：Team A + Score + Team B */}
      <div className="match-list-row__teams flex min-w-0 flex-1 items-center justify-between gap-6 px-4">
        {/* Team A & Players */}
        <div className="match-list-row__team flex min-w-0 flex-1 flex-col items-end">
          <span className="text-xs font-black text-cs2-text-secondary truncate w-full text-right mb-0.5">
            {matchMeta.team_a_name || t("match.teamA")}
          </span>
          <div className="flex flex-wrap justify-end gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-cs2-text-muted">
            {teamA.slice(0, 5).map((p, i) => (
              <span key={i} className={`flex max-w-full min-w-0 items-center gap-0.5 [overflow-wrap:anywhere] ${isHighlighted(p.name) ? "text-cs2-accent font-bold" : ""}`} title={p.name}>
                {p.name}{isAnalyzedPlayer(p.name) && <Sparkles className="h-2 w-2 shrink-0 text-cs2-accent" />}
              </span>
            ))}
          </div>
        </div>

        {/* Score */}
        <div title={[teamA,teamB].map(team => team.map(p => p.name).join(" · ")).join("\n")} className="match-list-row__score flex shrink-0 items-center gap-2 rounded-lg border border-cs2-border bg-cs2-bg-input/70 px-3 py-1">
           <span className="text-lg font-black text-cs2-accent tabular-nums">{matchMeta.team_a_score ?? 0}</span>
           <div className="h-3 w-[1px] bg-cs2-border" />
           <span className="text-lg font-black text-cs2-accent tabular-nums">{matchMeta.team_b_score ?? 0}</span>
        </div>

        {/* Team B & Players */}
        <div className="match-list-row__team flex min-w-0 flex-1 flex-col items-start">
          <span className="text-xs font-black text-cs2-text-secondary truncate w-full mb-0.5">
            {matchMeta.team_b_name || t("match.teamB")}
          </span>
          <div className="flex flex-wrap justify-start gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-cs2-text-muted">
            {teamB.slice(0, 5).map((p, i) => (
              <span key={i} className={`flex max-w-full min-w-0 items-center gap-0.5 [overflow-wrap:anywhere] ${isHighlighted(p.name) ? "text-cs2-accent font-bold" : ""}`} title={p.name}>
                {p.name}{isAnalyzedPlayer(p.name) && <Sparkles className="h-2 w-2 shrink-0 text-cs2-accent" />}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="lib-list-notes">
        <LibraryDetails demo={demo} onEditFolders={onEditFolders}/>
        <KillTags demo={demo} />
        <NoteButton demo={demo} onEditRemark={onEditRemark} />
      </div>
      {/* 4. 右侧动态区域：平时显示状态/时间，悬停显示操作 */}
      <div className="match-list-row__details relative ml-auto flex min-w-0 shrink-0 items-center justify-end">
        {/* 平时显示：状态 + 入库日期 + 时长 */}
        <div className="match-list-row__details-normal flex items-center gap-3">
          <div className="flex flex-col items-end gap-0.5">
            <div className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${listStatusDot} ${
                  listStatus.kind === "pending" || listStatus.kind === "parsing" ? "animate-pulse" : ""
                }`}
              />
              <span className={`max-w-[9rem] truncate text-[10px] font-bold ${listStatusText}`} title={listStatusTooltip || listStatusLabel}>
                {listStatusLabel}
              </span>
            </div>
            <MatchAccounts demo={demo} accounts={accounts} onEdit={onEditOwner} />
            <MatchPlayerStats demo={demo} accounts={accounts} selectedSteamId={selectedSteamId} />
            <MatchDateTime demo={demo} onEdit={onEditMatchDate} className="justify-end text-[10px] font-medium text-cs2-text-secondary" />
          </div>

          <div className="flex items-center gap-1 text-[11px] font-black text-cs2-text-secondary w-12 tabular-nums">
            <Clock className="h-3.5 w-3.5 opacity-40 text-cs2-accent" />
            {formatDuration(matchMeta.duration_mins).replace(' min', '')}
            <span className="text-[9px] opacity-40 ml-0.5 font-normal">M</span>
          </div>
        </div>


      </div>

    </div>
  );
}

/**
 * 网格/缩略图模式
 */
export default function MatchCard({
  demo,
  accounts,
  onEditMatchDate,
  onEditOwner,
  selectedSteamId,
  isSelected,
  onSelect,
  onPlay,
  onOpenFile,
  onDelete,
  onEditRemark,
  onEditFolders,
  folders = [],
  defaultFolderId = null,
  onQuickFavorite,
  onToggleFolder,
  onCreateFolder,
  onRenameFolder,
  onLoad,
  isLoading = false,
  loadDisabled = false,
  expectedPlayers = [],
}) {
  const t = useT();
  const result = demo.result || {};
  const matchMeta = result.match_meta || {
    map_name: demo.map_name,
    team_a_score: demo.team_a_score,
    team_b_score: demo.team_b_score,
    team_a_name: demo.team_a_name,
    team_b_name: demo.team_b_name,
    total_rounds: demo.total_rounds,
    duration_mins: demo.duration_mins,
    match_date: demo.match_date,
  };

  const mapName = matchMeta.map_name || "unknown";
  const mapThumbnail = `/images/maps/${mapName}.webp`;
  const players = demo.players || [];
  const teamA = players.filter(p => p.team_number === 2 || p.team === 2 || p.team === "TERRORIST");
  const teamB = players.filter(p => p.team_number === 3 || p.team === 3 || p.team === "CT");

  const isHighlighted = (name) => {
    if (!name) return false;
    const n = name.toLowerCase();
    return expectedPlayers.some(p => p.toLowerCase() === n || n.includes(p.toLowerCase()));
  };
  const isAnalyzedPlayer = (name) =>
    !!result.players?.[name] ||
    (Array.isArray(demo.analyzed_targets) && demo.analyzed_targets.includes(name)) ||
    demo.primary_target === name;


  const gridStatus = classifyDemoStatus(demo);
  const gridStatusLabel = t(gridStatus.labelKey, gridStatus.labelParams);
  const gridStatusBadgeClass =
    {
      done: "bg-cs2-emerald-surface text-cs2-emerald-on-surface border-cs2-emerald-border",
      error: "bg-cs2-red-surface text-cs2-red-on-surface border-cs2-red-border",
      parsing: "bg-cs2-accent/10 text-cs2-accent border-cs2-accent/25",
      loaded: "bg-cs2-cyan-surface text-cs2-cyan-on-surface border-cs2-cyan-border",
      pending: "bg-cs2-amber-surface text-cs2-amber-on-surface border-cs2-amber-border",
      meta_missing: "bg-cs2-bg-input text-cs2-text-secondary border-cs2-border-subtle",
      unknown: "bg-cs2-bg-hover text-cs2-text-secondary border-cs2-border",
    }[gridStatus.kind] || "bg-cs2-bg-hover text-cs2-text-secondary border-cs2-border";


  if (demo.status === "indexing") return (
    <div aria-busy="true" className="match-card flex min-h-64 min-w-0 flex-col justify-center gap-4 rounded-lg border border-cs2-border bg-cs2-bg-card p-5">
      <div className="flex items-center gap-2 text-xs font-bold text-cs2-accent"><Loader2 className="size-4 animate-spin"/>{t("library.indexing")}</div>
      <p className="truncate text-sm font-medium" title={demo.filename}>{demo.display_name || demo.filename}</p>
      <progress aria-label={t("library.indexing")} className="h-1 w-full accent-cs2-accent" />
      <div className="space-y-2 motion-safe:animate-pulse">{["w-3/5","w-4/5","w-1/2"].map(width=><div key={width} className={width+" h-2 rounded bg-cs2-bg-hover"}/>)}</div>
    </div>
  );
  return (
    <div
      className={`match-card group relative flex min-w-0 flex-col overflow-hidden rounded-xl border transition-[transform,box-shadow,border-color] duration-200 ${loadDisabled ? 'cursor-wait' : 'cursor-pointer'} ${isSelected ? 'border-cs2-accent bg-cs2-accent/5 shadow-lg shadow-cs2-accent/10' : 'border-cs2-border-subtle bg-cs2-bg-card hover:-translate-y-0.5 hover:border-cs2-border hover:shadow-md'}`}
      onClick={() => !loadDisabled && onLoad?.(demo.id)}
      aria-busy={isLoading}
    >
      {isLoading ? (
        <div className="delayed-feedback absolute inset-0 z-20 flex items-center justify-center gap-2 bg-cs2-bg-card/90 text-[11px] font-bold text-cs2-accent backdrop-blur-[1px]" onClick={(event) => event.stopPropagation()}>
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("app.libraryLoadingDemo")}
        </div>
      ) : null}
      {/* 顶部：地图缩略图背景（图绝对定位，文案叠在上层；比分绝对居中） */}
      <div className="match-card__hero relative h-[94px] shrink-0 w-full overflow-hidden">
        <img
          src={mapThumbnail}
          alt={mapName}
          className="match-card__hero-image absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
          onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = "/images/maps/thumbnail_unknown.webp"; }}
        />
        <div className="match-card__hero-shade absolute inset-0" />

        {/* 顶部悬浮信息 */}
        <div className="match-card__hero-content absolute inset-0 z-[1] flex min-w-0 flex-col justify-center px-2 py-0.5">
          <div className="match-card__hero-main relative flex min-w-0 items-center">
            <div className="match-card__hero-meta flex min-w-0 items-center gap-2" onClick={e => e.stopPropagation()}>
              <input
                type="checkbox"
                aria-label={demo.filename}
                checked={isSelected}
                onChange={(e) => onSelect(demo.id, e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-cs2-border bg-cs2-bg-input/70 text-cs2-accent focus:ring-offset-0"
              />
              <span className="min-w-0 truncate text-lg font-black text-cs2-text-primary uppercase italic tracking-tighter drop-shadow-md pr-[0.28em]">
                {mapName.replace('de_', '').replace('cs_', '')}
              </span>
            </div>

            {/* 比分：相对整张卡片水平居中，不受左右内容宽度影响 */}
            <div className="match-card__score pointer-events-none absolute left-1/2 z-[1] grid grid-cols-[minmax(0,1fr)_min-content_minmax(0,1fr)] items-center -translate-x-1/2">
              <span className="text-right text-xl font-black text-cs2-accent tabular-nums drop-shadow-md">
                {matchMeta.team_a_score ?? 0}
              </span>
              <Trophy className="h-5 w-5 mx-1.5 text-cs2-amber-on-surface drop-shadow" />
              <span className="text-left text-xl font-black text-cs2-accent tabular-nums drop-shadow-md">
                {matchMeta.team_b_score ?? 0}
              </span>
            </div>

          </div>

          {/* 底部行：来源 / 时长 / 日期 */}
          <div className="match-card__source-row relative flex min-w-0 items-center justify-between text-[10px] font-bold text-cs2-text-primary/80 drop-shadow-md">
            <div className="flex items-center gap-1.5">
              <SourceLogo source={demo.source} className="match-card__source-logo h-3 object-contain" />
              <span className="uppercase">{demoSourceLabel(demo.source, t)}</span>
            </div>
            <div className="match-card__clock absolute left-1/2 flex items-center gap-1 -translate-x-1/2">
              <Clock className="h-3 w-3" />
              {formatDuration(matchMeta.duration_mins)}
            </div>
          </div>
          <MatchAccounts demo={demo} accounts={accounts} onEdit={onEditOwner} className="self-start" />
          <MatchDateTime demo={demo} onEdit={onEditMatchDate} className="match-card__date relative self-start text-[10px] font-semibold text-cs2-text-primary/85 drop-shadow-md" />

          <div className="match-card__actions pointer-events-none absolute bottom-2.5 right-2 top-2.5 z-[2] flex items-center gap-1 rounded-xl border border-cs2-border-subtle bg-cs2-bg-card/95 p-1.5 opacity-0 shadow-md transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100" onClick={e => e.stopPropagation()}>
            <button aria-label={t("match.btnPlayCs2")} onClick={() => onPlay(demo.id)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-cs2-emerald-on-surface transition-colors hover:bg-cs2-emerald-surface" title={t("match.btnPlayCs2")}><CirclePlay className="h-[18px] w-[18px]" strokeWidth={1.8} /></button>
            <button aria-label={t("match.btnLocate")} onClick={() => onOpenFile(demo.id)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-cs2-cyan-on-surface transition-colors hover:bg-cs2-cyan-surface" title={t("match.btnLocate")}><FolderOpen className="h-[18px] w-[18px]" strokeWidth={1.8} /></button>
            <button aria-label={t("match.btnDelete")} onClick={() => onDelete(demo.id, demo.filename)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-cs2-red-on-surface transition-colors hover:bg-cs2-red-surface" title={t("match.btnDelete")}><Trash className="h-[18px] w-[18px]" strokeWidth={1.8} /></button>
          </div>
        </div>
      </div>

      {/* 中部：队伍与成员 */}
      <div className="match-card-roster grid grid-cols-2 border-y border-cs2-border-subtle bg-cs2-bg-input/30 group/roster w-full transition-colors hover:bg-cs2-bg-hover/60">
        <div className="relative border-r border-cs2-border-subtle px-3 py-1.5">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-cs2-text-muted">{matchMeta.team_a_name || t("match.teamA")}</div>
          <div className="flex min-h-[70px] flex-col gap-0.5">
            {teamA.length > 0 ? teamA.slice(0, 5).map((p, i) => (
              <span key={i} className={`relative flex min-w-0 items-start gap-0.5 text-[10px] leading-[13px] ${isHighlighted(p.name) ? 'font-bold text-cs2-accent underline underline-offset-2' : 'text-cs2-text-secondary'}`} title={p.name}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{p.name}</span>
                {isAnalyzedPlayer(p.name) && <Sparkles className="mt-0.5 h-2 w-2 shrink-0 text-cs2-accent" />}
              </span>
            )) : <span className="text-[10px] text-cs2-text-muted italic">No roster</span>}
          </div>
        </div>
        <div className="px-3 py-1">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-cs2-text-muted">{matchMeta.team_b_name || t("match.teamB")}</div>
          <div className="flex min-h-[70px] flex-col gap-0.5">
            {teamB.length > 0 ? teamB.slice(0, 5).map((p, i) => (
              <span key={i} className={`relative flex min-w-0 items-start gap-0.5 text-[10px] leading-[13px] ${isHighlighted(p.name) ? 'font-bold text-cs2-accent underline underline-offset-2' : 'text-cs2-text-secondary'}`} title={p.name}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{p.name}</span>
                {isAnalyzedPlayer(p.name) && <Sparkles className="mt-0.5 h-2 w-2 shrink-0 text-cs2-accent" />}
              </span>
            )) : <span className="text-[10px] text-cs2-text-muted italic">No roster</span>}
          </div>
        </div>
      </div>

      <div className="empty:hidden px-3 pt-2">
        <MatchPlayerStats demo={demo} accounts={accounts} selectedSteamId={selectedSteamId} />
      </div>
      {/* 底部：Tags 与备注 */}
      <div className="mt-auto flex flex-col p-2 px-3" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 overflow-hidden">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className={`flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-medium border ${gridStatusBadgeClass}`}
            >
              <CheckCircle2 className="h-2.5 w-2.5" />
              {gridStatusLabel}
            </span>
            <KillTags demo={demo} />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <QuickStarButton
              demo={demo}
              folders={folders}
              defaultFolderId={defaultFolderId}
              onQuickFavorite={onQuickFavorite}
              onToggleFolder={onToggleFolder}
              onCreateFolder={onCreateFolder}
              onRenameFolder={onRenameFolder}
              onEditFolders={onEditFolders}
            />
            <BookmarkButton demo={demo} onEditFolders={onEditFolders} />
          </div>
        </div>
        <LibraryDetails demo={demo} onEditFolders={onEditFolders}/>
        <div className="mt-2 flex items-stretch gap-2">
          <NoteButton demo={demo} onEditRemark={onEditRemark} />
          <button
            type="button"
            onClick={() => !loadDisabled && onLoad?.(demo.id)}
            disabled={loadDisabled}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-cs2-accent/35 bg-cs2-accent-soft px-3 text-[11.5px] font-semibold text-cs2-accent transition-[background-color,border-color,transform] duration-150 hover:border-cs2-accent/60 active:scale-[0.98]"
            title={t("library.loadOne")}
          >
            <ExternalLink className="h-3 w-3" />
            {t("library.loadOne")}
          </button>
        </div>
      </div>
    </div>
  );
}
