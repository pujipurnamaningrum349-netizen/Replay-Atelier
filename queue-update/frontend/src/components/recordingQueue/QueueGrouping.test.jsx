import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { useLocaleStore } from "../../i18n/localeStore";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { useQueueNotices } from "../../stores/queueNotices";
import { buildRecordingQueueRequestsFromQueue } from "../../utils/recordingBatch";
import QueueInspectorPanel from "./QueueInspectorPanel";
import QueuePlanStrip from "./QueuePlanStrip";
import QueueWorkspaceRow from "./QueueWorkspaceRow";

const sample = {
  id: "ace", targetPlayer: "Player", demoFilename: "ace.dem", demoPath: "C:/test/ace.dem",
  demoHasPlayerKeyboardInput: false,
  clipData: { category: "highlight", round: 7, tick_rate: 64, kill_count: 5,
    kill_ticks: [1000, 1100, 2200, 3400, 3500], victims: ["A", "B", "C", "D", "E"] },
  killTransitions: { "1100:2200": { after_tick: 1100, before_tick: 2200, style: "fade_black" } },
};
const request = () => buildRecordingQueueRequestsFromQueue(useRecordingQueue.getState().queue, {}, [], [], [])[0];
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
const select = (name) => fireEvent.click(screen.getByRole("radio", { name }));
function View() {
  const item = useRecordingQueue((s) => s.queue[0]);
  return <>
    <QueueWorkspaceRow item={item} globalPacing={{}} />
    <QueueInspectorPanel selectedItem={item} canSelectKills canEditSegments />
  </>;
}
beforeEach(() => {
  useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh", hydrated: true });
  useQueueNotices.getState().setHidden(false);
  useRecordingQueue.setState({ queue: [], globalPacing: {} });
  useRecordingQueue.getState().addToQueue(sample);
});
test("starts smart, does not merge by clicking numbers, and toggles merge via connector showing 合并", () => {
  render(<View />);
  expect(request().kill_joins).toBeUndefined();
  expect(screen.getAllByRole("radio", { name: /^(智能合并|全部分开|全部连录)$/ }))
    .toEqual(["智能合并", "全部分开", "全部连录"].map(name => screen.getByRole("radio", { name })));
  select("全部分开");
  expect(request().kill_joins).toEqual([]);
  const grouping = screen.getByRole("group", { name: /点击编号可单独设置该段前后留白/ });
  expect(screen.queryByRole("button", { name: /选择连录端点/ })).toBeNull();
  const nodeOne = [...grouping.querySelectorAll("span")].find((el) => el.textContent === "1");
  const nodeTwo = [...grouping.querySelectorAll("span")].find((el) => el.textContent === "2");
  fireEvent.click(nodeOne);
  fireEvent.click(nodeTwo);
  expect(request().kill_joins).toEqual([]);
  const link23 = screen.getByRole("button", { name: /连录第 2、3 杀/ });
  expect(link23.textContent).not.toContain("合并");
  fireEvent.click(link23);
  expect(request().kill_joins).toEqual([[1100,2200]]);
  expect(request().kill_transitions).toEqual([]);
  const merged23 = screen.getByRole("button", { name: /分开第 2、3 杀/ });
  expect(merged23.textContent).toContain("合并");
  fireEvent.click(screen.getByRole("button", { name: /连录第 3、4 杀/ }));
  expect(request().kill_joins).toEqual([[1100,2200], [2200,3400]]);
  click(/分开第 2、3 杀/);
  expect(request().kill_joins).toEqual([[2200,3400]]);
  expect(request().kill_transitions).toHaveLength(1);
  expect(screen.getByRole("button", { name: /连录第 2、3 杀/ }).textContent).not.toContain("合并");
  expect(screen.getByRole("button", { name: /分开第 3、4 杀/ }).textContent).toContain("合并");
  select("全部连录");
  expect(request().kill_joins).toHaveLength(4);
  click(/^击杀 3 · C/);
  expect(request().kill_joins).toEqual([[1000,1100],[3400,3500]]);
  select("智能合并");
  expect(request().kill_joins).toBeUndefined();
  expect(screen.getAllByRole("radio", { name: /^(智能合并|全部分开|全部连录)$/ }))
    .toEqual(["智能合并", "全部分开", "全部连录"].map(name => screen.getByRole("radio", { name })));
  select("全部分开");
  expect(request().kill_joins).toEqual([]);
});
test("extra clips keep their independent selections; never join across rounds", () => {
  useRecordingQueue.setState({ queue: [{ ...sample, killGrouping: "all", separateKills: true,
    keepKillMontage: true, omittedFragmentTicks: [1100], clipData: { ...sample.clipData,
      category: "compilation", compilation_kind: "all_kills", source_rounds: [1,1,1,2,2] } }] });
  expect(request().kill_joins).toEqual([[1000,1100],[1100,2200],[3400,3500]]);
  expect(request().omitted_kill_ticks).toEqual([1100]);
  useRecordingQueue.getState().setKillOutputMode("ace", "separate");
  expect(request().kill_joins).toBeUndefined();
});
test("the close button and the preference each hide both warnings", () => {
  render(<View />);
  const count = () => screen.queryAllByTestId(/queue-input-hud-warning/).length;
  expect(count()).toBe(2);
  click("本次关闭该 Demo 的提示");
  expect(count()).toBe(0);
  expect(localStorage.getItem("atelier.queue.hideMissingInput")).toBe("0");
  act(() => useRecordingQueue.setState({ queue: [{ ...sample, id: "next", demoPath: "C:/test/next.dem" }] }));
  expect(count()).toBe(2);
  click("不再提醒");
  expect(count()).toBe(0);
  expect(localStorage.getItem("atelier.queue.hideMissingInput")).toBe("1");
  act(() => useRecordingQueue.setState({ queue: [sample] }));
  expect(count()).toBe(0);
  act(() => useQueueNotices.getState().setHidden(false));
  expect(count()).toBe(2);
  act(() => useQueueNotices.getState().setHidden(true));
  expect(count()).toBe(0);
  expect(localStorage.getItem("atelier.queue.hideMissingInput")).toBe("1");
});

