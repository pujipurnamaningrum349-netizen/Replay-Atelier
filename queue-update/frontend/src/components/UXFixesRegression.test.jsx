/** @vitest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import API from "../api/api";
import Modal from "./ui/Modal.jsx";
import { RecentFootprintsStrip } from "./navigation/FootprintsPanel.jsx";
import RecordedVideoRow from "./montage/RecordedVideoRow.jsx";
import { RecordAgainPolicyBanner } from "./montage/RecordAgainPolicyBanner.jsx";
import { useWorkspaceNavigationStore } from "../stores/workspaceNavigationStore.js";
import { useRecordingPreferences } from "../stores/recordingPreferences.js";
import { useLocaleStore } from "../i18n/localeStore.js";

describe("UX regression checks", () => {
  beforeEach(() => {
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh", hydrated: true, persistenceError: null });
    useRecordingPreferences.setState({ recordAgainDeleteOld: "ask" });
  });

  it("portals workspace-scoped Modal inside #app-workspace with absolute inset-0", () => {
    render(
      <div>
        <aside data-testid="sidebar" />
        <main id="app-workspace">
          <Modal open scope="workspace" title="高级播放 Demo" onClose={() => {}}>
            <p>Content</p>
          </Modal>
        </main>
      </div>,
    );
    const workspace = document.getElementById("app-workspace");
    const dialog = screen.getByRole("dialog");
    expect(workspace.contains(dialog)).toBe(true);
    expect(dialog.className).toContain("absolute");
    expect(dialog.className).not.toContain("fixed");
  });

  it("remembers library footprint visibility independently of analysis", () => {
    useWorkspaceNavigationStore.setState({ footprints: [{ key: "demo:1", mapName: "de_dust2" }] });
    const open = key => render(<MemoryRouter><RecentFootprintsStrip compact collapseStorageKey={key} /></MemoryRouter>);
    const toggle = () => fireEvent.click(screen.getByRole("button", { name: "最近足迹与标记" }));
    const library = open("test:footprints");
    toggle();
    library.unmount();
    const analysis = open();
    expect(screen.getByTestId("footprint-card")).toBeTruthy();
    analysis.unmount();
    const returned = open("test:footprints");
    expect(screen.queryByTestId("footprint-card")).toBeNull();
    toggle();
    returned.unmount();
    open("test:footprints");
    expect(screen.getByTestId("footprint-card")).toBeTruthy();
    localStorage.removeItem("test:footprints");
  });

  it("hides raw numeric demo filenames and renders non-wrapping key info on footprint cards", () => {
    useWorkspaceNavigationStore.setState({
      footprints: [
        {
          key: "demo:1",
          demoId: 1,
          demoFilename: "9210040806224681641_0.dem",
          displayName: "9210040806224681641_0.dem",
          mapName: "de_dust2",
          scoreOwn: 13,
          scoreOpp: 7,
          playerKills: 22,
          playerDeaths: 15,
          highlightsCount: 4,
          durationMins: 30,
          targetPlayer: "dreamk1ller",
          view: { tab: "highlights" },
          lastOpenedAt: Date.now() - 5000,
          pinned: false,
        },
      ],
    });

    render(
      <MemoryRouter>
        <RecentFootprintsStrip compact />
      </MemoryRouter>,
    );

    expect(screen.queryByText("9210040806224681641_0.dem")).toBeNull();
    expect(screen.getByText(/dreamk1ller/)).toBeTruthy();
    expect(screen.getByText("Dust2")).toBeTruthy();
    expect(screen.getByText("13:7")).toBeTruthy();
    expect(screen.getByText(/22\/15/)).toBeTruthy();
    expect(screen.getByText(/4 高光/)).toBeTruthy();
  });

  it("prompts to delete old recording on Record again when policy is ask and shows persistent banner", async () => {
    const getSpy = vi.spyOn(API, "get").mockResolvedValue({
      data: { path: "C:/demos/d.dem", filename: "d.dem", meta: {} },
    });
    const delSpy = vi.spyOn(API, "delete").mockResolvedValue({ data: { deleted: true } });
    const onChanged = vi.fn();

    render(
      <MemoryRouter>
        <RecordAgainPolicyBanner />
        <RecordedVideoRow
          item={{
            id: 77,
            clip_id: "hl_1",
            category: "highlight",
            kill_count: 5,
            round: 9,
            player_name: "dreamk1ller",
            output_path: "C:/Videos/old.mp4",
            planned_segments: [{ segment_index: 0, perspective: "killer", start_tick: 100, end_tick: 500 }],
          }}
          categories={[]}
          onChanged={onChanged}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("record-again-policy-banner")).toBeTruthy();
    expect(screen.getByText("去设置修改默认").getAttribute("href")).toBe("/settings?tab=general&section=record-again");
    fireEvent.click(screen.getByRole("button", { name: "重新录制" }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(delSpy).not.toHaveBeenCalled();
    expect(useRecordingPreferences.getState().recordAgainDeleteOld).toBe("ask");
    fireEvent.click(screen.getByRole("button", { name: "重新录制" }));

    expect(await screen.findByText("重新录制前，是否删除当前素材？")).toBeTruthy();
    expect(screen.getByRole("checkbox").checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    delSpy.mockRejectedValueOnce({ response: { data: { detail: "文件被占用" } } });
    fireEvent.click(screen.getByRole("button", { name: /删除当前素材并重录/ }));
    expect(await screen.findByText("文件被占用")).toBeTruthy();
    expect(useRecordingPreferences.getState().recordAgainDeleteOld).toBe("ask");
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /删除当前素材并重录/ }));

    await waitFor(() => {
      expect(delSpy).toHaveBeenCalledWith("/montage/videos/recorded/77");
      expect(onChanged).toHaveBeenCalledWith({ id: 77, deleted: true, old_path: "C:/Videos/old.mp4" });
    });
    expect(useRecordingPreferences.getState().recordAgainDeleteOld).toBe("delete");

    getSpy.mockRestore();
    delSpy.mockRestore();
  });
});
