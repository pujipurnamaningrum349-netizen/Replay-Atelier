import { afterEach, expect, it, vi } from "vitest";
import API from "../api/api";
import { createDesktopUpdateCheck } from "./desktopUpdater";

vi.mock("../desktop/desktopBridge.js", () => ({ desktopBridge: null, isDesktopApp: false }));
vi.mock("../api/api.js", () => ({ default: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("reports the actual transfer host and stops polling after browser handoff", async () => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  vi.stubGlobal("chrome", { webview: { postMessage } });
  API.get.mockResolvedValueOnce({ data: { update_available: true, downloads: { setup_url: "mock.exe" } } })
    .mockResolvedValueOnce({ data: {
      status: "downloading", phase: "switching", bytes_per_second: 0,
      download_url: "https://mirror.example/https://github.com/org/repo/file.exe",
    } })
    .mockResolvedValueOnce({ data: { status: "downloaded", file_path: "test.exe" } });
  API.post.mockResolvedValue({ data: {} });
  const notify = vi.fn();
  const check = createDesktopUpdateCheck(notify);
  check.start();
  await vi.advanceTimersByTimeAsync(0);
  check.confirm();
  await vi.advanceTimersByTimeAsync(0);
  expect(notify.mock.calls.at(-1)[0].progress).toMatchObject({ phase: "switching", source: "mirror.example" });
  check.cancel();
  await vi.advanceTimersByTimeAsync(1000);
  expect(API.post).toHaveBeenLastCalledWith("/app/update/cancel");
  expect(API.get).toHaveBeenCalledTimes(2);
  expect(postMessage).not.toHaveBeenCalled();
});

it.each([false, true])("waits for idle before transferring to the installer, cancelled=%s", async cancel => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  vi.stubGlobal("chrome", { webview: { postMessage } });
  API.get.mockResolvedValueOnce({ data: { update_available: true, downloads: { setup_url: "mock.exe" } } })
    .mockResolvedValueOnce({ data: { status: "downloaded", file_path: "test.exe" } });
  API.post.mockResolvedValue({ data: {} });
  const notify = vi.fn();
  let busy = false;
  const check = createDesktopUpdateCheck(notify, () => !busy);
  check.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ status: "available" }));
  expect(API.post).not.toHaveBeenCalled();
  check.confirm();
  busy = true;
  await vi.advanceTimersByTimeAsync(3000);
  expect(API.post).toHaveBeenCalledWith("/app/update/download");
  expect(API.get).toHaveBeenCalledTimes(2);
  expect(postMessage).not.toHaveBeenCalled();
  if (cancel) check.cancel();
  busy = false;
  await vi.advanceTimersByTimeAsync(3000);
  expect(postMessage).toHaveBeenCalledTimes(cancel ? 0 : 1);
  if (!cancel) expect(postMessage).toHaveBeenCalledWith("atelier-update|install|test.exe");
});
