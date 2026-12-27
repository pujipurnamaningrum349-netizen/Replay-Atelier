import { beforeEach, describe, expect, it } from "vitest";
import { useMediaCollections } from "./mediaCollections.js";

beforeEach(() => {
  localStorage.clear();
  useMediaCollections.setState({
    collections: [{ id: "favorites", name: "默认收藏", clipIds: [] }],
  });
});

describe("useMediaCollections", () => {
  it("creates, renames, toggles and removes collections", () => {
    const store = useMediaCollections.getState();
    const id = store.createCollection("无敌狙杀");
    expect(id).toBeTruthy();

    store.toggleClipInCollection(id, 42);
    expect(useMediaCollections.getState().getCollectionIdsForClip(42)).toEqual([id]);

    store.renameCollection(id, "狙杀精选");
    expect(useMediaCollections.getState().collections.find((c) => c.id === id)?.name).toBe("狙杀精选");

    store.removeClipFromCollection(id, 42);
    expect(useMediaCollections.getState().getCollectionIdsForClip(42)).toEqual([]);

    store.deleteCollection(id);
    expect(useMediaCollections.getState().collections).toHaveLength(1);
  });

  it("syncs existing video_category folders into collections", () => {
    useMediaCollections.getState().syncFromVideoCategories([
      { id: 1, video_category: "无敌狙杀" },
      { id: 2, video_category: "无敌狙杀" },
      { id: 3, video_category: "" },
    ]);
    const col = useMediaCollections.getState().collections.find((c) => c.name === "无敌狙杀");
    expect(col?.clipIds).toEqual(["1", "2"]);
  });
});
