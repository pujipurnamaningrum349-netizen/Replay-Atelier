/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useLocaleStore } from "../../../i18n/localeStore.js";
import WeaponKillsView from "./WeaponKillsView.jsx";

const roundTimeline = [
  {
    round: 6,
    events: [
      {
        id: "e1", type: "kill", tick: 6000, round: 6, time_text: "00:09", can_record: true,
        attacker_name: "dreamk1ller", victim_name: "p1", weapon_name: "AWP", weapon_key: "awp",
        suggested_clip: { start_tick: 5600, end_tick: 6300 },
      },
      {
        id: "e2", type: "kill", tick: 8000, round: 6, time_text: "00:20", can_record: true,
        attacker_name: "dreamk1ller", victim_name: "p2", weapon_name: "AWP", weapon_key: "awp",
        suggested_clip: { start_tick: 7600, end_tick: 8300 },
      },
      {
        id: "e3", type: "kill", tick: 12000, round: 10, time_text: "00:36", can_record: true,
        attacker_name: "dreamk1ller", victim_name: "p3", weapon_name: "AWP", weapon_key: "awp",
        suggested_clip: { start_tick: 11600, end_tick: 12300 },
      },
    ],
  },
];

describe("WeaponKillsView partial selection", () => {
  beforeEach(() => {
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh", hydrated: true });
  });

  test("selects individual kills and enqueues either separate batch or merged subset", () => {
    const onAdd = vi.fn();
    const onAddEventsBatch = vi.fn();
    render(
      <WeaponKillsView
        roundTimeline={roundTimeline}
        focusedPlayer="dreamk1ller"
        demoFilename="demo.dem"
        mapName="de_dust2"
        queuedClientClipUids={new Set()}
        onAdd={onAdd}
        onAddEventsBatch={onAddEventsBatch}
      />,
    );

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[2]);

    fireEvent.click(screen.getByRole("button", { name: "合并已选入队 (2)" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0].kill_ticks).toEqual([6000, 12000]);
    expect(onAdd.mock.calls[0][0].client_clip_uid).toContain(":sel:6000-12000");

    fireEvent.click(screen.getByRole("button", { name: "全选本组" }));
    fireEvent.click(screen.getByRole("button", { name: "批量加入 (3)" }));
    expect(onAddEventsBatch).toHaveBeenCalledTimes(1);
    expect(onAddEventsBatch.mock.calls[0][0]).toHaveLength(3);
  });
});
