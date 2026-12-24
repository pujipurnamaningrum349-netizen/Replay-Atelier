/** @vitest-environment jsdom */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import SelectMenu from "./SelectMenu.jsx";

describe("SelectMenu option preview", () => {
  it("renders option prefix and updates preview card on hover and keyboard navigation", () => {
    render(
      <SelectMenu
        ariaLabel="天空材质"
        value="default"
        onChange={vi.fn()}
        renderOptionPrefix={(item) => (item.value === "default" ? null : <span data-testid={`thumb-${item.value}`} />)}
        renderOptionPreview={(item, { selected }) => (
          item.value === "default"
            ? null
            : <div data-testid="option-preview">{`${item.label}${selected ? " (当前)" : ""}`}</div>
        )}
      >
        <option value="default">原地图天空</option>
        <option value="cartoon">Cartoon</option>
        <option value="cartoon3">Cartoon 3</option>
      </SelectMenu>,
    );

    const trigger = screen.getAllByRole("combobox").find((el) => el.tagName === "BUTTON");
    fireEvent.click(trigger);

    // default 无预览
    expect(screen.queryByTestId("option-preview")).toBeNull();
    expect(screen.getByTestId("thumb-cartoon")).toBeTruthy();

    // 鼠标悬停到 Cartoon 3 显示对应预览
    const listbox = screen.getByRole("listbox");
    fireEvent.mouseEnter(within(listbox).getByRole("option", { name: "Cartoon 3" }));
    expect(screen.getByTestId("option-preview").textContent).toBe("Cartoon 3");

    // 键盘上移切到 Cartoon
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(screen.getByTestId("option-preview").textContent).toBe("Cartoon");

    // 键盘再上移回到 default，预览自动隐藏
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(screen.queryByTestId("option-preview")).toBeNull();

    // 再移到 Cartoon 3 并按 Escape 关闭
    fireEvent.mouseEnter(within(listbox).getByRole("option", { name: "Cartoon 3" }));
    expect(screen.getByTestId("option-preview")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("option-preview")).toBeNull();
  });
});
