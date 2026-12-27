import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import RenderBoundary, { isChunkLoadError } from "./RenderBoundary.jsx";
import { useLocaleStore } from "../i18n/localeStore";

function Bomb({ message }) {
  throw new Error(message);
}

describe("RenderBoundary chunk recovery", () => {
  beforeEach(() => {
    sessionStorage.clear();
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
  });

  test("identifies dynamic module / chunk load errors and auto-reloads when idle", () => {
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module: /assets/GuidePage-abc.js"))).toBe(true);
    const reloadSpy = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, reload: reloadSpy },
      configurable: true,
    });
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <RenderBoundary route="/guide" recording={false}>
          <Bomb message="Failed to fetch dynamically imported module: /assets/GuidePage-abc.js" />
        </RenderBoundary>
      );
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status").textContent).toContain("正在自动加载最新页面资源");
    } finally {
      consoleErr.mockRestore();
    }
  });

  test("does not auto-reload while batch recording is active", () => {
    const reloadSpy = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, reload: reloadSpy },
      configurable: true,
    });
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <RenderBoundary route="/guide" recording={true}>
          <Bomb message="Failed to fetch dynamically imported module: /assets/GuidePage-abc.js" />
        </RenderBoundary>
      );
      expect(reloadSpy).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain("录制结束后再重新加载");
    } finally {
      consoleErr.mockRestore();
    }
  });

  test("auto-reloads once for unexpected render errors and stops within cooldown", () => {
    const reloadSpy = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, reload: reloadSpy },
      configurable: true,
    });
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const first = render(
        <RenderBoundary recording={false}>
          <Bomb message="boom" />
        </RenderBoundary>
      );
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status").textContent).toContain("自动刷新恢复");
      first.unmount();

      render(
        <RenderBoundary recording={false}>
          <Bomb message="boom" />
        </RenderBoundary>
      );
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("alert").textContent).toContain("boom");
    } finally {
      consoleErr.mockRestore();
    }
  });
});
