"""A small in-memory library for the download engine tests, from raw iBroadcast tables."""

import threading

from tagcast import download_engine as engine
from tagcast.download_engine import text


class Table:
    """An iBroadcast library table. Rows stay compact lists, read through the field map."""

    def __init__(self, raw):
        raw = raw if isinstance(raw, dict) else {}
        mapping = raw.get("map") if isinstance(raw.get("map"), dict) else {}
        self.fields = {k: v for k, v in mapping.items() if type(v) is int and v >= 0}
        self.rows = {int(k): v for k, v in raw.items()
                     if str(k).isdigit() and isinstance(v, (list, dict))}

    def get(self, row_id, field, default=None):
        row = self.rows.get(row_id)
        if row is None:
            return default
        if isinstance(row, dict):
            return row.get(field, default)
        index = self.fields.get(field)
        if index is None or index >= len(row):
            return default
        return row[index]

    def __contains__(self, row_id):
        return row_id in self.rows

    def __iter__(self):
        return iter(self.rows)


class MemoryLibrary(engine.Library):
    def __init__(self, response, user_id, premium):
        raw = response.get("library", response)
        if not isinstance(raw, dict) or not all(k in raw for k in ("tracks", "albums", "artists")):
            raise engine.Fail("Incomplete library.")
        self.artists = Table(raw["artists"])
        self.albums = Table(raw["albums"])
        self.tracks = Table(raw["tracks"])
        self.expires = text(raw.get("expires"))
        self.user_id = user_id
        self.premium = premium
        self._discs = None
        self.plan_lock = threading.Lock()
        self._album_members = self._default_directories = None
        self._path_plans = {}
