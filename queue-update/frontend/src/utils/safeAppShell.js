import * as AppShellCtx from "../context/AppShellContext";

/** Safely reads AppShellContext even when isolated unit tests partially mock it. */
export function useSafeOptionalAppShell() {
  if (Object.hasOwn(AppShellCtx, "useOptionalAppShell")) {
    return AppShellCtx.useOptionalAppShell();
  }
  try {
    return Object.hasOwn(AppShellCtx, "useAppShell") ? AppShellCtx.useAppShell() : null;
  } catch {
    return null;
  }
}
