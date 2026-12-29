import usePopup from "./usePopup";
import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

function flattenOptions(children, explicitOptions) {
  if (Array.isArray(explicitOptions)) {
    return explicitOptions.map((opt) => ({
      type: "option",
      value: String(opt.value ?? ""),
      label: opt.label ?? String(opt.value ?? ""),
      disabled: Boolean(opt.disabled),
    }));
  }
  const items = [];
  const walk = (nodes) => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement(child)) return;
      if (child.type === "option") {
        const text = Children.toArray(child.props.children).map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : "")).join("");
        items.push({
          type: "option",
          value: String(child.props.value ?? text),
          label: text,
          disabled: Boolean(child.props.disabled),
        });
      } else if (child.type === "optgroup") {
        items.push({ type: "group", label: String(child.props.label ?? "") });
        walk(child.props.children);
      } else if (child.props?.children) {
        walk(child.props.children);
      }
    });
  };
  walk(children);
  return items;
}

export default function SelectMenu({
  value,
  onChange,
  options,
  children,
  ariaLabel,
  id,
  testId,
  disabled = false,
  className = "",
  triggerClassName = "",
  popoverMinWidth,
  title,
  renderOptionPrefix,
  renderTriggerPrefix,
  renderOptionPreview,
  previewWidth = 236,
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [previewPos, setPreviewPos] = useState(null);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const listId = useId();

  const items = useMemo(() => flattenOptions(children, options), [children, options]);
  const selectable = useMemo(
    () => items.map((item, index) => ({ ...item, index })).filter((item) => item.type === "option" && !item.disabled),
    [items],
  );
  const currentValue = String(value ?? "");
  const selectedItem = items.find((item) => item.type === "option" && item.value === currentValue)
    || items.find((item) => item.type === "option");
  const activeItem = activeIndex >= 0 ? selectable[activeIndex] ?? null : null;
  const optionPreview = open && activeItem && renderOptionPreview
    ? renderOptionPreview(activeItem, { selected: activeItem.value === currentValue })
    : null;

  const coords = usePopup(open, triggerRef, Number(popoverMinWidth) || 0,
    Math.min(380, items.length * 36 + 16), "start", ".lib-folder-select, .lib-account-filter");

  useLayoutEffect(() => {
    if (!open) return;
    const idx = selectable.findIndex((o) => o.value === currentValue);
    setActiveIndex(idx >= 0 ? idx : 0);
  }, [open, items.length]);

  useLayoutEffect(() => {
    if (!open || !coords || !optionPreview || !menuRef.current) {
      setPreviewPos(null);
      return;
    }
    const updatePreviewPos = () => {
      const menuEl = menuRef.current;
      if (!menuEl) return;
      const rect = menuEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 10;
      const width = Math.min(previewWidth, vw - 24);
      const estHeight = 166;
      const fitsRight = rect.right + gap + width <= vw - 12;
      const left = fitsRight
        ? rect.right + gap
        : Math.max(12, rect.left - gap - width);
      const alignBottom = coords.bottom != null;
      const preferredTop = alignBottom ? rect.bottom - estHeight : rect.top;
      const top = Math.min(Math.max(12, preferredTop), Math.max(12, vh - estHeight - 12));
      setPreviewPos({ left, top, width });
    };
    updatePreviewPos();
    window.addEventListener("resize", updatePreviewPos);
    return () => window.removeEventListener("resize", updatePreviewPos);
  }, [open, coords, Boolean(optionPreview), activeItem?.value, previewWidth]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event) => {
      if (wrapRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const commit = (nextValue, viaKeyboard = false) => {
    setOpen(false);
    if (nextValue === currentValue) {
      if (viaKeyboard) triggerRef.current?.focus();
      return;
    }
    onChange?.({ target: { value: nextValue }, currentTarget: { value: nextValue } });
    if (viaKeyboard) triggerRef.current?.focus();
  };

  const handleKeyDown = (event) => {
    if (disabled) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (!selectable.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % selectable.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? selectable.length - 1 : prev - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(selectable.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const target = selectable[activeIndex];
      if (target) commit(target.value, true);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={wrapRef} className={`ra-select-wrap relative min-w-0 ${className}`}>
      <select
        id={id}
        data-testid={testId}
        aria-label={ariaLabel}
        value={currentValue}
        disabled={disabled}
        tabIndex={-1}
        onChange={(event) => onChange?.(event)}
        style={{ opacity: 0 }}
        className="ra-select-native pointer-events-none absolute inset-0 h-full w-full !opacity-0"
      >
        {children
          ?? (options || []).map((opt) => (
            <option key={String(opt.value)} value={String(opt.value)} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
      </select>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        title={title ?? selectedItem?.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`ra-select-trigger inline-flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 text-[12px] font-medium text-cs2-text-primary outline-none transition-[border-color,background-color,box-shadow] duration-150 hover:border-cs2-text-muted/60 disabled:cursor-not-allowed disabled:opacity-45 ${open ? "border-cs2-text-muted/70 bg-cs2-bg-hover/70" : ""} ${triggerClassName}`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {renderTriggerPrefix && selectedItem ? renderTriggerPrefix(selectedItem) : null}
          <span className="min-w-0 truncate text-left">{selectedItem?.label ?? ""}</span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-cs2-text-muted transition-transform duration-150 ${open ? "rotate-180 text-cs2-text-primary" : ""}`} aria-hidden />
      </button>
      {open && coords && typeof document !== "undefined"
        ? createPortal(
          <>
            <div
              ref={menuRef}
              id={listId}
              role="listbox"
              aria-label={ariaLabel}
              data-placement={coords.bottom != null ? "top" : "bottom"}
              style={coords}
              className="ra-select-popover custom-scrollbar fixed z-[9999] overflow-y-auto rounded-xl border border-cs2-border-subtle p-1"
            >
              {items.map((item, idx) => {
                if (item.type === "group") {
                  return (
                    <div key={`g-${idx}-${item.label}`} className="px-2.5 pb-1 pt-2 text-[10px] font-semibold tracking-wide text-cs2-text-muted">
                      {item.label}
                    </div>
                  );
                }
                const selected = item.value === currentValue;
                const sIdx = selectable.findIndex((o) => o.index === idx);
                const highlighted = sIdx >= 0 && sIdx === activeIndex;
                return (
                  <button
                    key={`${item.value}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    disabled={item.disabled}
                    onMouseEnter={() => { if (sIdx >= 0) setActiveIndex(sIdx); }}
                    onClick={() => !item.disabled && commit(item.value)}
                    className={`ra-select-option flex w-full items-center justify-between gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-[12px] transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-40 ${
                      selected
                        ? "bg-cs2-accent-soft font-semibold text-cs2-accent"
                        : highlighted
                          ? "bg-cs2-bg-hover text-cs2-text-primary"
                          : "text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      {renderOptionPrefix ? renderOptionPrefix(item) : null}
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    </span>
                    <Check className={`h-3.5 w-3.5 shrink-0 transition-opacity ${selected ? "opacity-100 text-cs2-accent" : "opacity-0"}`} aria-hidden />
                  </button>
                );
              })}
            </div>
            {optionPreview && previewPos ? (
              <div
                aria-hidden="true"
                style={{
                  left: `${previewPos.left}px`,
                  top: `${previewPos.top}px`,
                  width: `${previewPos.width}px`,
                }}
                className="pointer-events-none fixed z-[10000] rounded-xl border border-cs2-border-subtle bg-cs2-bg-card p-2 shadow-lg"
              >
                {optionPreview}
              </div>
            ) : null}
          </>,
          triggerRef.current?.closest("dialog[open]") || document.body,
        )
        : null}
    </div>
  );
}
