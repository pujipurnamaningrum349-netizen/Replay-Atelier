import { insertIndex, dropAfter } from "../../utils/dropPosition";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpToLine, ChevronDown, ChevronUp, EyeOff, GripVertical, Plus, RotateCcw, Search, Undo2, X } from "lucide-react";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import { describeTag, labelTag } from "../../utils/tagDescriptions.js";
import { moveTag, recommendedTags, tagCatalog, useTagPreferences } from "../../stores/clipTagPreferences.js";
import "./clipTagPreferences.css";

function Action({ icon: Icon, label, ...props }) {
  return <button type="button" className="tp-icon" title={label} aria-label={label} {...props}>
    <Icon size={14} aria-hidden />
  </button>;
}

export default function ClipTagPreferences({ current = [], search = "" }) {
  const t = useT();
  const locale = useLocaleStore(s => s.effectiveLocale);
  const { order, temporary, save } = useTagPreferences();
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState([]);
  const [target, setTarget] = useState(null);
  const dragged = useRef(null);
  const list = useRef(null);
  const reveal = useRef(null);
  useEffect(() => {
    if (!reveal.current) return;
    const index = order.indexOf(reveal.current);
    list.current?.children[index]?.scrollIntoView?.({ block: "nearest" });
    reveal.current = null;
  }, [order]);
  const selected = new Set(order);
  const term = (query || search).trim().toLowerCase();
  const matches = tag => !term || labelTag(tag, locale).toLowerCase().includes(term) || tag.toLowerCase().includes(term);
  const pool = [...new Set([...current, ...tagCatalog])].filter(tag => !selected.has(tag));
  const filtered = pool.filter(matches);
  const change = next => {
    if (next.length === order.length && next.every((tag,i) => tag === order[i])) return;
    if (next.length > order.length) reveal.current = next.at(-1);
    else if (next[0] !== order[0]) reveal.current = next[0];
    setHistory(prev => [...prev.slice(-19), order]);
    save(next);
  };
  function finishDrag() {
    dragged.current = null;
    setTarget(null);
  }
  function row(tag, i) {
    const name = labelTag(tag, locale);
    const title = describeTag(tag, locale);
    return <li key={tag} data-tag={tag} data-insert={target?.i===i ? (target.after?"bottom":"top") : undefined} data-match={!!term && matches(tag)}
      draggable onDragStart={event => {
        dragged.current = tag;
        event.dataTransfer.setData("text/plain", name);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={event => {
        if (!dragged.current) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setTarget({i,after:dropAfter(event)});
      }}
      onDrop={event => {
        event.preventDefault();
        if (dragged.current) change(moveTag(order, dragged.current, insertIndex(order.indexOf(dragged.current),i,dropAfter(event))));
        finishDrag();
      }}
      onDragEnd={finishDrag}>
      <GripVertical className="tp-grip" size={14} aria-hidden />
      <span className="tp-index">{i+1}</span>
      <span className="min-w-0 flex-1 truncate" title={title || name}>{name}</span>
      <Action label={t("tp.first", {name})} icon={ArrowUpToLine} disabled={!i} onClick={() => change(moveTag(order,tag,0))} />
      <Action label={t("tp.up", {name})} icon={ChevronUp} disabled={!i} onClick={() => change(moveTag(order,tag,i-1))} />
      <Action label={t("tp.down", {name})} icon={ChevronDown} disabled={i===order.length-1} onClick={() => change(moveTag(order,tag,i+1))} />
      <Action label={t("tp.hide", {name})} icon={EyeOff} onClick={() => change(order.filter(item => item !== tag))} />
    </li>;
  }
  return <div className="tp-panel">
    <div className="tp-bar">
      <span className={temporary ? "text-cs2-amber-on-surface" : "text-cs2-text-muted"} role="status">
        {t(temporary ? "tp.session" : "tp.saved")}
      </span>
      <button type="button" disabled={!history.length} onClick={() => {
        save(history[history.length-1]);
        setHistory(list => list.slice(0,-1));
      }}><Undo2 size={13}/>{t("tp.undo")}</button>
      <button type="button" onClick={() => change(recommendedTags)}><RotateCcw size={13}/>{t("tp.reset")}</button>
    </div>
    <div className="tp-columns">
      <section>
        <header><h3>{t("tp.priority")}<span>{order.length}</span></h3><p>{t("tp.sortHint")}</p></header>
        <ol className="tp-list custom-scrollbar" ref={list}>
          {order.map(row)}
          {!order.length && <li className="tp-empty">{t("tp.empty")}</li>}
        </ol>
      </section>
      <section>
        <header><h3>{t("tp.folded")}<span>{pool.length}</span></h3><p>{t("tp.addHint")}</p></header>
        <label className="tp-search">
          <Search size={14} aria-hidden />
          <input type="search" value={query} placeholder={t("tp.search")} aria-label={t("tp.search")}
            onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="tp-pool custom-scrollbar">
          {filtered.map(tag => {
            const name = labelTag(tag,locale);
            return <button key={tag} type="button" title={describeTag(tag,locale) || name} aria-label={t("tp.show", { name })}
              onClick={() => change([...order,tag])}>
              <Plus size={12} aria-hidden /><span className="truncate">{name}</span>
            </button>;
          })}
          {!filtered.length && <p className="tp-empty">{t(term && order.some(matches) ? "tp.already" : "tp.none")}</p>}
        </div>
      </section>
    </div>
  </div>;
}

export function ClipTagDialog({ current, onClose }) {
  const t = useT();
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(<dialog ref={ref} className="tp-dialog custom-scrollbar" aria-label={t("tp.title")}
    onCancel={onClose} onClick={event => { if (event.target === ref.current) onClose(); }}>
    <div className="p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold">{t("tp.title")}</h2>
        <Action icon={X} label={t("tp.close")} onClick={onClose} />
      </div>
      <p className="mt-1 text-xs text-cs2-text-muted">{t("tp.description")}</p>
      <ClipTagPreferences current={current} />
    </div>
  </dialog>, document.body);
}
