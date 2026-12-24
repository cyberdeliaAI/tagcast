"""A second, read-only look at saves that Change history calls unverified.

Nothing is sent to iBroadcast: one fresh library download is compared with what each
change wanted to write. A result is only final when the library proves it.
"""

from .library import (
    VIEW_FIELDS,
    ConflictError,
    LibraryError,
    _clean_id,
    _clean_value,
    number,
    wire_credits,
)

MAX_CHECKS = 20_000
CREDIT_KEYS = ("artist_id", "type", "phrase")


def _credits(library, value):
    """Credits as iBroadcast compares them, or None while a new artist has no known ID."""
    ids = {}
    for entry in value if isinstance(value, list) else []:
        if entry.get("artist_id") is None:
            ids[entry.get("name")] = library.find_artist(entry.get("name") or "")
            if ids[entry.get("name")] is None:
                return None
    return [(e["artist_id"], e.get("type") or "artist", e.get("phrase") or None)
            for e in wire_credits([{**dict.fromkeys(CREDIT_KEYS), **e} for e in value], ids)]


def _equal(library, now, key, value):
    if key == "credits":
        return _credits(library, now[key]) == _credits(library, value)
    return now[key] == value


def _metadata(library, change, item_id):
    kind, fields = change["kind"], change["fields"]
    now = library.current(kind, item_id)
    values = {key: now[key] for key in fields}
    album_id = item_id if kind == "album" else library.active_track_album(item_id)
    context = change.get("libraryView")
    # Combining discs changes the numbers iBroadcast reports, so other views do not compare.
    if isinstance(context, dict) and "album_combined_view" in context and context != {
            "combine_sets": bool(library.combine_sets),
            "album_combined_view": library.album_combined_view(album_id)}:
        return "unclear", {}
    if kind == "track" and change.get("albumId") is not None and _clean_id(change["albumId"]) != album_id:
        return "unclear", {}
    if all(_equal(library, now, key, _clean_value(key, v["after"])) for key, v in fields.items()):
        return "saved", values
    if all(_equal(library, now, key, v["before"]) for key, v in fields.items()):
        return "old", values
    return "other", values


def _artwork(library, change, item_id):
    wanted, previous = number(change["artwork"].get("artwork_id")), change["artwork"].get("previous") or {}
    if not wanted:
        raise LibraryError("Invalid artwork change.")
    if change["kind"] == "artist":
        now = library.artist_art(item_id)
        return ("saved" if now == wanted else "old" if now == number(previous.get("artwork_id")) else "other"), {}
    now = library.album_art_state(item_id)
    before = {number(k): number(v) for k, v in (previous.get("tracks") or {}).items()}
    return ("saved" if now and set(now.values()) == {wanted} else "old" if now == before else "other"), {}


def _membership(library, change, item_id):
    """Moves to another album are stored as album names, so equal names prove nothing."""
    album = library.album_view(library.active_track_album(item_id))
    names = {album["name"], f"{album['name']} · {album['artist']}"}
    before, after = change["fields"]["album"]["before"], change["fields"]["album"]["after"]
    if before == after:
        return "unclear", {}
    return ("saved" if after in names else "old" if before in names else "other"), {"album": album["name"]}


def _trash(library, item_id):
    track = library.tracks.get(item_id)
    if not track:
        return "gone", {}  # also after emptying the trash, or with another account
    return ("saved" if track.get("trashed") else "old"), {}


def check_change(library, change):
    """("saved" | "old" | "other" | "unclear" | "gone", current values) for one stored change."""
    kind, fields = change.get("kind"), change.get("fields")
    if kind not in ("album", "track", "artist") or not isinstance(fields, dict) or not fields:
        raise LibraryError("Only metadata, artwork, album and trash changes can be checked again.")
    if any(not isinstance(v, dict) or not {"before", "after"} <= set(v) for v in fields.values()):
        raise LibraryError("Every field needs a before and after value.")
    item_id = _clean_id(change.get("id"))
    try:
        if set(fields) == {"trash"} and kind == "track":
            return _trash(library, item_id)
        if isinstance(change.get("artwork"), dict) and kind != "track":
            return _artwork(library, change, item_id)
        if set(fields) == {"album"} and kind == "track":
            return _membership(library, change, item_id)
        if kind == "artist" or not set(fields) <= set(VIEW_FIELDS[kind]):
            raise ConflictError("This change cannot be compared.")
        return _metadata(library, change, item_id)
    except ConflictError:
        return "unclear", {}
    except LibraryError:
        return "gone", {}


def check(studio, body):
    changes = body.get("changes")
    if not isinstance(changes, list) or not changes or any(not isinstance(c, dict) for c in changes):
        raise LibraryError("There are no unverified changes to check.")
    if len(changes) > MAX_CHECKS:
        raise LibraryError(f"Check at most {MAX_CHECKS:,} changes at a time.")
    client = studio._require_client()
    if body.get("session") != studio.playback_session:
        raise ConflictError("The account or library changed. Reload the library.")
    # Always a new download: the copy in memory may predate the write that is in doubt.
    library, _ = studio._current(client, refresh=True)
    results = []
    for change in changes:
        result, now = check_change(library, change)
        results.append({"result": result, "now": now})
    return {"results": results}
