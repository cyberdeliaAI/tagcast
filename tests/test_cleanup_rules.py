"""Featured artists in titles, and saved rules that only ever prepare a preview."""

import json
import tempfile
import threading
import unittest
from pathlib import Path

from test_cleanup import LocalStudio, finished

from tagcast.cleanup import Cleanup, LeftAlone, candidate
from tagcast.cleanup_rules import MAX_RULES, CleanupRules
from tagcast.connection import Connection
from tagcast.library import ConflictError, Library, LibraryError


def data(**titles):
    titles = titles or {"100": "Song (feat. Guest)"}
    return {"library": {
        "artists": {"1": {"name": "Main"}, "2": {"name": "Guest"}, "3": {"name": "Simon & Garfunkel"}, "4": {"name": "Writer"}},
        "albums": {"10": {"name": "A", "artist_id": 1, "disc": 1, "tracks": [int(i) for i in titles]}},
        "tracks": {i: {"title": title, "artist_id": 1, "album_id": 10, "genre": "Pop",
                       "artists_additional": [{"artist_id": 4, "type": "composer", "phrase": None}]}
                   for i, title in titles.items()}}}


def draft(title, **track):
    raw = data(**{"100": title})
    raw["library"]["tracks"]["100"].update(track)
    return candidate(Library(raw), 100, "featured")


class FeaturedTests(unittest.TestCase):
    def test_a_marked_guest_at_the_end_becomes_a_credit_and_leaves_the_title(self):
        for title in ("Song (feat. Guest)", "Song [ft. guest]", "Song feat. Guest", "Song (featuring Guest)"):
            result = draft(title)
            self.assertEqual((result["after"]["title"], result["guest"], result["guest_state"]), ("Song", "Guest", "known"), title)
            self.assertEqual(result["after"]["credits"], [
                {"artist_id": 4, "phrase": None, "type": "composer"}, {"artist_id": 2, "type": "artist", "phrase": "feat."}])
        self.assertEqual(draft("Song (feat. Simon & Garfunkel)")["guest_state"], "known")
        self.assertEqual(draft("Song (feat. Newcomer)")["after"]["credits"][-1], {"name": "Newcomer", "type": "artist", "phrase": "feat."})

    def test_titles_without_a_marked_guest_stay_out_and_uncertain_ones_are_left_alone(self):
        for title in ("Song", "Six ft under", "Song (Live)", "(feat. Guest)", "Defeat. Guest"):
            self.assertIsNone(draft(title), title)
        for title in ("Song (feat. A & B)", "Song (feat. A, B)", "Song (feat. A and B)", "Song feat. A - Remix",
                      "Song (feat. A x B)", "Song (feat. Various Artists)", "Song (feat. A with B)"):
            with self.assertRaises(LeftAlone, msg=title):
                draft(title)

    def test_an_existing_credit_is_not_doubled(self):
        credits = [{"artist_id": 2, "type": "band", "phrase": "with"}]
        result = draft("Song (feat. Guest)", artists_additional=credits)
        self.assertEqual((result["guest_state"], result["after"]["credits"]), ("credited", credits))
        composer = draft("Song (feat. Writer)")
        self.assertEqual([c["type"] for c in composer["after"]["credits"]], ["composer", "artist"], "a composer credit is another role")

    def test_preview_shows_every_track_and_a_reviewed_start_writes_once_and_reads_back(self):
        studio = LocalStudio(data(**{"100": "One (feat. Guest)", "101": "Two (feat. Newcomer)", "102": "Three (feat. Newcomer)",
                                     "103": "Four (feat. A & B)", "104": "Five"}))
        preview = studio.cleanup.prepare("featured")
        self.assertEqual((preview["tracks"], preview["left_total"], [r["title"] for r in preview["left"]]), (3, 1, ["Four (feat. A & B)"]))
        self.assertEqual([(e["title"], e["after"], e["guest_state"]) for e in preview["groups"][0]["examples"]], [
            ("One (feat. Guest)", ["One"], "known"), ("Two (feat. Newcomer)", ["Two"], "new"), ("Three (feat. Newcomer)", ["Three"], "new")])
        self.assertEqual((studio.writes, studio.creations), ([], []))
        studio.cleanup.start(preview["id"], [])
        report = finished(studio)
        self.assertEqual((report["state"], report["counts"]), ("done", {"confirmed": 3}))
        self.assertEqual(studio.creations, ["Newcomer"], "one new artist, created once")
        self.assertEqual(len(studio.writes), 1)
        composer = {"artist_id": 4, "type": "composer", "phrase": None}
        self.assertEqual(studio.writes[0][1], {"file_id": 101, "artist_id": 1, "title": "Two", "artists_additional": [
            composer, {"artist_id": 5, "type": "artist", "phrase": "feat."}]})
        self.assertEqual(studio.raw["library"]["tracks"]["103"]["title"], "Four (feat. A & B)")

    def test_a_title_or_credit_changed_since_the_preview_stops_before_writing(self):
        for change in ({"title": "Other (feat. Guest)"}, {"artists_additional": []}, {"artist_id": 2}):
            studio = LocalStudio(data())
            preview = studio.cleanup.prepare("featured")
            studio.raw["library"]["tracks"]["100"].update(change)
            studio.cleanup.start(preview["id"], [])
            self.assertEqual((finished(studio)["counts"], studio.writes), ({"conflict": 1}, []), change)

    def test_an_ignored_write_is_reported_as_unconfirmed(self):
        studio = LocalStudio(data())
        studio.ignore = True
        studio.cleanup.start(studio.cleanup.prepare("featured")["id"], [])
        self.assertEqual(finished(studio)["counts"], {"unconfirmed": 1})


