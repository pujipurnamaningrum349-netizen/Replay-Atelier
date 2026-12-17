from __future__ import annotations
from bisect import bisect_left, bisect_right
from dataclasses import replace
from pathlib import Path

from .models import (
    RecordingRequestDTO, RecordingPlan, RecordingSegment, RequestType, SegmentPadding
)
from .kill_fragments import split_kill_requests
from .planners.kill_groups import apply_kill_joins, trim_group_overlap
from .normalizer import normalize
from .planners.event_clip_planner import _prepare_seek_tick, plan_event_clip
from .planners.event_compilation_planner import order_grouped_replays, plan_event_compilation
from .planners.round_pov_planner import plan_round_pov
from .postprocess.segment_postprocessor import postprocess_segments


def _cut_omitted_kills(
    segments: list[RecordingSegment], omitted: list[int], tick_rate: float, first_tick: int,
) -> list[RecordingSegment]:
    result: list[RecordingSegment] = []
    for segment in segments:
        anchors = sorted(segment.anchor_ticks)
        if not anchors or not any(segment.start_tick <= tick <= segment.end_tick for tick in omitted):
            result.append(segment)
            continue
        lead = max(0, anchors[0] - segment.start_tick)
        tail = max(1, segment.end_tick - anchors[-1])
        groups: dict[int, list[int]] = {}
        for tick in anchors:
            groups.setdefault(bisect_right(omitted, tick), []).append(tick)
        for bucket, group in groups.items():
            start = max(segment.start_tick, group[0] - lead)
            end = min(segment.end_tick, group[-1] + tail)
            if bucket > 0:
                start = max(start, omitted[bucket - 1] + 1)
            if bucket < len(omitted):
                end = min(end, max(group[-1] + 1, omitted[bucket] - 1))
            result.append(segment.model_copy(update={
                "start_tick": start, "end_tick": end, "anchor_ticks": group,
                "safe_seek_tick": _prepare_seek_tick(start, tick_rate, first_tick),
            }))
    return result


def _segment_pacing_key(segment: RecordingSegment) -> str:
    anchors = sorted(set(segment.anchor_ticks))
    base = ",".join(map(str, anchors))
    if segment.source_type == "death":
        if segment.perspective == "killer":
            return f"killer:{segment.target_steamid64 or segment.target_player_name}:{base}"
        return f"death:{base}"
    if segment.perspective == "victim":
        return f"victim:{segment.target_steamid64 or segment.target_player_name}:{base}"
    return base


def _is_replay_segment(segment: RecordingSegment) -> bool:
    if segment.source_type == "death":
        return segment.perspective == "killer"
    return segment.perspective == "victim" and not segment.metadata.get("posthumous_kill")


def _apply_segment_padding(
    segment: RecordingSegment,
    padding: SegmentPadding,
    boundaries: list[int],
    tick_rate: float,
    first_tick: int,
) -> dict:
    anchors = sorted(set(segment.anchor_ticks))
    first, last = anchors[0], anchors[-1]
    start, end = segment.start_tick, segment.end_tick
    before = bisect_left(boundaries, first)
    after = bisect_right(boundaries, last)
    if padding.pre_sec is not None:
        start = max(first_tick, first - int(padding.pre_sec * tick_rate))
        if before:
            start = max(start, boundaries[before - 1] + 1)
    if padding.post_sec is not None:
        end = last + max(1, int(padding.post_sec * tick_rate))
        if after < len(boundaries):
            end = min(end, max(last + 1, boundaries[after] - 1))
    if end <= start and start > first_tick and (not before or start - 1 > boundaries[before - 1]):
        start -= 1
    return {
        "start_tick": start,
        "end_tick": end,
        "safe_seek_tick": _prepare_seek_tick(start, tick_rate, first_tick),
    }


def _customize_kill_segments(
    segments: list[RecordingSegment],
    settings: dict[str, SegmentPadding],
    boundaries: list[int],
    tick_rate: float,
    first_tick: int,
) -> list[RecordingSegment]:
    for index, segment in enumerate(segments):
        if not segment.anchor_ticks or (
            segment.source_type not in {"kill", "death"} and not segment.metadata.get("posthumous_kill")
        ):
            continue
        key = _segment_pacing_key(segment)
        update: dict = {"metadata": {**segment.metadata, "pacing_key": key}}
        padding = settings.get(key)
        if padding is not None:
            update.update(_apply_segment_padding(segment, padding, boundaries, tick_rate, first_tick))
        segments[index] = segment.model_copy(update=update)
    return segments


