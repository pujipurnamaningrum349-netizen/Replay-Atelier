import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useLocaleStore } from "../../../i18n/localeStore.js";
import { useMapLanguageStore } from "../../../i18n/mapLanguageStore.js";
import DemoLibraryQueryBar from "./DemoLibraryQueryBar";

afterEach(() => {
  localStorage.removeItem("atelier.mapLanguage");
  act(() => {
    useMapLanguageStore.getState().setMapLanguage("auto");
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
  });
});

it("follows interface language by default and honors explicit map language overrides", () => {
  act(() => {
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
    useMapLanguageStore.getState().setMapLanguage("auto");
  });
  const update = vi.fn();
  const view = render(
    <DemoLibraryQueryBar
      libraryAdvFilters={{ mapName: "de_mirage", status: "all" }}
      setLibraryAdvFilters={update}
      sortKey="date"
      sortDir="desc"
    />,
  );
  const menu = view.container.querySelector('option[value="de_mirage"]').parentElement;
  expect(menu.querySelector('option[value="toggle-language"]')).toBeNull();
  expect(menu.querySelector('option[value="de_dust2"]').textContent).toBe("炙热沙城Ⅱ");
  expect(menu.selectedOptions[0].textContent).toBe("荒漠迷城");

  act(() => {
    useLocaleStore.setState({ locale: "en", effectiveLocale: "en" });
  });
  expect(menu.querySelector('option[value="de_dust2"]').textContent).toBe("Dust II");
  expect(menu.selectedOptions[0].textContent).toBe("Mirage");

  act(() => {
    useMapLanguageStore.getState().setMapLanguage("zh");
  });
  expect(menu.selectedOptions[0].textContent).toBe("荒漠迷城");
  expect(localStorage.getItem("atelier.mapLanguage")).toBe("zh");
  expect(menu.value).toBe("de_mirage");
  expect(update).not.toHaveBeenCalled();

  fireEvent.change(menu, { target: { value: "de_inferno" } });
  expect(update.mock.calls[0][0]({}).mapName).toBe("de_inferno");
  expect(screen.getByRole("searchbox").placeholder).toMatch(/玩家|Player/);
});
