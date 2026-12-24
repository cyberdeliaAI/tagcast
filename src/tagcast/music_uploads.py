"""Opt-in, reviewed local music uploads through Tagcast's existing OAuth session.

Preparation reads only explicitly chosen paths. Plans/jobs are memory-only, tied
to the captured account and session. Only the local hash index persists. This is
not folder synchronisation: it never watches folders or removes library tracks.
"""

import re
import secrets
import threading
import time
from pathlib import Path

from . import upload_check, upload_comparison
from . import uploads as engine
from .library import ConflictError, LibraryError

MAX_ROOTS = 100
MAX_FILES = 1000
MAX_RECENT_UPLOADS = 10_000
PAGE_SIZE = 50
REVIEW_LIFETIME = 15 * 60
ACTIVE = {"ready", "running", "paused"}
PREPARATION_ERRORS = {
    "types": "iBroadcast's supported file types could not be read. Check your connection and upload permission, then prepare again.",
    "missing_types": "iBroadcast returned no usable supported file types. No files were uploaded. Try preparing again later.",
    "duplicates": "iBroadcast's list of uploaded files could not be read. No files were uploaded. Try preparing again later.",
    "scan": "The selected files or folders could not be scanned. Check file access and choose at most 1,000 audio files.",
    "hash": "The selected files could not be checked. Check file access and available space in Tagcast's settings folder.",
    "compare": "The library comparison could not be completed. Reload the library and prepare again.",
    "stale": "The iBroadcast library changed. Reload the library and prepare again to compare the latest files.",
    "recent": "Too many recent uploads are still missing from iBroadcast's file list. Check their results in iBroadcast before starting a new upload session. No files were uploaded.",
}


def upload_authorized(client):
    scopes = getattr(getattr(client, "token_set", None), "scope", None)
    return isinstance(scopes, (list, tuple, set, frozenset)) and engine.UPLOAD_SCOPE in scopes


