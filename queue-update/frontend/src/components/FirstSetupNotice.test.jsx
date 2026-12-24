import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import API from "../api/api";
import { useLocaleStore } from "../i18n/localeStore";
import FirstSetupNotice from "./FirstSetupNotice";
import UpdateCheckModal from "./UpdateCheckModal";

const ready = { cs2_path_ok: true, hlae_installed: true, hlae_ready: true, ffmpeg_ok: true, obs_installed: false, steam_running: true };
const mount = onClose => render(<MemoryRouter>
  <FirstSetupNotice setup={{ saved: true, watching: true, account: true }} onClose={onClose} />
</MemoryRouter>);
beforeEach(() => {
  localStorage.clear();
  useLocaleStore.setState({ effectiveLocale: "zh", locale: "zh", hydrated: true });
  vi.spyOn(API, "get").mockResolvedValue({ data: ready });
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it("starts with HLAE readiness and links to the library even without OBS, once", async () => {
  const close = vi.fn();
  const view = mount(close);
  expect(screen.getByText("正在检查 HLAE 内录")).toBeTruthy();
  await screen.findByText("HLAE 内录已就绪，可以开始使用");
  const summary = screen.getByRole("status").textContent;
  expect(summary).toContain("Demo 自动导入");
  expect(summary).toContain("Steam 账号");
  expect(summary).toContain("无需安装 OBS");
  expect(screen.getByRole("link", { name: "打开 Demo 库" }).getAttribute("href")).toBe("/library");
  fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
  view.unmount();
  mount(close);
  expect(close).toHaveBeenCalledTimes(2);
  expect(API.get).toHaveBeenCalledTimes(1);
});

it("reports missing tools without a false success", async () => {
  API.get.mockResolvedValueOnce({ data: { ...ready, cs2_path_ok: false, ffmpeg_ok: false, hlae_installed: false, hlae_ready: false } });
  mount(vi.fn());
  await screen.findByText("HLAE 内录暂未就绪");
  expect(screen.getByText(/AfxHookSource2.dll/)).toBeTruthy();
  expect(screen.getByText("设置 CS2 路径").getAttribute("href")).toBe("/settings?tab=paths");
  expect(screen.getByText("设置 FFmpeg 路径").getAttribute("href")).toBe("/settings?tab=video");
  expect(screen.queryByText("打开 Demo 库")).toBeNull();
});

it("rechecks Steam from the same notice without requiring a restart", async () => {
  API.get.mockResolvedValueOnce({ data: { ...ready, steam_running: false } });
  const close = vi.fn();
  mount(close);
  await screen.findByText(/启动 Steam 并登录/);
  expect(screen.queryByText("设置 CS2 路径")).toBeNull();
  fireEvent.click(screen.getByText("重新检测"));
  await screen.findByText("HLAE 内录已就绪，可以开始使用");
  expect(close).not.toHaveBeenCalled();
  expect(API.get).toHaveBeenCalledTimes(2);
});

it("leaves a working checklist link on a timeout", async () => {
  API.get.mockRejectedValueOnce(new Error("timeout"));
  mount(vi.fn());
  await screen.findByText(/暂时无法确认 HLAE 内录状态/);
  expect(screen.getByRole("link").getAttribute("href")).toBe("/");
});

it("blocks installation during a recording or montage export and allows confirmation when idle", async () => {
  const confirm = vi.fn();
  const info = { status: "available", latest_version: "2.9", current_version: "2.8" };
  const modal = busy => <UpdateCheckModal open busy={busy} info={info} onConfirm={confirm} />;
  const view = render(modal(true));
  await screen.findByText(/录制或合辑导出完成后/);
  const action = screen.getByRole("button", { name: "立即更新" });
  expect(action.disabled).toBe(true);
  fireEvent.click(action);
  expect(confirm).not.toHaveBeenCalled();
  view.rerender(modal(false));
  fireEvent.click(action);
  expect(confirm).toHaveBeenCalledOnce();
});
