import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import "./workspaceBounds.css";

export default function WorkspaceBounds() {
  useLayoutEffect(() => {
    const root = document.getElementById("app-workspace");
    if (!root) return;
    const style = document.documentElement.style;
    const update = () => {
      const rect = root.getBoundingClientRect();
      style.setProperty("--workspace-left", rect.left + "px");
      style.setProperty("--workspace-top", rect.top + "px");
      style.setProperty("--workspace-width", rect.width + "px");
      style.setProperty("--workspace-height", rect.height + "px");
      window.dispatchEvent(new Event("workspace-resize"));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      for (const key of ["left", "top", "width", "height"]) style.removeProperty("--workspace-" + key);
    };
  }, []);
  return null;
}

// Escape overflow, transforms and stacking contexts inside individual pages.
export function WorkspaceLayer({ className = "", ...props }) {
  const [root, setRoot] = useState(() => typeof document !== "undefined" && document.getElementById("app-workspace"));
  useLayoutEffect(() => {
    if (!root) setRoot(document.getElementById("app-workspace"));
  }, [root]);
  const node = <div {...props} className={(root ? "absolute " : "fixed ") + "inset-0 workspace-layer " + className} />;
  return root ? createPortal(node, root) : node;
}
