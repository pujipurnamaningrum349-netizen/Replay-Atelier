"""Group main shots before padding and EOF checks, keeping one replay per victim."""
from bisect import bisect_right

from ..models import Perspective, RecordingSegment
from ..normalizer import NormalizedRequest
from .event_clip_planner import _prepare_seek_tick


def apply_kill_joins(
    segments: list[RecordingSegment], req: NormalizedRequest,
    joins: list[tuple[int, int]], barriers: set[int],
) -> list[RecordingSegment]:
    links = set(joins)
    cuts = sorted(barriers)
    events = {event.tick: event for event in req.events}
    main: list[RecordingSegment] = []
    replays: list[RecordingSegment] = []
    for shot in sorted(segments, key=lambda s: s.anchor_ticks[0]):
        if shot.perspective == Perspective.victim and not shot.metadata.get("posthumous_kill"):
            replays.append(shot)
            continue
        prev = main[-1] if main else None
        if prev and prev.perspective == shot.perspective == Perspective.killer:
            a, b = prev.anchor_ticks[-1], shot.anchor_ticks[0]
            left, right = events[a], events[b]
            if (
                (a == b or (a, b) in links)
                and left.round == right.round
                and left.perspective == right.perspective
                and left.target_player == right.target_player and left.killer == right.killer
                and bisect_right(cuts, a) == bisect_right(cuts, b)
            ):
                prev.anchor_ticks.extend(shot.anchor_ticks)
                prev.end_tick = shot.end_tick
                continue
        # Never mutate the original planner's anchors, even for simultaneous events.
        main.append(shot.model_copy(update={"anchor_ticks": list(shot.anchor_ticks)}))
    if not (req.options.interleave_pov_pairs or req.options.group_victim_replays):
        return main + replays

    by_tick: dict[int, list[RecordingSegment]] = {}
    for replay in replays:
        by_tick.setdefault(replay.anchor_ticks[0], []).append(replay)
    result = []
    for shot in main:
        result.append(shot)
        for tick in dict.fromkeys(shot.anchor_ticks):
            result.extend(by_tick.get(tick, ()))
    return result


def trim_group_overlap(segments: list[RecordingSegment], req: NormalizedRequest) -> None:
    """Split overlapping handles once so a manual cut never replays a kill."""
    main = [s for s in segments if s.perspective == Perspective.killer]
    for left, right in zip(main, main[1:]):
        if left.end_tick <= right.start_tick:
            continue
        a, b = left.anchor_ticks[-1], right.anchor_ticks[0]
        cut = max(a + 1, right.start_tick, min(b, left.end_tick, (a + b) // 2))
        left.end_tick = min(left.end_tick, cut)
        right.start_tick = max(right.start_tick, cut)
        right.safe_seek_tick = _prepare_seek_tick(right.start_tick, req.demo.tick_rate, req.demo.first_tick)
