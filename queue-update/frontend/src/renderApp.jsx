import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import RenderBoundary from "./components/RenderBoundary";
import { useThemeStore } from "./stores/themeStore";

function ThemeApplier() {
  const theme = useThemeStore((state) => state.theme);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(theme);
    const nativeView = window.chrome?.webview;
    if (nativeView) {
      const colors = getComputedStyle(root);
      nativeView.postMessage([
        "atelier-theme", theme,
        colors.getPropertyValue("--cs2-bg-sidebar").trim(),
        colors.getPropertyValue("--cs2-text-primary").trim(),
      ].join("|"));
    }
  }, [theme]);
  return null;
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <ThemeApplier />
    <RenderBoundary><App /></RenderBoundary>
  </BrowserRouter>,
);
