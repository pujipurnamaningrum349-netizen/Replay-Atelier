/**
 * 统一 TEAM A / TEAM B 展示与数据槽位顺序。
 *
 * 完美世界等平台导出的 Demo 中，开局 T 方（team_num=2）常被命名为 "TEAM B"，
 * 开局 CT 方（team_num=3）常被命名为 "TEAM A"，导致解析后槽位 a/b 与队名相反。
 * 当检测到 (teamAName, teamBName) 恰好为 ("TEAM B", "TEAM A") 时，
 * 成对对调所有 a/b 槽位字段，保证界面与统计数据一致且 A 始终在前/在上。
 */

/**
 * 判断两支队伍名称是否恰好为 ("TEAM B", "TEAM A")（忽略大小写与首尾空白）。
 */
export function shouldSwapTeamAB(teamAName, teamBName) {
  const a = String(teamAName ?? "").trim().toUpperCase();
  const b = String(teamBName ?? "").trim().toUpperCase();
  return a === "TEAM B" && b === "TEAM A";
}

/**
 * 交换队伍槽位键 "a" <-> "b"。
 */
export function swapTeamKey(key) {
  if (key === "a") return "b";
  if (key === "b") return "a";
  return key;
}

/**
 * 成对规范化 matchMeta 与玩家分队数组，确保 TEAM A 在左/上、TEAM B 在右/下。
 */
export function normalizeTeamMetaAndRosters(matchMeta, teamA, teamB) {
  if (!matchMeta || !shouldSwapTeamAB(matchMeta.team_a_name, matchMeta.team_b_name)) {
    return { matchMeta, teamA, teamB, swapped: false };
  }
  return {
    matchMeta: {
      ...matchMeta,
      team_a_name: matchMeta.team_b_name,
      team_b_name: matchMeta.team_a_name,
      team_a_score: matchMeta.team_b_score,
      team_b_score: matchMeta.team_a_score,
    },
    teamA: teamB,
    teamB: teamA,
    swapped: true,
  };
}

/**
 * 对分析工作区数据成对对调所有 a/b 槽位字段（队名、比分、分队、回合胜方、攻防方与经济）。
 */
export function normalizeWorkspaceTeamOrder(workspace) {
  if (!workspace || typeof workspace !== "object") return workspace;
  if (!shouldSwapTeamAB(workspace.team_a_name, workspace.team_b_name)) {
    return workspace;
  }

  const players = Array.isArray(workspace.players)
    ? workspace.players.map((player) => (
        player && typeof player === "object"
          ? { ...player, team_key: swapTeamKey(player.team_key) }
          : player
      ))
    : workspace.players;

  const rounds = Array.isArray(workspace.rounds)
    ? workspace.rounds.map((round) => {
        if (!round || typeof round !== "object") return round;
        return {
          ...round,
          winner_team_key: swapTeamKey(round.winner_team_key),
          team_a_side: round.team_b_side,
          team_b_side: round.team_a_side,
          team_a_score_before: round.team_b_score_before,
          team_b_score_before: round.team_a_score_before,
          team_a_score_after: round.team_b_score_after,
          team_b_score_after: round.team_a_score_after,
          team_a_equipment_value: round.team_b_equipment_value,
          team_b_equipment_value: round.team_a_equipment_value,
          team_a_economy: round.team_b_economy,
          team_b_economy: round.team_a_economy,
        };
      })
    : workspace.rounds;

  return {
    ...workspace,
    team_a_name: workspace.team_b_name,
    team_b_name: workspace.team_a_name,
    team_a_score: workspace.team_b_score,
    team_b_score: workspace.team_a_score,
    team_a_group: workspace.team_b_group,
    team_b_group: workspace.team_a_group,
    players,
    rounds,
  };
}
