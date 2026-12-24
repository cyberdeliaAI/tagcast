"""Local album checks from synthetic FLAC metadata, with no external service."""

import base64
import json
import struct
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from tagcast import upload_check, uploads

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
                       "+A8AAQUBAScY42YAAAAASUVORK5CYII=")


def flac(tags, images):
    """Minimal Vorbis comments and picture blocks. No audio or external encoder."""
    fields = [f"{key}={value}".encode() for key, value in tags.items() if value is not None]
    comments = struct.pack("<II", 0, len(fields))
    comments += b"".join(struct.pack("<I", len(f)) + f for f in fields)
    blocks = [(4, comments)]
    for kind, data in images:
        body = struct.pack(">II", kind, 9) + b"image/png"
        body += struct.pack(">IIIIII", 0, 1, 1, 24, 0, len(data)) + data
        blocks.append((6, body))
    return b"fLaC" + b"".join(bytes([kind | (128 if i == len(blocks) - 1 else 0)])
                              + len(data).to_bytes(3, "big") + data
                              for i, (kind, data) in enumerate(blocks))


class AlbumCheckTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.stop = threading.Event()

    def track(self, name, images=((3, PNG),), **values):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        tags = dict(album="Tides", albumartist="Various Artists", title=path.stem, artist="AC/DC",
                    genre="Rock", date="2022", composer="Ada", tracknumber="1")
        path.write_bytes(flac({**tags, **values}, images))
        return path

    def inspect(self, *paths, limit=1000):
        return upload_check.inspect(paths or [self.root], self.stop, lambda: True, limit)

    def test_disc_numbers_restart_per_disc_and_folder_hints_never_replace_tags(self):
        self.track("Tides/CD1/A.flac", discnumber="1", disctotal="3")
        self.track("Tides/CD2/B.flac", discnumber="2", artist="Other")
        self.track("Tides/CD2/C.flac", tracknumber="3", tracktotal="4")
        report = self.inspect()
        self.assertEqual(len(report["albums"]), 1)
        album = report["albums"][0]
        self.assertEqual(album["gaps"], "3")
        self.assertEqual(album["issues"], [])
        first, second = album["discs"]
        self.assertEqual([first["number"], second["number"]], [1, 2])
        self.assertEqual(second["gaps"], "2, 4")
        for track in [first["tracks"][0], second["tracks"][0]]:
            self.assertEqual(track["issues"], [])
            self.assertEqual(track["composer"], "Ada")
        hinted = second["tracks"][1]
        self.assertIsNone(hinted["disc"])
        self.assertEqual(hinted["missing"], ["disc"])
        self.assertEqual(hinted["hint"], 2)
        self.assertEqual(len(report["images"]), 1)
        self.assertNotIn(str(self.root), json.dumps(report))

    def test_conflicts_totals_gaps_and_unassigned_tracks(self):
        self.track("Box/Disc 1/A.flac", discnumber=2, disctotal=1, tracktotal=1, title="Same")
        self.track("Box/Disc 2/B.flac", discnumber=2, disctotal=2, tracktotal=3, date="2020")
        self.track("Box/Disc 1/C.flac", discnumber=1, title="Same")
        self.track("Box/D.flac", tracknumber=101, albumartist=None)
        album = self.inspect()["albums"][0]
        self.assertCountEqual(album["issues"], ["discTotals", "year"])
        one, two, loose = album["discs"]
        self.assertEqual(one["tracks"][0]["issues"], ["across"])
        self.assertIn("trackTotals", two["issues"])
        self.assertCountEqual(two["tracks"][0]["issues"], ["mismatch", "across", "discExceeds", "repeated"])
        self.assertIn("repeated", two["tracks"][1]["issues"])
        self.assertIsNone(loose["number"])
        self.assertEqual(loose["tracks"][0]["track"], 101)
        self.assertCountEqual(loose["tracks"][0]["missing"], ["albumartist", "disc"])

    def test_distinct_editions_cover_roles_selection_boundaries_and_budget(self):
        first = self.track("Original/Tides/1.flac", [(4, PNG)])
        second = self.track("Reissue/Tides/1.flac")
        other = self.track("Reissue/Tides/2.flac", [(3, PNG + b"extra")], tracknumber=2)
        (first.parent / "cover.png").write_bytes(PNG)
        (second.parent / "bad.jpg").write_bytes(b"not an image")
        self.assertEqual(self.inspect(first)["albums"][0]["pictures"], [])
        with patch.object(upload_check, "PREVIEW_BYTES", len(PNG)):
            report = self.inspect(self.root, other)
        self.assertEqual(report["files"], 3)
        self.assertEqual(len(report["images"]), 2)
        self.assertEqual(sum(bool(x["src"]) for x in report["images"].values()), 1)
        original, reissue = report["albums"]
        self.assertEqual(original["pictures"][0]["kind"], "separate")
        self.assertIsNone(original["front"])
        track = original["discs"][0]["tracks"][0]
        self.assertEqual(track["pictures"][0]["kind"], "back_cover")
        self.assertIn("noCover", track["issues"])
        self.assertCountEqual(reissue["issues"], ["image", "front"])

    def test_disc_titles_release_ids_and_selected_artwork_subfolder_are_visible(self):
        first = self.track("Box/01.flac", musicbrainz_albumid="one", discsubtitle="Live",
                           lyrics="private words", comment="private note")
        self.track("Box/02.flac", tracknumber=2, musicbrainz_albumid="two")
        covers = first.parent / "Artwork"
        covers.mkdir()
        (covers / "front.png").write_bytes(PNG)
        report = self.inspect(first, first.parent)
        self.assertEqual(len(report["albums"]), 1)
        album = report["albums"][0]
        self.assertEqual(album["issues"], ["release"])
        self.assertEqual(album["discs"][0]["tracks"][0]["disc_title"], "Live")
        self.assertEqual(album["pictures"][0]["file"], "Box/Artwork/front.png")
        self.assertNotIn("private", json.dumps(report))

    def test_hidden_linked_unsupported_and_malformed_files_and_scan_bounds(self):
        chosen = self.track("Tides/A.flac")
        self.track("Tides/.hidden.flac")
        try:
            (chosen.parent / "link.flac").symlink_to(chosen)
        except OSError:
            pass  # Some Windows environments cannot create links.
        (chosen.parent / "file.ape").write_bytes(b"not supported")
        (chosen.parent / "file.wav").write_bytes(b"bad")
        (chosen.parent / "note.txt").write_text("private")
        report = self.inspect()
        self.assertEqual(report["files"], 3)
        self.assertNotIn("private", json.dumps(report))
        rows = report["albums"][0]["discs"][0]["tracks"]
        self.assertEqual([r["issues"] for r in rows], [[], ["unsupported"], ["unreadable"]])
        with self.assertRaises(uploads.UploadError):
            self.inspect(limit=1)
        self.stop.set()
        with self.assertRaises(uploads.Stopped):
            self.inspect()
