import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useT } from "../../i18n/useT";

/**
 * 共享模态框壳
 * @param {{
 *   open: boolean;
 *   onClose: () => void;
 *   title?: React.ReactNode;
 *   subtitle?: React.ReactNode;
 *   icon?: React.ReactNode;
 *   headerRight?: React.ReactNode;
 *   maxWidth?: string;
 *   maxHeight?: string;
 *   children: React.ReactNode;
 *   footer?: React.ReactNode;
 *   className?: string;
 *   contentClassName?: string;
 *   zIndex?: number;
 *   contained?: boolean;
 *   scope?: "viewport" | "workspace";
 *   fillHeight?: boolean;
 *   closable?: boolean;
 * }} props
 */
export default function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  headerRight,
  maxWidth = "max-w-2xl",
  maxHeight = "max-h-[85vh]",
  children,
  footer,
  className = "",
  contentClassName = "flex-1 overflow-y-auto",
  zIndex = 90,
  contained = false,
  scope = "workspace",
  fillHeight = true,
  closable = true,
}) {
  const t = useT();
  const [workspaceEl, setWorkspaceEl] = useState(() => (
    scope === "workspace" && typeof document !== "undefined"
      ? document.getElementById("app-workspace")
      : null
  ));

  useLayoutEffect(() => {
    if (!open || scope !== "workspace" || typeof document === "undefined") {
      setWorkspaceEl(null);
      return;
    }
    setWorkspaceEl(document.getElementById("app-workspace"));
  }, [open, contained, scope]);

  if (!open) return null;

  const isContained = contained || Boolean(workspaceEl);

  const modalNode = (
    <div
      style={{ zIndex }}
      className={`${isContained ? "absolute" : "fixed"} workspace-layer inset-0 flex items-center justify-center bg-cs2-bg-overlay px-4 py-6`}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (closable && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{ maxHeight: typeof maxHeight === "string" && maxHeight.match(/^max-h-\[(\d+vh)\]$/) ? "min(100%, " + maxHeight.slice(7, -1) + ")" : undefined }}
        className={`workspace-panel min-w-0 flex ${fillHeight ? "h-full" : ""} ${maxHeight} w-full ${maxWidth} flex-col overflow-hidden rounded-xl border border-cs2-border bg-cs2-bg-card shadow-lg ${className}`}
      >
        {/* Header */}
        {(title || icon || subtitle) && (
          <div className="workspace-head flex shrink-0 items-center justify-between gap-3 border-b border-cs2-border px-5 py-4">
            <div className="min-w-0 flex-1">
              {subtitle && (
                <div className="mb-1 truncate text-[11px] font-medium text-cs2-text-muted">
                  {subtitle}
                </div>
              )}
              <div className="flex items-center gap-2">
                {icon && <span className="shrink-0">{icon}</span>}
                {title && (
                  <h2 className="truncate text-[15px] font-bold text-cs2-text-primary">
                    {title}
                  </h2>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {headerRight}
              {closable ? (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={typeof title === "string" ? t("common.close") + " · " + title : t("common.close")}
                  className="rounded-full p-1.5 text-cs2-text-muted transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>
          </div>
        )}

        {/* Content */}
        <div className={"workspace-body " + contentClassName}>{children}</div>

        {/* Footer */}
        {footer && (
          <div className="workspace-footer shrink-0 overflow-x-auto border-t border-cs2-border px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  if (workspaceEl) return createPortal(modalNode, workspaceEl);
  if (typeof document !== "undefined") return createPortal(modalNode, document.body);
  return modalNode;
}
