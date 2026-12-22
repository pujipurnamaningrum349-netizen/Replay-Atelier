import { reportSetting } from "./settingNotice";
import { create } from "zustand";
import { CLIP_TAG_NAMES } from "../utils/tagDescriptions.js";

const key = "atelier.analysis.tagOrder.v1";
const clutches = [5, 4, 3, 2].map(n => "🔥 1v" + n + " 史诗残局");
const pairs = [5, 4, 3].map(n => "🔥 2v" + n + " 兄弟齐心");
export const recommendedTags = [
  "五杀 (ACE)", "四杀", ...clutches, "三杀", "枪枪爆头", "爆发刷屏",
  ...pairs, "❤️ 极限锁血战神", "⏱️ 零秒拆包", "🥷 忍者偷包",
];
export const tagCatalog = [...new Set([
  ...recommendedTags, "双杀", "🔥 3v5 绝地反击", "🐂 1v1 斗牛", "💸 ECO翻盘",
  "🔫 一弹双穿", "⚔️ 首杀", "💥 颗秒", "沙鹰爆头", ...CLIP_TAG_NAMES,
  ...[5, 4, 3, 2].map(n => "💀 1v" + n + " 封神未遂"),
])];
const rank = new Map(tagCatalog.map((tag, i) => [tag, i]));

export function readTagOrder() {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved) && saved.every(tag => typeof tag === "string" && tag.trim())) {
      return [...new Set(saved)];
    }
  } catch { /* A fresh or unavailable store uses the recommended order. */ }
  return recommendedTags;
}

export const useTagPreferences = create(set => ({
  order: readTagOrder(),
  temporary: false,
  save: order => {
    let temporary = false;
    try { localStorage.setItem(key, JSON.stringify(order)); }
    catch { temporary = true; }
    set({ order, temporary });
    reportSetting(["片段标签", "Clip tags"], temporary ? "session" : "saved");
  },
}));

export function moveTag(order, tag, to) {
  const next = order.filter(name => name !== tag);
  next.splice(Math.max(0, to), 0, tag);
  return next;
}

// Keep the active filter accessible when its usual position is in the overflow.
export function splitTagEntries(entries, order, selected) {
  const matches = new Map(entries);
  const visibleTags = [];
  for (const tag of order) {
    if (matches.has(tag)) {
      visibleTags.push([tag, matches.get(tag)]);
      matches.delete(tag);
    }
  }
  if (matches.has(selected)) {
    visibleTags.push([selected, matches.get(selected)]);
    matches.delete(selected);
  }
  const hiddenTags = [...matches].sort(([a], [b]) =>
    (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity));
  return { visibleTags, hiddenTags };
}
