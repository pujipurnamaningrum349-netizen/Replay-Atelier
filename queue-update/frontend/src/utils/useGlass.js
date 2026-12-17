import { useCallback, useEffect, useRef } from "react";
import { attachGlass } from "../../../../atelier/glass.js";
import "../../../../atelier/glass.css";

export function useGlass(visible = true) {
  const nodeRef = useRef(null);
  const cleanupRef = useRef(null);

  useEffect(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (visible && nodeRef.current) {
      cleanupRef.current = attachGlass(nodeRef.current);
    }
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, [visible]);

  return useCallback((node) => {
    if (nodeRef.current === node) return;
    cleanupRef.current?.();
    cleanupRef.current = null;
    nodeRef.current = node;
    if (visible && node) {
      cleanupRef.current = attachGlass(node);
    }
  }, [visible]);
}
