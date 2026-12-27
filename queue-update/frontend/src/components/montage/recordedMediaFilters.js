/**
 * 「已生成的素材 → 录制素材」的标签提取、智能匹配与筛选工具函数。
 */

const SNIPER_RE = /awp|ssg\s*0?8|scar[- ]?20|g3sg1|狙|百步穿杨|手撕大狙|盲狙|瞬狙|大狙/i;
const CLUTCH_RE = /残局|1v[1-5]|斗牛/i;
const HEADSHOT_RE = /爆头|颗秒/i;
const SMOKE_WALL_RE = /混烟|穿墙|穿点/i;

function itemTags(item) {
  return Array.isArray(item?.context_tags)
    ? item.context_tags.filter((tag) => typeof tag === "string" && tag.trim())
    : [];
}

function itemSearchHaystack(item) {
  const filename = item?.video_info?.filename || item?.output_path?.split(/[\\/]/).pop() || "";
  const weapons = Array.isArray(item?.weapon_used) ? item.weapon_used : [item?.weapon_used];
  const markerWeapons = Array.isArray(item?.kill_markers)
    ? item.kill_markers.flatMap((m) => [m?.weapon, m?.victim])
    : [];
  return [
    filename,
    item?.player_name,
    item?.map_name,
    item?.video_category,
    item?.demo_filename,
    ...weapons,
    ...markerWeapons,
    ...itemTags(item),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
}

export function isSniperClip(item) {
  const weapons = Array.isArray(item?.weapon_used) ? item.weapon_used : [item?.weapon_used];
  const markerWeapons = Array.isArray(item?.kill_markers) ? item.kill_markers.map((m) => m?.weapon) : [];
  const filename = item?.video_info?.filename || item?.output_path?.split(/[\\/]/).pop() || "";
  return SNIPER_RE.test([filename, ...weapons, ...markerWeapons, ...itemTags(item)].filter(Boolean).join(" "));
}

export const QUICK_TAG_FILTERS = [
  { id: "all", label: ["全部", "All"], match: () => true },
  { id: "sniper", label: ["狙杀", "Sniper"], match: isSniperClip },
  { id: "ace", label: ["五杀", "ACE"], match: (item) => Number(item?.kill_count) === 5 },
  { id: "4k", label: ["四杀", "4K"], match: (item) => Number(item?.kill_count) === 4 },
  { id: "3k", label: ["三杀", "3K"], match: (item) => Number(item?.kill_count) === 3 },
  { id: "clutch", label: ["残局", "Clutch"], match: (item) => CLUTCH_RE.test(itemTags(item).join(" ")) },
  { id: "headshot", label: ["爆头/颗秒", "HS / 1-tap"], match: (item) => HEADSHOT_RE.test(itemTags(item).join(" ")) },
  { id: "smoke_wall", label: ["混烟/穿墙", "Smoke/Wall"], match: (item) => SMOKE_WALL_RE.test(itemTags(item).join(" ")) },
];

export function collectRecordedMaps(items) {
  const counts = new Map();
  for (const item of items || []) {
    const map = String(item?.map_name || "").trim();
    if (!map) continue;
    counts.set(map, (counts.get(map) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function collectRecordedCategories(items) {
  const counts = new Map();
  for (const item of items || []) {
    const cat = String(item?.video_category || "").trim();
    if (!cat) continue;
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function collectTopTags(items, limit = 8) {
  const counts = new Map();
  for (const item of items || []) {
    for (const tag of itemTags(item)) {
      // 跳过已由上方固定胶囊覆盖的杀数和重复标签（如“颗秒”与“爆头/颗秒”）
      if (/^(单杀|双杀|三杀|四杀|五杀)/.test(tag)) continue;
      if (tag.includes("颗秒")) continue;
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit);
}

export function filterRecordedItems(items, { query = "", map = "", category = "", quickTag = "all", rawTag = "" } = {}) {
  const needle = String(query || "").trim().toLocaleLowerCase();
  const quick = QUICK_TAG_FILTERS.find((entry) => entry.id === quickTag) || QUICK_TAG_FILTERS[0];
  return (items || []).filter((item) => {
    if (map && String(item?.map_name || "").trim() !== map) return false;
    if (category === "__uncategorized__") {
      if (String(item?.video_category || "").trim()) return false;
    } else if (category && String(item?.video_category || "").trim() !== category) {
      return false;
    }
    if (!quick.match(item)) return false;
    if (rawTag && !itemTags(item).includes(rawTag)) return false;
    if (needle && !itemSearchHaystack(item).includes(needle)) return false;
    return true;
  });
}

export function splitFilenameStem(filename) {
  const raw = String(filename || "").trim();
  const dot = raw.lastIndexOf(".");
  return dot > 0 ? raw.slice(0, dot) : raw;
}
