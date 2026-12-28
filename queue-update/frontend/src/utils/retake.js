import { recordingMapAppearanceId } from "./recordingMapAppearance";

export function recordingCuts(record) {
  const queued = record._queueItem;
  const clip = queued?.clipData || {};
  const saved = record.planned_segments?.length ? record.planned_segments : clip.free_range ? [clip] : [];
  return saved.filter(s => !s.disabled && (s.end_tick ?? s.demo_end_tick) > (s.start_tick ?? s.demo_start_tick))
    .map((s,index) => {
      const name = s.target_player_name || record.target_player || record.player_name || queued?.targetPlayer;
      const sid = s.target_steamid64 || (s.target_player_name && name !== (record.target_player || queued?.targetPlayer)
        ? "" : record.target_steam_id || queued?.targetSteamId);
      const settings = {...record.capture_overrides, ...queued?.captureOverrides};
      if (record.weather_effect_id || record.map_material_id)
        settings.appearance = recordingMapAppearanceId(record.map_material_id, record.weather_effect_id);
      if (record.skybox_id) settings.skybox = record.skybox_id;
      if (s.xray_override != null) settings.spec_show_xray = Boolean(s.xray_override);
      return {
        record, index, checked:true, settings,
        round:s.round || record.round || clip.round || 1, rate:Number(record.tick_rate || clip.tick_rate) || 64,
        map:record.map_name || clip.map_name, player:{ name, steamid64:String(sid || ""), spec_slot:s.target_spec_slot ?? clip.target_spec_slot },
        start:s.start_tick ?? s.demo_start_tick, end:s.end_tick ?? s.demo_end_tick,
      };
    });
}

export function validateCut(cut, source) {
  const end = Number(source?.meta?.demo_end_tick || cut.record.demo_end_tick);
  return Boolean(cut.player?.name || cut.player?.steamid64) &&
    Number.isSafeInteger(cut.start) && Number.isSafeInteger(cut.end) && cut.start >= 2 &&
    cut.end > cut.start && (!end || cut.end <= end);
}

export function retakeItem(cut, source, original) {
  if (!source?.path || !validateCut(cut,source)) throw new Error("Invalid range or missing source");
  const {start, end, round, rate, settings, player, record} = cut;
  const id = original?.id || "retake-" + crypto.randomUUID();
  const label = (start/rate).toFixed(2) + " – " + (end/rate).toFixed(2) + " s";
  const meta = source.meta || {};
  const eof = meta.demo_end_tick || record.demo_end_tick;
  const target = meta.all_players?.find(p => player.steamid64 && p.steamid64 === player.steamid64) || player;
  return {
    id, clipId:id, clientClipUid:id, manualStart:true, retakeId: original?.retakeId || id,
    demoPath:source.path, demoFilename:source.filename || record.demo_filename,
    demoHasPlayerKeyboardInput:source.has_input ?? null, matchMeta:meta,
    targetPlayer:target.name, targetSteamId:target.steamid64 || "", targetPlayerUserId:target.user_id,
    captureOverrides:settings,
    clipData:{
      clip_id:id, client_clip_uid:id, category:"timeline", timeline_source:"round_timeline_round",
      timeline_record_kind:"round", free_range:label, queue_summary_line:label, tick_rate:rate,
      round, map_name:cut.map || meta.map_name, target_spec_slot:target.spec_slot, player_name:target.name,
      start_tick:start, clip_min_tick:start, end_tick:end, clip_max_tick:end, free_demo_end:eof,
    },
  };
}
