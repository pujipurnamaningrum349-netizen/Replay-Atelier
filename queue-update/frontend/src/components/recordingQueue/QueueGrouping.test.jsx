import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { useLocaleStore } from "../../i18n/localeStore";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { useQueueNotices } from "../../stores/queueNotices";
import { buildRecordingQueueRequestsFromQueue } from "../../utils/recordingBatch";
import QueueInspectorPanel from "./QueueInspectorPanel";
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
const point = (n) => click("选择连录端点 " + n);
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
test("starts smart, then joins reversed endpoints, preserves other cuts and omits internal fades", () => {
  render(<View />);
  expect(request().kill_joins).toBeUndefined();
  expect(screen.getAllByRole("radio", { name: /^(智能合并|全部分开|全部连录)$/ }))
    .toEqual(["智能合并", "全部分开", "全部连录"].map(name => screen.getByRole("radio", { name })));
  select("全部分开");
  expect(request().kill_joins).toEqual([]);
  point(4);
  expect(request().kill_joins).toEqual([]);
  point(2);
  expect(request().kill_joins).toEqual([[1100,2200], [2200,3400]]);
  expect(request().kill_transitions).toEqual([]);
  click(/分开第 2、3 杀/);
  expect(request().kill_joins).toEqual([[2200,3400]]);
  expect(request().kill_transitions).toHaveLength(1);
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
