"""Conservative comparisons with one loaded iBroadcast library, never audio identity."""

import re
import unicodedata
from collections import Counter, defaultdict

from . import upload_check, uploads
from .library import FORMATS, number, text, title_key, uploaded_at

KEPT = "kept"
MAX_CANDIDATES = 4
LOCAL_FIELDS = ("album", "albumartist", "artist", "title", "track", "disc", "disc_total",
                "hint", "year", "duration", "format")


def _key(value):
    return title_key(unicodedata.normalize("NFC", text(value)))


def _local(row):
    return {k: row.get(k) for k in LOCAL_FIELDS}


def _remote(library, track_id):
    """Only active, uniquely contained tracks have a usable displayed position."""
    containers = library.track_containers.get(track_id, ())
    if len(containers) != 1:
        return None
    album_id = containers[0]
    album, raw = library.albums[album_id], library.tracks[track_id]
    disc, track = library.track_position(track_id)
    artist_id, albumartist_id = number(raw.get("artist_id")), number(album.get("artist_id"))
    return {"id": str(track_id), "album_id": str(album_id), "source": str(number(raw.get("album_id"))),
            "album": text(album.get("name"))[:512], "title": text(raw.get("title"))[:512],
            "artist": library.artist_name(artist_id)[:512] if artist_id in library.artists else "",
            "albumartist": library.artist_name(albumartist_id)[:512],
            "disc": disc, "track": track, "duration": number(raw.get("length")),
            "year": number(raw.get("year")) or number(album.get("year")),
            "format": FORMATS.get(text(raw.get("type")).strip().lower(), ""),
            "uploaded": uploaded_at(raw)}


def _conflict(local, remote):
    for key in ("album", "title", "artist", "track"):
        if not local[key] or not remote[key]:
            return "incomplete"
        if _key(local[key]) != _key(remote[key]):
            return "different"
    if _key(local["albumartist"] or local["artist"]) != _key(remote["albumartist"]):
        return "different"
    year = re.match(r"^(\d{4})", local["year"] or "")
    if year and remote["year"] and int(year[1]) != remote["year"]:
        return "different"
    disc, hint = local["disc"], local["hint"]
    if (hint and hint != disc) or (not disc and (local["disc_total"] or 0) > 1) \
            or (disc or 1) != (remote["disc"] or 1):
        return "disc"
    if not local["duration"] or remote["duration"] <= 0:
        return "incomplete"
    if abs(local["duration"] - remote["duration"]) > 2:
        return "duration"
    return ""


def compare(library, rows, current):
    """One pass over album names. Index only relevant positions and full titles."""
    positions, titles = defaultdict(list), defaultdict(list)
    names = {_key(row.get("album")) for row in rows}
    names.discard("")
    if not names:
        return
    for album_id, album in library.albums.items():
        if not current():
            raise uploads.Stopped()
        name = _key(album.get("name"))
        if album.get("trashed") or name not in names:
            continue
        for track_id in dict.fromkeys(library.active_track_ids(album_id)):
            remote = _remote(library, track_id)
            if not remote or remote["album_id"] != str(album_id):
                continue
            if remote["track"] > 0:
                positions[name, remote["track"]].append(remote)
            if remote["title"]:
                titles[name, _key(remote["title"])].append(remote)

    matched = []
    for row in rows:
        local = _local(row)
        name, title = _key(local["album"]), _key(local["title"])
        artist = _key(local["artist"])
        disc = local["disc"] or local["hint"]
        candidates = {}
        # A conflicting disc is never a replacement target. Still flag identical
        # title/artist/position across discs because native duplicate rules may differ.
        for other in positions.get((name, local["track"]), ()):
            if disc and other["disc"] and disc != other["disc"] and title != _key(other["title"]):
                continue
            if title == _key(other["title"]) or (artist and artist == _key(other["artist"])):
                candidates[other["id"]] = other
        for other in titles.get((name, title), ()):
            if not artist or artist == _key(other["artist"]):
                candidates[other["id"]] = other
        if not candidates:
            continue
        remote = next(iter(candidates.values()))
        reason = "multiple" if len(candidates) > 1 else _conflict(local, remote)
        formats = (remote["format"], local["format"])
        if not reason and not all(fmt in {"FLAC", "MP3"} for fmt in formats):
            reason = "format"
        advice = "manual" if reason else "same" if formats[0] == formats[1] else (
            "upgrade" if formats[1] == "FLAC" else "downgrade")
        row["comparison"] = {"local": local, "candidates": list(candidates.values())[:MAX_CANDIDATES],
                             "count": len(candidates), "advice": advice, "reason": reason}
        matched.append(row["comparison"])
    # Two local versions proposing the same existing track must never be ranked.
    targets = Counter(c["id"] for match in matched for c in match["candidates"])
    for match in matched:
        if match["count"] == 1 and targets[match["candidates"][0]["id"]] > 1:
            match.update(advice="manual", reason="multiple")


def plan(library, items, stop, current):
    """Attach choices only to eligible files after MD5 and recent-outcome checks."""
    if not library.tracks:
        return {}
    rows = {}
    for index, item in enumerate(items):
        if not current():
            raise uploads.Stopped()
        if item.status == uploads.NEW:
            try:
                rows[index] = upload_check.review_tags(item, stop)
            except (OSError, uploads.FileChanged):
                item.status = uploads.UNREADABLE
                item.note = "The file changed during the album comparison. Prepare again."
    compare(library, list(rows.values()), current)
    matches = {}
    for index, row in rows.items():
        if "comparison" in row:
            items[index].status = KEPT
            matches[index] = dict(row["comparison"], choice="keep")
    return matches


def receipt(library, item, match):
    """A positive upload receipt and a matching new library row are both required."""
    old = match["candidates"][0]
    new_id, old_id = number(item.track_id), number(old["id"])
    if item.status != uploads.SENT or new_id <= 0 or new_id == old_id:
        return "unconfirmed"
    new = _remote(library, new_id)
    if not new:
        return "waiting"
    if not item.verified or new["format"] != match["local"]["format"] or _conflict(match["local"], new):
        return "unconfirmed"
    previous = _remote(library, old_id)
    if not previous:
        raw = library.tracks.get(old_id)
        return "replaced" if raw is None or raw.get("trashed") else "unconfirmed"
    if previous != old or not number(previous["source"]) or not number(new["source"]):
        return "unconfirmed"
    return "both"
