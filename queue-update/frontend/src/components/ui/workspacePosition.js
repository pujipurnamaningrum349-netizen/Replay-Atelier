// All coordinates for floating menus are viewport pixels, including portaled menus.
export function workspaceRect() {
  const box = document.getElementById("app-workspace")?.getBoundingClientRect();
  if (!box?.width || !box?.height) return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  return { left: Math.max(0, box.left), top: Math.max(0, box.top),
    right: Math.min(window.innerWidth, box.right), bottom: Math.min(window.innerHeight, box.bottom) };
}

export function popupPosition(anchor, requestedWidth, height, align = "start", gap = 6) {
  const rect = anchor.getBoundingClientRect();
  const box = workspaceRect();
  const width = Math.min(requestedWidth, Math.max(1, box.right - box.left - 16));
  const x = align === "end" ? rect.right - width : rect.left;
  const left = Math.max(box.left + 8, Math.min(x, box.right - width - 8));
  const below = box.bottom - 8 - rect.bottom - gap;
  const above = rect.top - gap - box.top - 8;
  const flip = below < height && above > below;
  const maxHeight = Math.max(1, Math.min(height, flip ? above : below));
  return {
    left, width, maxHeight,
    ...(flip
      ? { bottom: Math.max(8, window.innerHeight - rect.top + gap) }
      : { top: Math.max(box.top + 8, rect.bottom + gap) }),
  };
}

export function pointMenu(x, y, w, h) {
  const box = workspaceRect();
  const width = Math.min(w, box.right - box.left - 16);
  const maxHeight = Math.min(h, box.bottom - box.top - 16);
  return { left: Math.max(box.left + 8, Math.min(x, box.right - width - 8)),
    top: Math.max(box.top + 8, Math.min(y, box.bottom - maxHeight - 8)), width, maxHeight };
}
