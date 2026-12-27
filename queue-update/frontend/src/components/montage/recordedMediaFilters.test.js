import { describe, expect, it } from "vitest";
import {
  collectRecordedCategories,
  collectRecordedMaps,
  collectTopTags,
  filterRecordedItems,
  isSniperClip,
} from "./recordedMediaFilters.js";

const SAMPLES = [
  {
    id: 1,
    map_name: "de_dust2",
    player_name: "dreamk1ller",
    kill_count: 5,
    context_tags: ["五杀 (ACE)", "🔭 百步穿杨", "🔥 1v2 史诗残局"],
    video_category: "收藏夹",
    video_info: { filename: "20261225-1.mp4" },
  },
  {
    id: 2,
    map_name: "de_mirage",
    player_name: "SUNRISE",
    kill_count: 4,
    context_tags: ["四杀", "💥 颗秒", "🌫️ 混烟"],
    video_category: "",
    video_info: { filename: "Mirage四杀.mp4" },
  },
  {
    id: 3,
    map_name: "de_dust2",
    player_name: "dreamk1ller",
    kill_count: 1,
    context_tags: ["🔪 手撕大狙"],
    video_category: "",
    video_info: { filename: "20261225-3.mp4" },
  },
];

describe("recordedMediaFilters", () => {
  it("detects sniper clips from tags, weapon or filename", () => {
    expect(isSniperClip(SAMPLES[0])).toBe(true);
    expect(isSniperClip(SAMPLES[1])).toBe(false);
    expect(isSniperClip(SAMPLES[2])).toBe(true);
    expect(isSniperClip({ video_info: { filename: "AWP三杀.mp4" } })).toBe(true);
  });

  it("collects map, category and tag counts", () => {
    expect(collectRecordedMaps(SAMPLES)).toEqual([
      ["de_dust2", 2],
      ["de_mirage", 1],
    ]);
    expect(collectRecordedCategories(SAMPLES)).toEqual([["收藏夹", 1]]);
    expect(collectTopTags(SAMPLES).map(([tag]) => tag)).toContain("🔭 百步穿杨");
  });

  it("filters by map, quick tag, raw tag, category and search query", () => {
    expect(filterRecordedItems(SAMPLES, { quickTag: "sniper" }).map((i) => i.id)).toEqual([1, 3]);
    expect(filterRecordedItems(SAMPLES, { map: "de_mirage" }).map((i) => i.id)).toEqual([2]);
    expect(filterRecordedItems(SAMPLES, { category: "收藏夹" }).map((i) => i.id)).toEqual([1]);
    expect(filterRecordedItems(SAMPLES, { category: "__uncategorized__" }).map((i) => i.id)).toEqual([2, 3]);
    expect(filterRecordedItems(SAMPLES, { quickTag: "clutch" }).map((i) => i.id)).toEqual([1]);
    expect(filterRecordedItems(SAMPLES, { rawTag: "🌫️ 混烟" }).map((i) => i.id)).toEqual([2]);
    expect(filterRecordedItems(SAMPLES, { query: "mirage四杀" }).map((i) => i.id)).toEqual([2]);
  });
});
