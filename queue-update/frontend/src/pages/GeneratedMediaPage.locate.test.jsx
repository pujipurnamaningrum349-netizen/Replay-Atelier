import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import API from "../api/api";
import { SimilarRecordings } from "../components/recordingQueue/SimilarRecordings";
import GeneratedMediaPage from "./GeneratedMediaPage";

vi.mock("../api/api", () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn().mockResolvedValue({}) },
  getRecordedClipStreamUrl: vi.fn(),
}));

const clip = id => ({ id, output_path: "C:/video/" + id + "/match.mp4", player_name: "Alpha" });
const originalScroll = HTMLElement.prototype.scrollIntoView;
afterEach(() => {
  cleanup();
  HTMLElement.prototype.scrollIntoView = originalScroll;
  vi.clearAllMocks();
});

function openMatch(data, id) {
  API.get.mockImplementation(async url => ({ data: url === "/recorded-clips" ? data : {} }));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const matches = [1, id].map(n => ({ id: n, path: clip(n).output_path }));
  render(<MemoryRouter initialEntries={["/queue"]}>
    <Routes>
      <Route path="/queue" element={<SimilarRecordings matches={matches} en={false} />} />
      <Route path="/generated-media" element={<GeneratedMediaPage />} />
    </Routes>
  </MemoryRouter>);
  fireEvent.click(screen.getAllByRole("link", { name: "定位到已生成素材" })[1]);
}

it("opens the right page and centers the exact recording even when filenames repeat", async () => {
  openMatch({items: Array.from({length: 22}, (_, i) => clip(i+1)), total: 22}, 19);
  await waitFor(() => expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled());
  const target = document.querySelector('article[aria-current="location"]');
  expect(target.dataset.mediaId).toBe("19");
  expect(HTMLElement.prototype.scrollIntoView.mock.contexts[0]).toBe(target);
  expect(document.querySelector('[data-media-id="1"]')).toBeNull();
  expect(API.post).not.toHaveBeenCalled();
});

it("locates a recording outside the normal 500 results", async () => {
  openMatch({items: Array.from({length: 500}, (_, i) => clip(i+1)), total: 700, located: clip(610)}, 610);
  await waitFor(() => expect(document.querySelector('[data-media-id="610"][aria-current="location"]')).toBeTruthy());
  expect(API.get).toHaveBeenCalledWith("/recorded-clips", expect.objectContaining({
    params: expect.objectContaining({ locate_id: 610, existing_only: true }),
  }));
});

it("warns if the recording was removed instead of highlighting another row", async () => {
  openMatch({items: [clip(1)], total: 1}, 42);
  await screen.findByText(/no longer available|找不到这条素材/i);
  expect(document.querySelector('[aria-current="location"]')).toBeNull();
});

it("allows dismissing the similar recording notice with the close button", () => {
  render(<MemoryRouter><SimilarRecordings matches={[{ id: 9, path: "C:/video/9/match.mp4" }]} en={false} /></MemoryRouter>);
  expect(screen.getByText("此前录过相似片段")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "关闭相似片段提示" }));
  expect(screen.queryByText("此前录过相似片段")).toBeNull();
});
