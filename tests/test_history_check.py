"""Check again reads a fresh library and never writes."""

import copy
import unittest

from test_album_merge import MergeStudio, data

from tagcast import history_check
from tagcast.library import ConflictError, Library, LibraryError


def change(fields, kind="track", item=101, **extra):
    return {"kind": kind, "id": str(item), "fields": fields, **extra}


def field(before, after):
    return {"before": before, "after": after}


class CheckChangeTests(unittest.TestCase):
    def setUp(self):
        self.raw = data()

    def result(self, value):
        return history_check.check_change(Library(copy.deepcopy(self.raw)), value)

    def test_metadata_is_saved_old_or_different(self):
        self.assertEqual(self.result(change({"year": field(1990, 1994)}))[0], "saved")
        self.assertEqual(self.result(change({"year": field(1994, 1999)}))[0], "old")
        self.assertEqual(self.result(change({"year": field(1990, 1999)})), ("other", {"year": 1994}))
        # One field arrived and the other did not: neither outcome holds for the change.
        mixed = change({"year": field(1990, 1994), "title": field("Song 101", "New")})
        self.assertEqual(self.result(mixed), ("other", {"year": 1994, "title": "Song 101"}))

    def test_credits_compare_by_artist_role_and_phrase(self):
        stored = [{"artist_id": 2, "name": "B", "type": "composer", "phrase": "Composed by"},
                  {"artist_id": 2, "name": "B", "type": "publisher", "phrase": "Keep this"}]
        self.assertEqual(self.result(change({"credits": field([], stored)}))[0], "saved")
        named = [{**stored[0], "artist_id": None}, stored[1]]  # an artist that this save created
        self.assertEqual(self.result(change({"credits": field([], named)}))[0], "saved")
        unknown = [{**stored[0], "artist_id": None, "name": "Nobody"}]
        self.assertEqual(self.result(change({"credits": field(stored, unknown)}))[0], "old")

    def test_a_changed_disc_view_or_album_is_not_compared(self):
        view = {"combine_sets": True, "album_combined_view": False}
        self.assertEqual(self.result(change({"track": field(2, 1)}, libraryView=view)), ("unclear", {}))
        self.assertEqual(self.result(change({"year": field(1990, 1994)}, albumId="22")), ("unclear", {}))

    def test_trash_needs_the_track_itself_as_proof(self):
        trash = change({"trash": field("In your library", "In the trash")})
        self.assertEqual(self.result(trash)[0], "old")
        self.raw["library"]["tracks"]["101"]["trashed"] = True
        self.assertEqual(self.result(trash)[0], "saved")
        self.assertEqual(self.result({**trash, "id": "999"})[0], "gone", "absent may also mean another account")

    def test_album_moves_compare_names_only_when_these_differ(self):
        self.assertEqual(self.result(change({"album": field("Old", "Fragments")}))[0], "saved")
        self.assertEqual(self.result(change({"album": field("Fragments", "New")}))[0], "old")
        self.assertEqual(self.result(change({"album": field("Fragments", "Fragments")}))[0], "unclear")

    def test_artwork_compares_every_track_of_the_album(self):
        cover = change({"cover": field("", "image")}, "album", 11, artwork={"artwork_id": 11, "previous": {"tracks": {"101": 5, "103": 5}}})
        self.assertEqual(self.result(cover)[0], "saved")
        self.raw["library"]["tracks"]["103"]["artwork_id"] = 5
        self.assertEqual(self.result(cover)[0], "other")
        self.raw["library"]["tracks"]["101"]["artwork_id"] = 5
        self.assertEqual(self.result(cover)[0], "old")
        undo = change({"cover": field("", "image from before")}, "album", 11)
        self.assertEqual(self.result(undo)[0], "unclear", "without an artwork ID nothing can be proved")

    def test_missing_records_and_malformed_changes(self):
        self.assertEqual(self.result(change({"year": field(1, 2)}, item=999))[0], "gone")
        for value in (change({}), change({"year": 1994}), change({"year": field(1, 2)}, "playlist"),
                      change({"year": field(1, 2)}, item="x")):
            with self.assertRaises(LibraryError):
                self.result(value)


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.studio = MergeStudio()
        self.reads = []
        current = self.studio._current
        self.studio._current = lambda client, **options: (self.reads.append(options), current(client))[1]

    def test_one_fresh_download_answers_every_change_without_a_write(self):
        body = {"session": "session", "changes": [change({"year": field(1990, 1994)}), change({"year": field(1994, 1999)}, item=102)]}
        self.assertEqual([r["result"] for r in history_check.check(self.studio, body)["results"]], ["saved", "old"])
        self.assertEqual(self.reads, [{"refresh": True}])
        self.assertEqual(self.studio.writes, [])

    def test_nothing_is_read_for_another_session_or_an_empty_list(self):
        with self.assertRaises(ConflictError):
            history_check.check(self.studio, {"session": "older", "changes": [change({"year": field(1, 2)})]})
        with self.assertRaises(LibraryError):
            history_check.check(self.studio, {"session": "session", "changes": []})
        self.assertEqual(self.reads, [])


if __name__ == "__main__":
    unittest.main()
