/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import RecordingControlDock from "./RecordingControlDock.jsx";

vi.mock("../../i18n/useT.js", () => ({
  useT: () => (key) => key,
}));

describe("RecordingControlDock", () => {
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
    expect(dock.className).toContain("bg-cs2-bg-card/90");
    expect(dock.className).toContain("backdrop-blur-md");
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
});
