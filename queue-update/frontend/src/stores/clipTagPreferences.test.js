import { it, expect, afterEach } from "vitest";
import { recommendedTags, splitTagEntries, useTagPreferences, moveTag, readTagOrder } from "./clipTagPreferences.js";
const entries = [["双杀",7],["四杀",1],["🔥 1v2 史诗残局",1],["新标签",2],["五杀 (ACE)",1]];
afterEach(() => { useTagPreferences.getState().save(recommendedTags); localStorage.removeItem("atelier.analysis.tagOrder.v1"); });
it("puts a late ace before common tags, independent of count and input order", () => {
  const {visibleTags,hiddenTags} = splitTagEntries(entries,recommendedTags);
  expect(visibleTags).toEqual([entries[4],entries[1],entries[2]]);
  expect(hiddenTags).toEqual([entries[0],entries[3]]);
});
it("retains a collapsed selection, unrecognized tags and their counts", () => {
  expect(splitTagEntries(entries,[], "新标签").visibleTags).toEqual([entries[3]]);
  expect(splitTagEntries(entries,[]).hiddenTags).toHaveLength(5);
});
it("persists a custom order and an intentionally empty one", () => {
  const custom = moveTag(["四杀","双杀"],"双杀",0);
  useTagPreferences.getState().save(custom);
  expect(readTagOrder()).toEqual(["双杀","四杀"]);
  expect(splitTagEntries(entries,readTagOrder()).visibleTags).toEqual(entries.slice(0,2));
  useTagPreferences.getState().save([]);
  expect(readTagOrder()).toEqual([]);
});
it("recovers from broken stored values", () => {
  localStorage.setItem("atelier.analysis.tagOrder.v1","[false]");
  expect(readTagOrder()).toEqual(recommendedTags);
});
