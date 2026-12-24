import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Link, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import API from "./api/api";
import { useAppShell } from "./context/AppShellContext";
import RecordedVideoRow from "./components/montage/RecordedVideoRow";
import { useRecordingQueue } from "./stores/recordingQueueStore";
import { useRecordingPreferences } from "./stores/recordingPreferences";
import { useLocaleStore } from "./i18n/localeStore";
import { keepEdits } from "./utils/recordAgain";

const draft = {
  id: "r13", demoPath: "D:/demos/original.dem", demoFilename: "original.dem", targetPlayer: "player",
  clipData: { category: "highlight", round: 13, kill_ticks: [100, 300] },
  pacing_override: { pre_first_sec: 4 }, omittedKillTicks: [100],
};
const saved = {
  recorded_clip_id: 29, output_path: "D:/videos/test.mp4", success: true, recording_engine: "hlae",
  _queueItems: [draft], _queueItem: draft, recorded_clip_duration_sec: 43.4,
};
const media = {
  id: 29, demo_path: "D:/cache/hashed.dem", demo_filename: draft.demoFilename,
  output_path: saved.output_path, category: "highlight", round: 13, player_name: "player",
};
const abort = vi.fn();
let recording;
vi.mock("./hooks/useStartupNavigation", () => ({ useStartupNavigation: () => {} }));
vi.mock("./components/SidebarNav", () => ({ default: function Nav() {
  const navigate = useNavigate();
  return <><Link to="/generated-media">素材</Link><Link to="/queue">队列</Link>
    <button onClick={() => navigate(-1)}>返回</button></>;
} }));
vi.mock("./pages/RecordingQueuePage", () => ({ default: function Queue() {
  const shell = useAppShell();
  return <><button onClick={shell.lastResults}>上次结果</button><input aria-label="筛选" /></>;
} }));
vi.mock("./pages/GeneratedMediaPage", () => ({ default: function Media() {
  return <RecordedVideoRow item={media} />;
} }));
vi.mock("./features/recording-queue/useRecordingSessionController", () => ({
  useRecordingSessionController() {
    const [open, setOpen] = useState(false);
    const [minimized, setMinimized] = useState(false);
    return {
      activeBatch: recording ? [draft] : [], batchRecording: recording, minimized, setMinimized,
      recordingEngine: recording ? "hlae" : null, handleAbortBatchRecording: abort,
      recordingRecoveryPrompt: {}, recordingAliasDemos: [], recordingResults: [saved],
      recordingResultModalOpen: open, setRecordingResultModalOpen: setOpen,
      closeRecordingResults: () => setOpen(false), setNotice: () => {},
    };
  },
}));

beforeEach(() => {
  recording = false;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(API, "get").mockImplementation(url => url.endsWith("/edit-source")
    ? Promise.resolve({ data: { path: media.demo_path, filename: media.demo_filename } })
    : new Promise(() => {}));
  useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh", hydrated: true });
  useRecordingQueue.setState({ queue: [], focusId: null });
  useRecordingPreferences.setState({ recordAgainDeleteOld: "keep" });
  keepEdits([saved]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const mount = () => render(<MemoryRouter initialEntries={["/generated-media", "/queue"]}><App /></MemoryRouter>);
const click = async label => {
  const button = await screen.findByText(label);
  await act(async () => { fireEvent.click(button); });
};

it.each(["素材", "返回"])("dismisses last results on %s and allows reopening without clearing data", async label => {
  mount();
  await click("上次结果");
  expect(screen.getByRole("dialog")).toBeTruthy();
  await click(label);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await click("队列");
  await click("上次结果");
  expect(screen.getByRole("dialog").textContent).toContain("43.4");
});

it("both retry entries expose the same editable selection, clearing stale filters without duplicating it", async () => {
  mount();
  fireEvent.change(await screen.findByLabelText("筛选"), { target: { value: "other" } });
  await click("上次结果");
  await click("重新录制");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByLabelText("筛选").value).toBe("");
  expect(useRecordingQueue.getState().queue).toEqual([{ ...draft, manualStart: true }]);
  await click("素材");
  await click("重新录制");
  await screen.findByLabelText("筛选");
  expect(useRecordingQueue.getState().focusId).toBe(draft.id);
  expect(useRecordingQueue.getState().queue).toEqual([{ ...draft, manualStart: true }]);
});

it("backgrounds recording on navigation without stopping it", async () => {
  recording = true;
  mount();
  expect(await screen.findByTestId("recording-progress-modal")).toBeTruthy();
  await click("素材");
  await waitFor(() => expect(screen.queryByTestId("recording-progress-modal")).toBeNull());
  expect(abort).not.toHaveBeenCalled();
});

it("does not jump back to the editor if a confirmed deletion finishes after navigating away", async () => {
  useRecordingPreferences.setState({ recordAgainDeleteOld: "delete" });
  let finish;
  vi.spyOn(API, "delete").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  mount();
  await click("素材");
  await click("重新录制");
  await click("队列");
  fireEvent.change(await screen.findByLabelText("筛选"), { target: { value: "new" } });
  await act(async () => { finish({ data: { deleted: true } }); });
  expect(screen.getByLabelText("筛选").value).toBe("new");
  expect(useRecordingQueue.getState().queue[0]).toMatchObject({ id: draft.id, manualStart: true });
});
