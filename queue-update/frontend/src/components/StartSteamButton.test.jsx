import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import API from "../api/api.js";
import StartSteamButton from "./StartSteamButton.jsx";

vi.mock("../api/api.js", () => ({ default: { post: vi.fn() } }));
vi.mock("../i18n/localeStore.js", () => ({ useLocaleStore: () => "zh" }));

it("opens only on click, ignores repeated clicks and rechecks readiness", async () => {
  const ready = vi.fn();
  let finish;
  API.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<StartSteamButton onReady={ready} />);
  expect(API.post).not.toHaveBeenCalled();
  const button = screen.getByRole("button", { name: "启动 Steam" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(API.post).toHaveBeenCalledOnce();
  expect(API.post).toHaveBeenCalledWith("/app/start-steam", {}, {timeout: 20000});
  expect(ready).not.toHaveBeenCalled();
  await act(async () => finish({ data: { steam_running: true } }));
  expect(ready).toHaveBeenCalledOnce();
  expect(button.disabled).toBe(false);
  API.post.mockResolvedValueOnce({data: {steam_running: false}});
  await act(async () => fireEvent.click(button));
  expect(screen.getByRole("status").textContent).toContain("重新检测");
  expect(ready).toHaveBeenCalledOnce();
});