class RuleStudio(Connection):
    """Real local files, a library in memory and no way to write to iBroadcast."""
    client_id = scopes = None

    def __init__(self, home, raw):
        self.home, self.lock, self.save_lock = Path(home), threading.RLock(), threading.Lock()
        self.library = Library(raw)
        self.library_user, self.playback_session, self.client = "7", "one", object()
        self.cleanup, self.rules = Cleanup(self), CleanupRules(self)

    def _require_client(self):
        return self.client

    def _library(self):
        return self.library, "memory"


class RuleTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        raw = data(**{"100": "One (feat. Guest)", "101": "Two (feat. A & B)", "102": "Three"})
        raw["library"]["tracks"]["102"]["genre"] = "Pop/Rock"
        self.studio = RuleStudio(folder.name, raw)
        self.file = self.studio.home / "cleanup-rules.json"

    def save(self, **body):
        return self.studio.rules.save({"session": "one", **body})["rules"]

    def test_rules_show_what_they_would_change_now_and_one_label_has_one_rule(self):
        self.save(category="featured")
        self.save(category="genre-labels", label="Pop/Rock", replacements=["Pop", "Rock", "pop"])
        rules = self.save(category="genre-labels", label="Gone", replacements=[], remove=True)
        self.assertEqual([(r["category"], r.get("label"), r["count"]) for r in rules],
                         [("featured", None, 1), ("genre-labels", "Pop/Rock", 1), ("genre-labels", "Gone", 0)])
        again = self.save(category="genre-labels", label="Pop/Rock", replacements=["Pop"])
        self.assertEqual([r["id"] for r in again], [r["id"] for r in rules])
        self.assertEqual(again[1]["replacements"], ["Pop"])
        left = self.studio.rules.remove({"session": "one", "id": rules[0]["id"]})["rules"]
        self.assertEqual([r["label"] for r in left], ["Pop/Rock", "Gone"])
        self.assertIsNone(self.studio.cleanup.task, "a rule prepares nothing by itself")

    def test_rules_are_checked_and_belong_to_one_account_and_session(self):
        for wrong in ({"category": "years"}, {"category": "genre-labels", "label": "Pop", "replacements": []},
                      {"category": "featured", "remove": True}, {}):
            with self.assertRaises(LibraryError):
                self.save(**wrong)
        with self.assertRaises(ConflictError):
            self.studio.rules.save({"session": "older", "category": "featured"})
        self.save(category="featured")
        self.studio.library_user = "8"
        self.assertEqual(self.studio.rules.view()["rules"], [])

    def test_a_damaged_file_and_a_full_list_are_reported_without_losing_rules(self):
        for content in ("{", json.dumps({"version": 1, "accounts": {"7": [{"id": "a", "category": "genre-labels", "label": "Pop"}]}})):
            self.file.write_text(content, encoding="utf-8")
            with self.assertRaises(LibraryError) as failure:
                self.save(category="featured")
            self.assertEqual((failure.exception.code, self.file.read_text(encoding="utf-8")), ("local_file.unreadable", content))
        rules = [{"id": str(i), "category": "genre-labels", "label": f"L{i}", "replacements": ["X"]} for i in range(MAX_RULES)]
        self.file.write_text(json.dumps({"version": 1, "accounts": {"7": rules}}), encoding="utf-8")
        with self.assertRaises(LibraryError) as failure:
            self.save(category="featured")
        self.assertEqual(failure.exception.code, "cleanup_rules.full")
        self.assertEqual(len(self.save(category="genre-labels", label="L3", replacements=["Y"])), MAX_RULES)


if __name__ == "__main__":
    unittest.main()
