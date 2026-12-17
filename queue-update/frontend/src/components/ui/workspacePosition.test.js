// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { pointMenu, popupPosition } from "./workspacePosition";

function setup() {
  const root = document.createElement("main");
  root.id = "app-workspace";
  root.getBoundingClientRect = () => ({ left: 224, top: 32, right: 800, bottom: 560, width: 576, height: 528 });
  document.body.append(root);
}
afterEach(() => document.getElementById("app-workspace")?.remove());

it("keeps a wide right-aligned list clear of the sidebar", () => {
  setup();
  const anchor = { getBoundingClientRect: () => ({ left: 230, right: 410, top: 60, bottom: 92 }) };
  expect(popupPosition(anchor, 640, 200, "end")).toEqual({ left: 232, top: 98, width: 560, maxHeight: 200 });
});

it("opens above a low anchor and limits the scrollable area", () => {
  setup();
  const anchor = { getBoundingClientRect: () => ({ left: 750, right: 780, top: 490, bottom: 530 }) };
  expect(popupPosition(anchor, 192, 600)).toEqual({ left: 600, bottom: window.innerHeight - 484, width: 192, maxHeight: 444 });
});

it("clamps a context menu to the workspace on both axes", () => {
  setup();
  expect(pointMenu(805, 555, 220, 200)).toEqual({ left: 572, top: 352, width: 220, maxHeight: 200 });
});