class MusicUploads:
    def __init__(self, studio):
        self.studio = studio
        # State uses Studio's reentrant lock; no inverse feature/Studio lock order.
        self.lock = studio.lock
        self.index_lock = threading.Lock()
        self.generation = 0
        self.owner = None
        self.library = None
        self.stop = threading.Event()
        self.transfer = self.job = self.worker = None
        self._preparations, self._jobs = [], []
        self.items = []
        self.recent = {}  # Account/session-bound MD5 outcomes, never persisted.
        self.review = None
        self.preparing = False
        self.checking = None
        self.matches = {}
        self.copy_review = None
        self.review_snapshot = None
        self.phase = self.error = self.error_code = ""
        self.checked = self.total = self.ignored = 0

    def _context(self, session):
        s = self.studio
        if not s.client or not s.library or not s.library_user or session != s.playback_session:
            raise ConflictError("Connect iBroadcast and load your library before uploading.")
        if s.config.get("music_uploads") is not True:
            raise LibraryError("Enable Music uploads in Settings → Data & files first.")
        if not upload_authorized(s.client):
            raise LibraryError("Reconnect iBroadcast to approve the optional upload permission.")
        return s.client, s.library_user, s.playback_session

    def _valid(self, owner, generation):
        with self.lock:
            s = self.studio
            return generation == self.generation and owner == self.owner \
                and s.client is owner[0] and s.library_user == owner[1] \
                and s.playback_session == owner[2] and s.config.get("music_uploads") is True \
                and upload_authorized(owner[0])

    def _busy(self):
        return self.checking is not None or self.preparing or (self.job is not None and self.job.state in ACTIVE)

    def _remember_job(self):
        # Called under Studio.lock only after the current job is terminal. Its
        # item outcomes are settled; collecting them performs no I/O and cannot
        # publish a late result from a replaced account's detached job.
        if self.job and self.job.state not in ACTIVE:
            for item in self.job.items:
                if item.status in (engine.SENT, engine.CONFIRMED, engine.UNCERTAIN):
                    self.recent[item.md5] = (engine.UNCERTAIN if item.status == engine.UNCERTAIN
                                             else engine.SENT)

    def _bind(self, owner):
        if owner != self.owner:
            self.close()
            self.owner = owner

    def _view(self, page=0):
        if self.review and (self.library is not self.studio.library
                            or time.monotonic() > self.review[1]):
            self.review = None
            self.library = None
            self.phase = "The review expired or the library changed. Prepare again."
        job = dict(self.job.view()) if self.job else None
        rows = job.pop("items") if job else [item.view() for item in self.items]
        # Never relay credentials or complete URLs from provider error messages.
        tokens = getattr(self.owner[0], "token_set", None) if self.owner else None
        def safe(message):
            message = str(message or "")
            for key in ("access_token", "refresh_token"):
                secret = getattr(tokens, key, None)
                if isinstance(secret, str) and secret:
                    message = message.replace(secret, "[redacted]")
            return re.sub(r"https?://[^\s]+", "[service URL]", message)[:1000]
        if job:
            job["message"] = safe(job["message"])
        for row in rows:
            row["note"] = safe(row["note"])
        page = max(0, min(page, max(0, (len(rows) - 1) // PAGE_SIZE)))
        start = page * PAGE_SIZE
        for index in range(start, min(start + PAGE_SIZE, len(rows))):
            if match := self.matches.get(index):
                rows[index]["comparison"] = dict(match, index=index)
        return {"preparing": self.preparing, "phase": self.phase,
                "error": self.error, "error_code": self.error_code,
                "checked": self.checked, "total": self.total, "ignored": self.ignored,
                "review": self.review[0] if self.review else None,
                "summary": engine.plan_summary(self.items), "job": job,
                "comparisons": len(self.matches),
                "replacements": sum(m["choice"] == "replace" for m in self.matches.values()),
                "page": page, "pages": max(1, (len(rows) + PAGE_SIZE - 1) // PAGE_SIZE),
                "items": rows[page * PAGE_SIZE:(page + 1) * PAGE_SIZE]}

    def view(self, session, page=0):
        try:
            page = int(page)
        except (TypeError, ValueError):
            raise LibraryError("Choose a valid uploads page.") from None
        with self.lock:
            self._bind(self._context(session))
            view = self._view(page)
            library, owner, generation = self.studio.library, self.owner, self.generation
            if not self.job or self._busy() or not view["replacements"]:
                return view
            items, snapshot = self.items, self.review_snapshot
        # Membership indexes can be expensive on a newly reloaded library.
        for row in view["items"]:
            match = row.get("comparison")
            if match and match["choice"] == "replace":
                item = items[match["index"]]
                if item.status == engine.SENT and snapshot == library.queue_snapshot:
                    match["outcome"] = "waiting"
                else:
                    match["outcome"] = upload_comparison.receipt(library, item, match)
        with self.lock:
            if not self._valid(owner, generation) or self.studio.library is not library or self.items is not items:
                raise ConflictError("The upload results changed. Reopen Uploads.")
        return view

    @staticmethod
    def _paths(body):
        roots = body.get("paths")
        if not isinstance(roots, list) or not 1 <= len(roots) <= MAX_ROOTS \
                or any(not isinstance(p, str) or not p.strip() or len(p) > 4096
                       or "\0" in p or "\n" in p or "\r" in p for p in roots):
            raise LibraryError("Choose between 1 and 100 complete file or folder paths.")
        paths = [Path(p).expanduser() for p in roots]
        if any(not p.is_absolute() for p in paths):
            raise LibraryError("Choose complete local file or folder paths.")
        return paths

    def check(self, body):
        """One local read on this request thread. Never creates or consumes a review."""
        paths = self._paths(body)
        key = body.get("check")
        if not isinstance(key, str) or not 1 <= len(key) <= 100:
            raise LibraryError("Choose a valid album check.")
        with self.lock:
            owner = self._context(body.get("session"))
            self._bind(owner)
            if self._busy() or self.review or self.job or self.items:
                raise ConflictError("Return to the file selection before checking albums.")
            generation, library = self.generation, self.studio.library
            stop = threading.Event()
            self.checking = key, stop

        def current():
            with self.lock:
                return (not stop.is_set() and self._valid(owner, generation)
                        and library is self.studio.library)

        try:
            result = upload_check.inspect(paths, stop, current, MAX_FILES)
            if not current():
                raise engine.Stopped()
            rows = [row for album in result["albums"] for disc in album["discs"]
                    for row in disc["tracks"]]
            upload_comparison.compare(library, rows, current)
            if not current():
                raise engine.Stopped()
            return result
        except engine.Stopped:
            raise ConflictError("The album check stopped. Check the selection again.") from None
        except (engine.UploadError, OSError, ValueError):
            raise LibraryError("Check file access or choose a smaller selection.",
                               code="uploads.check_failed") from None
        finally:
            with self.lock:
                if self.checking == (key, stop):
                    self.checking = None

    def cancel_check(self, body):
        with self.lock:
            if self._context(body.get("session")) == self.owner and self.checking \
                    and self.checking[0] == body.get("check"):
                self.checking[1].set()
            return {}

    def prepare(self, body):
        paths = self._paths(body)
        with self.lock:
            owner = self._context(body.get("session"))
            self._bind(owner)
            if self._busy():
                raise ConflictError("Stop the current upload task before preparing another.")
            self._remember_job()
            self.generation += 1
            generation = self.generation
            self.stop = stop = threading.Event()
            self.items, self.job, self.review = [], None, None
            self.error = self.error_code = ""
            self.matches, self.copy_review = {}, None
            self.library = self.studio.library
            self.preparing, self.phase = True, "Checking upload permission and supported file types…"
            self.checked = self.total = self.ignored = 0
            self.worker = threading.Thread(target=self._prepare, args=(owner, generation, paths, stop),
                                           name="tagcast-upload-plan", daemon=True)
            self._preparations = [worker for worker in self._preparations if worker.is_alive()]
            self._preparations.append(self.worker)
            self.worker.start()
            return self._view()

    def _prepare(self, owner, generation, paths, stop):
        def valid():
            return not stop.is_set() and self._valid(owner, generation)
        transfer = engine.Transfer(stop, valid)
        stage = "types"
        try:
            with self.lock:
                if not valid():
                    return
                self.transfer = transfer
                library = self.library
            # Existing JSON transport supplies its shared OAuth refresh gate.
            # This status read is read-only; reject its result if the captured
            # session changed while the request was in flight.
            transfer.begin()
            status = owner[0]._jsonrequest("status", supported_types=True)
            if not valid():
                return
            extensions = engine.supported_extensions(status)
            if not extensions:
                stage = "missing_types"
                raise engine.UploadError("iBroadcast did not provide its supported audio file types.")
            # Reuse the status request already made by preparation. Avoid comparing
            # to a snapshot known to be stale even if there are no matches in it.
            native = status.get("status")
            revision = native.get("lastmodified") if isinstance(native, dict) else None
            if revision and library.lastmodified and str(revision) != library.lastmodified:
                stage = "stale"
                raise engine.UploadError("Library changed.")
            stage = "duplicates"
            with self.lock:
                if not valid():
                    return
                self.phase = "Checking files already uploaded to iBroadcast…"
            service = engine.UploadService(owner[0])
            remote = service.remote_md5s(transfer)
            with self.lock:
                if not valid():
                    return
                # Release a remembered outcome only after the fresh list proves
                # membership. Never age out/evict unlisted uncertain outcomes.
                self.recent = {md5: outcome for md5, outcome in self.recent.items()
                               if md5 not in remote}
                recent = dict(self.recent)
            stage = "scan"
            with self.lock:
                if not valid():
                    return
                self.phase = "Scanning the selected files and folders…"
            files, ignored = engine.scan(paths, extensions, stop=stop, limit=MAX_FILES)
            stage = "hash"
            with self.lock:
                if not valid():
                    return
                self.total, self.ignored = len(files), ignored
                self.phase = "Reading selected files and checking for identical uploads…"

            def progress(done, total):
                with self.lock:
                    if valid():
                        self.checked, self.total = done, total

            # Cancelled planners may still be unwinding; serialize index writes.
            with self.index_lock:
                if not valid():
                    return
                index = engine.HashIndex(self._read_index, self.studio._write)
                items = engine.plan_uploads(files, extensions, remote, index,
                                            stop=stop, progress=progress)
            for item in items:
                outcome = recent.get(item.md5)
                if item.status == engine.NEW and outcome:
                    if outcome == engine.UNCERTAIN:
                        item.status, item.note = engine.UNCERTAIN, (
                            "A previous upload of this file still needs checking. "
                            "It is not sent again. Check iBroadcast before starting a new session.")
                    else:
                        item.status, item.note = engine.UPLOADED, (
                            "Accepted by iBroadcast earlier in this upload session, but not listed yet. "
                            "It is not sent again.")
            stage = "compare"
            with self.lock:
                if not valid():
                    return
                self.phase = "Comparing track tags and file formats with the loaded library…"
            matches = upload_comparison.plan(library, items, stop, valid)
            stage = "recent"
            if len(recent) + sum(item.status in (engine.NEW, upload_comparison.KEPT) for item in items) > MAX_RECENT_UPLOADS:
                raise engine.UploadError("Recent upload outcome limit reached.")
            with self.lock:
                if valid():
                    self.items = items
                    self.matches = matches
                    self.review_snapshot = library.queue_snapshot
                    self.review = (secrets.token_urlsafe(24), time.monotonic() + REVIEW_LIFETIME)
                    self.phase = "Review ready. No music has been uploaded."
        except engine.Stopped:
            pass
        except Exception as error:
            with self.lock:
                if valid():
                    # Provider exceptions can include tokens, paths or full URLs.
                    self.error, self.error_code = PREPARATION_ERRORS[stage], f"uploads.{stage}"
                    if isinstance(error, engine.AuthRejected):
                        self.error = "iBroadcast did not accept the upload permission. Reconnect iBroadcast, then prepare again."
                    self.phase = "Preparation stopped. No files were uploaded."
        finally:
            transfer.close()
            with self.lock:
                if generation == self.generation:
                    self.preparing, self.transfer = False, None
                    if stop.is_set():
                        self.phase = "Preparation stopped. No files were uploaded."
                    if not self.review:
                        self.library = None

    def _read_index(self, name):
        value = self.studio._read(name)
        return value if isinstance(value, dict) and isinstance(value.get("files", {}), dict) else None

    def _review_owner(self, body):
        owner = self._context(body.get("session"))
        if owner != self.owner or self._busy() or not self.review \
                or not secrets.compare_digest(str(body.get("review", "")), self.review[0]) \
                or time.monotonic() > self.review[1] or self.library is not self.studio.library:
            raise ConflictError("This upload review is no longer current. Prepare again.")
        return owner

    def choose(self, body):
        """Only change the displayed, eligible matches. Rotate stale tab tokens."""
        with self.lock:
            self._review_owner(body)
            page, indices, choice = body.get("page"), body.get("indices"), body.get("choice")
            if type(page) is not int or page < 0 or not isinstance(indices, list) \
                    or not 1 <= len(indices) <= PAGE_SIZE or any(
                        type(i) is not int or i // PAGE_SIZE != page or i not in self.matches
                        for i in indices) or len(set(indices)) != len(indices):
                raise LibraryError("Choose tracks from the current upload review.")
            for i in indices:
                advice = self.matches[i]["advice"]
                if choice not in ("keep", "send" if advice == "manual" else "replace") \
                        or (len(indices) > 1 and choice != "keep" and advice != "upgrade"):
                    raise LibraryError("Review this upload choice separately.")
            for i in indices:
                self.matches[i]["choice"] = choice
                self.items[i].status = upload_comparison.KEPT if choice == "keep" else engine.NEW
            self.review = secrets.token_urlsafe(24), self.review[1]
            return self._view(page)

    def review_copies(self, body):
        """Review one album's verified old copies after an explicit library reload."""
        with self.lock:
            owner = self._context(body.get("session"))
            if owner != self.owner or not self.job or self._busy():
                raise ConflictError("Reopen the completed upload before reviewing copies.")
            generation, library, job = self.generation, self.studio.library, self.job
            if self.review_snapshot == library.queue_snapshot:
                raise ConflictError("Reload the library to verify both copies first.")
            pairs = [(self.items[i], m) for i, m in self.matches.items()
                     if m["choice"] == "replace" and m["candidates"][0]["album_id"] == body.get("album")]
        pairs = [(item, m) for item, m in pairs if upload_comparison.receipt(library, item, m) == "both"]
        pairs.sort(key=lambda pair: pair[1]["candidates"][0]["id"] != body.get("track"))
        pairs = pairs[:500]
        old_ids = [m["candidates"][0]["id"] for _, m in pairs]
        new_ids = [str(item.track_id) for item, _ in pairs]
        if not pairs or len(set(old_ids + new_ids)) != 2 * len(pairs) \
                or body.get("track") not in old_ids:
            raise ConflictError("Reload the library to verify both copies first.")
        token = secrets.token_urlsafe(24)
        with self.lock:
            if not self._valid(owner, generation) or self.studio.library is not library or self.job is not job:
                raise ConflictError("The upload results changed. Reopen Uploads.")
            self.copy_review = (token, time.monotonic() + REVIEW_LIFETIME, job, library.queue_snapshot,
                                library.combine_sets, pairs)
        return {"token": token, "album": body["album"], "old": old_ids, "new": new_ids}

    def verify_copies(self, client, body, wanted):
        """Consume once and require a fresh read of both sides under Studio.save_lock."""
        conflict = ConflictError("The reviewed copies changed. Reload the library and review again.")
        with self.lock:
            owner = self._context(body.get("session"))
            if not self.copy_review or owner != self.owner or owner[0] is not client:
                raise conflict
            token, deadline, job, snapshot, combine, pairs = self.copy_review
            expected = {int(m["candidates"][0]["id"]): (int(m["candidates"][0]["album_id"]),
                        m["candidates"][0]["title"][:300]) for _, m in pairs}
            if body.get("upload_review") != token or job is not self.job or wanted != expected \
                    or time.monotonic() > deadline or snapshot != self.studio.library.queue_snapshot:
                raise conflict
            self.copy_review = None
            generation = self.generation
        fresh, _ = self.studio._current(client, refresh=True)
        if fresh.combine_sets != combine or any(upload_comparison.receipt(fresh, item, match) != "both"
                                                for item, match in pairs):
            raise conflict
        with self.lock:
            if not self._valid(owner, generation) or self.job is not job or fresh is not self.studio.library:
                raise conflict
        return {int(m["candidates"][0]["id"]): (item, m) for item, m in pairs}

    def start(self, body):
        with self.lock:
            owner = self._review_owner(body)
            if not any(item.status == engine.NEW for item in self.items):
                raise LibraryError("There are no new files to upload in this selection.")
            revision, combined = self.library.lastmodified, bool(self.library.combine_sets)
            compared = [self.items[i] for i, m in self.matches.items() if m["choice"] != "keep"]
            self.review, self.library = None, None  # consume before any audio can leave
            generation = self.generation
            stop = self.stop

            def guard():
                if not any(item.status == engine.QUEUED for item in compared):
                    return True
                current, account = self.studio._remote_state(owner[0])
                with self.lock:
                    return bool(revision and current == revision and account == owner[1]
                                and combined == bool(self.studio.combine_sets)
                                and self._valid(owner, generation) and not stop.is_set())

            self.job = engine.UploadJob(engine.UploadService(owner[0]), self.items,
                                        before_send=guard if compared else None,
                                        valid=lambda: not stop.is_set() and self._valid(owner, generation))
            self._jobs = [job for job in self._jobs if job._thread and job._thread.is_alive()]
            self._jobs.append(self.job)
            self.phase = "Uploading reviewed files…"
            self.job.start()
            return self._view()

    def control(self, action, body):
        with self.lock:
            owner = self._context(body.get("session"))
            if owner != self.owner:
                raise ConflictError("The upload session changed.")
            if action == "pause" and self.job:
                self.job.pause()
            elif action == "resume" and self.job:
                self.job.resume()
            elif action == "stop":
                self._stop()
                self.review, self.library = None, None
                self.phase = "Stopping. A file already sent may still arrive in iBroadcast."
            elif action == "clear":
                if self._busy():
                    raise ConflictError("Stop the current upload task first.")
                self._remember_job()
                self.items, self.job, self.review, self.library = [], None, None, None
                self.matches, self.copy_review = {}, None
                self.error = self.phase = ""
            else:
                raise LibraryError("Choose an available upload action.")
            return self._view()

    def _stop(self):
        if self.checking:
            self.checking[1].set()
        self.stop.set()
        transfer, job = self.transfer, self.job
        if not transfer and not job:
            return
        # Socket shutdown is deliberately off both the request thread and Studio.lock.
        def abort():
            if transfer:
                transfer.abort()
            if job:
                job.stop()
        threading.Thread(target=abort, name="tagcast-upload-stop", daemon=True).start()

    def shutdown(self):
        """Stop transfers off the request thread; retain uncertain results on reopen."""
        with self.lock:
            self._stop()
            workers, jobs = list(self._preparations), list(self._jobs)
            self.library = self.review = None
            self.phase = "Stopping. A file already sent may still arrive in iBroadcast."
        for job in jobs:
            job.stop()
        for worker in workers:
            worker.join()
        for job in jobs:
            job.join()
        return any(item.status == engine.UNCERTAIN or (item.status == engine.SENT and not item.verified)
                   for job in jobs for item in job.items)

    def close(self):
        with self.lock:
            self._stop()
            self.checking = None
            self.generation += 1
            self.review_snapshot = None
            self.matches, self.copy_review = {}, None
            self.owner = self.library = self.review = self.job = self.transfer = None
            self.items = []
            self.recent = {}
            self.preparing = False
            self.error = self.phase = ""
