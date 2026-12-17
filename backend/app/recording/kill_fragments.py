from uuid import uuid4

from .models import EventInfo, EventType, RecordingRequestDTO, RequestType


def split_kill_requests(dto: RecordingRequestDTO) -> list[RecordingRequestDTO]:
    """Give each selected kill time its own output."""
    if not dto.separate_kills or dto.request_type not in {RequestType.highlight, RequestType.kill_compilation}:
        return [dto]

    events_by_tick: dict[int, list[EventInfo]] = {}
    omitted = {tick for tick in dto.omitted_kill_ticks if tick > 0}
    for event in dto.events:
        if event.event_type == EventType.kill and event.tick > 0 and event.tick not in omitted:
            events_by_tick.setdefault(event.tick, []).append(event)
    if not events_by_tick:
        return [dto]

    boundaries = sorted(set(events_by_tick) | omitted)
    original_id = dto.source_ref.original_clip_id or dto.request_id
    requests = []
    if dto.keep_kill_montage:
        requests.append(dto.model_copy(update={
            "separate_kills": False,
            "keep_kill_montage": False,
            "omitted_kill_ticks": [],
        }))
    for index, tick in enumerate(boundaries):
        events = events_by_tick.get(tick)
        if not events:
            continue
        neighbors = boundaries[max(0, index - 1):index] + boundaries[index + 1:index + 2]
        requests.append(dto.model_copy(update={
            "request_id": uuid4().hex,
            "events": events,
            "omitted_kill_ticks": neighbors,
            "separate_kills": False,
            "keep_kill_montage": False,
            "segment_pacing": dto.fragment_pacing,
            "segment_order": dto.fragment_order,
            "hidden_replays": dto.hidden_fragment_replays,
            "kill_joins": None,
            "kill_transitions": [],
            "source_ref": dto.source_ref.model_copy(update={
                "original_clip_id": f"{original_id}-kill-{tick}",
                "context_tags": list(dict.fromkeys(tag for event in events for tag in event.tags)),
            }),
        }))
    if dto.fragment_order:
        ranks = {key: i for i, key in enumerate(dto.fragment_order)}
        requests.sort(key=lambda r: -1 if r.request_id == dto.request_id else
                      ranks.get(str(r.events[0].tick), len(ranks)))
    return requests


def expand_queue_kill_requests(requests: list[RecordingRequestDTO]) -> tuple[list[RecordingRequestDTO], dict[str, dict]]:
    expanded: list[RecordingRequestDTO] = []
    fragments: dict[str, dict] = {}
    for source in requests:
        children = split_kill_requests(source)
        expanded.extend(children)
        for child in children:
            if child.request_id == source.request_id:
                continue
            first = child.events[0]
            fragments[child.request_id] = {
                "source_request_id": source.request_id,
                "kill_fragment": {
                    "tick": first.tick,
                    "round": first.round,
                    "kill_count": len(child.events),
                    "victims": list(dict.fromkeys(event.victim.name for event in child.events if event.victim.name)),
                    "weapon_used": " / ".join(dict.fromkeys(event.weapon for event in child.events if event.weapon)),
                    "context_tags": child.source_ref.context_tags,
                },
            }
    return expanded, fragments
