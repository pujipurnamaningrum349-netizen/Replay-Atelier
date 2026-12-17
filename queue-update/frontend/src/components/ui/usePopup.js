import { useLayoutEffect, useState } from "react";
import { popupPosition } from "./workspacePosition";

export default function usePopup(open, ref, width, height, align = "start", selector = "") {
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const anchor = (selector && ref.current.closest(selector)) || ref.current;
    const update = (event) => {
      // Scrolling the list itself cannot move its anchor.
      if (event?.type === "scroll" && !event.target.contains?.(anchor)) return;
      const w = Math.max(width || 0, anchor.getBoundingClientRect().width);
      setPosition(popupPosition(anchor, w, height, align));
    };
    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => update()) : null;
    observer?.observe(anchor);
    window.addEventListener("workspace-resize", update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("workspace-resize", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, ref, width, height, align, selector]);
  return position;
}
