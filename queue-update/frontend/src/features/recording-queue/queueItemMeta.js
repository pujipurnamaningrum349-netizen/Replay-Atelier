export function recordingQueueItemMeta(upload, parsed, playerName) {
  const playerData = parsed?.players?.[playerName];
  const meta = playerData?.match_meta ?? upload?.match_meta ?? null;
  const steamId = meta?.target_steam_id != null && meta?.target_steam_id !== ""
    ? String(meta.target_steam_id)
    : null;
  const rawKeyboardInput = parsed?.has_player_keyboard_input ?? upload?.has_player_keyboard_input;
  const demoHasPlayerKeyboardInput = rawKeyboardInput === true || rawKeyboardInput === 1
    ? true
    : rawKeyboardInput === false || rawKeyboardInput === 0
      ? false
      : null;
  return {
    demoFilename: parsed?.demo_filename ?? upload?.filename ?? "",
    demoPath: parsed?.demo_path ?? upload?.path ?? "",
    demoHasPlayerKeyboardInput,
    targetPlayer: meta?.target_player || playerName || null,
    targetPlayerUserId: meta?.target_player_user_id ?? null,
    targetSteamId: steamId,
    matchMeta: meta,
  };
}
