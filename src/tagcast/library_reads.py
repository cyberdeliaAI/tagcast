"""Read-only questions about the loaded library: search, browsing, favourites and lookups."""

import re

from .artist_cleanup import guest_credit_page
from .library import ConflictError, number
from .transport import ApiError, NotConnected


class LibraryReads:
    """The part of ``Studio`` that answers from the loaded copy, without writing anything."""

    def album_details(self, ids):
        with self.lock:
            library = self.library
        if library is None:
            library, _ = self._current(self._require_client())
        if not ids or len(ids) > 500:
            raise ApiError("Choose between 1 and 500 albums.")
        return [library.album_view(number(i)) for i in ids]

    def search_tracks(self, query, order=None, offset=None, limit=None):
        query = str(query or "").strip()
        if len(query) > 200:
            raise ApiError("Use a shorter search.")
        paged = offset is not None or limit is not None
        if paged:
            try:
                offset = int(offset) if offset is not None else 0
                limit = int(limit) if limit is not None else 200
            except (TypeError, ValueError):
                raise ApiError("Choose a valid track search page.") from None
            if offset < 0 or not 1 <= limit <= 200 or order == "latest":
                raise ApiError("Choose a valid track search page of up to 200 tracks.")
        with self.lock:
            library = self.library
        if library is None:
            library, _ = self._current(self._require_client())
        if order == "latest":
            return library.latest_tracks()
        if paged:
            return library.search_tracks(query, limit, relevance=order == "relevance", offset=offset, paged=True)
        return library.search_tracks(query, relevance=order == "relevance")

    def favourites(self, query="", offset="0", limit="50"):
        query = str(query or "").strip()
        try:
            offset, limit = int(offset), int(limit)
        except (TypeError, ValueError):
            raise ApiError("Choose a valid favourites page.") from None
        if len(query) > 200 or offset < 0 or limit not in (50, 100, 200):
            raise ApiError("Choose a valid favourites page and a search of at most 200 characters.")
        with self._browse_library() as library:
            return library.favourites(query, offset, limit)

    def recently_played(self, query="", offset="0", limit="50", refresh=False):
        query = str(query or "").strip()
        try:
            offset, limit = int(offset), int(limit)
        except (TypeError, ValueError):
            raise ApiError("Choose a valid recently played page.") from None
        if len(query) > 200 or offset < 0 or limit not in (50, 100, 200):
            raise ApiError("Choose a valid page and a search of at most 200 characters.")
        with self.lock:
            if self.config.get("record_plays") is not True:
                return {"enabled": False, "available": False, "tracks": [], "total": 0}
        client = self._require_client()
        library, _ = self._current(client, refresh=refresh)
        if not library.recent_loaded:
            library, _ = self._current(client, refresh=True)
        with self.lock:
            if client is not self.client:
                raise NotConnected("You disconnected from iBroadcast.")
            if self.config.get("record_plays") is not True:
                return {"enabled": False, "available": False, "tracks": [], "total": 0}
        return {"enabled": True, **library.recently_played(query, offset, limit)}

    def artist_cleanup(self, offset="0"):
        try:
            offset = int(offset)
        except (ValueError, TypeError):
            raise ApiError("Choose a valid page.") from None
        if offset < 0:
            raise ApiError("Choose a valid page.")
        with self._browse_library(require_loaded=ApiError("Load the library before analysing guest credits.",
                                                          code="artist_cleanup.load_library")) as library:
            return guest_credit_page(library.guest_credit_rows, offset)

    def browse(self, kind, key=None, query="", offset="0", limit="50", sort="az"):
        query = str(query or "").strip()
        try:
            offset, limit = int(offset), int(limit)
        except (TypeError, ValueError):
            raise ApiError("Choose a valid browse page.") from None
        uploads = kind in ("upload-folders", "uploaded")
        if kind not in ("track-artists", "composers", "genres", "years", "decades", "tags", "upload-folders", "uploaded") \
                or sort not in (("az", "za", "album") if uploads and key is not None else ("az", "za", "count")) \
                or len(query) > 200 or offset < 0 or limit not in (24, 50, 60, 100, 200) \
                or (key is not None and (not isinstance(key, str) or len(key) > 500)):
            raise ApiError("Choose a valid group, page and a search of at most 200 characters.")
        if uploads:
            client = self._require_client()
            with self.lock:
                library = self.library
                if client is not self.client or library is None or self.library_user is None:
                    raise ApiError("Load the library before browsing uploads.")
                owner = self.library_user, self.playback_session
            result = library.browse(kind, key, query, offset, limit, sort)
            with self.lock:
                if client is not self.client or library is not self.library \
                        or owner != (self.library_user, self.playback_session):
                    raise ConflictError("The library changed. Open the upload group again.")
            return result
        with self._browse_library(tags=kind == "tags") as library:
            return library.browse(kind, key, query, offset, limit, sort)

    def artist_appearances(self, ids):
        ids = ids.split(",")
        if len(ids) > 100 or any(not re.fullmatch(r"[1-9][0-9]{0,31}", i) for i in ids):
            raise ApiError("Choose valid album artist IDs.")
        with self._browse_library(require_loaded=ConflictError("The account or library changed. Reload the library.")) as library:
            return {"album_ids": library.artist_appearance_album_ids(ids)}

    def lookup_album(self, source, album_id=None, artist=None, album=None):
        if album_id and not (artist and album):
            library, _ = self._library()
            view = library.album_view(number(album_id))
            artist, album = artist or view["artist"], album or view["name"]
        return {"source": source, "artist": artist, "album": album,
                "candidates": self.lookup.album(source, artist, album)}

    def lookup_artist(self, source, name):
        return {"source": source, "name": name, "candidates": self.lookup.artist(source, name)}

    def related_artwork(self, album_id=None, artist_id=None):
        """Images iBroadcast already has for this album or artist (the web editor's picker)."""
        client = self._require_client()
        library, _ = self._library()
        # Like the web editor, ask with one of the album's or the artist's own tracks; with
        # track_id 0 iBroadcast answers with images of unrelated artists.
        if album_id:
            track_id = next(iter(library.album_art_state(number(album_id))), 0)
        else:
            track_id = library.first_track_of_artist(number(artist_id))
        if not track_id:
            return {"artwork": []}
        data = client._jsonrequest("get_artwork", track_id=track_id, artist_id=number(artist_id))
        ids = []
        for item in data.get("art") or []:
            artwork_id = number(item.get("artwork_id") if isinstance(item, dict) else item)
            if artwork_id and artwork_id not in ids:
                ids.append(artwork_id)
        return {"artwork": [{"artwork_id": i, "thumb": library.art_url(i, 150),
                             "image": library.art_url(i, 1000)} for i in ids[:40]]}