def build_preview_plan(dto: RecordingRequestDTO) -> RecordingPlan:
    requests = split_kill_requests(dto)
    if requests[0] is dto:
        return build_plan(dto)

    segments: list[RecordingSegment] = []
    disabled: list[RecordingSegment] = []
    warnings: list[str] = []
    for request in requests:
        plan = build_plan(request)
        is_fragment = request.request_id != dto.request_id
        for segment in plan.segments:
            metadata = {**segment.metadata, "fragment_tick": request.events[0].tick} if is_fragment else segment.metadata
            segments.append(segment.model_copy(update={
                "segment_index": len(segments),
                "metadata": metadata,
            }))
        disabled.extend(plan.disabled_segments)
        warnings.extend(plan.warnings)
    return RecordingPlan(
        request_id=dto.request_id, request_type=dto.request_type, demo_path=dto.demo.demo_path,
        tick_rate=dto.demo.tick_rate, segments=segments, disabled_segments=disabled, warnings=warnings,
    )


def build_plan(dto: RecordingRequestDTO) -> RecordingPlan:
    omitted = []
    if dto.request_type in {RequestType.highlight, RequestType.kill_compilation} and dto.omitted_kill_ticks:
        omitted = sorted({tick for tick in dto.omitted_kill_ticks if tick > 0})
        excluded = set(omitted)
        dto = dto.model_copy(update={"events": [event for event in dto.events if event.tick not in excluded]})
    req = normalize(dto)

    extra_warnings: list[str] = list(req.warnings)
    from ..posthumous_kills import read_posthumous_kills_isolated, kills_at_tick
    event_request = req.request_type not in {RequestType.round_compilation, RequestType.timeline_round}
    facts = read_posthumous_kills_isolated(req.demo.demo_path) if event_request and req.events and Path(req.demo.demo_path).is_file() else {}
    flagged = {e.tick: facts[(e.killer.steamid64, e.tick)] for e in req.events
               if (e.killer.steamid64, e.tick) in facts}
    kill_requests = {RequestType.highlight, RequestType.timeline_kill, RequestType.kill_compilation}
    special = [e for e in req.events if e.tick in flagged] if req.request_type in kill_requests else []
    if special:
        req = replace(req, events=[e for e in req.events if e.tick not in flagged])
        for event in special:
            extra_warnings.append(f"tick {event.tick}: 死后击杀，" +
                                  ("单独录制受害者视角" if req.options.posthumous_mode == "victim" else "已跳过本人视角"))

    manual_groups = dto.kill_joins is not None and req.request_type in {RequestType.highlight, RequestType.kill_compilation}
    if manual_groups:
        # Start with one main shot per tick, retaining the normal POV and timing rules.
        req = replace(req, options=req.options.model_copy(update={
            "kill_jump_cut_threshold_sec": 0, "kill_compilation_jump_cut_threshold_sec": 0,
        }))
    if special:
        boundaries = sorted({row["attacker_death_tick"] for row in flagged.values()})
        buckets = {}
        for event in req.events:
            buckets.setdefault(bisect_right(boundaries, event.tick), []).append(event)
        raw_segments = [segment for events in buckets.values()
                        for segment in _plan_events(replace(req, events=events))]
    else:
        raw_segments = _plan_events(req) if req.events or req.rounds else []
    extra_warnings.extend(w for w in req.warnings if w not in extra_warnings)
    # Death clips may also request the killer's POV: never select an already-dead killer.
    raw_segments = [s for s in raw_segments if not (
        s.perspective == "killer" and any(t in flagged for t in s.anchor_ticks))]
    # A normal highlight tail must not bleed into the dead-player observer switch.
    for segment in raw_segments:
        if segment.perspective == "killer":
            boundaries = [r["attacker_death_tick"] for r in flagged.values()
                          if segment.start_tick < r["attacker_death_tick"] < segment.end_tick]
            if boundaries:
                segment.end_tick = min(boundaries)
    if req.options.posthumous_mode == "victim":
        for event in special:
            fact = flagged[event.tick]
            candidates = kills_at_tick(fact)
            fact = next((row for row in candidates if row.get("victim_steamid") == event.victim.steamid64), None)
            if fact is None:
                if len(candidates) != 1:
                    extra_warnings.append(f"tick {event.tick}: 无法确定同 tick 死后击杀的受害者，已跳过")
                    continue
                fact = candidates[0]
            victim = event.victim.model_copy(update={
                "name": fact.get("victim_name") or event.victim.name,
                "steamid64": fact.get("victim_steamid") or event.victim.steamid64,
                "spec_slot": event.victim.spec_slot if fact.get("victim_steamid") == event.victim.steamid64 else None,
            })
            option = {RequestType.highlight: "highlight_pre_sec", RequestType.timeline_kill: "timeline_kill_pre_sec",
                      RequestType.kill_compilation: "kill_compilation_pre_sec"}[req.request_type]
            options = req.options.model_copy(update={"death_pre_sec": getattr(req.options, option),
                "death_post_sec": min(req.options.victim_pov_post_sec, 1.5), "enable_fail_killer_pov": False})
            victim_req = replace(req, request_type=RequestType.fail, target_player=victim,
                                 events=[event], options=options)
            for segment in plan_event_clip(victim_req):
                segment.metadata["posthumous_kill"] = True
                raw_segments.append(segment)
    if manual_groups:
        raw_segments = apply_kill_joins(
            raw_segments, req, dto.kill_joins, set(omitted) | set(flagged)
            | {row["attacker_death_tick"] for row in flagged.values()},
        )
    elif req.options.group_victim_replays or req.options.group_killer_replays:
        raw_segments = order_grouped_replays(raw_segments, req)
    elif special:
        raw_segments.sort(key=lambda s:(s.start_tick, s.segment_index))
    if omitted:
        raw_segments = _cut_omitted_kills(raw_segments, omitted, req.demo.tick_rate, req.demo.first_tick)
    event_pacing_types = {
        RequestType.highlight,
        RequestType.kill_compilation,
        RequestType.timeline_kill,
        RequestType.fail,
        RequestType.timeline_death,
        RequestType.death_compilation,
    }
    segment_boundaries: list[int] = []
    if dto.request_type in event_pacing_types:
        boundaries = {event.tick for event in dto.events} | set(omitted)
        boundaries.update(row["attacker_death_tick"] for row in flagged.values())
        segment_boundaries = sorted(boundaries)
        raw_segments = _customize_kill_segments(
            raw_segments, dto.segment_pacing, segment_boundaries, req.demo.tick_rate, req.demo.first_tick,
        )
        if manual_groups:
            trim_group_overlap(raw_segments, req)
    active, disabled, all_warnings = postprocess_segments(raw_segments, req, extra_warnings)
    if (
        req.options.xray_split_mode in {"off_then_on", "on_then_off"}
        or req.options.victim_xray_split_mode in {"off_then_on", "on_then_off"}
    ):
        expanded: list[RecordingSegment] = []
        for seg in active:
            is_victim_replay = seg.perspective == "victim" and not seg.metadata.get("posthumous_kill")
            if is_victim_replay:
                mode = req.options.victim_xray_split_mode
            elif _is_replay_segment(seg):
                mode = "none"
            else:
                mode = req.options.xray_split_mode
            if mode not in {"off_then_on", "on_then_off"}:
                expanded.append(seg)
                continue
            xray_passes = (False, True) if mode == "off_then_on" else (True, False)
            base_key = seg.metadata.get("pacing_key")
            for pass_index, xray in enumerate(xray_passes):
                meta = {**seg.metadata, "xray_override": xray}
                update: dict = {"xray_override": xray, "metadata": meta}
                if base_key:
                    pass_key = f"{base_key}:xray{pass_index}"
                    meta["pacing_key"] = pass_key
                    padding = dto.segment_pacing.get(pass_key)
                    if padding is not None and seg.anchor_ticks:
                        update.update(_apply_segment_padding(
                            seg, padding, segment_boundaries, req.demo.tick_rate, req.demo.first_tick,
                        ))
                expanded.append(seg.model_copy(update=update))
        active = [s.model_copy(update={"segment_index": i}) for i, s in enumerate(expanded)]
    if dto.hidden_replays:
        hidden = set(dto.hidden_replays)
        active = [s for s in active if not (
            _is_replay_segment(s) and s.metadata.get("pacing_key") in hidden
        )]
    if dto.segment_order:
        order = {key: i for i, key in enumerate(dto.segment_order)}
        active.sort(key=lambda s: order.get(s.metadata.get("pacing_key"), len(order)))
    if dto.segment_order or dto.hidden_replays:
        active = [s.model_copy(update={"segment_index": i}) for i, s in enumerate(active)]

    return RecordingPlan(
        request_id=dto.request_id, request_type=dto.request_type, demo_path=dto.demo.demo_path,
        tick_rate=dto.demo.tick_rate, segments=active, disabled_segments=disabled, warnings=all_warnings,
    )


def _plan_events(req):

    EVENT_CLIP_TYPES = {
        RequestType.highlight,
        RequestType.fail,
        RequestType.timeline_kill,
        RequestType.timeline_death,
    }
    EVENT_COMPILATION_TYPES = {
        RequestType.kill_compilation,
        RequestType.death_compilation,
    }
    ROUND_POV_TYPES = {
        RequestType.round_compilation,
        RequestType.timeline_round,
    }

    if req.request_type in EVENT_CLIP_TYPES:
        raw_segments = plan_event_clip(req)
    elif req.request_type in EVENT_COMPILATION_TYPES:
        raw_segments = plan_event_compilation(req)
    elif req.request_type in ROUND_POV_TYPES:
        raw_segments, round_warnings = plan_round_pov(req)
        req.warnings.extend(round_warnings)
    else:
        raise ValueError(f"Unknown request_type: {req.request_type}")
    return raw_segments
