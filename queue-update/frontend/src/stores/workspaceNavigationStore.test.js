import { beforeEach, describe, expect, test } from "vitest";
import { buildFootprintKey, useWorkspaceNavigationStore } from "./workspaceNavigationStore.js";

describe("workspaceNavigationStore", () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspaceNavigationStore.setState({
      currentRoute: null,
      previousRoute: null,
      routeTrail: [],
      lastAnalysisContext: null,
      footprints: [],
    });
  });

  test("tracks previousRoute across distinct page transitions", () => {
    const store = useWorkspaceNavigationStore.getState();
    store.recordRouteVisit("/analysis");
    store.recordRouteVisit("/queue");
    expect(useWorkspaceNavigationStore.getState().previousRoute).toEqual({ pathname: "/analysis", search: "" });
    store.recordRouteVisit("/generated-media");
    expect(useWorkspaceNavigationStore.getState().previousRoute).toEqual({ pathname: "/queue", search: "" });
  });

  test("records footprints, toggles bookmarks, and preserves notes when re-opened", () => {
    const store = useWorkspaceNavigationStore.getState();
    const entry = {
      demoId: 25,
      demoFilename: "match_dust2.dem",
      mapName: "de_dust2",
      targetPlayer: "dreamk1ller",
      view: { tab: "rounds", round: 18 },
    };
    const key = buildFootprintKey(entry);
    store.recordFootprint(entry);
    expect(useWorkspaceNavigationStore.getState().footprints).toHaveLength(1);

    store.setFootprintNote(key, "第18回合 AWP 3杀", entry);
    expect(useWorkspaceNavigationStore.getState().footprints[0]).toMatchObject({
      key,
      pinned: true,
      note: "第18回合 AWP 3杀",
    });

    store.recordFootprint({ ...entry, view: { tab: "replay", round: 19 } });
    expect(useWorkspaceNavigationStore.getState().footprints[0]).toMatchObject({
      pinned: true,
      note: "第18回合 AWP 3杀",
      view: { tab: "replay", round: 19 },
    });

    store.clearUnpinnedFootprints();
    expect(useWorkspaceNavigationStore.getState().footprints).toHaveLength(1);
    store.toggleFootprintPin(key);
    store.clearUnpinnedFootprints();
    expect(useWorkspaceNavigationStore.getState().footprints).toHaveLength(0);
  });
});

describe("workspace return history", () => {
  beforeEach(() => {
    sessionStorage.clear();
    useWorkspaceNavigationStore.setState({ currentRoute: null, previousRoute: null, routeTrail: [] });
  });
  const visit = (pathname, index, type = "PUSH", search = "") =>
    useWorkspaceNavigationStore.getState().recordRouteVisit(pathname, search, { type, index, key: String(index) });
  const previous = () => useWorkspaceNavigationStore.getState().previousRoute;

  test("back consumes the stack and forward restores the prior page", () => {
    visit("/library", 0);
    visit("/analysis", 1);
    visit("/queue", 2);
    visit("/settings", 3);
    visit("/queue", 2, "POP");
    expect(previous().pathname).toBe("/analysis");
    visit("/analysis", 1, "POP");
    expect(previous().pathname).toBe("/library");
    visit("/library", 0, "POP");
    expect(previous()).toBeNull();
    visit("/analysis", 1, "POP");
    expect(previous().pathname).toBe("/library");
  });
  test("redirects do not create a ghost page and query changes preserve one back step", () => {
    visit("/", 0);
    visit("/library", 0, "REPLACE");
    expect(previous()).toBeNull();
    visit("/settings", 1);
    visit("/settings", 1, "REPLACE", "?tab=recording#preset");
    visit("/queue", 2);
    expect(previous().search).toBe("?tab=recording#preset");
    visit("/settings", 1, "POP", "?tab=recording#preset");
    expect(previous().pathname).toBe("/library");
  });
  test("restores the trail on reload only for the same history entry", () => {
    visit("/library", 0);
    visit("/settings", 1);
    useWorkspaceNavigationStore.setState({currentRoute:null,routeTrail:[],previousRoute:null});
    visit("/settings", 1, "POP");
    expect(previous().pathname).toBe("/library");
    useWorkspaceNavigationStore.setState({currentRoute:null,routeTrail:[],previousRoute:null});
    visit("/settings", 0, "POP");
    expect(previous()).toBeNull();
  });
});
