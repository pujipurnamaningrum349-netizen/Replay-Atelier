import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import API from "../../api/api";
import { useLocaleStore } from "../../i18n/localeStore";
import { useLibraryAccounts } from "./useLibraryAccounts";
import { useDemoLibraryController } from "./useDemoLibraryController";
import DemoLibraryToolbar from "./components/DemoLibraryToolbar";

vi.mock("../../api/api", () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, getDemosStreamUrl: () => "/stream",
}));

const account = (id, name = id) => ({ steam_id: id, name, detected: true });
const directory = (...accounts) => ({ local_steam_accounts: accounts, default_steam_id: "first" });
let stream;
beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  vi.stubGlobal("EventSource", class extends EventTarget {
    constructor() { super(); stream = this; }
    close() {}
  });
  useLocaleStore.setState({ effectiveLocale: "zh", locale: "zh", hydrated: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("notifies for a newly detected ID, not a rename, reorder or restore, and remembers acknowledged accounts", async () => {
  const first = account("first");
  const second = account("second", "新玩家");
  const hook = () => useLibraryAccounts(false, "/library");
  const { result, unmount } = renderHook(hook);
  act(() => result.current.hydrate(directory(first)));
  expect(result.current.newAccounts).toEqual([]);
  API.get.mockResolvedValueOnce({ data: directory(second, account("first", "改名")) });
  await act(async () => result.current.refresh());
  expect(result.current.newAccounts).toEqual([second]);
  expect(result.current.defaultId).toBe("first");
  act(() => result.current.acknowledgeAccounts());
  expect(result.current.newAccounts).toEqual([]);
  API.patch.mockResolvedValueOnce({ data: directory(first, second, account("third")) });
  await act(async () => result.current.change("restore", "third"));
  expect(result.current.newAccounts).toEqual([]);
  unmount();
  const next = renderHook(hook);
  act(() => next.result.current.hydrate(directory(first, second, account("third"), account("fourth"))));
  expect(next.result.current.newAccounts).toEqual([account("fourth")]);
});

it("keeps the refresh and scan buttons stable and coalesces repeated clicks", async () => {
  let finish;
  const onRefresh = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const ui = render(<DemoLibraryToolbar onRefresh={onRefresh} />);
  const button = screen.getByRole("button", { name: /刷新列表/ });
  ui.rerender(<DemoLibraryToolbar onRefresh={onRefresh} newAccounts={[account("id", "小明")]} newDownload />);
  const status = screen.getByRole("status");
  expect(status.parentElement).toBe(screen.getByRole("heading").parentElement);
  expect(status.textContent).toBe("新账号 · 小明 · 有新 Demo");
  fireEvent.click(button);
  fireEvent.click(button);
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(button.disabled).toBe(false);
  expect(screen.getByRole("button", {name: "扫描并发现"}).disabled).toBe(false);
  await act(async () => finish());
  expect(button.getAttribute("aria-busy")).toBe("false");
});

it("ignores a late batch result after leaving the library", async () => {
  let finish;
  API.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const workspaceVisit = { active: true };
  const { result } = renderHook(() => useDemoLibraryController({
    t: key => key, workspaceVisit, startupInitDone: false, analysis: {}, setProgressText: vi.fn(),
  }));
  let loading;
  act(() => { loading = result.current.handleLoadSelectedLibraryDemos([29]); });
  workspaceVisit.active = false;
  await act(async () => { finish({ data: { failed: [{ id: 29 }] } }); await loading; });
  expect(result.current.batchLoadError.open).toBe(false);
  expect(result.current.libraryLoadingOverlay).toBe(false);
});

it("refreshes the same query, account, sort and page, with no resets on failure", async () => {
  const libraryAccounts = { defaultId: "first", accounts: [account("first"), account("second")],
    refresh: vi.fn(), acknowledgeAccounts: vi.fn() };
  const setProgressText = vi.fn();
  const { result } = renderHook(() => useDemoLibraryController({
    t: key => key, libraryVisit: "visit", startupInitDone: false, libraryAccounts, analysis: {}, setProgressText,
  }));
  act(() => {
    result.current.setLibraryOrder({ key: "duration", direction: "asc" });
    result.current.setLibrarySearchInput("高光");
    result.current.setLibrarySearchQ("高光");
    result.current.setLibraryAdvFilters(prev => ({ ...prev, ownerSteamId: "second", source: "5E",
      mapName: "de_dust2", streaks: [4], folder: "favorites", dateFrom: "2026-10-01" }));
  });
  act(() => result.current.setLibraryPage(3));
  act(() => stream.dispatchEvent(new MessageEvent("library", { data: JSON.stringify({ reason: "download" }) })));
  expect(result.current.newDownload).toBe(true);
  API.get.mockRejectedValueOnce(new Error("offline"));
  await act(async () => result.current.refreshCurrentView());
  expect(result.current.newDownload).toBe(true);
  expect(libraryAccounts.acknowledgeAccounts).not.toHaveBeenCalled();
  API.get.mockResolvedValueOnce({ data: { total: 40, items: [] } });
  await act(async () => result.current.refreshCurrentView());
  expect(result.current.libraryPage).toBe(3);
  expect(result.current.librarySearchInput).toBe("高光");
  expect(result.current.newDownload).toBe(false);
  expect(libraryAccounts.acknowledgeAccounts).toHaveBeenCalledOnce();
  expect(API.get.mock.calls.at(-1)[1].params).toMatchObject({
    sort_by: "duration", direction: "asc", offset: 24, owner_steam_id: "second", q: "高光",
    source: "5E", map_name: "de_dust2", streaks: "4", folder: "favorites", date_from: expect.any(String),
  });
});

it("keeps the refresh control independent of downloads, including a second one during a refresh", async () => {
  const { result } = renderHook(() => useDemoLibraryController({
    t: key => key, startupInitDone: false, analysis: {}, setProgressText: vi.fn(),
  }));
  const download = () => stream.dispatchEvent(new MessageEvent("library", { data: JSON.stringify({ reason: "download" }) }));
  act(() => { download(); });
  expect(result.current.newDownload).toBe(true);
  let resolve;
  API.get.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await act(async () => {
    const refreshing = result.current.refreshCurrentView();
    download();
    resolve({ data: { items: [], total: 0 } });
    await refreshing;
  });
  expect(result.current.newDownload).toBe(true);
  API.get.mockResolvedValueOnce({ data: { items: [], total: 0 } });
  await act(async () => result.current.refreshCurrentView());
  expect(result.current.newDownload).toBe(false);
});
