"""Reviewed writes: metadata, ratings, artwork and trash, each sent once and read back."""

import json
import logging
import secrets
import threading

from . import artwork, transport
from .library import (
    ConflictError,
    LibraryError,
    number,
    patch_artist_names,
    plan_save,
    text,
    verify,
    write_requests,
)
from .transport import ApiError, NotConnected, UncertainWrite

log = logging.getLogger("tagcast")

COMBINE_SETS_MESSAGE = ("“Combine Multi-Disc Album Sets” is on in your iBroadcast settings, and "
                        "iBroadcast doesn't accept album changes (title, album artist, year, disc) "
                        "while it is. Turn it off in iBroadcast, save the album changes, then turn "
                        "it back on.")
MAX_TRASH = 500  # tracks per trash request


class Saving:
    """The part of ``Studio`` that writes to iBroadcast.

    Every write checks fresh values first, is never repeated after an unclear answer, and is
    confirmed through a fresh library download in a background job.
    """

    def favourite(self, body):
        """Set one native track rating, comparing the displayed value before writing."""
        track_id, before, rating = body.get("track_id"), body.get("before"), body.get("rating")
        if not isinstance(track_id, str) or not track_id.isdigit() or int(track_id) <= 0 \
                or type(before) is not int or not 0 <= before <= 10 \
                or type(rating) is not int or rating not in (0, 1, 5):
            raise ApiError("Choose a track and its current rating: 0 clears, 1 dislikes, 5 likes.")
        track_id = int(track_id)
        client = self._require_client()
        if not self.save_lock.acquire(blocking=False):
            raise ApiError("Another save is still running.")
        try:
            fresh, _ = self._current(client)
            track = fresh.track_view(track_id)
            fresh.active_track_album(track_id)
            if track["rating"] != before:
                raise ConflictError("This track's rating changed in iBroadcast. Reload the library and try again.")
            if before == rating:
                return {"track_id": str(track_id), "rating": rating, "status": "saved"}
            # Official web player and API: ratetrack, track_id array, 5 = thumbs up, 0 = unset.
            try:
                client._jsonrequest("ratetrack", track_id=[track_id], rating=rating)
            except UncertainWrite:
                pass  # The fresh read-back, not a lost reply, determines the result.

            def verify_rating(after):
                current = after.tracks.get(track_id, {})
                actual = number(current.get("rating"))
                try:
                    after.active_track_album(track_id)
                    confirmed = actual == rating
                except LibraryError:
                    confirmed = False
                return [{"id": str(track_id), "rating": actual,
                         "status": "saved" if confirmed else "unverified"}]

            job = self._check_later(client, self.downloads, verify_rating, include_albums=False)
            return {"track_id": str(track_id), "rating": rating, "status": "sent", "job": job}
        finally:
            self.save_lock.release()

    def save(self, changes):
        client = self._require_client()
        if not self.save_lock.acquire(blocking=False):
            raise ApiError("Another save is still running.")
        try:
            return self._save(client, changes)
        finally:
            self.save_lock.release()

    def _save(self, client, changes):
        fresh, _ = self._current(client)
        plan = plan_save(fresh, changes)  # raises ConflictError before anything is written
        if not plan["items"]:
            return {"results": [], "albums": fresh.album_index(), "editor_names": fresh.editor_names(), "created_artists": [],
                    "error": "", "message": "iBroadcast already has these values."}

        failed = {("album", i["id"]): "blocked" for i in plan["items"]
                  if i["kind"] == "album" and fresh.album_metadata_blocked(i["album_id"])}
        error = ""
        if failed:
            advice = COMBINE_SETS_MESSAGE if fresh.combine_sets else (
                "Combine Multi-Disc Album Sets is already off. iBroadcast still reports combined disc data "
                "for the affected albums. Reload the library before editing their album fields.")
            count = len(failed)
            error = f"{advice} {count} album {'change was' if count == 1 else 'changes were'} not sent."
        sendable = {**plan, "items": [i for i in plan["items"] if (i["kind"], i["id"]) not in failed]}
        needed = {name for i in sendable["items"] for name in patch_artist_names(i["patch"])}

        artist_ids, created = dict(plan["artists"]), []
        for name in [n for n in plan["new_artists"] if n in needed]:
            try:
                artist_id = number(client._jsonrequest("create_artist", name=name).get("artist_id"))
            except ApiError as failure:
                problem = ApiError(f"Could not create artist “{name}”: {failure}")
                problem.write_effects = {"artists_created": len(created),
                                         "artist_uncertain": isinstance(failure, UncertainWrite)}
                raise problem from None
            if not artist_id:
                problem = ApiError(f"iBroadcast did not return an ID for new artist “{name}”.")
                problem.write_effects = {"artists_created": len(created), "artist_uncertain": True}
                raise problem
            artist_ids[name] = artist_id
            created.append(name)

        stopped = False
        for mode, body in write_requests(sendable, artist_ids):
            kind = "album" if mode == "update_album" else "track"
            rows = next(iter(body.values()))
            ids = [row["album_id" if kind == "album" else "file_id"] for row in rows]
            if stopped:
                failed.update({(kind, i): "not_sent" for i in ids})
                continue
            try:
                client._jsonrequest(mode, **body)
            except UncertainWrite as failure:
                stopped = True
                error = f"{error} {mode} could not be confirmed: {failure} Remaining requests were not sent; checking the library.".strip()
            except ApiError as failure:
                stopped = True
                error = f"{error} iBroadcast refused {mode}: {failure}".strip()
                log.error("%s for %s %s failed: %s — request: %s", mode, kind, ids, failure,
                          json.dumps(body, ensure_ascii=False)[:2000])
                failed.update({(kind, i): "failed" for i in ids})

        results = [{"kind": i["kind"], "id": str(i["id"]), "label": i["label"],
                    "fields": sorted(i["patch"]),
                    "status": failed.get((i["kind"], i["id"]), "sent")} for i in plan["items"]]
        job = self._check_later(client, self.downloads,
                                lambda after: verify(after, plan, artist_ids, failed))
        return {"results": results, "job": job, "created_artists": created, "error": error,
                "write_effects": {"artists_created": len(created)} if created else {}}

    def _store_finished_job(self, job_id, result):
        # Called under Studio.lock. Active workers keep their slots until settled.
        self.jobs[job_id] = result
        finished = [key for key, value in self.jobs.items() if value["state"] != "checking"]
        for old in finished[:-20]:
            del self.jobs[old]

    def _check_later(self, client, written, check, include_albums=True):
        """Download the library in the background and run check(library) -> results.

        A full download takes as long as half a minute for a large library, so saves
        return as soon as iBroadcast accepted the writes and the browser asks for the
        read-back with job(). The next save waits for this download instead of starting
        another one.
        """
        job_id = secrets.token_urlsafe(9)
        marker = {"state": "checking"}
        session_changed = ("The account or session changed. The write outcome is unknown; "
                           "check iBroadcast before any new review.")
        with self.lock:
            if client is not self.client:
                # The request was already sent. Return a terminal, data-free
                # receipt rather than an authentication error for a blocked write.
                self._store_finished_job(job_id, {"state": "error", "error": session_changed})
                return job_id
            owner = (client, self.library_user, self.playback_session)
            self.jobs[job_id] = marker
            self.readbacks[job_id] = marker

        def run():
            try:
                after, _ = self._current(client, after=written)
                with self.lock:
                    if client is not self.client or owner != (self.client, self.library_user, self.playback_session):
                        raise NotConnected("The account or session changed before read-back confirmation.")
                result = {"state": "done", "results": check(after),
                          "playlists_count": self.collections.playlist_count(after)}
                if include_albums:
                    result["albums"] = after.album_index()
                    result["editor_names"] = after.editor_names()
            except (ApiError, LibraryError) as failure:
                result = {"state": "error",
                          "error": f"The write could not be verified because the library could not be read back: {failure}"}
            except Exception:  # report, never leave the browser waiting
                log.exception("Read-back failed")
                result = {"state": "error", "error": "The write could not be verified. Reload the library before reviewing another change."}
            with self.lock:
                if owner != (self.client, self.library_user, self.playback_session):
                    result = {"state": "error", "error": session_changed}
                elif "albums" in result and self.library is not after:
                    # The outcome was verified, but a newer snapshot superseded its view.
                    result.pop("albums")
                    result.pop("editor_names")
                # A drainer can retain this marker even if logout cleared the
                # account-scoped job view. Never publish old account data there.
                marker.update(result)
                self.readbacks.pop(job_id, None)
                if self.jobs.get(job_id) is marker:
                    self._store_finished_job(job_id, result)

        threading.Thread(target=run, daemon=True).start()
        return job_id

    def job(self, job_id):
        with self.lock:
            if job_id not in self.jobs:
                raise ApiError("This read-back is no longer available. Reload the library.")
            result = self.jobs[job_id]
            if "albums" in result or "editor_names" in result:
                # Deliver the large payload once without mutating an in-flight response.
                self.jobs[job_id] = {key: value for key, value in result.items()
                                     if key not in {"albums", "editor_names"}}
            return result

    def _image(self, client, source, user_id):
        if number(source.get("artwork_id")):
            return number(source["artwork_id"])
        if source.get("url"):
            data, name, mime = artwork.from_url(source["url"], allow_private=bool(transport.TEST_SERVER))
        else:
            data, name, mime = artwork.from_data_url(source.get("data"), source.get("name") or "artwork")
        return client.upload_artwork(data, name, mime, user_id)

    def change_artwork(self, body):
        """Replace an album's cover (all its tracks) or an artist's image.

        body: {target: album|artist, id, label, before, source}
          before: album {"tracks": {track_id: artwork_id}}, artist {"artwork_id": n}
          source: {"url"} | {"data": data URL, "name"} | {"artwork_id"} (already in iBroadcast)
        """
        return self._artwork(body, body.get("source") or {})

    def undo_artwork(self, body):
        """Put back the previous cover or image: body as change_artwork, plus "previous"."""
        return self._artwork(body, None, body.get("previous"))

    def _artwork(self, body, source, previous=None):
        target, item_id = body.get("target"), number(body.get("id"))
        if target not in ("album", "artist") or not item_id:
            raise ApiError("Choose an album or an artist.")
        client = self._require_client()
        if not self.save_lock.acquire(blocking=False):
            raise ApiError("Another save is still running.")
        effects = {}
        try:
            fresh, _ = self._current(client)
            with self.lock:
                user_id = self.library_user
            before = body.get("before") if isinstance(body.get("before"), dict) else {}
            if target == "album":
                now = fresh.album_art_state(item_id)
                expected = {number(k): number(v) for k, v in (before.get("tracks") or {}).items()}
                if now != expected:
                    raise ConflictError("The cover changed in iBroadcast since you loaded it. "
                                        "Reload the library and try again.")
            else:
                now = fresh.artist_art(item_id)
                if now != number(before.get("artwork_id")):
                    raise ConflictError("The artist image changed in iBroadcast since you loaded it. "
                                        "Reload the library and try again.")

            note = ""
            assignments = 0

            def assign(mode, **values):
                nonlocal note, assignments
                try:
                    client._jsonrequest(mode, **values)
                    assignments += 1
                    return True
                except ApiError as failure:
                    if not isinstance(failure, UncertainWrite) and not assignments:
                        raise
                    note = (f"The artwork request could not be confirmed: {failure} "
                            "Remaining assignments were not sent. Checking the library; no automatic retry.")
                    return False

            if previous is None:  # a new image
                new_id = self._image(client, source, user_id)
                if not number(source.get("artwork_id")):
                    effects["artwork_created"] = str(new_id)
                if target == "album":
                    wanted = dict.fromkeys(now, new_id)
                    assign("set_artwork", tracks=list(now), artwork_id=new_id)
                else:
                    wanted = new_id
                    assign("set_artist_artwork", artist_id=item_id, artwork_id=new_id)
            elif target == "album":  # undo: the previous artwork per track
                wanted = {number(k): number(v) for k, v in (previous.get("tracks") or {}).items()}
                if set(wanted) != set(now):
                    raise ApiError("This cover can't be restored: the album's tracks changed.")
                # iBroadcast has no way to remove a cover, so tracks that had none keep the new one
                bare = [t for t, artwork_id in wanted.items() if not artwork_id]
                wanted.update({t: now[t] for t in bare})
                groups = {}
                for track_id, artwork_id in wanted.items():
                    if track_id not in bare:
                        groups.setdefault(artwork_id, []).append(track_id)
                if not groups:
                    raise ApiError("This album had no cover before, and iBroadcast can't remove one, "
                                   "so there is nothing to restore.")
                for artwork_id, tracks in groups.items():
                    if not assign("set_artwork", tracks=tracks, artwork_id=artwork_id):
                        break
                new_id = max(groups, key=lambda i: len(groups[i]))
                if bare:
                    note += (f" {len(bare)} {'track' if len(bare) == 1 else 'tracks'} had no cover before "
                            f"and {'keeps' if len(bare) == 1 else 'keep'} the new one: iBroadcast can't "
                            "remove a cover.")
            else:
                wanted = new_id = number((previous or {}).get("artwork_id"))
                if not new_id:
                    raise ApiError("There was no artist image before, so there is nothing to restore.")
                assign("set_artist_artwork", artist_id=item_id, artwork_id=new_id)

            label = str(body.get("label") or target)[:300]
            field = "cover" if target == "album" else "image"

            def check(after):
                try:
                    got = after.album_art_state(item_id) if target == "album" else after.artist_art(item_id)
                    status = "saved" if got == wanted else "unverified"
                except LibraryError:
                    status = "unverified"
                return [{"kind": target, "id": str(item_id), "label": label, "fields": [field],
                         "status": status}]

            job = self._check_later(client, self.downloads, check)
            return {"artwork_id": new_id, "image": fresh.art_url(new_id, 300), "job": job, "note": note,
                    "write_effects": effects,
                    "previous": {"tracks": {str(k): v for k, v in now.items()}} if target == "album"
                    else {"artwork_id": now},
                    "results": [{"kind": target, "id": str(item_id), "label": label,
                                 "fields": [field], "status": "sent"}]}
        except ApiError as failure:
            failure.write_effects = {**effects, **getattr(failure, "write_effects", {})}
            raise
        finally:
            self.save_lock.release()

    def trash_tracks(self, body):
        """Move tracks to iBroadcast's trash after checking them against the library.

        body: {"tracks": [{"id", "album_id", "title"}]}, the tracks as the page showed them.
        An album is in the trash once all of its tracks are. Tagcast can't take tracks
        out of the trash again.
        """
        items = [i for i in body.get("tracks") or [] if isinstance(i, dict)]
        wanted = {number(i.get("id")): (number(i.get("album_id")), text(i.get("title"))[:300]) for i in items}
        if not wanted or len(wanted) != len(items) or 0 in wanted or any(not a for a, _ in wanted.values()):
            raise ApiError("Choose the tracks to move to the trash.")
        if len(wanted) > MAX_TRASH:
            raise ApiError(f"Move at most {MAX_TRASH} tracks to the trash at once.")
        client = self._require_client()
        if not self.save_lock.acquire(blocking=False):
            raise ApiError("Another save is still running.")
        try:
            if "upload_review" in body:
                pairs = self.music_uploads.verify_copies(client, body, wanted)
                return self._trash_checked(client, wanted, replacements=pairs)
            fresh, _ = self._current(client)
            if any(track_id not in fresh.active_track_ids(album_id) for track_id, (album_id, _) in wanted.items()):
                raise ConflictError("These tracks changed in iBroadcast since you loaded them. "
                                    "Reload the library and try again.")
            return self._trash_checked(client, wanted)
        finally:
            self.save_lock.release()

    def trash_albums(self, body):
        """Reviewed complete albums; never accept a partial/stale set.

        The browser reviews all chosen albums, then sends bounded batches. Each
        batch checks the full membership, including added tracks and merged discs.
        """
        albums = body.get("albums")
        if body.get("approved") is not True or not isinstance(albums, list) or not albums \
                or len(albums) > 500 or not isinstance(body.get("combine_sets"), bool):
            raise ApiError("Review and approve the selected albums first.")
        wanted, snapshots = {}, {}
        for album in albums:
            if not isinstance(album, dict) or not number(album.get("id")) \
                    or number(album["id"]) in snapshots or not isinstance(album.get("tracks"), list) \
                    or not album["tracks"]:
                raise ApiError("Choose complete albums for the trash.")
            album_id = number(album["id"])
            snapshots[album_id] = album
            for track in album["tracks"]:
                if not isinstance(track, dict) or not number(track.get("id")) \
                        or number(track["id"]) in wanted or not isinstance(track.get("title"), str):
                    raise ApiError("Choose each reviewed track once.")
                wanted[number(track["id"])] = (album_id, track["title"])
        if len(wanted) > MAX_TRASH:
            raise ApiError(f"Move at most {MAX_TRASH} tracks in one batch.")
        client = self._require_client()
        if not self.save_lock.acquire(blocking=False):
            raise ApiError("Another save is still running.")
        try:
            fresh, _ = self._current(client)
            if bool(fresh.combine_sets) != body["combine_sets"]:
                raise ConflictError("The multi-disc setting changed. Review the albums again.")
            fresh._browse_index("genres")
            groups = set()
            for album_id, before in snapshots.items():
                active = fresh.active_track_ids(album_id)
                if album_id not in fresh._browse_albums or set(active) != {
                        number(t["id"]) for t in before["tracks"]}:
                    raise ConflictError("An album's tracks changed. Reload and review the albums again.")
                now = fresh.albums[album_id]
                artist = fresh.artist_name(now.get("artist_id"))
                if text(now.get("name")) != before.get("name") or artist != before.get("artist") \
                        or any(fresh.track_view(t)["title"] != wanted[t][1] for t in active):
                    raise ConflictError("An album or track changed. Reload and review the albums again.")
                groups.add(fresh._browse_albums[album_id])
            if len(groups) > 20:
                raise ApiError("Choose at most 20 displayed albums per batch.")
            if any(album_id not in snapshots for album_id, group in fresh._browse_albums.items()
                   if group in groups):
                raise ConflictError("The discs of an album set changed. Review the complete set again.")
            return self._trash_checked(client, wanted)
        finally:
            self.save_lock.release()

    def _trash_checked(self, client, wanted, replacements=None):
        if client is not self.client:
            raise NotConnected("The connection changed. Review the selection again.")
        try:
            client._jsonrequest("trash", tracks=list(wanted))
        except UncertainWrite:
            pass  # A fresh read-back determines the result, never a retry.

        def result(track_id, status):
            return {"kind": "track", "id": str(track_id), "label": wanted[track_id][1][:300] or "Track",
                    "fields": ["trash"], "status": status}

        def check(after):
            if replacements:
                from .upload_comparison import receipt

                return [result(t, "saved" if receipt(after, *replacements[t]) == "replaced"
                               else "unverified") for t in wanted]
            return [result(t, "saved" if t not in after.tracks or after.tracks[t].get("trashed")
                           else "unverified") for t in wanted]

        job = self._check_later(client, self.downloads, check)
        return {"results": [result(t, "sent") for t in wanted], "job": job}
