import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { startWindowDrag, toggleWindowSize } from "../desktop/windowDrag";
import { ArrowUpCircle, BarChart3, BookOpen, ListVideo, Scissors, FileText, Film, FolderOpen, Gem, GripVertical, Library, ListOrdered, Loader2, Moon, Package, PanelLeft, Pin, Settings, Sun } from "lucide-react";
import API from "../api/api";
import { useAppShell } from "../context/AppShellContext";
import { useT } from "../i18n/useT.js";
import { useReplayStore } from "../features/demo-analysis/replay/replayStore";
import { useThemeStore } from "../stores/themeStore";
import { routeDisplayLabel, useWorkspaceNavigationStore } from "../stores/workspaceNavigationStore";
import { FootprintsSidebarTrigger } from "./navigation/FootprintsPanel.jsx";
const STORAGE_KEY = "cs2-insight:sidebar-layout-v2";
const DEFAULT_WIDTH = 224;
const MIN_WIDTH = 184;
const MAX_WIDTH = 340;
const COLLAPSED_WIDTH = 56;
const SIDEBAR_Z_INDEX = 40;
const NAV_ITEMS = [{
  to: "/",
  end: true,
  labelKey: "nav.guide",
  icon: BookOpen
}, {
  to: "/library",
  labelKey: "nav.demoLibrary",
  icon: Library
}, {
  to: "/analysis",
  labelKey: "nav.analysis",
  icon: BarChart3
}, {
  to: "/cosmetics-workshop",
  labelKey: "nav.cosmeticsWorkshop",
  icon: Gem
}, {
  to: "/queue",
  labelKey: "nav.recordQueue",
  icon: Package,
  queue: true,
  guarded: true
}, {
  to: "/montage",
  labelKey: "nav.montage",
  icon: ListVideo,
  guarded: true
}, {
  to: "/generated-media",
  labelKey: "nav.generatedMedia",
  icon: FolderOpen,
  guarded: true
}, {
  to: "/lite-cut",
  label: "LiteCut",
  icon: Scissors,
  guarded: true
}];
const NAV_BY_PATH = new Map(NAV_ITEMS.map((item) => [item.to, item]));
const DEFAULT_ORDER = NAV_ITEMS.map((item) => item.to);
const EDIT_CONTROL = "grid h-7 w-7 shrink-0 place-items-center rounded-md text-cs2-text-muted hover:bg-cs2-bg-hover hover:text-cs2-text-primary focus-visible:outline-2 focus-visible:outline-cs2-accent";

function clampWidth(value) {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(Number(value) || DEFAULT_WIDTH)));
}

function knownPaths(paths) {
  return Array.isArray(paths) ? paths.filter((path) => NAV_BY_PATH.has(path)) : [];
}

function readStoredLayout() {
  let parsed = null;
  try {
    parsed = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) || "null");
  } catch {
    // Older or damaged stored preferences can fall back to the default menu.
  }
  return {
    collapsed: parsed?.collapsed === true,
    width: clampWidth(parsed?.width),
    order: [...new Set([...knownPaths(parsed?.order), ...DEFAULT_ORDER])],
    pinned: [...new Set(knownPaths(parsed?.pinned))],
  };
}

function moveMenuItem(layout, source, target, after) {
  if (source === target) return layout;
  const order = layout.order.filter((path) => path !== source);
  order.splice(order.indexOf(target) + (after ? 1 : 0), 0, source);
  const pinned = new Set(layout.pinned);
  if (pinned.has(target)) pinned.add(source);
  else pinned.delete(source);
  return { ...layout, order, pinned: [...pinned] };
}

