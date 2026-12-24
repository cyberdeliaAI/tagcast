"""The library copy: downloading, sharing one download, and the copy on disk."""

import gzip
import json
import logging
import threading
import time
import zlib
from contextlib import contextmanager

from .errors import error_payload
from .library import ConflictError, Library, LibraryError, text
from .transport import NotConnected

log = logging.getLogger("tagcast")

CACHE_FILE = "library-cache.json.gz"


class LibraryCache:
    """The part of ``Studio`` that holds one checked library copy per account and revision."""

    def _read_cache(self, user_id, lastmodified, combine_sets):
        try:
            data = json.loads(gzip.decompress((self.home / CACHE_FILE).read_bytes()))
            revision = data.get("status", {}).get("lastmodified")
            if not user_id or data.get("user_id") != user_id or not revision \
                    or (lastmodified is not None and revision != lastmodified) \
                    or data.get("combine_sets") is not combine_sets:
                return None
            library = Library(data)
            return library if self._reusable_library(library) else None
        except (OSError, ValueError, TypeError, AttributeError, EOFError, LibraryError, zlib.error):
            return None

    @staticmethod
    def _reusable_library(library):
        # A matching metadata revision does not renew expired streaming URLs.
        expires = library.expires
        expired = expires.isascii() and expires.isdecimal() and int(expires) <= time.time()
        return not expired and (library.combine_sets or not library.combined_view)

    def _write_cache(self, library, user_id, client):
        """Write the library to disk in the background; a failed write only costs a download."""
        if not library.combine_sets and library.combined_view:
            return  # A transitional combined response must not become the final cache.
        def write():
            with self.cache_lock:
                if client is not self.client:  # disconnected before the write started
                    return
                try:
                    data = {"user_id": user_id, **library.to_cache()}
                    self._write_bytes(CACHE_FILE, gzip.compress(
                        json.dumps(data, separators=(",", ":")).encode(), compresslevel=5))
                except (OSError, ValueError) as error:
                    log.warning("Could not write the library cache: %s", error)
        threading.Thread(target=write, daemon=True).start()

    def _forget_cache(self):
        with self.cache_lock:
            if self.client is not None:  # a new sign-in won the race with logout
                return
            try:
                (self.home / CACHE_FILE).unlink()
            except OSError:
                pass

    def _release_replaced(self):
        """Let drafts and caches drop a replaced library copy, so its memory is freed.

        Their own locks can be held during a request. Never wait for them here.
        """
        def release():
            for service in (self.lyrics, self.playlist_import, self.audio_downloads):
                service.release_replaced()
        threading.Thread(target=release, daemon=True, name="tagcast-release-library").start()

    def _fetch(self, client):
        try:
            return client.fetch_library()
        except NotConnected:
            self._disconnect(expected_client=client)
            raise

    def _remote_state(self, client):
        """Ask iBroadcast (cheaply) when the library last changed, and for whom."""
        try:
            data = client._jsonrequest("status")
        except NotConnected:
            self._disconnect(expected_client=client)
            raise
        user = data.get("user") if isinstance(data.get("user"), dict) else {}
        status = data.get("status") if isinstance(data.get("status"), dict) else {}
        with self.lock:
            self._check_client(client)
            self._accept_account(client, user, remember=True)
            return text(status.get("lastmodified")), self.account_id

    def _keep(self, library, user_id, started, client):
        """Keep a download, unless the session it belongs to ended meanwhile (Disconnect)."""
        with self.lock:
            if client is not self.client:
                return False
            self.library, self.library_user, self.library_started = library, user_id, started
        self._release_replaced()
        self._write_cache(library, user_id, client)
        return True

    def _current(self, client, refresh=False, after=None, *, known=None):
        """The library as iBroadcast has it now. Downloads only when it changed since our copy.

        iBroadcast has no partial library download, but its status call reports
        "lastmodified", which changes with every library edit (the web player relies on
        the same signal). Returns (library, source) with source memory, cache or download.

        refresh skips that check. after=<download number> also skips it, but accepts a
        download that started after that one, so a read-back can share a download.
        (Numbers, not times: on Windows the clock ticks only every ~15 ms.)
        """
        lastmodified, user_id = self._remote_state(client)
        if lastmodified and not refresh and after is None:  # a read-back always reads fresh data
            with self.lock:
                loaded = self.library
            if library := self._in_memory(client, user_id, lastmodified):
                return library, "memory"
            # When checking the mounted startup copy we already know what was on disk.
            if known is None and (library := self._read_cache(user_id, lastmodified, self.combine_sets)):
                with self.lock:
                    self._check_client(client)
                    if self.library is not None and self.library is not loaded and self.library_user == user_id:
                        return self.library, "memory"  # a newer copy arrived while this file was being read
                    self.library, self.library_user = library, user_id
                self._release_replaced()
                return library, "cache"
        with self.download_lock:
            # a download that finished while we waited (e.g. a read-back) may be current
            if lastmodified and not refresh and after is None \
                    and (library := self._in_memory(client, user_id, lastmodified)):
                return library, "memory"
            with self.lock:
                self._check_client(client)
                if after is not None and self.library and self.library_user == user_id \
                        and self.library_started > after:
                    return self.library, "memory"
                self.downloads += 1
                started = self.downloads
            library = self._fetch(client)
            library.combine_sets = self.combine_sets  # as read by _remote_state just before
            if not self._keep(library, user_id, started, client):
                raise NotConnected("You disconnected from iBroadcast.")
        return library, "download"

    def _in_memory(self, client, user_id, lastmodified):
        with self.lock:
            self._check_client(client)
            library, owner, combine_sets = self.library, self.library_user, self.combine_sets
        if library and owner == user_id and library.lastmodified == lastmodified \
                and library.combine_sets == combine_sets \
                and self._reusable_library(library):
            return library
        return None

    def account_settings(self):
        """iBroadcast settings that change what can be saved, checked now."""
        client = self._require_client()
        self._remote_state(client)
        with self.lock:
            self._check_client(client)
            return {"combine_sets": self.combine_sets}

    def load_library(self, refresh=False, *, startup=False, playback_first=False, session=None, known=None):
        with self.lock:
            client = self._require_client()
            if (startup or known is not None) and session != self.playback_session:
                raise NotConnected("The playback session changed. Reload Tagcast.")
        library = self._startup_library(client) if startup and not refresh else None
        if library is not None and playback_first:
            # Queue restoration only needs the mounted account and requested track IDs.
            # Resolve native disc membership once, before the queue and album reads run in parallel.
            combined_view = library.combined_view
            with self.lock:
                self._check_client(client)
                return {"source": "playback", "playback_profile": self.collections.playback_profile(library),
                        "combined_view": combined_view}
        if library is None:
            library, source = self._current(client, refresh, known=known)
        else:
            source = "startup"
        if source == "memory" and known == library.queue_snapshot:
            with self.lock:
                self._check_client(client)
                return {"source": "current", "premium": self.premium, "account": self.account}
        albums = library.album_index()
        try:
            favourites = self.collections.album_favourites(library)
        except LibraryError as error:
            favourites = {"albums": None, "error": str(error)}
        try:
            artist_favourites = self.collections.artist_favourites(
                library, {entry["id"] for a in albums for entry in a["album_artists"] if entry["id"] != "0"})
        except LibraryError as error:
            artist_favourites = {"artists": None, "error": str(error)}
        try:
            worklist = self.worklist.view(library)
        except LibraryError as error:
            worklist = {"later": [], "skipped": {}, **error_payload(error)}
        result = {"albums": albums, "artists": library.artist_names(),
                "playback_profile": self.collections.playback_profile(library),
                "editor_names": library.editor_names(),
                "album_favourites": favourites,
                "artist_favourites": artist_favourites,
                "worklist": worklist,
                "playlists_count": self.collections.playlist_count(library),
                "favourites_count": library.favourite_count(),
                "source": source, "snapshot": library.queue_snapshot, "lastmodified": library.lastmodified,
                "combine_sets": library.combine_sets, "combined_view": library.combined_view}
        with self.lock:
            self._check_client(client)
            result["premium"] = self.premium
            result["account"] = self.account
            return result

    def _startup_library(self, client):
        """Mount only a matching local copy. Normal loads and write checks still consult status."""
        with self.lock:
            self._check_client(client)
            user_id, combine = self.account_id, self.combine_sets
            if not user_id:
                return None
            library = self.library
        if library is None:
            library = self._read_cache(user_id, None, combine)
        with self.lock:
            self._check_client(client)
            if self.library is not None:
                library = self.library if self.library_user == user_id else None
            if library is None or self.account_id != user_id or library.combine_sets != self.combine_sets \
                    or not self._reusable_library(library):
                return None
            self.library, self.library_user = library, user_id
            return library

    def _library(self):
        with self.lock:
            library, user_id = self.library, self.library_user
        if library is None:
            library, _ = self._current(self._require_client())
            with self.lock:
                user_id = self.library_user
        return library, user_id

    @contextmanager
    def _browse_library(self, tags=False, *, require_loaded=None):
        """Read the loaded snapshot; fresh remote checks belong to reloads and writes."""
        client = self._require_client()
        if require_loaded is not None:
            with self.lock:
                library, account = self.library, self.library_user
            if library is None:
                raise require_loaded
        else:
            library, account = self._library()
        with self.lock:
            owner = client, account, self.playback_session

        def check_owner():
            with self.lock:
                if not account or library is not self.library or owner != (
                        self.client, self.library_user, self.playback_session):
                    raise ConflictError("The account or library changed. Reload the library.")

        check_owner()
        if tags and not library.tags_loaded:
            # Older disk snapshots can omit tags. Upgrade only when this feature is read.
            library, _ = self._current(client, refresh=True)
            check_owner()
            if not library.tags_loaded:
                raise LibraryError("Tags were not returned by iBroadcast. Reload the library.")
        yield library
        check_owner()  # A late response must not expose a replaced account/snapshot.
