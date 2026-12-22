import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLocaleStore } from "../i18n/localeStore";
import { reportSetting, useSettingNotice } from "../stores/settingNotice";
import { useRecordingPreferences } from "../stores/recordingPreferences";
import { RecordAgainPolicyBanner } from "./montage/RecordAgainPolicyBanner";
import SettingNotice from "./SettingNotice";

beforeEach(() => {
  useLocaleStore.setState({ effectiveLocale: "zh" });
  useSettingNotice.setState({ notice: null });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it("stays quiet on mount and refreshes the timeout with every save", () => {
  render(<SettingNotice />);
  expect(screen.queryByRole("status")).toBeNull();
  act(() => reportSetting("界面主题"));
  act(() => vi.advanceTimersByTime(1200));
  act(() => reportSetting("界面主题"));
  act(() => vi.advanceTimersByTime(1200));
  expect(screen.getByRole("status").textContent).toBe("界面主题 · 已保存");
  act(() => vi.advanceTimersByTime(600));
  expect(screen.queryByRole("status")).toBeNull();
  act(() => reportSetting("录制预设", "error"));
  expect(screen.getByRole("alert").textContent).toContain("保存失败");
  act(() => reportSetting("录制偏好", "session"));
  expect(screen.getByRole("alert").textContent).toContain("仅本次生效");
});

it("hides both record again banners without changing the deletion rule", () => {
  useRecordingPreferences.setState({ recordAgainDeleteOld: "ask", showRecordAgainHint: true });
  render(<><RecordAgainPolicyBanner /><RecordAgainPolicyBanner testId="queue-reminder" /></>);
  fireEvent.click(screen.getAllByText("不再提示")[0]);
  expect(screen.queryByText("不再提示")).toBeNull();
  expect(JSON.parse(localStorage.getItem("atelier.recording.preferences.v1"))).toMatchObject({
    recordAgainDeleteOld: "ask", showRecordAgainHint: false,
  });
  act(() => useRecordingPreferences.getState().update("showRecordAgainHint", true));
  expect(screen.getAllByText("不再提示")).toHaveLength(2);
});

it("starts in light mode and remembers both theme choices on reload", async () => {
  for (const expected of ["light", "dark", "light"]) {
    vi.resetModules();
    const { useThemeStore } = await import("../stores/themeStore");
    expect(useThemeStore.getState().theme).toBe(expected);
    useThemeStore.getState().toggleTheme();
  }
});
