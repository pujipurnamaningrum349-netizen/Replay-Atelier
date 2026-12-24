import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { AppShellProvider } from "../context/AppShellContext";
import { useRecordingQueue } from "../stores/recordingQueueStore";

import { useLocaleStore } from "../i18n/localeStore.js";
import ClipCard from "./ClipCard.jsx";

describe("ClipCard primary metadata", () => {
  beforeEach(() => {
    useLocaleStore.setState({
      locale: "zh",
      effectiveLocale: "zh",
      hydrated: true,
      persistenceError: null,
    });
  });

  test.each(["open", "remove"])("keeps the queued clip actions separate: %s", async action => {
    const target = { id: "q2", clientClipUid: "previous-uid" };
    const queue = [{ id: "q1" }, target];
    useRecordingQueue.setState({ queue, focusId: "q1" });
    const onToggle = vi.fn();
    const onDequeue = vi.fn(() => useRecordingQueue.getState().removeFromQueue(target.id));
    render(
      <MemoryRouter initialEntries={["/analysis"]}>
        <AppShellProvider value={{ queuedItemsByUid: new Map([["fresh-uid", target]]) }}>
          <Routes>
            <Route path="/analysis" element={<ClipCard
              clip={{ client_clip_uid: "fresh-uid", category: "highlight", round: 13, context_tags: ["四杀"] }}
              inQueue selected={false} onToggle={onToggle} onDequeue={onDequeue}
            />} />
            <Route path="/queue" element={<p>录制队列页面</p>} />
          </Routes>
        </AppShellProvider>
      </MemoryRouter>
    );
    const link = screen.getByRole("link", { name: "已加入，前往录制队列" });
    const remove = screen.getByRole("button", { name: "移出录制队列" });
    expect(link.textContent).toBe("已加入");
    expect(link.querySelector("svg")).toBeNull();
    expect(link.className).toContain("text-cs2-emerald-on-surface");
    expect(remove.className).toContain("text-cs2-rose-on-surface");
    if (action === "open") {
      fireEvent.click(link);
      expect(await screen.findByText("录制队列页面")).toBeTruthy();
      expect(useRecordingQueue.getState().focusId).toBe("q2");
      expect(useRecordingQueue.getState().queue).toEqual(queue);
      expect(onDequeue).not.toHaveBeenCalled();
    } else {
      fireEvent.click(remove.querySelector("svg"));
      expect(onDequeue).toHaveBeenCalledOnce();
      expect(useRecordingQueue.getState().queue).toEqual([queue[0]]);
      expect(screen.queryByText("录制队列页面")).toBeNull();
    }
    expect(onToggle).not.toHaveBeenCalled();
    useRecordingQueue.setState({ queue: [], focusId: null });
  });

  test("places the recording weapon beside the score instead of the detail row", () => {
    render(
      <ClipCard
        clip={{
          category: "highlight",
          client_clip_uid: "clip-1",
          round: 7,
          round_won: false,
          score_own: 2,
          score_opp: 4,
          weapon_used: "沙漠之鹰 / AK-47",
          context_tags: ["双杀"],
          start_tick: 37_009,
          end_tick: 38_590,
        }}
        selected={false}
        onToggle={() => {}}
      />,
    );

    const score = screen.getByTitle("本回合开局时比分（本方 : 对方）");
    const deagle = screen.getByText("沙漠之鹰");
    const ak47 = screen.getByText("AK-47");

    expect(deagle.parentElement).toBe(score.parentElement);
    expect(ak47.parentElement).toBe(score.parentElement);
    expect(deagle.className).toContain("border-cs2-accent/35");
  });
});