function suspendReplayPlayback() {
  useReplayStore.getState().requestSuspendPlayback();
}
import { useWorkshopComponent } from "../hooks/useWorkshopComponent.js";
export default function SidebarNav({
  queueLength = 0,
  disabled = false
}) {
  const [layout, setLayout] = useState(readStoredLayout);
  const [resizing, setResizing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const dragStartRef = useRef(null);
  const dragItemRef = useRef(null);
  const sidebarRef = useRef(null);
  const dragWidthRef = useRef(null);
  const navRef = useRef(null);
  const pinFocusRef = useRef(null);
  const theme = useThemeStore(state => state.theme);
  const toggleTheme = useThemeStore(state => state.toggleTheme);
  const t = useT();
  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // Layout persistence is best-effort.
    }
  }, [layout]);
  useEffect(() => {
    if (!resizing) return undefined;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    let frame = 0;
    const onPointerMove = event => {
      const start = dragStartRef.current;
      if (!start) return;
      const nextWidth = clampWidth(start.width + event.clientX - start.clientX);
      dragWidthRef.current = nextWidth;
      if (sidebarRef.current) sidebarRef.current.style.width = `${nextWidth}px`;
      if (!frame) {
        frame = globalThis.requestAnimationFrame?.(() => {
          frame = 0;
          if (sidebarRef.current && dragWidthRef.current != null) {
            sidebarRef.current.style.width = `${dragWidthRef.current}px`;
          }
        }) ?? 0;
      }
    };
    const onPointerUp = () => {
      if (frame) globalThis.cancelAnimationFrame?.(frame);
      const finalWidth = dragWidthRef.current;
      dragStartRef.current = null;
      dragWidthRef.current = null;
      setResizing(false);
      if (finalWidth != null) {
        setLayout(current => current.width === finalWidth ? current : {
          ...current,
          width: finalWidth
        });
      }
    };
    globalThis.addEventListener("pointermove", onPointerMove);
    globalThis.addEventListener("pointerup", onPointerUp, {
      once: true
    });
    globalThis.addEventListener("pointercancel", onPointerUp, {
      once: true
    });
    return () => {
      if (frame) globalThis.cancelAnimationFrame?.(frame);
      globalThis.removeEventListener("pointermove", onPointerMove);
      globalThis.removeEventListener("pointerup", onPointerUp);
      globalThis.removeEventListener("pointercancel", onPointerUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [resizing]);
  useEffect(() => {
    if (!pinFocusRef.current) return;
    const path = pinFocusRef.current;
    pinFocusRef.current = null;
    const button = Array.from(navRef.current?.querySelectorAll("[data-nav-pin]") ?? [])
      .find((element) => element.dataset.navPin === path);
    button?.focus();
  }, [layout.pinned]);

  const collapsed = layout.collapsed;
  const visibleWidth = collapsed ? COLLAPSED_WIDTH : layout.width;
  const workshopInstalled = useWorkshopComponent();
  const visibleOrder = layout.order.filter(path => workshopInstalled || path !== "/cosmetics-workshop");
  const pinnedPaths = new Set(layout.pinned);
  const pinned = visibleOrder.filter((path) => pinnedPaths.has(path));
  const workflow = visibleOrder.filter((path) => !pinnedPaths.has(path));

  const finishDrag = () => {
    dragItemRef.current = null;
    setDragging(null);
    setDropTarget(null);
  };
  const toggleCollapsed = () => {
    setEditing(false);
    finishDrag();
    setLayout((current) => ({ ...current, collapsed: !current.collapsed }));
  };
  const toggleEditing = () => {
    finishDrag();
    if (collapsed) setLayout((current) => ({ ...current, collapsed: false }));
    setEditing((value) => !value);
  };
  const togglePinned = (path) => {
    pinFocusRef.current = path;
    setLayout((current) => ({
      ...current,
      pinned: current.pinned.includes(path)
        ? current.pinned.filter((entry) => entry !== path)
        : [...current.pinned, path],
    }));
  };
  const onDragStart = (event, path) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-atelier-menu-item", path);
    dragItemRef.current = path;
    setDragging(path);
  };
  const dropAfter = (event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return event.clientY > bounds.top + bounds.height / 2;
  };
  const onDragOver = (event, path) => {
    if (!dragItemRef.current) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragItemRef.current === path) {
      setDropTarget(null);
      return;
    }
    const after = dropAfter(event);
    setDropTarget((current) => current?.path === path && current.after === after ? current : { path, after });
  };
  const onDrop = (event, path) => {
    const source = dragItemRef.current;
    if (!source) return;
    event.preventDefault();
    const after = dropAfter(event);
    setLayout((current) => moveMenuItem(current, source, path, after));
    finishDrag();
  };
  const moveFromKeyboard = (event, path) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const after = event.key === "ArrowDown";
    const group = pinnedPaths.has(path) ? pinned : workflow;
    const neighbor = group[group.indexOf(path) + (after ? 1 : -1)];
    if (neighbor) setLayout((current) => moveMenuItem(current, path, neighbor, after));
  };

  const runWindowAction = action => {
    void action().catch(error => console.error("Sidebar action failed", error));
  };
  const resizeFromKeyboard = event => {
    let width = layout.width;
    if (event.key === "ArrowLeft") width -= 16;else if (event.key === "ArrowRight") width += 16;else if (event.key === "Home") width = MIN_WIDTH;else if (event.key === "End") width = MAX_WIDTH;else return;
    event.preventDefault();
    setLayout(current => ({
      ...current,
      width: clampWidth(width)
    }));
  };
  const renderItem = (path) => {
    const { end, labelKey, label, icon: Icon, queue, guarded } = NAV_BY_PATH.get(path);
    const name = labelKey ? t(labelKey) : label;
    const isPinned = pinnedPaths.has(path);
    const pinLabel = t(isPinned ? "nav.unpinItem" : "nav.pinItem", { name });
    return (
      <li
        key={path}
        data-sidebar-item={path}
        draggable={editing}
        onDragStart={editing ? (event) => onDragStart(event, path) : undefined}
        onDragEnd={editing ? finishDrag : undefined}
        data-insert={dropTarget?.path===path ? (dropTarget.after?"bottom":"top") : undefined}
        onDragOver={editing ? (event) => onDragOver(event, path) : undefined}
        onDrop={editing ? (event) => onDrop(event, path) : undefined}
        className={"relative flex min-w-0 items-center " + (editing ? "cursor-grab select-none py-0.5 active:cursor-grabbing " : "") + (dragging === path ? "opacity-60" : "")}
      >
        {editing ? (
          <button
            type="button"
            aria-label={t("nav.moveItem", { name })}
            title={t("nav.moveItem", { name })}
            className={EDIT_CONTROL + " cursor-grab active:cursor-grabbing"}
            onKeyDown={(event) => moveFromKeyboard(event, path)}
          >
            <GripVertical className="pointer-events-none h-4 w-4" aria-hidden />
          </button>
        ) : null}
        <NavLink
          to={path}
          end={end}
          aria-label={collapsed ? name : undefined}
          draggable={false}
          onDragStart={(event) => event.preventDefault()}
          aria-disabled={guarded && disabled ? true : undefined}
          className={({ isActive }) => [
            "app-sidebar__nav-item relative flex h-9 min-w-0 flex-1 items-center rounded-lg text-[12px] font-medium transition-[background-color,color,transform] duration-150 active:scale-[0.985]",
            collapsed ? "justify-center px-0" : editing ? "pointer-events-none gap-2 px-2" : "gap-2.5 px-2.5",
            isActive ? "app-sidebar__nav-item--active bg-cs2-accent-soft font-semibold text-cs2-accent" : "text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary",
            guarded && disabled ? "pointer-events-none opacity-40" : "",
          ].join(" ")}
        >
          <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
          {!collapsed ? <span className="min-w-0 flex-1 truncate">{name}</span> : null}
          {queue ? (
            <span className={[
              "flex shrink-0 items-center justify-center bg-cs2-accent font-sans font-bold tabular-nums text-cs2-text-on-accent",
              collapsed ? "absolute right-0 top-0 h-4 min-w-4 rounded-full px-1 text-[10px] leading-4" : "h-5 min-w-5 rounded-md px-1.5 text-[12px] leading-5",
            ].join(" ")}>{queueLength}</span>
          ) : null}
        </NavLink>
        {editing ? (
          <button
            type="button"
            data-nav-pin={path}
            aria-label={pinLabel}
            title={pinLabel}
            aria-pressed={isPinned}
            className={EDIT_CONTROL + (isPinned ? " bg-cs2-accent-soft text-cs2-accent" : "")}
            onClick={() => togglePinned(path)}
          >
            <Pin className={"h-3.5 w-3.5 " + (isPinned ? "fill-current" : "")} aria-hidden />
          </button>
        ) : null}
      </li>
    );
  };

  const {
    updateInfo,
    openUpdateModal,
    fetchUpdateInfo,
  } = useAppShell();
  const hasUpdate = Boolean(
    updateInfo?.status === "available" ||
    updateInfo?.status === "downloading" ||
    updateInfo?.status === "downloaded" ||
    updateInfo?.update_available
  );
  const isCheckingUpdate = updateInfo?.status === "checking";
  const compactLatest = String(updateInfo?.latest_version || "").replace("-atelier.", ".");
  const updateLabel = hasUpdate
    ? `${t("nav.updateAvailable")}${compactLatest ? ` v${compactLatest}` : ""}`
    : isCheckingUpdate
      ? t("settings.updateChecking")
      : t("nav.checkUpdate");
  const versionBadge = typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? `v${__APP_VERSION__}` : "";

  return <aside ref={sidebarRef} className="app-sidebar relative flex h-screen shrink-0 flex-col border-r border-cs2-border-subtle bg-cs2-bg-sidebar text-cs2-text-primary" style={{
    width: `${visibleWidth}px`,
    zIndex: SIDEBAR_Z_INDEX
  }} data-collapsed={collapsed ? "true" : "false"} data-resizing={resizing ? "true" : "false"} data-testid="app-sidebar">
      <div className="app-sidebar__header flex h-[50px] shrink-0 select-none items-center border-b border-cs2-border-subtle px-2" data-tauri-drag-region
        onPointerDown={startWindowDrag} onDoubleClick={toggleWindowSize}>
        {!collapsed ? <div className="flex min-w-0 flex-1 items-center gap-2 px-1" data-tauri-drag-region>
            <img src={`${import.meta.env.BASE_URL}${theme === "dark" ? "atelier-white.png" : "cs2-insight-logo.png"}?v=27`} alt="" width={28} height={28} className="h-7 w-7 shrink-0" data-tauri-drag-region />
            <span className="min-w-0 text-[13px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]" title={t("nav.brand")} data-tauri-drag-region>
              <span className="block text-[14px] font-bold tracking-[.08em]">育苗小学</span>
              <span className="mt-0.5 block text-[11px] font-medium text-cs2-text-secondary">{t("nav.brand")}</span>
            </span>
            {null}
          </div> : <div className="flex-1" data-tauri-drag-region />}
        <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? t("nav.expand") : t("nav.collapse")} title={collapsed ? t("nav.expand") : t("nav.collapse")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-cs2-text-muted transition-colors hover:border-cs2-border hover:bg-cs2-bg-hover hover:text-cs2-text-primary">
          <PanelLeft className="h-[18px] w-[18px]" />
        </button>
      </div>

      <div className="app-sidebar__scroll flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain">
        <nav
          ref={navRef}
          className="flex flex-1 flex-col gap-1 p-2"
          aria-label={t("nav.mainNav")}
          onPointerDownCapture={suspendReplayPlayback}
        >
          <div className={"flex h-8 shrink-0 items-center " + (collapsed ? "justify-center" : "justify-between gap-2 px-2")}>
            {!collapsed ? (
              <span className="text-[9px] font-bold uppercase tracking-[0.18em] text-cs2-text-muted">{t("nav.sectionWorkflow")}</span>
            ) : null}
            <button
              type="button"
              aria-pressed={editing}
              aria-label={t(editing ? "nav.finishEditing" : "nav.editMenu")}
              title={t(editing ? "nav.finishEditing" : "nav.editMenu")}
              onClick={toggleEditing}
              className={"inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[10px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-cs2-accent " + (editing
                ? "bg-cs2-accent-soft text-cs2-accent"
                : "text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary")}
            >
              <ListOrdered className="h-3.5 w-3.5" aria-hidden />
              {!collapsed ? t(editing ? "nav.finishEditing" : "nav.editMenu") : null}
            </button>
          </div>
          {pinned.length ? (
            <div className="mb-1 border-b border-cs2-border-subtle pb-1.5">
              {!collapsed ? <p className="px-2 pb-1 text-[10px] font-semibold text-cs2-accent">{t("nav.pinned")}</p> : null}
              <ul aria-label={t("nav.pinned")} className={editing ? "flex flex-col" : "flex flex-col gap-1"}>{pinned.map(renderItem)}</ul>
            </div>
          ) : null}
          <ul aria-label={t("nav.sectionWorkflow")} className={editing ? "flex flex-col" : "flex flex-col gap-1"}>{workflow.map(renderItem)}</ul>
        </nav>

        <div className="shrink-0 space-y-1 border-t border-cs2-border-subtle p-2">
          <FootprintsSidebarTrigger collapsed={collapsed} />
          <a
            href="/atelier/"
            draggable={false}
            aria-label="回放工坊"
            onClick={() => {
              try {
                const route = useWorkspaceNavigationStore.getState().currentRoute;
                const url = route?.pathname ? `${route.pathname}${route.search || ""}` : `${window.location.pathname || "/library"}${window.location.search || ""}`;
                const pathOnly = route?.pathname || window.location.pathname || "/library";
                globalThis.sessionStorage?.setItem(
                  "cs2-insight:atelier-return-v1",
                  JSON.stringify({ url, label: routeDisplayLabel(pathOnly, false) }),
                );
              } catch {
                // Best-effort navigation return context.
              }
            }}
            className={"flex h-9 items-center rounded-lg text-[12px] font-semibold text-cs2-accent transition-[background-color,color,transform] duration-150 hover:bg-cs2-accent-soft active:scale-[0.985] " + (collapsed ? "justify-center" : "gap-2.5 px-2.5")}
          >
            <Film className="h-4 w-4 shrink-0" />
            {!collapsed ? <span>回放工坊</span> : null}
          </a>
          <NavLink to="/settings" draggable={false} aria-label={collapsed ? t("nav.settings") : undefined} className={({
          isActive
        }) => ["flex h-9 items-center rounded-lg text-[12px] font-medium transition-[background-color,color,transform] duration-150 active:scale-[0.985]", collapsed ? "justify-center" : "gap-2.5 px-2.5", isActive ? "bg-cs2-bg-active font-semibold text-cs2-text-primary" : "text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary"].join(" ")}>
            <Settings className="h-4 w-4 shrink-0" />
            {!collapsed ? <span>{t("nav.settings")}</span> : null}
          </NavLink>
          <button type="button" onClick={toggleTheme} aria-label={theme === "dark" ? t("nav.themeLight") : t("nav.themeDark")} title={collapsed ? theme === "dark" ? t("nav.themeLight") : t("nav.themeDark") : undefined} className={`flex h-9 w-full items-center rounded-lg text-[12px] font-medium text-cs2-text-secondary transition-[background-color,color,transform] duration-150 hover:bg-cs2-bg-hover hover:text-cs2-text-primary active:scale-[0.985] ${collapsed ? "justify-center" : "gap-2.5 px-2.5"}`}>
            {theme === "dark" ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
            {!collapsed ? <span>{theme === "dark" ? t("nav.themeLight") : t("nav.themeDark")}</span> : null}
          </button>
          <button type="button" aria-label={t("nav.openLogs")} title={collapsed ? t("nav.openLogs") : undefined} onClick={() => runWindowAction(() => API.post("config/open-logs"))} className={`flex h-9 w-full items-center rounded-lg text-[12px] font-medium text-cs2-text-secondary transition-[background-color,color,transform] duration-150 hover:bg-cs2-bg-hover hover:text-cs2-text-primary active:scale-[0.985] ${collapsed ? "justify-center" : "gap-2.5 px-2.5"}`}>
            <FileText className="h-4 w-4 shrink-0" />
            {!collapsed ? <span>{t("nav.openLogs")}</span> : null}
          </button>
          <button
            type="button"
            data-testid="sidebar-update-btn"
            aria-label={updateLabel}
            title={collapsed ? `${updateLabel}${versionBadge ? ` (${versionBadge})` : ""}` : updateLabel}
            onClick={() => {
              if (hasUpdate && ["available", "downloading", "downloaded"].includes(updateInfo?.status) && openUpdateModal) openUpdateModal();
              else void fetchUpdateInfo?.({ manual: true });
            }}
            className={`relative flex h-9 w-full items-center rounded-lg text-[12px] transition-[background-color,color,transform] duration-150 active:scale-[0.985] ${
              collapsed ? "justify-center" : "justify-between gap-2 px-2.5"
            } ${
              hasUpdate
                ? "bg-cs2-orange/15 font-semibold text-cs2-orange hover:bg-cs2-orange/25"
                : "font-medium text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              {isCheckingUpdate ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cs2-orange" aria-hidden />
              ) : (
                <ArrowUpCircle className={`h-4 w-4 shrink-0 ${hasUpdate ? "text-cs2-orange" : ""}`} aria-hidden />
              )}
              {!collapsed ? <span className="truncate">{updateLabel}</span> : null}
            </span>
            {!collapsed && !hasUpdate && versionBadge ? (
              <span className="shrink-0 font-mono text-[10px] text-cs2-text-muted">
                {versionBadge.replace("-atelier.", ".")}
              </span>
            ) : null}
            {hasUpdate ? (
              <span
                className={collapsed ? "absolute right-2 top-2 h-2 w-2 rounded-full bg-cs2-orange" : "h-2 w-2 shrink-0 rounded-full bg-cs2-orange animate-pulse"}
                aria-hidden
              />
            ) : null}
          </button>
        </div>

      </div>

      {!collapsed ? <div role="separator" aria-orientation="vertical" aria-label={t("nav.resize")} aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={layout.width} tabIndex={0} title={t("nav.resizeHint")} className="app-sidebar__resize-handle absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize outline-none" onPointerDown={event => {
      dragStartRef.current = {
        clientX: event.clientX,
        width: layout.width
      };
      dragWidthRef.current = layout.width;
      setResizing(true);
    }} onDoubleClick={() => setLayout(current => ({
      ...current,
      width: DEFAULT_WIDTH
    }))} onKeyDown={resizeFromKeyboard} /> : null}
    </aside>;
}
