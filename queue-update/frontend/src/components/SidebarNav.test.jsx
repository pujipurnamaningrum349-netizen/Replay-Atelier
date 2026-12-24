import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import API from "../api/api";
import { AppShellProvider } from "../context/AppShellContext";
import SidebarNav from "./SidebarNav";

vi.mock("../api/api", () => ({
  default: { post: vi.fn().mockResolvedValue({ data: { ok: true } }) },
}));

describe("SidebarNav", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const renderSidebar = (props = {}) => render(
    <MemoryRouter initialEntries={["/analysis"]}>
      <AppShellProvider value={props.shell ?? {}}><SidebarNav {...props} /></AppShellProvider>
    </MemoryRouter>,
  );

  test("renders the primary workflow and persists its collapsed state", async () => {
    renderSidebar({ queueLength: 3 });
    const sidebar = screen.getByTestId("app-sidebar");

    // Full-screen modal backdrops start at z-index 50 and must cover app chrome.
    expect(sidebar.style.zIndex).toBe("40");

    expect(screen.getByRole("link", { name: /上手指南|Getting Started/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Demo 库|Demo Library/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Demo 分析|Analysis/ })).toBeTruthy();
    expect(screen.getByRole("link", {
      name: /饰品工坊|Cosmetics Workshop/,
    }).getAttribute("href")).toBe("/cosmetics-workshop");
    expect(screen.getByRole("link", { name: /录制队列|Record Queue/ }).textContent).toContain("3");
    expect(screen.getByRole("link", { name: /已生成的素材|Generated Media/ }).getAttribute("href")).toBe("/generated-media");

    fireEvent.click(screen.getByRole("button", { name: /收起侧栏|Collapse sidebar/ }));
    expect(sidebar.getAttribute("data-collapsed")).toBe("true");
    expect(sidebar.style.width).toBe("56px");
    await waitFor(() => expect(localStorage.getItem("cs2-insight:sidebar-layout-v2")).toContain('"collapsed":true'));
  });

  test("supports pointer, keyboard, and reset resizing", async () => {
    renderSidebar();
    const sidebar = screen.getByTestId("app-sidebar");
    const separator = screen.getByRole("separator", { name: /调整侧栏宽度|Resize sidebar/ });

    fireEvent(separator, new MouseEvent("pointerdown", { bubbles: true, clientX: 224 }));
    fireEvent(document, new MouseEvent("pointermove", { bubbles: true, clientX: 284 }));
    fireEvent(document, new MouseEvent("pointerup", { bubbles: true, clientX: 284 }));
    await waitFor(() => expect(sidebar.style.width).toBe("284px"));

    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(sidebar.style.width).toBe("300px");

    fireEvent.doubleClick(separator);
    expect(sidebar.style.width).toBe("224px");
  });

  test("pins and reorders workflows, including when reopening an existing layout", async () => {
    localStorage.setItem("cs2-insight:sidebar-layout-v2", JSON.stringify({ width: 270, collapsed: false }));
    const view = renderSidebar();
    const hrefs = (list) => within(list).getAllByRole("link").map((link) => link.getAttribute("href"));
    const pinned = () => screen.getByRole("list", { name: /^已置顶$|^Pinned$/ });
    const workflow = () => screen.getByRole("list", { name: /^工作流$|^Workflow$/ });

    fireEvent.click(screen.getByRole("button", { name: /^整理菜单$|^Arrange menu$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^置顶 Demo 库$|^Pin Demo Library$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^置顶 已生成的素材$|^Pin Generated Media$/ }));
    expect(hrefs(pinned())).toEqual(["/library", "/generated-media"]);

    fireEvent.keyDown(within(pinned()).getByRole("button", { name: /移动 已生成的素材|Move Generated Media/ }), { key: "ArrowUp" });
    expect(hrefs(pinned())).toEqual(["/generated-media", "/library"]);
    fireEvent.keyDown(within(workflow()).getByRole("button", { name: /移动 LiteCut|Move LiteCut/ }), { key: "ArrowUp" });
    expect(hrefs(workflow()).slice(-2)).toEqual(["/lite-cut", "/montage"]);

    view.unmount();
    renderSidebar();
    expect(screen.getByTestId("app-sidebar").style.width).toBe("270px");
    expect(hrefs(pinned())).toEqual(["/generated-media", "/library"]);
    expect(hrefs(workflow()).slice(-2)).toEqual(["/lite-cut", "/montage"]);
    fireEvent.click(screen.getByRole("button", { name: /^整理菜单$|^Arrange menu$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^取消置顶 Demo 库$|^Unpin Demo Library$/ }));
    expect(hrefs(pinned())).toEqual(["/generated-media"]);
    expect(hrefs(workflow())).toContain("/library");
  });

  test("allows the whole menu row to be moved when arranging", () => {
    renderSidebar();
    const row = path => document.querySelector('[data-sidebar-item="' + path + '"]');
    expect(row("/queue").draggable).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^整理菜单$|^Arrange menu$/ }));
    expect(row("/queue").draggable).toBe(true);
    const dataTransfer = { setData: vi.fn() };
    fireEvent.dragStart(row("/queue"), { dataTransfer });
    fireEvent.dragOver(row("/library"), { dataTransfer });
    fireEvent.drop(row("/library"), { dataTransfer });
    expect(row("/queue").nextElementSibling).toBe(row("/library"));
  });

  test("checks manually and reopens an available update", () => {
    const shell = { fetchUpdateInfo: vi.fn(), openUpdateModal: vi.fn() };
    const view = renderSidebar({ shell });
    fireEvent.click(screen.getByTestId("sidebar-update-btn"));
    expect(shell.fetchUpdateInfo).toHaveBeenCalledWith({ manual: true });
    view.unmount();
    renderSidebar({ shell: { ...shell, updateInfo: { status: "available", latest_version: "2.8.5-atelier.40" } } });
    fireEvent.click(screen.getByTestId("sidebar-update-btn"));
    expect(shell.openUpdateModal).toHaveBeenCalledOnce();
  });

  test("keeps utility actions in the sidebar", async () => {
    renderSidebar();
    expect(screen.queryByTestId("sidebar-version")).toBeNull();
    const atelier = screen.getByRole("link", { name: "回放工坊" });
    const settings = screen.getByRole("link", { name: /设置|Settings/ });
    expect(atelier.getAttribute("href")).toBe("/atelier/");
    expect(atelier.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /打开日志目录|Open log folder/ }));
    await waitFor(() => expect(API.post).toHaveBeenCalledWith("config/open-logs"));
  });
});
