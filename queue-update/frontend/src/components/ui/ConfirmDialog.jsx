import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useLocaleStore } from "../../i18n/localeStore.js";
import Modal from "./Modal.jsx";

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = "default",
  onConfirm,
  onCancel,
}) {
  const en = useLocaleStore((s) => s.effectiveLocale === "en");

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") onCancel?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  const resolvedTitle = title || (en ? "Confirm action" : "确认操作");
  const resolvedConfirm = confirmLabel || (en ? "Confirm" : "确认");
  const resolvedCancel = cancelLabel || (en ? "Cancel" : "取消");

  return (
    <Modal
      open={open}
      onClose={() => onCancel?.()}
      fillHeight={false}
      maxWidth="max-w-md"
      zIndex={260}
      className="ra-select-popover border-cs2-border-subtle shadow-2xl"
      icon={
        <span className={`grid h-7 w-7 place-items-center rounded-full ${
          tone === "danger"
            ? "bg-cs2-rose-surface text-cs2-rose-on-surface"
            : "bg-cs2-accent-soft text-cs2-accent"
        }`}>
          <AlertTriangle className="h-4 w-4" aria-hidden />
        </span>
      }
      title={resolvedTitle}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onCancel?.()}
            className="inline-flex h-8 items-center rounded-lg border border-cs2-border bg-cs2-bg-input px-3.5 text-xs font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-text-muted hover:text-cs2-text-primary"
          >
            {resolvedCancel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => onConfirm?.()}
            className={`inline-flex h-8 items-center rounded-lg px-3.5 text-xs font-semibold transition-all hover:brightness-110 ${
              tone === "danger"
                ? "bg-red-600 text-white"
                : "bg-cs2-accent text-cs2-text-on-accent"
            }`}
          >
            {resolvedConfirm}
          </button>
        </div>
      }
    >
      <div className="px-5 py-4 text-[13px] leading-relaxed text-cs2-text-secondary">
        {message}
      </div>
    </Modal>
  );
}

export function useConfirmDialog() {
  const [request, setRequest] = useState(null);
  const resolverRef = useRef(null);

  const settle = useCallback((accepted) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    resolve?.(accepted);
  }, []);

  const confirm = useCallback((optionsOrMessage) => {
    const opts = typeof optionsOrMessage === "string"
      ? { message: optionsOrMessage }
      : (optionsOrMessage || {});
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setRequest(opts);
    });
  }, []);

  useEffect(() => () => {
    resolverRef.current?.(false);
    resolverRef.current = null;
  }, []);

  const ConfirmModal = (
    <ConfirmDialog
      open={Boolean(request)}
      title={request?.title}
      message={request?.message}
      confirmLabel={request?.confirmLabel}
      cancelLabel={request?.cancelLabel}
      tone={request?.tone}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );

  return { confirm, ConfirmModal };
}
