"""App integration of uploads, with synthetic files and no real iBroadcast requests."""

import json
import tempfile
import threading
import time
import unittest
from functools import partial
from http.client import HTTPConnection
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tagcast import uploads as engine
from tagcast.app import STATIC, Handler, Server
from tagcast.client import ApiError, Studio
from tagcast.library import ConflictError, Library, LibraryError
from tagcast.music_uploads import MAX_FILES, MusicUploads, upload_authorized


class MusicUploadsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.studio = Studio(self.root / "settings")
        self.studio.client = Mock()
        self.studio.client.token_set = SimpleNamespace(scope=["user.upload"], access_token="private-token")
        self.studio.client._jsonrequest.return_value = {"supported": [{"extension": "flac"}]}
        self.studio.library = Library({"library": {"artists": {}, "albums": {}, "tracks": {}}})
        self.studio.library_user, self.studio.playback_session = "test-user", "upload-session"
        self.studio.config["music_uploads"] = True
        self.uploads = self.studio.music_uploads
        self.addCleanup(self.uploads.close)
        self.service = Mock()
        self.service.remote_md5s.return_value = frozenset()
        self.service.upload.side_effect = self.send
        self.factory = patch("tagcast.music_uploads.engine.UploadService", return_value=self.service)
        self.factory.start()
        self.addCleanup(self.factory.stop)
        self.sent = []
        for name in ("load_library", "_current", "_remote_state", "save", "album_details"):
            setattr(self.studio, name, Mock(side_effect=AssertionError("No library reads or metadata writes")))

    def send(self, item, transfer, **kwargs):
        transfer.begin()
        self.sent.append(item.label)
        return str(len(self.sent))

    def body(self, **kwargs):
        return {"session": "upload-session", **kwargs}

    def file(self, name="one.flac", data=b"synthetic-audio"):
        path = self.root / "music" / name
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(data)
        return path

    def wait(self, condition):
        until = time.monotonic() + 3
        while time.monotonic() < until:
            if condition():
                return
            time.sleep(.005)
        self.fail("Synthetic upload task did not settle")

    def prepare(self, paths=None):
        self.uploads.prepare(self.body(paths=[str(p) for p in (paths or [self.file()])]))
        self.wait(lambda: not self.uploads.preparing)
        view = self.uploads.view("upload-session")
        self.assertFalse(view["error"], view)
        return view

    def upload_review(self, view):
        self.uploads.start(self.body(review=view["review"]))
        self.wait(lambda: self.uploads.job.state not in {"ready", "running", "paused"})

    def match_library(self, *, new=False, old=True, revision="v1", other=None):
        tracks = {}
        row = dict(title="Opening", artist_id=10, album_id=21, year=2020, length=201,
                   track=1, type="audio/mpeg", uploaded_on="2020-05-04", trashed=False)
        if old:
            tracks[100] = row
        if new:
            tracks[1] = dict(row, type="audio/flac", uploaded_on="2025-11-02")
        if other:
            tracks[101] = dict(row, **other)
        self.studio.library = Library({"library": {
            "tracks": tracks, "artists": {10: {"name": "Rosa"}},
            "albums": {21: {"name": "Tides", "artist_id": 10, "disc": 1, "tracks": list(tracks)}}},
            "status": {"lastmodified": revision}, "combine_sets": False})
        return self.studio.library

    def prepare_match(self, **changes):
        local = dict(title="Opening", artist="Rosa", album="Tides", albumartist="Rosa",
                     track=1, disc=1, year="2020", duration=201, format="FLAC")
        local.update(changes)
        with patch("tagcast.upload_check.review_tags", return_value=local):
            return self.prepare()

    def choose(self, view, choice="replace", **extra):
        return self.uploads.choose(self.body(review=view["review"], choice=choice,
                                              **{"page": 0, "indices": [0], **extra}))

    def test_compare_skips_match_by_default_and_rotates_bound_choices(self):
        self.match_library()
        view = self.prepare_match()
        self.assertEqual(view["summary"]["counts"], {"kept": 1})
        self.assertEqual(view["summary"]["bytes_to_send"], 0)
        self.assertEqual(view["items"][0]["comparison"]["advice"], "upgrade")
        self.assertEqual(view["items"][0]["comparison"]["candidates"][0]["format"], "MP3")
        with self.assertRaises(LibraryError):
            self.uploads.start(self.body(review=view["review"]))
        for invalid in ({"indices": [0, 0]}, {"page": 1}, {"indices": [True]}, {"indices": [-1]}):
            with self.assertRaises(LibraryError):
                self.choose(view, **invalid)
        chosen = self.choose(view)
        self.assertNotEqual(view["review"], chosen["review"])
        self.assertEqual(chosen["summary"]["counts"], {"new": 1})
        self.assertGreater(chosen["summary"]["bytes_to_send"], 0)
        self.assertEqual(chosen["replacements"], 1)
        with self.assertRaises(ConflictError):
            self.uploads.start(self.body(review=view["review"]))
        kept = self.choose(chosen, "keep")
        self.assertEqual(kept["items"][0]["status"], "kept")
        self.assertEqual(self.sent, [])
        self.match_library()
        with self.assertRaises(ConflictError):
            self.choose(kept)

    def test_manual_comparisons_and_downgrade_do_not_receive_upgrade_advice(self):
        for changes, reason in (({"duration": 204}, "duration"), ({"year": "2021"}, "different"),
                                ({"disc": 2}, "disc"), ({"duration": None}, "incomplete"),
                                ({"format": "WAV"}, "format"), ({"title": "Opening (Live)"}, "different")):
            self.match_library()
            view = self.prepare_match(**changes)
            match = view["items"][0]["comparison"]
            self.assertEqual((match["advice"], match["reason"]), ("manual", reason))
            with self.assertRaises(LibraryError):
                self.choose(view)
            self.assertEqual(self.choose(view, "send")["summary"]["counts"], {"new": 1})
        self.match_library(other={"title": "Opening"})
        self.assertEqual(self.prepare_match()["items"][0]["comparison"]["reason"], "multiple")
        self.match_library(new=True, old=False)
        self.assertEqual(self.prepare_match(format="MP3")["items"][0]["comparison"]["advice"], "downgrade")
        self.assertEqual(self.prepare_match()["items"][0]["comparison"]["advice"], "same")
        self.assertEqual(self.prepare_match(disc=2, title="Another")["comparisons"], 0)
        self.assertEqual(self.prepare_match(album="Tides (Deluxe)")["comparisons"], 0)
        self.assertEqual(self.sent, [])

    def test_exact_hash_precedes_matches_and_changed_remote_revision_prevents_send(self):
        self.match_library()
        chosen = self.file()
        self.service.remote_md5s.return_value = frozenset([engine.file_md5(chosen)])
        view = self.prepare_match()
        self.assertEqual(view["summary"]["counts"], {"uploaded": 1})
        self.assertNotIn("comparison", view["items"][0])
        with self.assertRaises(LibraryError):
            self.choose(view)
        self.service.remote_md5s.return_value = frozenset()
        self.studio._remote_state.side_effect = None
        self.studio._remote_state.return_value = ("changed", "test-user")
        self.upload_review(self.choose(self.prepare_match()))
        self.assertEqual(self.uploads.job.state, "failed")
        self.assertEqual(self.sent, [])
        self.assertIsNone(self.uploads.review)

    def test_preparation_does_not_use_known_stale_library_for_no_match(self):
        self.match_library()
        self.studio.client._jsonrequest.return_value["status"] = {"lastmodified": "newer"}
        self.uploads.prepare(self.body(paths=[str(self.file())]))
        self.wait(lambda: not self.uploads.preparing)
        self.assertIn("Reload the library", self.uploads.error)
        self.assertEqual(self.uploads.view("upload-session")["error_code"], "uploads.stale")
        self.assertIsNone(self.uploads.review)
        self.service.remote_md5s.assert_not_called()

    def test_combined_discs_and_different_local_versions_are_not_confused(self):
        library = self.match_library(other={"title": "Second", "track": 201})
        library.tracks.rows[100]["track"] = 101
        library.combine_sets = True
        view = self.prepare_match(disc=2, title="Second", duration=199)
        match = view["items"][0]["comparison"]
        self.assertEqual(match["advice"], "upgrade")
        self.assertEqual(match["candidates"][0]["id"], "101")
        self.assertEqual(match["candidates"][0]["disc"], 2)
        with patch("tagcast.upload_check.review_tags", side_effect=lambda *args: dict(match["local"])):
            view = self.prepare([self.file(), self.file("two.flac", b"second version")])
        self.assertEqual([r["comparison"]["reason"] for r in view["items"]], ["multiple", "multiple"])
        self.assertEqual(view["summary"]["counts"], {"kept": 2})
        with self.assertRaises(LibraryError):
            self.choose(view, "send", indices=[0, 1])

    def test_album_check_and_prepare_share_real_flac_tags_without_early_network_calls(self):
        from test_upload_check import flac

        self.match_library()
        tags = dict(title="Opening", artist="Rosa", album="Tides", albumartist="Rosa",
                    tracknumber=1, discnumber=1, date="2020", genre="Jazz")
        chosen = self.file(data=flac(tags, []))
        report = self.uploads.check(self.body(paths=[str(chosen)], check="test"))
        match = report["albums"][0]["discs"][0]["tracks"][0]["comparison"]
        self.assertEqual(match["reason"], "incomplete")  # no duration in this tag-only fixture
        self.assertEqual(match["candidates"][0]["format"], "MP3")
        self.studio.client._jsonrequest.assert_not_called()
        self.service.remote_md5s.assert_not_called()
        view = self.prepare([chosen])
        self.assertEqual(view["items"][0]["comparison"], dict(match, choice="keep", index=0))
        self.assertNotIn(str(self.root), json.dumps(view))

    def send_upgrade(self):
        self.match_library()
        chosen = self.choose(self.prepare_match())
        self.studio._remote_state.side_effect = None
        self.studio._remote_state.return_value = ("v1", "test-user")
        self.service.remote_md5s.side_effect = [frozenset(), frozenset([self.uploads.items[0].md5])]
        self.upload_review(chosen)
        self.assertEqual(self.sent, ["music/one.flac"])
        self.assertEqual(self.uploads.job.state, "done")
        self.assertTrue(self.uploads.items[0].verified)

    def test_receipt_requires_verified_new_id_and_no_automatic_trash(self):
        self.send_upgrade()

        def outcome():
            return self.uploads.view("upload-session")["items"][0]["comparison"]["outcome"]

        self.assertEqual(outcome(), "waiting")
        self.match_library(new=True, revision="v2")
        self.assertEqual(outcome(), "both")
        self.uploads.items[0].verified = False
        self.assertEqual(outcome(), "unconfirmed")
        with self.assertRaises(ConflictError):
            self.uploads.review_copies(self.body(album="21", track="100"))
        self.uploads.items[0].verified = True
        self.match_library(new=True, old=False, revision="v3")
        self.assertEqual(outcome(), "replaced")
        self.uploads.items[0].track_id = ""
        self.assertEqual(outcome(), "unconfirmed")
        self.assertFalse(any(c.args[0] == "trash" for c in self.studio.client._jsonrequest.call_args_list))

    def test_old_copy_trash_rechecks_both_rows_and_consumes_review_once(self):
        self.send_upgrade()
        self.match_library(new=True, revision="v2")
        calls = self.studio.client._jsonrequest
        calls.reset_mock()

        def approval():
            review = self.uploads.review_copies(self.body(album="21", track="100"))
            self.assertEqual(review["old"], ["100"])
            self.assertEqual(review["new"], ["1"])
            return self.body(upload_review=review["token"],
                             tracks=[{"id": "100", "album_id": "21", "title": "Opening"}])

        body = approval()
        with self.assertRaises(ConflictError):
            self.studio.trash_tracks({**body, "tracks": [{"id": "1", "album_id": "21", "title": "Opening"}]})
        self.studio._current.side_effect = lambda client, refresh: (self.match_library(), "download")
        with self.assertRaises(ConflictError):
            self.studio.trash_tracks(body)
        calls.assert_not_called()
        self.match_library(new=True)
        self.studio._current.side_effect = lambda client, refresh: (self.match_library(new=True), "download")
        with self.assertRaises(ConflictError):
            self.studio.trash_tracks(body)
        body = approval()
        with patch.object(self.studio, "_check_later", return_value="job") as readback:
            self.studio.trash_tracks(body)
            check = readback.call_args.args[2]
            self.assertEqual(check(self.match_library(new=True, old=False))[0]["status"], "saved")
            self.assertEqual(check(self.match_library(new=False, old=False))[0]["status"], "unverified")
        self.studio._current.assert_called_with(self.studio.client, refresh=True)
        calls.assert_called_once_with("trash", tracks=[100])
        with self.assertRaises(ConflictError):
            self.studio.trash_tracks(body)

    def test_accepted_but_unlisted_upload_is_not_new_in_a_later_review(self):
        chosen = self.file()
        self.upload_review(self.prepare([chosen]))
        self.assertEqual(self.uploads.job.items[0].status, engine.SENT)
        self.assertFalse(self.uploads.job.items[0].verified)
        view = self.prepare([chosen])
        self.assertEqual(view["summary"]["counts"], {"uploaded": 1})
        self.assertIn("not listed yet", view["items"][0]["note"])
        self.assertEqual(self.service.upload.call_count, 1)
        with self.assertRaises(LibraryError):
            self.uploads.start(self.body(review=view["review"]))

    def test_clearing_results_keeps_recent_hashes_for_identical_other_paths(self):
        self.upload_review(self.prepare())
        self.uploads.control("clear", self.body())
        copy = self.file("copy.flac")
        view = self.prepare([copy])
        self.assertEqual(view["summary"]["counts"], {"uploaded": 1})
        self.assertEqual(self.service.upload.call_count, 1)

    def test_uncertain_upload_stays_uncertain_across_clear_and_prepare(self):
        def unclear(item, transfer, **kwargs):
            transfer.begin()
            transfer.body_started = True
            raise engine.UncertainUpload("Synthetic unclear answer")

        self.service.upload.side_effect = unclear
        with patch.object(engine, "RETRY_DELAYS", ()):
            self.upload_review(self.prepare())
        self.assertEqual(self.uploads.job.items[0].status, engine.UNCERTAIN)
        self.uploads.control("clear", self.body())
        view = self.prepare()
        self.assertEqual(view["summary"]["counts"], {"uncertain": 1})
        self.assertIn("not sent again", view["items"][0]["note"])
        self.assertEqual(self.service.upload.call_count, 1)

    def test_stop_after_sending_keeps_the_uncertain_hash_for_the_next_plan(self):
        def stopped(item, transfer, **kwargs):
            transfer.begin()
            transfer.body_started = True
            raise engine.Stopped()

        self.service.upload.side_effect = stopped
        self.upload_review(self.prepare())
        view = self.prepare()
        self.assertEqual(view["summary"]["counts"], {"uncertain": 1})
        self.assertEqual(self.service.upload.call_count, 1)

    def test_refused_files_and_changed_contents_are_not_blocked_as_recent_uploads(self):
        self.service.upload.side_effect = engine.UploadError("Synthetic file refusal")
        self.upload_review(self.prepare())
        view = self.prepare()
        self.assertEqual(view["summary"]["counts"], {"new": 1})
        self.service.upload.side_effect = self.send
        self.upload_review(view)
        view = self.prepare([self.file(data=b"changed synthetic audio")])
        self.assertEqual(view["summary"]["counts"], {"new": 1})

    def test_fresh_native_membership_releases_the_remembered_outcome(self):
        self.upload_review(self.prepare())
        digest = self.uploads.job.items[0].md5
        self.service.remote_md5s.return_value = frozenset({digest})
        view = self.prepare()
        self.assertEqual(view["summary"]["counts"], {"uploaded": 1})
        self.assertEqual(self.uploads.recent, {})
        self.service.remote_md5s.return_value = frozenset()
        self.assertEqual(self.prepare()["summary"]["counts"], {"new": 1})

    def test_recent_results_are_bounded_without_evicting_unlisted_outcomes(self):
        with patch("tagcast.music_uploads.MAX_RECENT_UPLOADS", 2):
            self.upload_review(self.prepare())
            first = self.uploads.job.items[0].md5
            self.upload_review(self.prepare([self.file("two.flac", b"second")]))
            third = self.file("three.flac", b"third")
            self.uploads.prepare(self.body(paths=[str(third)]))
            self.wait(lambda: not self.uploads.preparing)
            view = self.uploads.view("upload-session")
            self.assertIn("Too many recent uploads", view["error"])
            self.assertIsNone(view["review"])
            self.assertEqual(len(self.uploads.recent), 2)
            self.assertEqual(self.service.upload.call_count, 2)
            self.service.remote_md5s.return_value = frozenset({first})
            self.assertEqual(self.prepare([third])["summary"]["counts"], {"new": 1})

    def test_recent_results_do_not_cross_accounts_sessions_or_new_wrapper_instances(self):
        for change in ("account", "session", "wrapper"):
            with self.subTest(change=change):
                self.uploads.close()
                self.studio.playback_session = "upload-session"
                self.upload_review(self.prepare())
                if change == "account":
                    self.studio.library_user += "-replacement"
                elif change == "session":
                    self.studio.playback_session = "replacement-session"
                else:
                    self.uploads = MusicUploads(self.studio)
                    self.addCleanup(self.uploads.close)
                self.uploads.prepare({"session": self.studio.playback_session,
                                      "paths": [str(self.file())]})
                self.wait(lambda: not self.uploads.preparing)
                view = self.uploads.view(self.studio.playback_session)
                self.assertEqual(view["summary"]["counts"], {"new": 1})
                self.assertEqual(self.uploads.recent, {})

    def test_late_old_account_upload_answer_cannot_populate_new_accounts_memory(self):
        entered, release = threading.Event(), threading.Event()

        def late(item, transfer, **kwargs):
            transfer.begin()
            entered.set()
            release.wait(3)
            return "old-account-track"

        self.service.upload.side_effect = late
        view = self.prepare()
        self.uploads.start(self.body(review=view["review"]))
        self.assertTrue(entered.wait(3))
        old = self.uploads.job
        try:
            self.uploads.close()
            self.studio.library_user = "other-account"
            self.assertEqual(self.prepare()["summary"]["counts"], {"new": 1})
            release.set()
            old.join(3)
            self.assertFalse(old._thread.is_alive())
            self.assertEqual(self.prepare()["summary"]["counts"], {"new": 1})
            self.assertEqual(self.uploads.recent, {})
        finally:
            release.set()
            old.join(3)

    def test_last_moment_md5_check_skips_newly_present_files(self):
        view = self.prepare()
        self.service.remote_md5s.return_value = frozenset({self.uploads.items[0].md5})
        self.upload_review(view)
        self.service.upload.assert_not_called()
        self.assertEqual(self.uploads.job.view()["counts"], {"uploaded": 1})

    def test_last_moment_md5_failure_consumes_review_and_sends_no_audio(self):
        view = self.prepare()
        self.service.remote_md5s.side_effect = engine.UploadError("Synthetic list failure")
        self.upload_review(view)
        self.assertEqual(self.uploads.job.state, "failed")
        self.assertEqual(self.uploads.job.view()["counts"], {"not_sent": 1})
        self.service.upload.assert_not_called()
        with self.assertRaises(ConflictError):
            self.uploads.start(self.body(review=view["review"]))

    def test_stop_during_last_moment_md5_read_does_not_hold_studio_lock_or_send_audio(self):
        view = self.prepare()
        entered = threading.Event()

        def listing(transfer):
            transfer.begin()
            entered.set()
            transfer.stop.wait(3)
            raise engine.Stopped()

        self.service.remote_md5s.side_effect = listing
        self.uploads.start(self.body(review=view["review"]))
        self.assertTrue(entered.wait(3))
        self.uploads.control("stop", self.body())
        self.wait(lambda: self.uploads.job.state == "stopped")
        self.assertEqual(self.uploads.job.view()["counts"], {"not_sent": 1})
        self.service.upload.assert_not_called()

    def test_storage_limit_keeps_earlier_unlisted_acceptances_for_later_reviews(self):
        def send(item, transfer, **kwargs):
            if not self.sent:
                return self.send(item, transfer, **kwargs)
            raise engine.StorageLimitReached()

        first, second = self.file(), self.file("two.flac", b"second")
        self.service.upload.side_effect = send
        self.upload_review(self.prepare([first, second]))
        self.assertEqual(self.uploads.job.view()["counts"], {"sent": 1, "failed": 1})
        self.assertEqual(self.prepare([first, second])["summary"]["counts"],
                         {"uploaded": 1, "new": 1})
        self.assertEqual(self.service.upload.call_count, 2)

    def test_disabled_by_default_and_upload_scope_is_opt_in_and_persisted(self):
        studio = Studio(self.root / "other-settings")
        self.assertFalse(studio.settings()["music_uploads"])
        self.assertNotIn("user.upload", studio.scopes)
        studio.save_settings({"music_uploads": True})
        self.assertIn("user.upload", studio.scopes)
        self.assertFalse(studio.settings()["music_uploads_authorized"])
        self.assertTrue(Studio(studio.home).settings()["music_uploads"])
        for value in (1, "true", None, []):
            with self.assertRaises(ApiError):
                studio.save_settings({"music_uploads": value})

    def test_shutdown_waits_for_interrupted_upload_and_retains_uncertain_result(self):
        entered = threading.Event()
        def send(_item, transfer, **_kwargs):
            transfer.begin()
            transfer.body_started = True
            entered.set()
            transfer.stop.wait(5)
            raise engine.Stopped()
        self.service.upload.side_effect = send
        view = self.prepare()
        self.uploads.start(self.body(review=view["review"]))
        self.assertTrue(entered.wait(3))
        result = self.uploads.shutdown()
        self.assertTrue(result, "A body already sent must not be reported as cancelled safely")
        self.assertFalse(self.uploads.job._thread.is_alive())
        self.assertEqual(self.uploads.view("upload-session")["job"]["counts"], {"uncertain": 1})
        self.assertEqual(self.service.upload.call_count, 1)
        self.assertEqual(self.studio.playback_session, "upload-session")
        self.assertIsNone(self.uploads.review)

    def test_shutdown_retains_active_upload_after_account_view_invalidation(self):
        entered, release = threading.Event(), threading.Event()
        def send(_item, transfer, **_kwargs):
            transfer.begin()
            transfer.body_started = True
            entered.set()
            release.wait(5)
            raise engine.Stopped()
        self.service.upload.side_effect = send
        view = self.prepare()
        self.uploads.start(self.body(review=view["review"]))
        self.assertTrue(entered.wait(3))
        old = self.uploads.job
        self.uploads.close()  # Account replacement clears the account-scoped view.
        self.assertIsNone(self.uploads.job)
        results = []
        closing = threading.Thread(target=lambda: results.append(self.uploads.shutdown()))
        closing.start()
        try:
            self.assertTrue(old._thread.is_alive())
            release.set()
            closing.join(timeout=3)
            self.assertFalse(closing.is_alive())
            self.assertFalse(old._thread.is_alive())
            self.assertEqual(results, [True])
            self.assertEqual(self.service.upload.call_count, 1)
        finally:
            release.set()
            closing.join(timeout=3)

    def test_preparation_requires_enabled_setting_granted_scope_and_current_session(self):
        self.assertTrue(upload_authorized(self.studio.client))
        for flag, scope, session in ((False, ["user.upload"], "upload-session"),
                                    (True, [], "upload-session"),
                                    (True, ["user.upload"], "old-session")):
            self.studio.config["music_uploads"] = flag
            self.studio.client.token_set.scope = scope
            with self.assertRaises(LibraryError):
                self.uploads.prepare({"paths": [str(self.file())], "session": session})
            with self.assertRaises(LibraryError):
                self.uploads.check({"paths": [str(self.file())], "session": session, "check": "a"})
        self.studio.client._jsonrequest.assert_not_called()
        self.service.remote_md5s.assert_not_called()

    def test_opening_page_reads_no_paths_network_or_music(self):
        view = self.uploads.view("upload-session")
        self.assertEqual(view["items"], [])
        self.studio.client._jsonrequest.assert_not_called()
        self.service.remote_md5s.assert_not_called()
        self.assertEqual(self.sent, [])

    def test_optional_check_sends_nothing_cannot_start_and_does_not_affect_preparation(self):
        chosen = self.file()
        body = self.body(paths=[str(chosen)], check="current")
        self.uploads.view("upload-session")
        self.uploads.recent["existing"] = engine.UNCERTAIN
        report = self.uploads.check(body)
        self.assertEqual(report["files"], 1)
        self.assertNotIn(str(self.root), json.dumps(report))
        self.assertEqual(self.uploads.recent, {"existing": engine.UNCERTAIN})
        self.assertEqual(self.uploads.view("upload-session")["items"], [])
        self.assertFalse((self.studio.home / engine.HASH_FILE).exists())
        self.assertEqual(chosen.read_bytes(), b"synthetic-audio")
        with self.assertRaises(ConflictError):
            self.uploads.start(self.body(review="current"))
        self.studio.client._jsonrequest.assert_not_called()
        self.service.remote_md5s.assert_not_called()
        self.service.upload.assert_not_called()
        view = self.prepare([chosen])
        with self.assertRaises(ConflictError):
            self.uploads.check(body)
        self.assertEqual(self.uploads.view("upload-session")["review"], view["review"])

    def test_check_rejects_late_reports_on_stop_library_change_and_disconnect(self):
        body = self.body(paths=[str(self.file())], check="current")
        for action in ("cancel", "reload", "disconnect"):
            entered, release = threading.Event(), threading.Event()
            def blocked(paths, stop, current, limit):
                entered.set()
                release.wait(3)
                return {"albums": ["late"]}

            outcomes = []
            def run():
                try:
                    outcomes.append(self.uploads.check(body))
                except ConflictError:
                    outcomes.append("stopped")

            with patch("tagcast.music_uploads.upload_check.inspect", side_effect=blocked):
                thread = threading.Thread(target=run)
                thread.start()
                try:
                    self.assertTrue(entered.wait(2))
                    self.assertTrue(self.studio.lock.acquire(timeout=1))
                    self.studio.lock.release()
                    self.uploads.cancel_check(self.body(check="previous"))
                    self.assertFalse(self.uploads.checking[1].is_set())
                    with self.assertRaises(ConflictError):
                        self.uploads.prepare(body)
                    if action == "cancel":
                        self.uploads.cancel_check(body)
                        self.assertTrue(self.uploads.checking[1].is_set())
                    elif action == "reload":
                        self.studio.library = object()
                    else:
                        self.uploads.close()
                finally:
                    release.set()
                    thread.join(3)
            self.assertEqual(outcomes, ["stopped"])
            self.assertIsNone(self.uploads.checking)
        self.studio.client._jsonrequest.assert_not_called()

    def test_invalid_check_paths_are_rejected_without_leaking_absolute_paths(self):
        for paths in ([], ["relative"], [str(self.root / "absent")], [str(self.root)] * 101):
            with self.assertRaises(LibraryError) as raised:
                self.uploads.check(self.body(paths=paths, check="a"))
            self.assertNotIn(str(self.root), str(raised.exception))

    def test_prepare_reads_only_chosen_files_and_never_uploads(self):
        chosen = self.file()
        self.file("not-chosen.flac", b"other-audio")
        view = self.prepare([chosen])
        self.assertEqual(view["summary"]["counts"], {"new": 1})
        self.assertEqual(view["items"][0]["label"], "music/one.flac")
        self.assertNotIn(str(self.root), json.dumps(view))
        self.service.upload.assert_not_called()
        self.assertTrue((self.studio.home / engine.HASH_FILE).exists())
        self.assertFalse((chosen.parent / ".ibsync").exists())
        self.assertEqual(chosen.read_bytes(), b"synthetic-audio")

    def test_preparation_explicitly_requests_supported_types_like_the_live_service(self):
        # The live status response omits supported unless explicitly requested.
        def status(mode, **kwargs):
            self.assertEqual(mode, "status")
            return {"result": True, **({"supported": [{"extension": "flac"}]}
                                     if kwargs.get("supported_types") is True else {})}
        self.studio.client._jsonrequest.side_effect = status
        view = self.prepare([self.file()])
        self.studio.client._jsonrequest.assert_called_once_with("status", supported_types=True)
        self.assertEqual(view["summary"]["counts"], {"new": 1})
        self.service.upload.assert_not_called()

    def test_folder_and_overlapping_unicode_file_selection_are_not_counted_twice(self):
        chosen = self.file("01 - I’d Want U 🅴.flac")
        self.file("02 - Other.flac", b"second-file")
        view = self.prepare([chosen.parent, chosen])
        self.assertEqual(view["summary"]["files"], 2)
        self.assertEqual(view["summary"]["counts"], {"new": 2})
        self.assertEqual(sum(row["label"].endswith(chosen.name) for row in view["items"]), 1)
        self.service.upload.assert_not_called()

    def test_preparation_errors_identify_the_failed_step_without_private_details(self):
        chosen = self.file()
        cases = (
            (self.studio.client, "_jsonrequest", RuntimeError, "supported file types"),
            (self.service, "remote_md5s", engine.UploadError, "list of uploaded files"),
            (engine, "scan", engine.UploadError, "could not be scanned"),
            (engine, "plan_uploads", OSError, "could not be checked"),
            (self.service, "remote_md5s", engine.AuthRejected, "upload permission"),
        )
        for owner, method, error, expected in cases:
            with self.subTest(method=method, error=error.__name__), patch.object(
                    owner, method, side_effect=error("private-token https://private.example/file")):
                self.uploads.prepare(self.body(paths=[str(chosen)]))
                self.wait(lambda: not self.uploads.preparing)
                view = self.uploads.view("upload-session")
                self.assertIn(expected, view["error"])
                self.assertEqual(view["phase"], "Preparation stopped. No files were uploaded.")
                self.assertIsNone(view["review"])
                self.assertNotIn("private-token", json.dumps(view))
                self.assertNotIn("private.example", json.dumps(view))
        self.service.upload.assert_not_called()

    def test_only_reviewed_new_files_are_sent_once_and_plan_is_consumed(self):
        view = self.prepare([self.file(), self.file("same.flac"), self.file("two.flac", b"second")])
        self.assertEqual(view["summary"]["counts"], {"new": 2, "duplicate": 1})
        self.uploads.start(self.body(review=view["review"]))
        self.wait(lambda: self.uploads.job.state == "done")
        self.assertEqual(self.sent, ["music/one.flac", "music/two.flac"])
        with self.assertRaises(ConflictError):
            self.uploads.start(self.body(review=view["review"]))

    def test_review_is_rejected_after_library_replacement_or_expiry_or_wrong_id(self):
        for problem in ("library", "expired", "token"):
            view = self.prepare([self.file()])
            if problem == "library":
                self.studio.library = Library({"library": {"artists": {}, "albums": {}, "tracks": {}}})
            elif problem == "expired":
                self.uploads.review = (view["review"], time.monotonic() - 1)
            with self.assertRaises(ConflictError):
                self.uploads.start(self.body(review="wrong" if problem == "token" else view["review"]))
        self.service.upload.assert_not_called()

    def test_invalid_paths_are_rejected_without_network_requests(self):
        for paths in ([], ["relative.flac"], ["/a\nb"], [None], ["/file"] * 101):
            with self.assertRaises(LibraryError):
                self.uploads.prepare(self.body(paths=paths))
        self.studio.client._jsonrequest.assert_not_called()

    def test_failed_preparation_is_terminal_sanitized_and_sends_nothing(self):
        self.studio.client._jsonrequest.side_effect = RuntimeError("private-token https://secret.example/token")
        self.uploads.prepare(self.body(paths=[str(self.file())]))
        self.wait(lambda: not self.uploads.preparing)
        data = self.uploads.view("upload-session")
        self.assertTrue(data["error"])
        self.assertNotIn("private-token", json.dumps(data))
        self.assertIsNone(data["review"])
        self.assertIsNone(self.uploads.library)
        self.assertEqual(self.sent, [])

    def test_missing_supported_types_fails_closed(self):
        self.studio.client._jsonrequest.return_value = {"supported": "invalid"}
        self.uploads.prepare(self.body(paths=[str(self.file())]))
        self.wait(lambda: not self.uploads.preparing)
        self.assertTrue(self.uploads.view("upload-session")["error"])
        self.service.remote_md5s.assert_not_called()

    def test_stop_during_preparation_discards_late_result(self):
        entered, release = threading.Event(), threading.Event()
        def listing(*args):
            entered.set()
            release.wait(3)
            return frozenset()
        self.service.remote_md5s.side_effect = listing
        self.uploads.prepare(self.body(paths=[str(self.file())]))
        self.assertTrue(entered.wait(1))
        self.uploads.control("stop", self.body())
        release.set()
        self.wait(lambda: not self.uploads.preparing)
        self.assertIsNone(self.uploads.view("upload-session")["review"])
        self.assertEqual(self.sent, [])

    def test_disabling_uploads_invalidates_review_without_removing_token_or_other_settings(self):
        self.prepare()
        client = self.studio.client
        self.studio.config["stream_quality"] = "orig"
        self.studio.save_settings({"music_uploads": False})
        self.assertIs(self.studio.client, client)
        self.assertEqual(self.studio.config["stream_quality"], "orig")
        self.assertIsNone(self.uploads.review)
        self.assertIsNone(self.uploads.owner)
        self.assertNotIn("user.upload", self.studio.scopes)

    def test_session_change_stops_before_the_next_file_and_never_rebinds_to_new_account(self):
        view = self.prepare([self.file(), self.file("two.flac", b"two")])
        def send_then_replace(item, transfer, **kwargs):
            result = self.send(item, transfer, **kwargs)
            self.studio.playback_session = "other-session"
            return result
        self.service.upload.side_effect = send_then_replace
        self.uploads.start(self.body(review=view["review"]))
        self.wait(lambda: self.uploads.job.state == "stopped")
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.uploads.job.items[1].status, engine.NOT_SENT)

    def test_stop_and_pause_resume_are_bound_to_the_current_session(self):
        self.prepare()
        job = self.uploads.job = Mock(state="running")
        job.view.return_value = {"items": [], "message": "", "counts": {}, "state": "running"}
        for action in ("pause", "resume", "stop"):
            with self.assertRaises(ConflictError):
                self.uploads.control(action, {"session": "other"})
        self.uploads.control("pause", self.body())
        self.uploads.control("resume", self.body())
        job.pause.assert_called_once()
        job.resume.assert_called_once()
        self.uploads.control("stop", self.body())
        self.wait(lambda: job.stop.called)

    def test_visible_results_are_paginated_and_tokens_and_service_urls_are_redacted(self):
        self.uploads.view("upload-session")
        self.uploads.items = [engine.UploadItem(Path("/private/file.flac"), f"file-{i}.flac", 1,
            note="private-token https://upload.example/?token=private-token") for i in range(123)]
        view = self.uploads.view("upload-session", 1)
        self.assertEqual(len(view["items"]), 50)
        self.assertEqual(view["items"][0]["label"], "file-50.flac")
        self.assertEqual(view["pages"], 3)
        self.assertNotIn("private-token", json.dumps(view))
        self.assertNotIn("https://", json.dumps(view))
        self.assertNotIn("/private/", json.dumps(view))
        self.assertEqual(self.uploads.view("upload-session", 500)["page"], 2)

    def test_corrupt_hash_index_is_treated_as_empty_and_scan_limit_is_enforced(self):
        self.studio._write(engine.HASH_FILE, {"version": 1, "files": ["invalid"]})
        self.prepare()
        self.uploads.control("clear", self.body())
        with patch("tagcast.music_uploads.engine.scan", side_effect=engine.UploadError("Too many")) as scan:
            self.uploads.prepare(self.body(paths=[str(self.file())]))
            self.wait(lambda: not self.uploads.preparing)
            self.assertEqual(scan.call_args.kwargs["limit"], MAX_FILES)
            self.assertIsNone(self.uploads.review)

    def test_new_wrapper_does_not_restore_plans_or_start_transfers(self):
        self.prepare()
        other = MusicUploads(self.studio)
        self.addCleanup(other.close)
        self.assertEqual(other.view("upload-session")["items"], [])
        self.service.upload.assert_not_called()

    def test_http_upload_routes_preserve_host_fetch_metadata_and_post_header_guards(self):
        handler = type("UploadTestHandler", (Handler,), {"studio": self.studio, "port": 0})
        server = Server(("127.0.0.1", 0), partial(handler, directory=str(STATIC)))
        handler.port = server.server_port
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        connection = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        try:
            body = json.dumps(self.body(paths=[str(self.file())], check="test"))
            for headers in ({}, {"X-Tagcast": "1", "Host": "foreign.example"}):
                for action in ("check", "cancel-check", "prepare"):
                    connection.request("POST", f"/api/uploads/{action}", body,
                                       {"Content-Type": "application/json", **headers})
                    response = connection.getresponse()
                    self.assertEqual(response.status, 403)
                    response.read()
            connection.request("POST", "/api/uploads/check", body,
                               {"Content-Type": "application/json", "X-Tagcast": "1"})
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read())["files"], 1)
            self.studio.client._jsonrequest.assert_not_called()
            self.service.remote_md5s.assert_not_called()
            connection.request("GET", "/api/uploads?session=upload-session&page=0",
                               headers={"Sec-Fetch-Site": "cross-site"})
            response = connection.getresponse()
            self.assertEqual(response.status, 403)
            response.read()
            connection.request("POST", "/api/uploads/prepare", body,
                               {"Content-Type": "application/json", "X-Tagcast": "1"})
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            response.read()
            self.wait(lambda: not self.uploads.preparing)
            connection.request("GET", "/api/uploads?session=upload-session&page=0")
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            review = json.loads(response.read())["review"]
            for action in ("pause", "resume"):
                connection.request("POST", f"/api/uploads/{action}", json.dumps(self.body()),
                                   {"Content-Type": "application/json", "X-Tagcast": "1"})
                response = connection.getresponse()
                self.assertEqual(response.status, 400)  # no job was started
                response.read()
            self.assertIsNotNone(review)
            self.service.upload.assert_not_called()
        finally:
            connection.close()
            server.shutdown()
            server.server_close()
            worker.join(3)
