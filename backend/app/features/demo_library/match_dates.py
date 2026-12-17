"""Read Valve's match timestamp from the local replay companion file."""
from datetime import datetime, timezone, timedelta
from zipfile import ZipFile, BadZipFile
from pathlib import Path


def _varint(data: bytes, offset: int) -> tuple[int, int]:
    value = 0
    for shift, byte in enumerate(data[offset:offset + 10]):
        value |= (byte & 0x7f) << (shift * 7)
        if byte < 128:
            return value, offset + shift + 1
    raise ValueError("Incomplete replay metadata")


def sidecar_match_date(demo_path: str) -> str | None:
    path = Path(demo_path)
    if not path.name.lower().startswith("match730_") or path.suffix.lower() != ".dem":
        return None
    try:
        with path.with_name(path.name + ".info").open("rb") as file:
            prefix = file.read(32)
        # CDataGCCStrike15_v2_MatchInfo starts with varint matchid and matchtime.
        header, pos = _varint(prefix, 0)
        match_id, pos = _varint(prefix, pos)
        field, pos = _varint(prefix, pos)
        timestamp, _ = _varint(prefix, pos)
        if header != 8 or not match_id or field != 16:
            return None
        date = datetime.fromtimestamp(timestamp, tz=timezone.utc)
        if date.year < 2023 or (date - datetime.now(timezone.utc)).total_seconds() > 86400:
            return None
        return date.isoformat()
    except (OSError, OverflowError, ValueError):
        return None


def find_match_dates(rows: list[dict]) -> list[tuple[str, int]]:
    dates = []
    for row in rows:
        if row.get("match_date") or not row.get("path"):
            continue
        if date := sidecar_match_date(row["path"]):
            dates.append((date, row["id"]))
    return dates


def estimate_archive_start(row: dict) -> str | None:
    """Perfect World packages use China-local DOS time. Never use download time."""
    path = Path(row["path"])
    if row.get("source") != "Perfect World" and path.parent.parent.name.lower() != "wmpvp":
        return None
    try:
        minutes = float(row.get("duration_mins") or 0)
        if not 0 < minutes < 360:
            return None
        archive = path.with_suffix(".zip")
        if not archive.is_file() and row.get("origin_zip"):
            archive = Path(row["origin_zip"])
        if archive.suffix.lower() != ".zip":
            return None
        with ZipFile(archive) as package:
            demos = [f for f in package.infolist() if Path(f.filename).name.lower() == path.name.lower()]
        if len(demos) != 1 or (row.get("file_size") and demos[0].file_size != row["file_size"]):
            return None
        end = datetime(*demos[0].date_time, tzinfo=timezone(timedelta(hours=8)))
        if end.year < 2023 or end > datetime.now(timezone.utc) + timedelta(minutes=10):
            return None
        return (end - timedelta(minutes=minutes)).astimezone(timezone.utc).isoformat()
    except (OSError, ValueError, BadZipFile, OverflowError, TypeError):
        return None
