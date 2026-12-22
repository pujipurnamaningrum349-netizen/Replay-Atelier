import { reportSetting } from "./settingNotice";
import { create } from "zustand";

const storageKey = "atelier.queue.hideMissingInput";

function readPreference() {
  try { return localStorage.getItem(storageKey) === "1"; }
  catch { return false; }
}

export const useQueueNotices = create((set) => ({
  hidden: readPreference(),
  dismissed: new Set(),
  dismiss: (key) => set(({ dismissed }) => ({ dismissed: new Set(dismissed).add(key) })),
  setHidden: (hidden) => {
    let result = "saved";
    try { localStorage.setItem(storageKey, hidden ? "1" : "0"); }
    catch { result = "session"; }
    set({ hidden, dismissed: new Set() });
    reportSetting(["按键数据提示", "Input data notice"], result);
  },
}));

export function noticeKey(item) {
  return item?.demoPath || item?.demoFilename || item?.id;
}

export function useMissingInputNotice(item) {
  return useQueueNotices((state) => item?.demoHasPlayerKeyboardInput === false
    && !state.hidden && !state.dismissed.has(noticeKey(item)));
}
