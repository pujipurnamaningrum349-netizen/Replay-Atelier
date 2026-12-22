import { useCallback, useMemo, useState } from "react";
import { LockKeyhole, Pencil, Search, X } from "lucide-react";
import { useT } from "../i18n/useT.js";
import { SettingsRow } from "../pages/settings/SettingsControls.jsx";

/** 程序内置、始终生效、不可删除的启动参数（仅展示，不写配置）。 */
const FIXED_LAUNCH_ARGS = ["-console", "-novid", "-insecure", "-worldwide", "-allow_third_party_software"];
export function countInjectConsoleLines(text) {
  return String(text || "").split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("//") && !l.startsWith("#")).length;
}

/** 配置中的启动项：多行=多条录入；单行沿用旧版整段展示为一条 */
function launchChipsFromStored(s) {
  const t = String(s ?? "");
  if (!t.trim()) return [];
  if (/\r|\n/.test(t)) {
    return t.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  }
  return [t.trim()];
}
function storedFromLaunchChips(chips) {
  return chips.map(x => String(x).trim()).filter(Boolean).join("\n");
}
// The recorder skips whole # and // lines. Keep notes in that format so
// presets round-trip through older clients without executing comment text.
function consoleChipsFromStored(text) {
  const rows = [];
  let notes = [];
  for (const line of String(text ?? "").split(/\r?\n/).map(x => x.trim()).filter(Boolean)) {
    if (/^(#|\/\/)/.test(line)) notes.push(line);
    else {
      rows.push({ line, notes });
      notes = [];
    }
  }
  if (notes.length) rows.push({ line: "", notes });
  return rows;
}
function storedFromConsoleChips(rows) {
  return rows.flatMap(({ line, notes }) => [...notes, line]).filter(Boolean).join("\n");
}
function cleanNote(text) {
  // Match Python splitlines(), including Unicode separators in pasted text.
  return text.replace(/[\x00-\x1f\x85\u2028\u2029]+/g, " ").trim();
}
function noteFor({ line, notes }, t) {
  if (notes.length) return notes.map(note => note.replace(/^(#|\/\/)\s*/, "")).join(" · ");
  const key = {
    "cl_hud_telemetry_frametime_show 0": "frameTime",
    "engine_no_focus_sleep 0": "background",
    "cl_demo_predict 0": "prediction",
    "fps_max 0": "fps",
    "cl_trueview_show_status 0": "trueView",
  }[line.toLowerCase().replace(/\s+/g, " ")];
  return typeof key === "string" ? t("record.consoleNote." + key) : "";
}

function ConsoleItem({ row, index, note, onEdit, onRemove }) {
  const t = useT();
  const [draft, setDraft] = useState(null);
  const name = row.line || t("record.consoleStandalone");
  const label = t("record.consoleEditNote", { arg: name });
  const save = () => {
    if (draft !== null && draft !== note) onEdit(cleanNote(draft));
    setDraft(null);
  };
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-md border border-cs2-border-subtle bg-cs2-bg-input px-2 py-1">
      <span className="grid size-5 shrink-0 place-items-center rounded bg-cs2-bg-card font-mono text-[10px] text-cs2-text-muted">{row.line ? index + 1 : "#"}</span>
      <div className="grid min-w-0 flex-1 grid-cols-1 items-center gap-x-3 @min-[28rem]/console:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <code className="break-all text-[11px] font-semibold text-cs2-text-primary">{name}</code>
        {draft === null ? (
          <button type="button" title={note || label} aria-label={label} onClick={() => setDraft(note)}
            className="flex min-w-0 items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs text-cs2-text-secondary hover:bg-cs2-bg-card hover:text-cs2-accent">
            <span className="min-w-0 break-words">{note || t("record.consoleAddNote")}</span>
            <Pencil size={12} className="shrink-0" aria-hidden />
          </button>
        ) : (
          <input autoFocus aria-label={label} value={draft} onChange={e => setDraft(e.target.value)}
            onBlur={save} onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" || e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Enter") save();
                else setDraft(null);
              }
            }}
            className="min-w-0 rounded border border-cs2-accent bg-cs2-bg-card px-2 py-1 text-xs text-cs2-text-primary outline-none" />
        )}
      </div>
      <button type="button" className="shrink-0 rounded p-1 text-cs2-text-muted hover:bg-cs2-bg-card hover:text-cs2-text-primary"
        aria-label={t("record.consoleRemoveAriaLabel", { arg: name })} onClick={onRemove}>
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
function TagListAddRow({
  draft,
  onDraftChange,
  onAdd,
  placeholder,
  addLabel,
  disabled
}) {
  return <div className="flex shrink-0 flex-col gap-2 @min-[24rem]/params:flex-row @min-[24rem]/params:flex-wrap @min-[24rem]/params:items-center">
      <input value={draft} onChange={e => onDraftChange(e.target.value)} onKeyDown={e => {
      if (e.key === "Enter") {
        e.preventDefault();
        onAdd();
      }
    }} placeholder={placeholder} disabled={disabled} spellCheck={false} className="min-w-0 w-full flex-1 rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-[12px] text-cs2-text-primary placeholder:text-cs2-text-muted focus:border-cs2-accent/50 focus:outline-none disabled:opacity-45" />
      <button type="button" disabled={disabled} onClick={() => onAdd()} className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-[12px] font-semibold text-cs2-text-primary transition-colors hover:border-cs2-accent/45 hover:text-cs2-text-primary disabled:opacity-45 @min-[24rem]/params:w-auto">
        {addLabel}
      </button>
    </div>;
}
function CommandCollection({
  query,
  onQueryChange,
  countLabel,
  searchPlaceholder,
  emptyLabel,
  hasMatches,
  singleColumn = false,
  children
}) {
  return <div className="overflow-hidden rounded-lg border border-cs2-border bg-cs2-bg-input/55">
      <div className="flex flex-col gap-2 border-b border-cs2-border px-2 py-2 @min-[32rem]/params:flex-row @min-[32rem]/params:items-center">
        <span className="shrink-0 text-[10px] font-semibold text-cs2-text-muted">{countLabel}</span>
        <label className="relative min-w-0 flex-1 @min-[32rem]/params:ml-auto @min-[32rem]/params:max-w-64">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cs2-text-muted" />
          <input type="search" value={query} onChange={event => onQueryChange(event.target.value)} aria-label={searchPlaceholder} placeholder={searchPlaceholder} spellCheck={false} className="h-8 w-full rounded-md border border-cs2-border bg-cs2-bg-card pl-8 pr-3 text-[11px] text-cs2-text-primary outline-none placeholder:text-cs2-text-muted focus:border-cs2-accent/50" />
        </label>
      </div>
      <div className="max-h-48 overflow-y-auto p-2 custom-scrollbar">
        {hasMatches ? <div className={singleColumn ? "grid gap-1.5" : "grid gap-1.5 @min-[42rem]/params:grid-cols-2"}>{children}</div> : <p className="px-1 py-3 text-center text-[11px] text-cs2-text-muted">{emptyLabel}</p>}
      </div>
    </div>;
}
function CommandListItem({
  line,
  index,
  builtIn = false,
  builtInLabel,
  tone = "accent",
  removeLabel,
  onRemove
}) {
  const toneClass = builtIn ? "border-cs2-border bg-cs2-bg-elevated text-cs2-text-secondary" : tone === "neutral" ? "border-cs2-border-subtle bg-cs2-bg-input text-cs2-text-primary" : tone === "console" ? "border-cs2-border bg-cs2-cyan-surface text-cs2-cyan-on-surface" : "border-cs2-accent/45 bg-cs2-accent-soft text-cs2-accent";
  return <div className={`group flex min-w-0 items-center gap-2 rounded-md border px-2 py-1.5 ${toneClass}`}>
      <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded bg-cs2-bg-card/70 px-1 font-mono text-[9px] text-cs2-text-muted">
        {builtIn ? <LockKeyhole aria-hidden className="h-3 w-3" /> : index}
      </span>
      <code className="min-w-0 flex-1 truncate text-[11px] font-semibold" title={line}>{line}</code>
      {builtIn ? <span className="shrink-0 text-[9px] font-semibold text-cs2-text-muted">{builtInLabel}</span> : <button type="button" className="shrink-0 rounded p-1 text-cs2-text-muted transition-colors hover:bg-cs2-bg-card hover:text-cs2-text-primary" aria-label={removeLabel} onClick={onRemove}>
          <X aria-hidden className="h-3 w-3" />
        </button>}
    </div>;
}

/**
 * 额外启动参数 + 附加预热控制台（与常用参数页同一套交互）。
 */
export default function Cs2LaunchConsoleFields({
  cs2ExtraLaunchArgs = "",
  onCs2ExtraLaunchArgsChange,
  recordInjectConsoleLines = "",
  onRecordInjectConsoleLinesChange,
  omitConsoleHint = false,
  layout = "stack"
}) {
  const t = useT();
  const fixedLaunchArgs = FIXED_LAUNCH_ARGS;
  const [launchArgDraft, setLaunchArgDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [consoleLineDraft, setConsoleLineDraft] = useState("");
  const [launchQuery, setLaunchQuery] = useState("");
  const [consoleQuery, setConsoleQuery] = useState("");
  const injectExtraCount = useMemo(() => countInjectConsoleLines(recordInjectConsoleLines), [recordInjectConsoleLines]);
  const launchChips = useMemo(() => launchChipsFromStored(cs2ExtraLaunchArgs), [cs2ExtraLaunchArgs]);
  const editableLaunchChips = useMemo(() => launchChips.filter(c => !fixedLaunchArgs.includes(c)), [launchChips, fixedLaunchArgs]);
  const consoleChips = useMemo(() => consoleChipsFromStored(recordInjectConsoleLines), [recordInjectConsoleLines]);
  const normalizedLaunchQuery = launchQuery.trim().toLowerCase();
  const normalizedConsoleQuery = consoleQuery.trim().toLowerCase();
  const filteredFixedLaunchArgs = useMemo(() => fixedLaunchArgs.filter(line => !normalizedLaunchQuery || line.toLowerCase().includes(normalizedLaunchQuery)), [normalizedLaunchQuery, fixedLaunchArgs]);
  const filteredEditableLaunchChips = useMemo(() => editableLaunchChips.map((line, customIndex) => ({
    line,
    index: launchChips.indexOf(line),
    customIndex
  })).filter(({
    line
  }) => !normalizedLaunchQuery || line.toLowerCase().includes(normalizedLaunchQuery)), [editableLaunchChips, launchChips, normalizedLaunchQuery]);
  const filteredConsoleChips = consoleChips.map((row, index) => ({
    row, index, note: noteFor(row, t),
  })).filter(({ row, note }) => (row.line + " " + note).toLowerCase().includes(normalizedConsoleQuery));
  const addLaunchChip = useCallback(() => {
    const trimmed = launchArgDraft.trim();
    if (!trimmed || !onCs2ExtraLaunchArgsChange) return;
    const cur = launchChipsFromStored(cs2ExtraLaunchArgs);
    if (cur.includes(trimmed)) {
      setLaunchArgDraft("");
      return;
    }
    if (cur.length >= 32) return;
    onCs2ExtraLaunchArgsChange(storedFromLaunchChips([...cur, trimmed]));
    setLaunchArgDraft("");
  }, [launchArgDraft, cs2ExtraLaunchArgs, onCs2ExtraLaunchArgsChange]);
  const removeLaunchChip = useCallback(idx => {
    if (!onCs2ExtraLaunchArgsChange) return;
    const cur = launchChipsFromStored(cs2ExtraLaunchArgs);
    onCs2ExtraLaunchArgsChange(storedFromLaunchChips(cur.filter((_, i) => i !== idx)));
  }, [cs2ExtraLaunchArgs, onCs2ExtraLaunchArgsChange]);
  const saveRows = rows => onRecordInjectConsoleLinesChange?.(storedFromConsoleChips(rows));
  const addConsoleChip = () => {
    const line = consoleLineDraft.trim();
    if (!line || injectExtraCount >= 60) return;
    const note = cleanNote(noteDraft);
    const rows = [...consoleChips];
    if (/^(#|\/\/)/.test(line)) {
      const notes = [line, ...(note ? ["# " + note] : [])];
      rows.push({ line: "", notes });
    } else {
      const at = rows.at(-1)?.line === "" ? rows.length - 1 : rows.length;
      rows.splice(at, 0, { line, notes: note ? ["# " + note] : [] });
    }
    saveRows(rows);
    setConsoleLineDraft("");
    setNoteDraft("");
    setConsoleQuery("");
  };
  const editNote = (index, note) => {
    const rows = [...consoleChips];
    const { line } = rows[index];
    rows[index] = { line, notes: note ? ["# " + note] : [] };
    saveRows(rows);
  };
  const neutral = layout === "rows";
  const launchControls = <>
      <CommandCollection query={launchQuery} onQueryChange={setLaunchQuery} countLabel={t("record.launchCount", {
      builtIn: fixedLaunchArgs.length,
      custom: editableLaunchChips.length
    })} searchPlaceholder={t("record.launchSearchPlaceholder")} emptyLabel={t("record.commandNoResults")} hasMatches={filteredFixedLaunchArgs.length + filteredEditableLaunchChips.length > 0}>
        {filteredFixedLaunchArgs.map(line => <CommandListItem key={`fixed-${line}`} line={line} builtIn builtInLabel={t("record.commandBuiltIn")} />)}
        {filteredEditableLaunchChips.map(({
        line,
        index,
        customIndex
      }) => <CommandListItem key={`lc-${index}`} line={line} tone={neutral ? "neutral" : "accent"} index={fixedLaunchArgs.length + customIndex + 1} removeLabel={t("record.launchRemoveAriaLabel", {
        arg: line
      })} onRemove={() => removeLaunchChip(index)} />)}
      </CommandCollection>
      <TagListAddRow draft={launchArgDraft} onDraftChange={setLaunchArgDraft} onAdd={addLaunchChip} placeholder={t("record.launchInputPlaceholder")} addLabel={t("record.launchAddBtn")} disabled={launchChips.length >= 32} />
    </>;
  const fieldClass = "min-w-0 rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-xs text-cs2-text-primary placeholder:text-cs2-text-muted focus:border-cs2-accent focus:outline-none disabled:opacity-45";
  const consoleControls = (
    <div className="@container/console min-w-0 space-y-2">
      <CommandCollection singleColumn query={consoleQuery} onQueryChange={setConsoleQuery}
        countLabel={t("record.consoleCount", { n: injectExtraCount })}
        searchPlaceholder={t("record.consoleSearchPlaceholder")}
        emptyLabel={consoleQuery.trim() ? t("record.commandNoResults") : t("record.consoleEmpty")}
        hasMatches={filteredConsoleChips.length > 0}>
        {filteredConsoleChips.map(({ row, index, note }) => (
          <ConsoleItem key={index + ":" + row.line} row={row} index={index} note={note}
            onEdit={value => editNote(index, value)}
            onRemove={() => saveRows(consoleChips.filter((_, i) => i !== index))} />
        ))}
      </CommandCollection>
      <div className="grid grid-cols-1 gap-2 @min-[28rem]/console:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        onKeyDown={e => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            addConsoleChip();
          }
        }}>
        <input value={consoleLineDraft} onChange={e => setConsoleLineDraft(e.target.value)} spellCheck={false}
          aria-label={t("record.consoleInputPlaceholder")} placeholder={t("record.consoleInputPlaceholder")}
          disabled={injectExtraCount >= 60} className={fieldClass} />
        <input value={noteDraft} onChange={e => setNoteDraft(e.target.value)}
          aria-label={t("record.consoleOptionalNote")} placeholder={t("record.consoleOptionalNote")}
          disabled={injectExtraCount >= 60} className={fieldClass} />
        <button type="button" disabled={!consoleLineDraft.trim() || injectExtraCount >= 60}
          className={fieldClass + " font-semibold enabled:hover:border-cs2-accent enabled:hover:text-cs2-accent"}
          onClick={addConsoleChip}>{t("record.consoleAddBtn")}</button>
      </div>
    </div>
  );
  if (layout === "rows") {
    return <>
        <SettingsRow label={t("record.launchSectionLabel")} description={t("settings.presetLaunchDesc")} tooltip={t("record.launchHint")} stacked>
          <div className="w-full min-w-0 space-y-2">{launchControls}</div>
        </SettingsRow>
        <SettingsRow label={t("record.consoleSectionLabel")} description={t("settings.presetConsoleDesc")} tooltip={t("record.consoleHint", {
        n: injectExtraCount
      })} stacked>
          <div className="w-full min-w-0 space-y-2">{consoleControls}</div>
        </SettingsRow>
      </>;
  }
  return <div className="space-y-4">
      <div className="min-w-0 space-y-2">
        <label className="block text-[10px] font-semibold uppercase tracking-wider text-cs2-text-secondary">
          {t("record.launchSectionLabel")}
        </label>
        {launchControls}
        <p className="text-[11px] leading-relaxed text-cs2-text-muted">
          {t("record.launchHint")}
        </p>
      </div>

      <div className="min-w-0 space-y-2 border-t border-cs2-border pt-4">
        <label className="block text-[10px] font-semibold uppercase tracking-wider text-cs2-text-secondary">
          {t("record.consoleSectionLabel")}
        </label>
        {consoleControls}
        {!omitConsoleHint ? <p className="text-[11px] leading-relaxed text-cs2-text-muted">
            {t("record.consoleHint", {
          n: injectExtraCount
        })}
          </p> : null}
      </div>
    </div>;
}
