/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import { useLocaleStore } from "../i18n/localeStore.js";
import Cs2LaunchConsoleFields from "./Cs2LaunchConsoleFields.jsx";

function Harness() {
  const [launchArgs, setLaunchArgs] = useState("-fullscreen\n-high");
  const [consoleLines, setConsoleLines] = useState("fps_max 0\ncl_demo_predict 0\nengine_no_focus_sleep 0");

  return (
    <div className="@container/params">
      <output data-testid="stored">{consoleLines}</output>
      <Cs2LaunchConsoleFields
        cs2ExtraLaunchArgs={launchArgs}
        onCs2ExtraLaunchArgsChange={setLaunchArgs}
        recordInjectConsoleLines={consoleLines}
        onRecordInjectConsoleLinesChange={setConsoleLines}
      />
    </div>
  );
}

describe("Cs2LaunchConsoleFields command manager", () => {
  beforeEach(() => {
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh", hydrated: true, persistenceError: null });
  });

  it("shows counts, filters each command list, and removes the original matched item", () => {
    render(<Harness />);

    expect(screen.getByText("5 条内置 · 2 条自定义")).toBeTruthy();
    expect(screen.getByText("3 条命令")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("搜索启动参数…"), { target: { value: "high" } });
    expect(screen.getByText("-high")).toBeTruthy();
    expect(screen.queryByText("-fullscreen")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "移除启动项 -high" }));
    expect(screen.getByText("5 条内置 · 1 条自定义")).toBeTruthy();
    expect(screen.getByText("没有匹配的命令")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("搜索指令或注释…"), { target: { value: "predict" } });
    expect(screen.getByText("cl_demo_predict 0")).toBeTruthy();
    expect(screen.queryByText("fps_max 0")).toBeNull();
  });
  it("pairs notes with commands, filters by note, and saves comments as ignored lines", () => {
    render(<Harness />);
    expect(screen.getByText("取消游戏帧率上限")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("输入控制台指令"), { target: { value: "fps_max 120" } });
    const note = screen.getByLabelText("注释（选填）");
    fireEvent.change(note, { target: { value: "自定义上限\u2028不执行" } });
    fireEvent.keyDown(note, { key: "Enter" });
    const stored = () => screen.getByTestId("stored").textContent;
    expect(stored()).toContain("# 自定义上限 不执行\nfps_max 120");
    expect(screen.getByText("4 条命令")).toBeTruthy();
    fireEvent.click(screen.getByText("自定义上限 不执行"));
    const input = screen.getByRole("textbox", { name: "编辑注释 fps_max 120" });
    fireEvent.change(input, { target: { value: "限定帧率" } });
    fireEvent.blur(input);
    expect(stored()).toContain("# 限定帧率\nfps_max 120");
    fireEvent.change(screen.getByLabelText("搜索指令或注释…"), { target: { value: "限定" } });
    expect(screen.queryByText("fps_max 0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "移除指令 fps_max 120" }));
    expect(stored()).toBe("fps_max 0\ncl_demo_predict 0\nengine_no_focus_sleep 0");
  });

  it("cancels editing existing notes without modifying the command", () => {
    render(<Cs2LaunchConsoleFields recordInjectConsoleLines={"// 画面设置\n# 自定义上限\nfps_max 60"} />);
    fireEvent.click(screen.getByText("画面设置 · 自定义上限"));
    const input = screen.getByRole("textbox", { name: "编辑注释 fps_max 60" });
    fireEvent.change(input, { target: { value: "放弃修改" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByText("画面设置 · 自定义上限")).toBeTruthy();
    expect(screen.getByText("1 条命令")).toBeTruthy();
  });
});
