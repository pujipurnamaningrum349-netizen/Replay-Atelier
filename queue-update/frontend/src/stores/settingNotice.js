import { create } from "zustand";

// Only call after a write settles. A fresh object restarts the timer even for
// consecutive changes to the same setting. Never include field values here.
export const useSettingNotice = create(() => ({ notice: null }));

export function reportSetting(label, result = "saved") {
  useSettingNotice.setState({ notice: { label, result } });
}
