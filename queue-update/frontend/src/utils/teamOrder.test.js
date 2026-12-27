import { describe, expect, test } from "vitest";
import {
  normalizeTeamMetaAndRosters,
  normalizeWorkspaceTeamOrder,
  shouldSwapTeamAB,
  swapTeamKey,
} from "./teamOrder.js";

describe("teamOrder", () => {
  test("detects inverted TEAM B / TEAM A names case-insensitively", () => {
    expect(shouldSwapTeamAB("TEAM B", "TEAM A")).toBe(true);
    expect(shouldSwapTeamAB(" team b ", "team a")).toBe(true);
    expect(shouldSwapTeamAB("Team A", "Team B")).toBe(false);
    expect(shouldSwapTeamAB("Spirit", "Vitality")).toBe(false);
    expect(shouldSwapTeamAB("", "")).toBe(false);
  });

  test("swaps team keys safely", () => {
    expect(swapTeamKey("a")).toBe("b");
    expect(swapTeamKey("b")).toBe("a");
    expect(swapTeamKey(null)).toBe(null);
  });

  test("normalizes inverted workspace consistently across names, scores, players, and rounds", () => {
    const input = {
      team_a_name: "TEAM B",
      team_b_name: "TEAM A",
      team_a_score: 10,
      team_b_score: 13,
      team_a_group: 2,
      team_b_group: 3,
      players: [
        { name: "p_b", team_key: "a" },
        { name: "p_a", team_key: "b" },
      ],
      rounds: [
        {
          round_number: 1,
          winner_team_key: "b",
          team_a_side: "T",
          team_b_side: "CT",
          team_a_score_before: 0,
          team_b_score_before: 0,
          team_a_score_after: 0,
          team_b_score_after: 1,
          team_a_equipment_value: 4000,
          team_b_equipment_value: 4200,
          team_a_economy: "pistol",
          team_b_economy: "full",
        },
      ],
    };

    const result = normalizeWorkspaceTeamOrder(input);
    expect(result.team_a_name).toBe("TEAM A");
    expect(result.team_b_name).toBe("TEAM B");
    expect(result.team_a_score).toBe(13);
    expect(result.team_b_score).toBe(10);
    expect(result.team_a_group).toBe(3);
    expect(result.team_b_group).toBe(2);
    expect(result.players).toEqual([
      { name: "p_b", team_key: "b" },
      { name: "p_a", team_key: "a" },
    ]);
    expect(result.rounds[0]).toMatchObject({
      winner_team_key: "a",
      team_a_side: "CT",
      team_b_side: "T",
      team_a_score_after: 1,
      team_b_score_after: 0,
      team_a_equipment_value: 4200,
      team_b_equipment_value: 4000,
      team_a_economy: "full",
      team_b_economy: "pistol",
    });
  });

  test("leaves non-inverted workspace untouched", () => {
    const input = {
      team_a_name: "Team A",
      team_b_name: "Team B",
      team_a_score: 13,
      team_b_score: 10,
    };
    expect(normalizeWorkspaceTeamOrder(input)).toBe(input);
  });

  test("normalizes matchMeta and team rosters together", () => {
    const res = normalizeTeamMetaAndRosters(
      { team_a_name: "TEAM B", team_b_name: "TEAM A", team_a_score: 10, team_b_score: 13 },
      ["b1"],
      ["a1"],
    );
    expect(res.swapped).toBe(true);
    expect(res.matchMeta).toEqual({
      team_a_name: "TEAM A",
      team_b_name: "TEAM B",
      team_a_score: 13,
      team_b_score: 10,
    });
    expect(res.teamA).toEqual(["a1"]);
    expect(res.teamB).toEqual(["b1"]);
  });
});
