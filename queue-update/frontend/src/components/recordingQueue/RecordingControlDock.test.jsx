/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import RecordingControlDock from "./RecordingControlDock.jsx";

vi.mock("../../i18n/useT.js", () => ({
  useT: () => (key) => key,
}));

describe("RecordingControlDock", () => {
  it("schedules waiting drafts once without changing the automatic preference", () => {
    const next = vi.fn(), toggle = vi.fn();
    const props = {queueLength: 2, batchRecording: true, autoNext:true, waitingDrafts:true,
      onScheduleNext:next, onToggleAutoNext:toggle, steamRunning:true};
    const view=render(<RecordingControlDock {...props}/>);
    fireEvent.click(screen.getByRole("button",{name:/接着录这批|Record next/}));
    expect(next).toHaveBeenCalledTimes(1);
    view.rerender(<RecordingControlDock {...props} nextScheduled/>);
    fireEvent.click(screen.getByRole("button",{name:/取消本次接续|Cancel next batch/}));
    expect(next).toHaveBeenCalledTimes(2);
    expect(toggle).not.toHaveBeenCalled();
  });

  it.each([null, "unknown"])("does not report ready during an unconfirmed Steam check (%s)", (steamRunning) => {
    render(<RecordingControlDock queueLength={1} totalEstimateSec={30} steamRunning={steamRunning} />);
    expect(screen.queryByText("queue.dockStatusReady")).toBeNull();
    expect(screen.getByRole("button", { name: "queue.btnStartRecording" }).disabled).toBe(true);
  });
  it("gives the entire dock one translucent background matching the search bar", () => {
    render(
      <RecordingControlDock
        queueLength={7}
        steamRunning={true}
        totalEstimateSec={60}
        batchRecording={false}
        onStart={vi.fn()}
        onAbort={vi.fn()}
        onClear={vi.fn()}
        disabledStart={false}
        obsConfigured
      />,
    );

    const dock = screen.getByTestId("recording-control-dock");
    const statusTray = screen.getByTestId("recording-control-status-tray");
    const actionTray = screen.getByTestId("recording-control-action-tray");
    const startButton = screen.getByRole("button", { name: "queue.btnStartRecording" });

    const ready = screen.getByText("queue.dockStatusReady");
    expect(ready.className).toContain("text-cs2-emerald-on-surface");
    expect(ready.firstElementChild.className).toContain("bg-current");
    expect(dock.className).not.toContain("border-t");
    expect(dock.className).toContain("w-full");
    expect(dock.className).toContain("rounded-lg");
    expect(dock.className).toContain("border-cs2-border-subtle");
    expect(dock.className).toContain("bg-cs2-bg-card/95");
    expect(dock.className).not.toContain("backdrop-blur-md");
    for (const tray of [statusTray, actionTray]) {
      expect(tray.className).not.toContain("rounded-lg");
      expect(tray.className).not.toContain("border-cs2-border");
      expect(tray.className).not.toContain("bg-cs2-bg-card");
      expect(tray.className).not.toContain("backdrop-blur-md");
    }
    expect(actionTray.className).not.toContain("shadow");
    expect(actionTray.className).toContain("flex-wrap");
    expect(startButton.className).not.toContain("shadow");
    expect(startButton.querySelector("svg").getAttribute("class")).toContain("h-3.5 w-3.5");
    expect(screen.getByRole("button", { name: "queue.btnStop" }).querySelector("svg").getAttribute("class")).toContain("h-3.5 w-3.5");
    expect(screen.getByRole("button", { name: "queue.btnClear" }).querySelector("svg").getAttribute("class")).toContain("h-3.5 w-3.5");
  });

  it("shows both Recording and Ready statuses simultaneously when queued items wait during active recording", () => {
    render(
      <RecordingControlDock
        queueLength={2}
        totalEstimateSec={21}
        batchRecording={true}
        steamRunning={true}
        onStart={vi.fn()}
        onAbort={vi.fn()}
        onClear={vi.fn()}
        disabledStart={true}
        obsConfigured
      />,
    );

    expect(screen.getByText("queue.dockStatusRecording")).toBeTruthy();
    expect(screen.getByText("queue.dockStatusReady")).toBeTruthy();
    const startBtn = screen.getByRole("button", { name: "queue.btnStartRecording" });
    expect(startBtn.disabled).toBe(false);
  });

  it("shows Steam offline warning instead of Ready when steamRunning is false", () => {
    render(
      <RecordingControlDock
        queueLength={3}
        totalEstimateSec={20}
        batchRecording={false}
        steamRunning={false}
        onStart={vi.fn()}
        onAbort={vi.fn()}
        onClear={vi.fn()}
        disabledStart
      />,
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("queue.dockStatusSteamOffline");
    expect(status.className).toContain("text-cs2-amber-on-surface");
    expect(screen.queryByText("queue.dockStatusReady")).toBeNull();
  });

  it.each(["hlae", "obs"])("wraps weather with auto-save for %s and keeps errors out of the controls", engine => {
    const onSaveDefault = vi.fn();
    const onChange = vi.fn();
    render(<RecordingControlDock queueLength={1} totalEstimateSec={12} steamRunning
      captureSettings={{ engine, hlaeFps: 120, frameLayout: "source", onSaveDefault, saveError: true }}
      mapAppearance={{ value: "snow", onChange }}
    />);
    const group = screen.getByTestId("queue-map-appearance-control").parentElement;
    const save = screen.getByRole("button", { name: "queue.captureSaveDefault" });
    expect(group.contains(save)).toBe(true);
    expect(group.contains(screen.getByRole("alert"))).toBe(false);
    screen.getByRole("radio", { name: "record.weatherEffectSleet" }).click();
    expect(onChange).toHaveBeenCalledWith("sleet");
    save.click();
    expect(onSaveDefault).toHaveBeenCalledOnce();
  });

  it("renders map appearance selector and compatibility warning", () => {
    const onChange = vi.fn();
    render(
      <RecordingControlDock
        queueLength={1}
        totalEstimateSec={19}
        batchRecording={false}
        steamRunning={true}
        onStart={vi.fn()}
        onAbort={vi.fn()}
        onClear={vi.fn()}
        disabledStart={false}
        mapAppearance={{
          value: "rain",
          onChange,
          warning: "Mirage 的雨天资源已过期",
        }}
      />,
    );
    expect(screen.getByTestId("queue-map-appearance-control")).toBeTruthy();
    expect(screen.getByText("Mirage 的雨天资源已过期")).toBeTruthy();
    screen.getByRole("radio", { name: "queue.mapAppearanceWaxed" }).click();
    expect(onChange).toHaveBeenCalledWith("waxed_reflection");
  });

  it("lets Start Recording emit a blocked reason toast instead of blocking click silently", () => {
    const onStart = vi.fn();
    const onStartBlocked = vi.fn();
    render(
      <RecordingControlDock
        queueLength={1}
        totalEstimateSec={12}
        batchRecording={false}
        steamRunning={false}
        disabledStart={true}
        disabledStartReason="请先启动并登录 Steam"
        onStart={onStart}
        onStartBlocked={onStartBlocked}
        onAbort={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("recording-start-disabled-reason")).toBeNull();
    const startBtn = screen.getByRole("button", { name: "queue.btnStartRecording" });
    expect(startBtn.disabled).toBe(false);
    expect(startBtn.getAttribute("aria-disabled")).toBe("true");
    expect(startBtn.getAttribute("title")).toBe("请先启动并登录 Steam");
    startBtn.click();
    expect(onStart).not.toHaveBeenCalled();
    expect(onStartBlocked).toHaveBeenCalledWith("请先启动并登录 Steam");
  });
});
