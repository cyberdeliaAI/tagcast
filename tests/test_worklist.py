"""The local worklists: per account, atomic, and never a request to iBroadcast."""

import json
import tempfile
import threading
import unittest
from pathlib import Path

from test_album_merge import data

from tagcast.connection import Connection
from tagcast.library import ConflictError, Library, LibraryError
from tagcast.worklist import MAX_LATER, MAX_NOTE, Worklist


class LocalStudio(Connection):
    client_id = scopes = None

    def __init__(self, home):
        self.home = Path(home)
        self.lock = threading.RLock()
        self.raw = data()
        self.library = Library(self.raw)
        self.library_user, self.playback_session, self.client = "7", "one", object()

    def _require_client(self):
        return self.client


class WorklistTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.studio = LocalStudio(folder.name)
        self.list = Worklist(self.studio)
        self.file = self.studio.home / "worklist.json"

    def later(self, **body):
        return self.list.later({"session": "one", **body})["later"]

    def test_a_track_keeps_its_place_and_date_when_the_note_changes(self):
        self.later(id="101", note="  wrong year ")
        first = self.later(id="102")[0]
        self.assertEqual({k: first[k] for k in ("id", "album_id", "title", "artist", "album", "note", "available")},
                         {"id": "101", "album_id": "11", "title": "Song 101", "artist": "A", "album": "Fragments",
                          "note": "wrong year", "available": True})
        rows = self.later(id="101", note="other cover")
        self.assertEqual([(r["id"], r["note"]) for r in rows], [("101", "other cover"), ("102", "")])
        self.assertEqual(rows[0]["added"], first["added"])
        self.assertEqual([r["id"] for r in self.later(id="101", remove=True)], ["102"])
        self.assertEqual(len(self.later(id="101", remove=True)), 1, "removing twice is harmless")

    def test_a_track_that_left_the_library_stays_recognisable_and_removable(self):
        self.later(id="101", note="check")
        self.studio.raw["library"]["tracks"]["101"]["trashed"] = True
        self.studio.library = Library(self.studio.raw)
        row = self.list.view()["later"][0]
        self.assertEqual((row["available"], row["title"], row["album_id"], row["note"]), (False, "Song 101", "", "check"))
        with self.assertRaises(ConflictError):
            self.later(id="999")
        self.assertEqual(self.later(id="101", remove=True), [])

    def test_skipped_albums_belong_to_one_check_until_restored(self):
        body = {"session": "one", "skipped": True}
        self.list.skip({**body, "check": "year", "albums": ["11", "22"]})
        self.assertEqual(self.list.skip({**body, "check": "cover", "albums": ["11"]})["skipped"],
                         {"year": ["11", "22"], "cover": ["11"]})
        self.assertEqual(self.list.skip({"session": "one", "check": "year", "skipped": False})["skipped"], {"cover": ["11"]})
        for wrong in ({"check": "other", "albums": ["11"]}, {"check": "year", "albums": []}, {"check": "year", "albums": ["99"]}):
            with self.assertRaises(LibraryError):
                self.list.skip({**body, **wrong})

    def test_accounts_and_sessions_are_separate(self):
        self.later(id="101")
        self.studio.library_user = "8"
        self.assertEqual(self.list.view()["later"], [])
        self.later(id="102")
        self.studio.library_user = "7"
        self.assertEqual([r["id"] for r in self.list.view()["later"]], ["101"])
        for call in (self.list.later, self.list.skip):
            with self.assertRaises(ConflictError):
                call({"session": "older", "id": "101", "check": "year", "albums": ["11"], "skipped": True})

    def test_an_unreadable_file_is_reported_and_never_replaced(self):
        for content in ("{", "[]", json.dumps({"version": 1, "accounts": {"7": {"later": {"x": {}}, "skipped": {}}}}),
                        json.dumps({"version": 2, "accounts": {}})):
            self.file.write_text(content, encoding="utf-8")
            for call in (self.list.view, lambda: self.later(id="101")):
                with self.assertRaises(LibraryError) as failure:
                    call()
                self.assertEqual(failure.exception.code, "local_file.unreadable")
            self.assertEqual(self.file.read_text(encoding="utf-8"), content)

    def test_limits(self):
        with self.assertRaises(LibraryError):
            self.later(id="101", note="x" * (MAX_NOTE + 1))
        row = {"note": "", "added": "2026-12-01T00:00:00+00:00", "title": "T", "artist": "A", "album": "B"}
        self.file.write_text(json.dumps({"version": 1, "accounts": {"7": {
            "later": {str(i): row for i in range(5000, 5000 + MAX_LATER)}, "skipped": {}}}}), encoding="utf-8")
        with self.assertRaises(LibraryError) as failure:
            self.later(id="101")
        self.assertEqual(failure.exception.code, "worklist.full")


if __name__ == "__main__":
    unittest.main()
