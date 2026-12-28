"""Small searchable per-clip records. No timeline, player names or raw replay data."""
import json
import re
import unicodedata

KILLS = {3: "三杀", 4: "四杀", 5: "五杀"}
ALIASES = {alias: value for n, value in KILLS.items() for alias in (str(n)+"杀",str(n)+"k")}
ALIASES.update({"ace": "五杀", "可秒": "颗秒", "秒杀": "颗秒"})


def clean(value):
    return "".join(c for c in unicodedata.normalize("NFKC", value).lower() if c.isalnum())


def terms_for(query):
    query = re.sub(r"^([三四五345]杀|[345]k)(?:还有|有|带|和|加)?(?=[可颗]秒)", r"\1 ", query.strip(), flags=re.I)
    words = re.split(r"[\s,，、+]+", query.strip())
    return list(dict.fromkeys(ALIASES.get(w, w) for word in words if (w := clean(word))))[:16]


def clip_index(result):
    if not isinstance(result, dict):
        return "[]"
    players = result.get("players")
    rows = list(players.values()) if isinstance(players, dict) else []
    records = {}
    for player in [*rows, result]:
        if not isinstance(player, dict) or not isinstance(player.get("clips"), list):
            continue
        meta = player.get("match_meta")
        steam = str(meta.get("target_steam_id") or "") if isinstance(meta, dict) else ""
        for clip in player["clips"]:
            if not isinstance(clip, dict) or clip.get("category") == "compilation" or clip.get("compilation_kind"):
                continue
            tags = clip.get("context_tags")
            labels = [t for t in tags if isinstance(t, str) and clean(t)] if isinstance(tags, list) else []
            count = clip.get("kill_count")
            kills = min(count, 5) if isinstance(count, int) and clip.get("category") == "highlight" else 0
            if kills in KILLS and not any(KILLS[kills] in tag for tag in labels):
                labels.insert(0, KILLS[kills])
            if labels:
                row = {"steam": steam, "round": clip.get("round"), "kills": kills, "tags": labels,
                       "search": "|".join(map(clean, labels))}
                records[(steam, str(row["round"]), row["search"])] = row
    return json.dumps(list(records.values()), ensure_ascii=False, separators=(",", ":"))


def search_filter(query, filters):
    # Match all tag words on one clip, including a selected multi-kill constraint.
    fields = ["d.filename", "d.display_name", "d.remark", "d.library_code"]
    clauses = ["instr(lower(ifnull(" + field + ",'')), lower(?)) > 0" for field in fields]
    params = [query] * len(fields)
    # The roster is indexed per demo, including opponents and unanalysed games.
    player = ["instr(lower(p.player_name), lower(?)) > 0", "instr(p.normalized_name, ?) > 0"]
    params.extend((query, query.lower()))
    if query.isascii() and query.isdecimal():
        player.extend(["p.steam_id64 = ?", "p.account_id = ?"])
        params.extend((query, query))
    clauses.append("EXISTS (SELECT 1 FROM demo_player_stats p WHERE p.demo_id=d.id AND ("
                   + " OR ".join(player) + "))")
    terms = terms_for(query)
    if terms:
        owner = filters.get("owner_steam_id") or filters.get("streak_account")
        streaks = filters.get("streaks")
        match = ["s.demo_path=d.path"]
        if owner:
            match.append("json_extract(c.value,'$.steam')=?")
            params.append(owner)
        if streaks:
            match.append("json_extract(c.value,'$.kills') IN (SELECT value FROM json_each(?))")
            params.append(json.dumps(streaks))
        for term in terms:
            match.append("instr(json_extract(c.value,'$.search'),?) > 0")
            params.append(term)
        clauses.append("EXISTS (SELECT 1 FROM demo_result_summaries s, json_each(s.clip_index) c WHERE "
                       + " AND ".join(match) + ")")
        for n, label in KILLS.items():
            if terms == [label] and (not streaks or n in streaks):
                clauses.append("EXISTS (SELECT 1 FROM demo_round_highlights h, json_each(h.entries) hit "
                    "WHERE h.demo_id=d.id AND min(5,json_extract(hit.value,'$.kills'))=?"
                    + (" AND json_extract(hit.value,'$.steam')=?" if owner else "") + ")")
                params.append(n)
                if owner:
                    params.append(owner)
    return "(" + " OR ".join(clauses) + ")", params


def matched_clips(index, filters):
    terms = terms_for(filters.get("name_query") or "")
    if not terms:
        return []
    owner = filters.get("owner_steam_id") or filters.get("streak_account")
    streaks = filters.get("streaks")
    return [{"round": c["round"], "tags": [tag for tag in c["tags"]
             if any(term in clean(tag) for term in terms)]}
            for c in json.loads(index or "[]") if (not owner or c["steam"] == owner)
            and (not streaks or c["kills"] in streaks)
            and all(term in c["search"] for term in terms)]
