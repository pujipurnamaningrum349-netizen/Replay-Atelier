import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import UpdateCheckModal from "./UpdateCheckModal";

vi.mock("../api/api.js", () => ({ default: { get: () => new Promise(() => {}) } }));
vi.mock("../i18n/useT.js", () => ({
  useT: () => (key, data) => data?.host || key,
}));
afterEach(cleanup);

const asset = "https://github.com/org/app/releases/download/v2.9.9/Replay-Atelier-Setup-2.9.9.exe";
const info = {
  status: "downloading", latest_version: "2.9.9", update_repo: "org/app",
  setup_url: "https://mirror.example/" + asset,
  update_via_mirror: "https://metadata.example",
};

it("shows verification before transfer without a fictitious 0%", () => {
  render(<UpdateCheckModal open info={{ ...info, progress: { phase: "verifying" } }} />);
  expect(screen.getByText("dialog.updateVerifying")).toBeTruthy();
  expect(screen.queryByText(/0%/)).toBeNull();
});

it("keeps the saved progress visible while comparing sources", () => {
  const progress = { phase: "testing", downloaded_bytes: 1048576, total_bytes: 2097152, percent: 50 };
  render(<UpdateCheckModal open info={{ ...info, progress }} />);
  expect(screen.getByText("dialog.updateTestingSources")).toBeTruthy();
  expect(screen.getByText(/1.0 MB.*50%/)).toBeTruthy();
  expect(screen.queryByText(/metadata\.example/)).toBeNull();
});

it("shows active sources and combined speed during parallel transfer", () => {
  const progress = { phase: "parallel", parallel_hosts: ["github.com", "mirror.example"], bytes_per_second: 8388608 };
  render(<UpdateCheckModal open info={{ ...info, progress }} />);
  expect(screen.getByText("dialog.updateParallel")).toBeTruthy();
  expect(screen.getByText("github.com · mirror.example")).toBeTruthy();
  expect(screen.getByText("8.0 MB/s")).toBeTruthy();
});

it("shows the transfer source, speed, tiny progress and browser handoff", () => {
  const cancel = vi.fn();
  const progress = {
    source: "mirror.example", bytes_per_second: 4096, downloaded_bytes: 8192,
    total_bytes: 404945920, percent: 0, phase: "transferring",
  };
  render(<UpdateCheckModal open info={{ ...info, progress }} onCancel={cancel} />);
  expect(screen.getByText("mirror.example")).toBeTruthy();
  expect(screen.queryByText(/metadata\.example/)).toBeNull();
  expect(screen.getByText("4.0 KB/s")).toBeTruthy();
  expect(screen.getByText(/8.0 KB.*<0.1%/)).toBeTruthy();
  const link = screen.getByRole("link", { name: "dialog.updateSwitchBrowser" });
  expect(link.href).toBe(asset);
  link.addEventListener("click", event => event.preventDefault());
  fireEvent.click(link);
  expect(cancel).toHaveBeenCalledOnce();
});

it("does not construct a browser link for a different version or during a forced transfer", () => {
  for (const override of [{ latest_version: "2.9.8" }, { update_mode: "force" }]) {
    const view = render(<UpdateCheckModal open info={{ ...info, ...override }} />);
    expect(screen.queryByText("dialog.updateSwitchBrowser")).toBeNull();
    view.unmount();
  }
});
