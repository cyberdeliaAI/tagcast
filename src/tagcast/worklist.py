"""Local to-do lists per iBroadcast account; nothing here is ever sent to iBroadcast.

``later`` holds tracks to look at later, each with an optional note. ``skipped`` holds the
albums that someone wants to leave as they are, per Health check.
"""

from datetime import datetime, timezone

from .collections import track_ids
from .library import ConflictError, LibraryError

FILENAME = "worklist.json"
MAX_LATER = 2_000
MAX_NOTE = 500
MAX_SKIPPED = 50_000
CHECKS = ("genre", "year", "artist_image", "cover", "composer", "combined", "small", "incomplete", "duplicates")
TEXT_FIELDS = ("note", "added", "title", "artist", "album")


def _valid_id(value):
    return isinstance(value, str) and value.isascii() and value.isdigit() and len(value) <= 32 and int(value) > 0


def _valid(data):
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("accounts"), dict):
        return False
    for lists in data["accounts"].values():
        if not isinstance(lists, dict) or not isinstance(lists.get("later"), dict) \
                or not isinstance(lists.get("skipped"), dict):
            return False
        if any(not _valid_id(i) or not isinstance(row, dict)
               or any(not isinstance(row.get(k), str) for k in TEXT_FIELDS) for i, row in lists["later"].items()):
            return False
        if any(not isinstance(ids, list) or not all(map(_valid_id, ids)) for ids in lists["skipped"].values()):
            return False
    return True


class Worklist:
    def __init__(self, studio):
        self.studio = studio

    def _load(self):
        """The whole file and this account's lists. An unreadable file is reported, never replaced."""
        studio = self.studio
        data = studio._read(FILENAME)
        if data is None and not (studio.home / FILENAME).exists():
            data = {"version": 1, "accounts": {}}
        if not _valid(data):
            raise LibraryError("Tagcast cannot read the local worklist, so it was left as it is. "
                               "Check worklist.json in the settings folder.", code="worklist.unreadable")
        return data, data["accounts"].setdefault(str(studio.library_user), {"later": {}, "skipped": {}})

    def _store(self, data):
        try:
            self.studio._write(FILENAME, data)
        except OSError as error:
            raise LibraryError("Tagcast could not save the local worklist. Check the settings folder.",
                               code="worklist.not_saved") from error

    def _library(self, body):
        studio = self.studio
        studio._require_client()
        if not studio.library or body.get("session") != studio.playback_session:
            raise ConflictError("The account or library changed. Reload the library.")
        return studio.library

    @staticmethod
    def _describe(library, track_id):
        """Current names for display, or None once the track is gone or in the trash."""
        try:
            album_id = library.active_track_album(track_id)
            track, album = library.track_view(track_id), library.albums[album_id]
        except LibraryError:
            return None
        return {"album_id": str(album_id), "title": track["title"], "artist": track["artist"],
                "album": str(album.get("name") or "")}

    def view(self, library=None):
        studio = self.studio
        with studio.lock:
            studio._require_client()
            library = library if library is not None else studio.library
            _, lists = self._load()
            return self._answer(library, lists)

    def _answer(self, library, lists):
        later = []
        for item_id, row in lists["later"].items():
            now = self._describe(library, int(item_id))
            later.append({"id": item_id, "note": row["note"], "added": row["added"], "available": now is not None,
                          **(now or {"album_id": "", **{k: row[k] for k in ("title", "artist", "album")}})})
        later.sort(key=lambda row: row["added"])
        active = {str(i) for i in library.album_ids()}
        return {"later": later, "skipped": {check: [i for i in lists["skipped"].get(check, []) if i in active]
                                            for check in CHECKS if lists["skipped"].get(check)}}

    def later(self, body):
        """Add a track, change its note, or take it off the list."""
        [track_id] = track_ids([body.get("id")], 1)
        remove, note = body.get("remove", False), body.get("note", "")
        if type(remove) is not bool or not isinstance(note, str) or len(note.strip()) > MAX_NOTE:
            raise LibraryError(f"Use at most {MAX_NOTE} characters for a note.")
        studio = self.studio
        with studio.lock:
            library = self._library(body)
            data, lists = self._load()
            item_id, known = str(track_id), lists["later"].get(str(track_id))
            if remove:
                lists["later"].pop(item_id, None)
            else:
                now = self._describe(library, track_id)
                if now is None and known is None:
                    raise ConflictError("This track is no longer available. Reload the library.")
                if known is None and len(lists["later"]) >= MAX_LATER:
                    raise LibraryError("The Fix later list is full. Finish some tracks first.", code="worklist.full")
                named = {k: now[k] for k in ("title", "artist", "album")} if now else known
                lists["later"][item_id] = {**named, "note": note.strip(), "added": known["added"] if known
                                           else datetime.now(timezone.utc).isoformat(timespec="seconds")}
            self._store(data)
            return self._answer(library, lists)

    def skip(self, body):
        """Leave albums out of one Health check's worklist, or bring them back."""
        check, skipped = body.get("check"), body.get("skipped")
        if check not in CHECKS or type(skipped) is not bool:
            raise LibraryError("Choose a Health check and whether its albums are skipped.")
        chosen = [str(i) for i in track_ids(body.get("albums"), 100)] if skipped else None
        studio = self.studio
        with studio.lock:
            library = self._library(body)
            data, lists = self._load()
            if skipped:
                if not chosen or not set(chosen) <= {str(i) for i in library.album_ids()}:
                    raise ConflictError("This album is no longer available. Reload the library.")
                kept = list(dict.fromkeys(lists["skipped"].get(check, []) + chosen))
                if len(kept) > MAX_SKIPPED:
                    raise LibraryError("Too many albums are skipped for this check.")
                lists["skipped"][check] = kept
            else:
                lists["skipped"].pop(check, None)
            self._store(data)
            return self._answer(library, lists)
