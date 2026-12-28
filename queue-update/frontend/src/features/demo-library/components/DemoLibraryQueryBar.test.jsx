import {fireEvent,render,screen} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import DemoLibraryQueryBar from "./DemoLibraryQueryBar";

it("switches map labels without changing the stored map filter",()=>{
  localStorage.removeItem("atelier.mapLanguage");
  const update=vi.fn();
  const view=render(<DemoLibraryQueryBar libraryAdvFilters={{mapName:"de_mirage",status:"all"}} setLibraryAdvFilters={update} sortKey="date" sortDir="desc"/>);
  const menu=view.container.querySelector('option[value="de_mirage"]').parentElement;
  expect(menu.querySelector('option[value="de_dust2"]').textContent).toBe("Dust II");
  expect(menu.selectedOptions[0].textContent).toBe("Mirage");
  fireEvent.change(menu,{target:{value:"toggle-language"}});
  expect(menu.selectedOptions[0].textContent).toBe("荒漠迷城");
  expect(menu.value).toBe("de_mirage");
  expect(update).not.toHaveBeenCalled();
  expect(localStorage.getItem("atelier.mapLanguage")).toBe("zh");
  fireEvent.change(menu,{target:{value:"de_inferno"}});
  expect(update.mock.calls[0][0]({}).mapName).toBe("de_inferno");
  expect(screen.getByRole("searchbox").placeholder).toMatch(/玩家|Player/);
});
