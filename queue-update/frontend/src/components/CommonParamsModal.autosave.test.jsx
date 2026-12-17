import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useLocaleStore } from "../i18n/localeStore.js";
import CommonParamsModal from "./CommonParamsModal.jsx";
import { useRecordingQueue } from "../stores/recordingQueueStore";

vi.mock("../api/api", () => ({ default: { get: () => new Promise(() => {}), post: vi.fn() } }));
it("saves edited recording settings without submitting the initial values", async () => {
  useLocaleStore.getState().hydrate("zh");
  useRecordingQueue.setState({ presetPacing: {} });
  const save = vi.fn(async () => ({ok: true}));
  const props = { variant: "embedded", open: true, batchRecording: false, configReady: true,
    configRefreshKey: 1, onSaveAllCommonParams: save };
  const h = render(<CommonParamsModal {...props} />);
  expect(save).not.toHaveBeenCalled();
  const edit = (value) => {
    const field = screen.getByRole("spinbutton", { name: "合并间隔" });
    fireEvent.change(field, {target: {value}});
    fireEvent.blur(field);
  };
  edit("13");
  edit("18");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1),{ timeout: 2200 });
  expect(save.mock.calls[0][0].recording_global_pacing.max_gap_sec).toBe(18);
  edit("30");
  h.unmount();
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0].recording_global_pacing.max_gap_sec).toBe(30);
});