test("clicking a kill number edits that segment lead-in and tail without merging", async () => {
  const saved = [];
  const roundPlan = {
    status: "ready",
    plan: {
      tick_rate: 64,
      active_segments: [
        { perspective: "killer", fragment_tick: null, pacing_key: "seg-1", anchor_ticks: [1000], start_tick: 872, end_tick: 1128 },
        { perspective: "killer", fragment_tick: null, pacing_key: "seg-2", anchor_ticks: [1100], start_tick: 972, end_tick: 1228 },
        { perspective: "killer", fragment_tick: null, pacing_key: "seg-34", anchor_ticks: [2200, 3400], start_tick: 2072, end_tick: 3528 },
        { perspective: "killer", fragment_tick: null, pacing_key: "seg-5", anchor_ticks: [3500], start_tick: 3372, end_tick: 3628 },
      ],
    },
  };
  useRecordingQueue.setState({ queue: [{ ...sample, killGrouping: ["2200:3400"] }] });
  function PlanView() {
    const item = useRecordingQueue((s) => s.queue[0]);
    return <QueuePlanStrip item={item} globalPacing={{}} roundPlan={roundPlan}
      saveReplayHold={async (patch) => { saved.push(patch); }} canSelectKills canEditSegments />;
  }
  render(<PlanView />);

  const node1 = screen.getByRole("button", { name: "第 1 杀 · 设置本段前后留白" });
  const node2 = screen.getByRole("button", { name: "第 2 杀 · 设置本段前后留白" });
  const node3 = screen.getByRole("button", { name: "第 3 杀 · 设置本段前后留白" });
  const node4 = screen.getByRole("button", { name: "第 4 杀 · 设置本段前后留白" });

  fireEvent.click(node1);
  expect(node1.getAttribute("aria-pressed")).toBe("true");
  const preInput = screen.getByRole("spinbutton", { name: "片段前留白" });
  const postInput = screen.getByRole("spinbutton", { name: "片段后留白" });
  expect(preInput.value).toBe("2");
  expect(postInput.value).toBe("2");
  // Save & Reset icon buttons are always shown even before editing
  expect(screen.getByRole("button", { name: "片段前留白 · 设为默认" }).className).toContain("text-cs2-text-success");
  expect(screen.getByRole("button", { name: "片段后留白 · 设为默认" }).className).toContain("text-cs2-text-success");
  expect(screen.getByRole("button", { name: "片段前留白 · 恢复本段默认" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "片段后留白 · 恢复本段默认" })).toBeTruthy();

  fireEvent.change(preInput, { target: { value: "3.5" } });
  expect(useRecordingQueue.getState().queue[0].segmentPacing["seg-1"]).toEqual({ pre_sec: 3.5 });
  expect(screen.getByRole("button", { name: "片段前留白 · 设为默认" }).className).not.toContain("text-cs2-text-success");

  fireEvent.click(screen.getByRole("button", { name: "片段前留白 · 设为默认" }));
  expect(saved).toEqual([{ pre_first_sec: 3.5 }]);
  expect((await screen.findByRole("button", { name: "片段前留白 · 已设为默认" })).className).toContain("text-cs2-text-success");
  expect(useRecordingQueue.getState().queue[0].segmentPacing["seg-1"]).toBeUndefined();

  fireEvent.click(node2);
  expect(request().kill_joins).toEqual(["2200:3400"].map(s => s.split(":").map(Number)));
  expect(node1.getAttribute("aria-pressed")).toBe("false");
  expect(node2.getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(screen.getByRole("spinbutton", { name: "片段后留白" }), { target: { value: "4" } });
  expect(useRecordingQueue.getState().queue[0].segmentPacing["seg-2"]).toEqual({ post_sec: 4 });
  fireEvent.click(screen.getByRole("button", { name: "片段后留白 · 恢复本段默认" }));
  expect(useRecordingQueue.getState().queue[0].segmentPacing["seg-2"]).toBeUndefined();
  expect(screen.getByRole("button", { name: "片段后留白 · 设为默认" }).className).toContain("text-cs2-text-success");

  fireEvent.click(node3);
  expect(node3.getAttribute("aria-pressed")).toBe("true");
  expect(node4.getAttribute("aria-pressed")).toBe("true");

  fireEvent.click(node4);
  expect(screen.queryByRole("spinbutton", { name: "片段前留白" })).toBeNull();
});
