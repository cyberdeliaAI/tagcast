"""Replaced library copies: a late old copy never wins, and its memory is released."""

import gc
import tempfile
import threading
import time
import unittest
import weakref
from pathlib import Path
from unittest.mock import Mock, patch

from test_library import raw

from tagcast.client import Studio
from tagcast.library import ConflictError, Library


def copy_of(revision):
    data = raw()
    data["status"] = {"lastmodified": revision}
    data["combine_sets"] = False
    return Library(data)


class LibraryCopyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.studio = Studio(Path(self.temp.name))
        self.studio.client = self.client = Mock()
        self.studio.playback_session, self.studio.account_id = "session-one", "one"
        self.studio._remote_state = Mock(return_value=("new", "one"))
        self.studio._write_cache = Mock()

    def test_a_download_that_finishes_during_a_slow_cache_read_is_kept(self):
        newer = copy_of("newer")

        def slow_read(*_):
            self.assertTrue(self.studio._keep(newer, "one", 1, self.client))
            return copy_of("new")
        with patch.object(self.studio, "_read_cache", slow_read):
            library, source = self.studio._current(self.client)
        self.assertIs(library, newer)
        self.assertIs(self.studio.library, newer)
        self.assertEqual(source, "memory")

    def test_a_cache_read_without_competition_is_used(self):
        cached = copy_of("new")
        with patch.object(self.studio, "_read_cache", return_value=cached):
            self.assertEqual(self.studio._current(self.client), (cached, "cache"))
        self.assertIs(self.studio.library, cached)

    def test_drafts_and_caches_release_a_replaced_copy(self):
        studio = self.studio
        studio.library, studio.library_user = copy_of("old"), "one"
        old = weakref.ref(studio.library)
        body = {"session": "session-one"}
        draft = studio.playlist_import.read({**body, "text": "title,artist\nSong One,Artist A\n"})
        mapped = {**body, "id": draft["id"], "revision": 1, "mapping": {"title": 0, "artist": 1}}
        matched = studio.playlist_import.match(mapped)
        self.client._jsonrequest.return_value = {"userdata": []}
        track = {**body, "track_id": "100", "title": "Song One", "artist": "Artist A"}
        lyrics = studio.lyrics.view({**track, "refresh": True})
        studio.premium = True
        studio.lyrics.prepare({**track, "before_token": lyrics["before_token"], "lyrics": "New text"})
        self.assertIsNotNone(old())
        self.assertTrue(studio._keep(copy_of("new"), "one", 2, self.client))
        until = time.monotonic() + 5
        while old() is not None and time.monotonic() < until:
            time.sleep(.01)
            gc.collect()
        self.assertIsNone(old(), "A draft or cache still holds the replaced library")
        with self.assertRaises(ConflictError):
            studio.playlist_import.search({**mapped, "revision": matched["revision"], "query": "song"})

    def test_releasing_never_waits_under_the_account_lock(self):
        studio = self.studio
        with studio.playlist_import.lock, studio.lyrics.lock:
            done = threading.Event()
            threading.Thread(target=lambda: (studio._keep(copy_of("new"), "one", 1, self.client), done.set())).start()
            self.assertTrue(done.wait(2), "A replaced library waited for a draft lock")


if __name__ == "__main__":
    unittest.main()
