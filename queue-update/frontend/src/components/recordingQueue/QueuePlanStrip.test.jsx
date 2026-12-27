import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { AppShellProvider } from "../../context/AppShellContext";
import { useLocaleStore } from "../../i18n/localeStore";
import QueuePlanStrip from "./QueuePlanStrip";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { buildRecordingQueueRequestsFromQueue } from "../../utils/recordingBatch";

test.each([
  ["all_kills", "击杀", "killer", "victim", "受害者视角"],
  ["all_deaths", "死亡", "victim", "killer", "击杀者视角"],
])("%s shows every planned shot in playback order on expansion", (kind, action, main, replay, pov) => {
  useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
  const item = {
    clipData: { category: "compilation", compilation_kind: kind },
    pacing_override: { victim_pov: true, killer_pov: true, group_victim_replays: true, group_killer_replays: true },
  };
  const shot = (round, perspective, ticks, name) => ({
    round, perspective, anchor_ticks: ticks, target_player_name: name,
    start_tick: ticks[0] - 64, end_tick: ticks.at(-1) + 64,
  });
  const segments = [
    shot(1, main, [1000, 1064], "me"), shot(2, main, [1300], "me"),
    shot(1, replay, [1000], "A"), shot(1, replay, [1064], "B"), shot(2, replay, [1300], "C"),
  ];
  for (let i = 0; i < 26; i += 1) {
    const tick = 3000 + i * 2000;
    segments.push(shot(i + 3, main, [tick], "me"), shot(i + 3, replay, [tick], `Player-${i}`));
  }
  const preview = (active_segments) => <QueuePlanStrip item={item} roundPlan={{
    status: "ready", plan: { tick_rate: 64, active_segments },
  }} />;
  const view = render(preview(segments));
  const labels = () => screen.getAllByRole("listitem").map((row) => row.title);
  const firstSix = [`${action} 1–2`, `${action} 3`, `${pov} · A`, `${pov} · B`, `${pov} · C`, `${action} 4`];
  expect(labels()).toEqual(firstSix);
  const button = screen.getByRole("button", { name: "展开余下 51 项" });
  expect(button.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(button);
  expect(labels()).toHaveLength(57);
  expect(labels().slice(5)).toEqual(Array.from({ length: 26 }, (_, i) => [
    `${action} ${i + 4}`, `${pov} · Player-${i}`,
  ]).flat());
  fireEvent.click(screen.getByRole("button", { name: "收起" }));
  expect(labels()).toEqual(firstSix);
  view.rerender(preview(segments.slice(0, 6)));
  expect(screen.queryByRole("button")).toBeNull();
});

test("a four-kill clip offers four toggles and cuts across a deselected kill", () => {
  useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
  const item = {
    id: "test-four-kills",
    demoPath: "C:/demos/source.dem",
    demoFilename: "source.dem",
    targetPlayer: "Player",
    targetSteamId: "1",
    clipData: {
      category: "highlight", round: 7, tick_rate: 64, kill_count: 4,
      kill_ticks: [1000, 1050, 1100, 1200],
      victims: ["A", "B", "C", "D"],
    },
  };
  const pacing = { max_gap_sec: 12, pre_first_sec: 2, post_last_sec: 2 };
  function Preview() {
    const queued = useRecordingQueue((s) => s.queue[0]);
    return <QueuePlanStrip item={queued} globalPacing={pacing} canSelectKills />;
  }
  useRecordingQueue.setState({ queue: [item] });
  const view = render(<Preview />);
  try {
    const kill = (n) => screen.getByRole("button", { name: new RegExp("^击杀 " + n + " ") });
    const segments = () => screen.getAllByRole("listitem").filter((element) => element.title.startsWith("录制段"));
    expect(screen.getAllByRole("button")).toHaveLength(4);
    expect(segments()).toHaveLength(1);
    fireEvent.click(kill(2));
    expect(kill(2).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("已选 3 / 4")).toBeTruthy();
    expect(segments()).toHaveLength(2);
    const [request] = buildRecordingQueueRequestsFromQueue(useRecordingQueue.getState().queue, pacing, [], [], []);
    expect(request.omitted_kill_ticks).toEqual([1050]);
    expect(request.events.map(({ tick, victim }) => [tick, victim.name])).toEqual([[1000, "A"], [1100, "C"], [1200, "D"]]);

    fireEvent.click(kill(1));
    fireEvent.click(kill(3));
    expect(kill(4).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(kill(4));
    expect(kill(4).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(kill(2));
    expect(kill(2).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("已选 2 / 4")).toBeTruthy();
  } finally {
    view.unmount();
    useRecordingQueue.setState({ queue: [] });
  }
});

test("makes timeline_kill xray split and victim POV blocks draggable and persists reorder", () => {
  useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
  const item = {
    id: "tl-drag-test",
    demoPath: "C:/demos/source.dem",
    demoFilename: "source.dem",
    targetPlayer: "dreamk1ller",
    targetSteamId: "76561199229363729",
    clipData: {
      category: "highlight",
      timeline_source: "round_timeline_event",
      timeline_record_kind: "kill",
      round: 18,
      tick_rate: 64,
      kill_count: 1,
      kill_ticks: [95189],
      victims: ["Duuu u"],
    },
    pacing_override: { victim_pov: true, xray_split_mode: "off_then_on" },
  };
  const roundPlan = {
    status: "ready",
    plan: {
      tick_rate: 64,
      estimated_duration_sec: 14,
      active_segments: [
        { segment_index: 0, source_type: "kill", perspective: "killer", anchor_ticks: [95189], start_tick: 94997, end_tick: 95253, target_player_name: "dreamk1ller", xray_override: false, pacing_key: "95189:xray0" },
        { segment_index: 1, source_type: "kill", perspective: "killer", anchor_ticks: [95189], start_tick: 94997, end_tick: 95253, target_player_name: "dreamk1ller", xray_override: true, pacing_key: "95189:xray1" },
        { segment_index: 2, source_type: "kill", perspective: "victim", anchor_ticks: [95189], start_tick: 94997, end_tick: 95381, target_player_name: "Duuu u", xray_override: null, pacing_key: "victim:76561199756700054:95189" },
      ],
    },
  };
  function DragPreview() {
    const queued = useRecordingQueue((s) => s.queue[0]);
    return <QueuePlanStrip item={queued} globalPacing={{}} roundPlan={roundPlan} canEditSegments />;
  }
  useRecordingQueue.setState({ queue: [item] });
  const view = render(<DragPreview />);
  try {
    const listItems = screen.getAllByRole("listitem");
    expect(listItems.map((el) => el.title)).toEqual([
      "击杀 1 · 无 X 光",
      "击杀 1 · 有 X 光",
      "受害者视角 · Duuu u",
    ]);
    expect(listItems.every((el) => el.getAttribute("draggable") === "true")).toBe(true);
    expect(screen.getByText(/拖动片段排序/)).toBeTruthy();

    listItems.forEach((el, idx) => {
      el.getBoundingClientRect = () => ({ left: idx * 110, right: idx * 110 + 100, top: 0, bottom: 40, width: 100, height: 40 });
    });
    const list = listItems[0].parentElement;
    const dataTransfer = { effectAllowed: "", dropEffect: "", setData() {} };
    fireEvent.dragStart(listItems[2], { dataTransfer });
    const dragOverEvent = createEvent.dragOver(list, { dataTransfer });
    Object.assign(dragOverEvent, { clientX: 5, clientY: 20 });
    fireEvent(list, dragOverEvent);
    const dropEvent = createEvent.drop(list, { dataTransfer });
    Object.assign(dropEvent, { clientX: 5, clientY: 20 });
    fireEvent(list, dropEvent);

    const updated = useRecordingQueue.getState().queue[0];
    expect(updated?.segmentLayout?.montage?.order).toEqual([
      "victim:76561199756700054:95189",
      "95189:xray0",
      "95189:xray1",
    ]);
  } finally {
    view.unmount();
    useRecordingQueue.setState({ queue: [] });
  }
});

test("supports continuous kill range selectors and full-round enqueue from AppShell", () => {
  useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
  const roundRow = { round_number: 7, start_tick: 800, end_tick: 2000 };
  const handleAddTimelineRoundToQueue = vi.fn();
  const item = {
    id: "test-kill-range",
    demoPath: "C:/demos/source.dem",
    demoFilename: "source.dem",
    targetPlayer: "Player",
    targetSteamId: "1",
    clipData: {
      category: "highlight",
      round: 7,
      tick_rate: 64,
      kill_count: 4,
      kill_ticks: [1000, 1200, 1400, 1600],
      victims: ["A", "B", "C", "D"],
    },
  };
  const pacing = { max_gap_sec: 12, pre_first_sec: 2, post_last_sec: 2 };
  function Preview() {
    const queued = useRecordingQueue((s) => s.queue[0]);
    return (
      <AppShellProvider value={{ roundTimeline: [roundRow], handleAddTimelineRoundToQueue }}>
        <QueuePlanStrip item={queued} globalPacing={pacing} canSelectKills />
      </AppShellProvider>
    );
  }
  useRecordingQueue.setState({ queue: [item] });
  const view = render(<Preview />);
  try {
    const fromSelect = screen.getByLabelText("起始击杀");
    const toSelect = screen.getByLabelText("结束击杀");

    // Pick kill 2 -> kill 3 continuously (omitting kills 1 and 4)
    fireEvent.change(fromSelect, { target: { value: "1" } });
    fireEvent.change(toSelect, { target: { value: "2" } });
    expect(screen.getByText("已选 2 / 4")).toBeTruthy();

    const [request] = buildRecordingQueueRequestsFromQueue(useRecordingQueue.getState().queue, pacing, [], [], []);
    expect(request.omitted_kill_ticks).toEqual([1000, 1600]);
    expect(request.events.map((ev) => ev.tick)).toEqual([1200, 1400]);

    // Reset back to 1st -> last kill in 1 click
    fireEvent.click(screen.getByRole("button", { name: "第 1 杀 → 末杀" }));
    expect(screen.getByText("已选 4 / 4")).toBeTruthy();

    // Enqueue the entire matching round in 1 click
    fireEvent.click(screen.getByRole("button", { name: "+ 录整回合" }));
    expect(handleAddTimelineRoundToQueue).toHaveBeenCalledWith(roundRow);
  } finally {
    view.unmount();
    useRecordingQueue.setState({ queue: [] });
  }
});

test("does not flash pre/post padding blocks while editable round plan is loading", () => {
  useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh" });
  const item = {
    id: "loading-flash-guard",
    clipData: {
      category: "highlight",
      round: 5,
      tick_rate: 64,
      kill_count: 2,
      kill_ticks: [1000, 1500],
      victims: ["A", "B"],
    },
  };
  render(
    <QueuePlanStrip
      item={item}
      globalPacing={{ pre_first_sec: 3, post_last_sec: 3, max_gap_sec: 12 }}
      canSelectKills
      canEditSegments
      roundPlan={{ status: "loading", plan: undefined }}
    />,
  );
  expect(screen.queryByText("前留白")).toBeNull();
  expect(screen.queryByText("后留白")).toBeNull();
});
