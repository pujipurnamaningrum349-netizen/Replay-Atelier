// Use the Windows move loop for both the caption and the sidebar brand.
// Waiting for a small movement keeps ordinary clicks and double clicks intact.
export function startWindowDrag(event) {
  const host = window.chrome?.webview;
  if (!host || event.button !== 0 || !event.isPrimary ||
      event.target.closest("button, a, input, select, textarea, [role=button], .atelier-resize-top")) return;
  const { currentTarget: area, pointerId, clientX, clientY } = event;
  event.preventDefault();
  area.setPointerCapture(pointerId);
  function stop() {
    area.removeEventListener("pointermove", move);
    area.removeEventListener("lostpointercapture", stop);
    if (area.hasPointerCapture(pointerId)) area.releasePointerCapture(pointerId);
  }
  function move(next) {
    if (next.pointerId !== pointerId) return;
    if (!(next.buttons & 1)) return stop();
    if (Math.hypot(next.clientX - clientX, next.clientY - clientY) < 3) return;
    stop();
    host.postMessage("atelier-window|drag");
  }
  area.addEventListener("pointermove", move);
  area.addEventListener("lostpointercapture", stop);
}

export function toggleWindowSize(event) {
  if (!event.target.closest("button, a, input, select, textarea, [role=button], .atelier-resize-top")) {
    window.chrome?.webview?.postMessage("atelier-window|maximize");
  }
}
