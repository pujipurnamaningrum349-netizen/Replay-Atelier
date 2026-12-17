import { describe, expect, it } from "vitest";
import { appendLibraryFilterParams, DEFAULT_ADVANCED_FILTERS, hasActiveLibraryFilters } from "./libraryFilters";
import { filterByPathAndTags } from "../../utils/demoLibraryDisplay";

describe("Demo library organization", () => {
  it("includes all selected streaks in the same query and preserves account scope", () => {
    const input = { ...DEFAULT_ADVANCED_FILTERS, folder: "2", ownerSteamId: "123", streaks: [4,5], noted: true };
    expect(appendLibraryFilterParams({}, input)).toEqual({ folder:"2", owner_steam_id:"123", streaks:"4,5", noted:true });
  });
  it("resets to the unfiltered library", () => {
    expect(hasActiveLibraryFilters(DEFAULT_ADVANCED_FILTERS)).toBe(false);
    expect(appendLibraryFilterParams({}, DEFAULT_ADVANCED_FILTERS)).toEqual({});
  });
  it.each([{ folder:"unsaved" }, { folder:"saved" }, { noted:true }, { streaks:[5] }])("marks %o as active", filter => {
    expect(hasActiveLibraryFilters({ ...DEFAULT_ADVANCED_FILTERS, ...filter })).toBe(true);
  });
  it("preserves a server-side note search when rendering results", () => {
    const items = [{ id:1, remark:"第九回合 Ace" }, { id:2, remark:null }];
    expect(filterByPathAndTags(items,"  回合 ACE ")).toEqual([items[0]]);
  });
});
