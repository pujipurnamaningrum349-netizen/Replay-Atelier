/** @vitest-environment jsdom */
import { it, expect, describe } from "vitest";
import { availableRounds, freeRange, killRangeSeconds } from "./FreeRecording";
import { buildTimelineRoundRecordingRequest } from "../../recording/recordingRequestFactory";

describe("Free recording", () => {
  const rows = [
    { round_number:1, start_tick:null, end_tick:5000 },
    { round_number:2, start_tick:1800, end_tick:2030, record_end_tick:2450 },
    { round_number:3, start_tick:3000, end_tick:3015 },
  ];
  it("keeps selectable rounds without kills, including the recorded end",()=>{
    const result=availableRounds(rows,64);
    expect(result.map(x=>x.n)).toEqual([2]);
    expect(result[0].end).toBe(2450);
  });
  it("converts offsets relative to the round, including a custom tick rate",()=>{
    const round=availableRounds(rows,128)[0];
    const range=freeRange(round,128,"0.5","3");
    expect(range.start).toBe(1864);
    expect(range.end).toBe(2184);
    const dto=buildTimelineRoundRecordingRequest({
      start_tick:range.start, end_tick:range.end, round:2, tick_rate:128,
      free_demo_end:4500, free_range:range.label, clip_min_tick:range.start,
    },{targetPlayer:"A",targetSteamId:"111",demoPath:"a.dem"},{});
    expect(dto.options.exact_round_range).toBe(true);
    expect(dto.demo.demo_end_tick).toBe(4500);
    expect(dto.rounds[0].round_start_tick).toBe(1864);
    expect(dto.rounds[0].round_end_tick).toBe(2184);
  });
  it.each([[0,0.8],[-1,2],[2,1],[0,11],["",3],[1,""]])("rejects invalid range %s to %s",(a,b)=>{
    expect(freeRange(availableRounds(rows,64)[0],64,a,b)).toBeNull();
  });
  it("computes continuous kill-to-kill ranges for 1st->last, 1st->Nth, and Mth->Nth kills", () => {
    const round = { n: 2, start: 1000, end: 1000 + 64 * 40, length: 40 };
    const killEvents = [
      { tick: 1000 + 64 * 5, type: "kill" },
      { tick: 1000 + 64 * 12, type: "kill" },
      { tick: 1000 + 64 * 25, type: "kill" },
    ];
    expect(killRangeSeconds(round, killEvents, 0, 2, 64)).toEqual({
      from: "2.0",
      to: "27.0",
      startIdx: 0,
      endIdx: 2,
    });
    expect(killRangeSeconds(round, killEvents, 0, 1, 64)).toEqual({
      from: "2.0",
      to: "14.0",
      startIdx: 0,
      endIdx: 1,
    });
    expect(killRangeSeconds(round, killEvents, 2, 1, 64)).toEqual({
      from: "9.0",
      to: "27.0",
      startIdx: 1,
      endIdx: 2,
    });
  });
});
