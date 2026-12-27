/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import RecordedVideoRow, { customRecordingName } from "./RecordedVideoRow.jsx";

describe("customRecordingName", () => {
  it("treats auto-generated HLAE and OBS timestamps as default filenames", () => {
    expect(customRecordingName("20261225-160243-ad8eda-HLAE-001-120fps.mp4")).toBe("");
    expect(customRecordingName("HLAE-001-120fps.mp4")).toBe("");
    expect(customRecordingName("2026-12-25 16-02-43.mkv")).toBe("");
  });

  it("extracts user-renamed custom stem", () => {
    expect(customRecordingName("手枪局无敌五杀.mp4")).toBe("手枪局无敌五杀");
    expect(customRecordingName("Mirage clutch 1v4.mp4")).toBe("Mirage clutch 1v4");
  });
});

describe("RecordedVideoRow custom name placement", () => {
  it("promotes custom filename to the heading and keeps auto metadata beside it", () => {
    render(
      <RecordedVideoRow
        categories={[]}
        onChanged={() => {}}
        item={{
          id: 1,
          category: "highlight",
          kill_count: 5,
          player_name: "dreamk1ller",
          map_name: "de_dust2",
          round: 1,
          output_path: "C:/videos/手枪局无敌五杀.mp4",
          video_info: { filename: "手枪局无敌五杀.mp4", exists: true },
        }}
      />,
    );

    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading.textContent).toBe("手枪局无敌五杀");
    expect(screen.getByText("ACE · 5 kills")).toBeTruthy();
    expect(screen.getByText("dreamk1ller")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rename" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" }).className).toContain("text-cs2-rose-on-surface");
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByText("手枪局无敌五杀.mp4")).toBeNull();
  });

  it("keeps kill title as heading when filename is still auto-generated", () => {
    render(
      <RecordedVideoRow
        categories={[]}
        item={{
          id: 2,
          category: "highlight",
          kill_count: 2,
          player_name: "dreamk1ller",
          map_name: "de_dust2",
          round: 9,
          output_path: "C:/videos/20261222-221505-7c048b-HLAE-001-120fps.mp4",
          video_info: { filename: "20261222-221505-7c048b-HLAE-001-120fps.mp4", exists: true },
        }}
      />,
    );

    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading.textContent).toBe("2 kills");
    expect(screen.getByText("20261222-221505-7c048b-HLAE-001-120fps.mp4")).toBeTruthy();
  });
});
