import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import API from "../api/api";
import { getObsConfigStatus } from "../api/obsConfigCenter";
import { useLocaleStore } from "../i18n/localeStore.js";
import GuidePage from "./GuidePage";
import { selectRecorder } from "../stores/obsSetup";

vi.mock("../stores/obsSetup", () => ({ selectRecorder: vi.fn() }));

const useAppShellMock = vi.hoisted(() => vi.fn());

vi.mock("../api/api", () => ({
  default: { get: vi.fn() },
}));

vi.mock("../api/obsConfigCenter", () => ({
  getObsConfigStatus: vi.fn(),
}));

vi.mock("../context/AppShellContext", () => ({
  useAppShell: useAppShellMock,
}));

const staleStatus = {
  obs_configured: false,
  cs2_path_ok: true,
  ffmpeg_ok: false,
  ai_key_ok: false,
};

const freshStatus = {
  ...staleStatus,
  obs_configured: true,
};

function renderGuide() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <GuidePage />
    </MemoryRouter>,
  );
}

function obsSetupCard() {
  return screen.getByText("OBS Studio").closest("article");
}

function quickCheckCalls() {
  return API.get.mock.calls.filter(([url]) => url === "/config/quick-check").length;
}

describe("GuidePage announcements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh", hydrated: true, persistenceError: null });
    useAppShellMock.mockReturnValue({ initialQuickCheckStatus: staleStatus });
    getObsConfigStatus.mockResolvedValue({ obs_connected: false });
  });

  test("shows server announcements above the page title", async () => {
    useAppShellMock.mockReturnValue({
      initialQuickCheckStatus: staleStatus,
      announcements: [{ id: "n1", level: "info", body_zh: "新版本已发布", body_en: null, link_url: null }],
    });
    API.get.mockResolvedValue({ data: freshStatus });

    renderGuide();

    const notice = await screen.findByText("新版本已发布");
    expect(screen.queryByText("最近足迹与标记")).toBeNull();
    expect(screen.getByText("快速上手")).toBeTruthy();
    const title = screen.getByRole("heading", { name: "上手指南" });
    expect(notice.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(API.get.mock.calls.some(([url]) => url === "/app/announcements")).toBe(false);
  });
});

describe("GuidePage setup checklist refresh", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.stubGlobal("__APP_VERSION__", "2.9.1");
    vi.stubGlobal("__REPLAY_ATELIER__", true);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    useLocaleStore.setState({
      locale: "zh",
      effectiveLocale: "zh",
      hydrated: true,
      persistenceError: null,
    });
    useAppShellMock.mockReturnValue({ initialQuickCheckStatus: staleStatus });
    getObsConfigStatus.mockResolvedValue({ obs_connected: false });
  });

  test("checks the latest status on entry and does not show a stale failure while loading", async () => {
    let resolveQuickCheck;
    API.get.mockReturnValue(new Promise((resolve) => {
      resolveQuickCheck = resolve;
    }));

    renderGuide();

    await waitFor(() => expect(quickCheckCalls()).toBe(1));
    expect(obsSetupCard().className).toContain("bg-cs2-bg-card");
    expect(obsSetupCard().className).not.toContain("bg-cs2-red-surface");

    await act(async () => {
      resolveQuickCheck({ data: freshStatus });
    });

    await screen.findByText("设置 FFmpeg 路径");
    expect(obsSetupCard().textContent).toContain("可选");
    expect(screen.queryByText("您已可以用 OBS 录制")).toBeNull();
  });

  test("checks again whenever the guide page is entered again", async () => {
    API.get.mockResolvedValue({ data: freshStatus });

    const firstVisit = renderGuide();
    await waitFor(() => expect(quickCheckCalls()).toBe(1));
    firstVisit.unmount();

    renderGuide();
    await waitFor(() => expect(quickCheckCalls()).toBe(2));
  });

  test("reports each method separately and leaves the optional AI key neutral", async () => {
    API.get.mockResolvedValue({ data: { ...freshStatus, ffmpeg_ok: true, hlae_ready: true, steam_running: true } });
    getObsConfigStatus.mockResolvedValue({ obs_connected: true });
    renderGuide();
    const ready = await screen.findByText("HLAE 内录已就绪，可以开始使用");
    expect(ready.compareDocumentPosition(screen.getByText("快速上手")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("打开 Demo 库").getAttribute("href")).toBe("/library");
    expect(getObsConfigStatus).not.toHaveBeenCalled();
    expect(selectRecorder).not.toHaveBeenCalled();
    expect(screen.getByText("可选").closest("li").textContent).toContain("未配置");
    expect(screen.getByText("未配置").getAttribute("href")).toBe("/settings?tab=parse");
    expect(screen.getAllByText("必需")).toHaveLength(3);
    expect(screen.getAllByText("已就绪")).toHaveLength(3);
    fireEvent.click(screen.getByText("选择并配置 OBS"));
    expect(selectRecorder).toHaveBeenCalledWith("obs");
  });

  test("only marks OBS ready after its health check passes", async () => {
    API.get.mockResolvedValue({ data: { ...freshStatus, recording_engine: "obs" } });
    getObsConfigStatus.mockResolvedValue({ obs_connected: true,
      scene: { dedicated_scene_exists:true, capture_source_exists:true, source_fit_to_canvas:true },
      recording: { output_mode:"Simple", encoder:"nvenc", format:"hybrid_mp4" } });
    renderGuide();
    await screen.findByText("您已可以用 OBS 录制");
    expect(obsSetupCard().textContent).toContain("当前默认");
    expect(screen.queryByText("HLAE 内录已就绪，可以开始使用")).toBeNull();
    expect(screen.getAllByText("必需")).toHaveLength(1);
  });

  test("uses solid orange for quick-start numbers and feature icons", async () => {
    API.get.mockResolvedValue({ data: freshStatus });
    renderGuide();
    await waitFor(() => expect(quickCheckCalls()).toBe(1));
    ["1", "2", "3", "4"].forEach((step) => {
      const marker = screen.getByText(step, { selector: "div" });
      expect(marker.className).toContain("bg-cs2-accent");
      expect(marker.className).toContain("text-white");
    });

    const featureSection = screen.getByText("功能入口").closest("section");
    const featureIcons = featureSection.querySelectorAll("a > div:first-child");
    expect(featureSection.querySelector('a[href="/generated-media"]')).toBeTruthy();
    expect(featureIcons).toHaveLength(8);
    featureIcons.forEach((icon) => {
      expect(icon.className).toContain("bg-cs2-accent");
      expect(icon.className).toContain("text-white");
    });
  });

  test("reports Steam offline honestly and blocks ready badges when steam_running is false", async () => {
    API.get.mockResolvedValue({ data: { ...freshStatus, ffmpeg_ok: true, hlae_ready: true, steam_running: false } });
    getObsConfigStatus.mockResolvedValue({
      obs_connected: true,
      scene: { dedicated_scene_exists: true, capture_source_exists: true, source_fit_to_canvas: true },
      recording: { output_mode: "Simple", encoder: "nvenc", format: "hybrid_mp4" },
    });
    renderGuide();
    await screen.findByText("Steam 客户端");
    expect(screen.getByText("未启动 · 重新检测")).toBeTruthy();
    expect(screen.getByText(/启动 Steam 并登录/)).toBeTruthy();
    expect(getObsConfigStatus).not.toHaveBeenCalled();
    expect(screen.queryByText("HLAE 内录已就绪，可以开始使用")).toBeNull();
    expect(screen.queryByText("您已可以用 OBS 录制")).toBeNull();
  });
});
