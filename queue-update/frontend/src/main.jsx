import "./index.css";
import { restoreLegacyElectronUiState } from "./utils/legacyElectronUiState";
import { installAppInteractionGuards } from "./utils/appInteractionGuards.js";

restoreLegacyElectronUiState();
installAppInteractionGuards();
try {
  if (localStorage.getItem("cs2-insight-theme") === "light") document.documentElement.className = "light";
} catch { /* Storage may be unavailable on first launch. */ }
void import("./renderApp.jsx").catch(() => {
  const boot = document.getElementById("boot-status");
  if (!boot) return;
  boot.querySelector("span").textContent = "界面加载失败，请重新加载。";
  boot.querySelector("progress").hidden = true;
  const retry = boot.querySelector("button");
  retry.hidden = false;
  retry.onclick = () => window.location.reload();
  window.chrome?.webview?.postMessage?.("atelier-start-error");
});
