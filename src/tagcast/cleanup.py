"""Reviewed, resumable splitting and exact genre replacement, outside the scoped editor.

Track genres/credits and explicitly reviewed album artists are writable here.
Credit payloads match the shared metadata editor's native update requests.
"""

import copy
import logging
import re
import secrets
import threading
from collections import Counter

from .artist_cleanup import JOINER, guest_from_title
from .library import (
    MAX_GENRE_LENGTH,
    MAX_GENRES,
    LibraryError,
    additional_artists,
    number,
    stored_genres,
    text,
)

log = logging.getLogger("tagcast")
CATEGORIES = {"genres", "track-artists", "album-artists", "composers", "genre-labels", "featured"}
GUEST_PHRASE = "feat."
BATCH_TRACKS = 200
BATCH_ALBUMS = 20
MAX_LEFT = 100


# Text after "feat." that may be more than one name, or a name with something behind it.
UNCERTAIN_GUEST = re.compile(rf"{JOINER.pattern}|\s[-–—]\s", re.IGNORECASE)


class LeftAlone(LibraryError):
    """A title that names guests, but not clearly enough to change."""


def split_labels(values):
    out, seen = [], set()
    for value in values:
        for name in text(value).split(";"):
            name = name.strip()
            if name and name.casefold() not in seen:
                seen.add(name.casefold())
                out.append(name)
    return out


def credit_state(library, track, category=None):
    entries = (additional_artists(track, library.albums.nested.get("artists_additional_map"))
               if category == "album-artists" else library.extra_artists(track))
    return [{"artist_id": e["artist_id"], "phrase": e.get("phrase"), "type": e.get("type")}
            for e in entries]


def snapshot(library, track, category):
    if category in ("genres", "genre-labels"):
        return {"genre": text(track.get("genre")),
                "genres_additional": list(track.get("genres_additional") or [])}
    return {"artist_id": number(track.get("artist_id")),
            "artists_additional": credit_state(library, track, category),
            **({"title": text(track.get("title"))} if category == "featured" else {})}


def featured_candidate(library, track):
    """Move a guest named at the end of a title, as in "Song (feat. Guest)", to an artist credit.

    A name that is already an artist in the library is taken as it is. Any other name becomes a
    new artist, unless it could be several names: those titles are left alone.
    """
    before = snapshot(library, track, "featured")
    guest, title = guest_from_title(before["title"])
    if not guest:
        return None
    artist_id = library.find_artist(guest)
    if artist_id == 0 or (artist_id is None and (UNCERTAIN_GUEST.search(guest) or len(guest) > 200)):
        raise LeftAlone(f"“{before['title']}” may name more than one artist.")
    credits = [dict(entry) for entry in before["artists_additional"]]
    performers = {before["artist_id"], *(e["artist_id"] for e in credits if e["type"] != "composer")}
    credited = artist_id is not None and artist_id in performers
    if not credited:
        credits.append({**({"artist_id": artist_id} if artist_id else {"name": guest}), "type": "artist", "phrase": GUEST_PHRASE})
    return {"before": before, "after": {"title": title, "primary": library.artist_name(before["artist_id"]),
                                        "primary_id": before["artist_id"], "credits": credits},
            "display_before": [before["title"]], "display_after": [title],
            "guest": library.artist_name(artist_id) if artist_id else guest,
            "guest_state": "credited" if credited else "known" if artist_id else "new"}


def candidate(library, track_id, category, mapping=None):
    """Build a named draft, preserving unrelated credits and per-track values."""
    track = (library.albums if category == "album-artists" else library.tracks)[track_id]
    if category == "featured":
        return featured_candidate(library, track)
    before = snapshot(library, track, category)
    if category in ("genres", "genre-labels"):
        values = stored_genres(track)
        if category == "genre-labels":
            if mapping["label"] not in values:
                return None
            after, seen = [], set()
            for value in values:
                for name in mapping["replacements"] if value == mapping["label"] else [value]:
                    if name.casefold() not in seen:
                        seen.add(name.casefold())
                        after.append(name)
        else:
            if not any(";" in v for v in values):
                return None
            after = split_labels(values)
        removing = category == "genre-labels" and mapping.get("remove") is True
        if (not after and not removing) or len(after) > MAX_GENRES or any(len(n) > MAX_GENRE_LENGTH for n in after):
            raise LibraryError("Genres must contain 1–20 labels of at most 200 characters.")
        wire = {"genre": after[0] if after else "", "genres_additional": after[1:]}
        if wire == before:
            return None
        return {"before": before, "after": wire, "display_before": values,
                "display_after": after}
    primary = library.artist_name(track.get("artist_id"))
    credits = before["artists_additional"]
    performers = category in ("track-artists", "album-artists")
    split_primary = performers and ";" in primary
    changed = split_primary
    primary_names = split_labels([primary]) if split_primary else [primary]
    if not primary_names:
        raise LibraryError("A split primary artist must have a name.")
    after = [{"name": n, "type": "artist", "phrase": None} for n in primary_names[1:]]
    display_before = [primary] if performers else []
    display_after = list(primary_names) if performers else []
    for entry in credits:
        name = library.artist_name(entry["artist_id"])
        targeted = (entry["type"] == "composer" if category == "composers"
                    else entry["type"] in (None, "", "artist", "band"))
        names = split_labels([name]) if targeted and ";" in name else [name]
        changed |= targeted and ";" in name
        if targeted or category == "album-artists":
            display_before.append(name)
        if targeted:
            display_after.extend(names)
        if targeted and ";" in name:
            if not names:
                raise LibraryError("A split artist credit must have a name.")
            after.extend({"name": n, "type": entry["type"] or "artist",
                          "phrase": entry["phrase"]} for n in names)
        else:
            after.append(dict(entry))  # leave non-targeted credits, IDs and roles intact
    if not changed:
        return None
    if any(not n or len(n) > 1000 for n in display_after):
        raise LibraryError("Artist names must contain 1–1,000 characters.")
    if category != "album-artists" and any(
            not e.get("artist_id") and library.find_artist(e["name"]) == 0 for e in after):
        raise LibraryError("Various Artists cannot be a split artist credit.")
    if category == "album-artists":
        # Prefer an existing separate credit (including its ID, role and phrase)
        # over a new duplicate generated from the combined primary name.
        existing = {library.artist_name(e["artist_id"]).casefold() for e in after
                    if e.get("artist_id") and e.get("type") in (None, "", "artist", "band")}
        after = [e for index, e in enumerate(after) if index >= len(primary_names) - 1
                 or e.get("artist_id") or e["name"].casefold() not in existing]
        unique = []
        seen = {(library.artist_name(e["artist_id"]).casefold(), e.get("type") or "artist", e.get("phrase") or None)
                for e in after if e.get("artist_id")}
        for entry in after:
            name = library.artist_name(entry["artist_id"]) if entry.get("artist_id") else entry["name"]
            if name.casefold() == primary_names[0].casefold():
                raise LibraryError("A primary album artist also appears in the additional credits. Edit this album individually.")
            identity = (name.casefold(), entry.get("type") or "artist", entry.get("phrase") or None)
            if entry.get("artist_id") or identity not in seen:
                seen.add(identity)
                unique.append(entry)
            if not entry.get("artist_id") and library.find_artist(name) == 0:
                raise LibraryError("Various Artists cannot be a split album artist.")
        if library.find_artist(primary_names[0]) == 0 or len(unique) > 100:
            raise LibraryError("Choose a named primary artist and at most 100 additional album artists.")
        after = unique
        display_after = [primary_names[0], *(
            library.artist_name(e["artist_id"]) if e.get("artist_id") else e["name"] for e in after)]
    return {"before": before, "after": {"primary": primary_names[0],
                                       "primary_id": None if split_primary else before["artist_id"],
                                       "credits": after},
            "display_before": display_before, "display_after": display_after}


def album_context(library, album_id):
    album = library.albums.get(album_id)
    if not album or album.get("trashed"):
        return None
    return {"name": text(album.get("name")), "disc": number(album.get("disc")),
            "year": number(album.get("year")), "tracks": sorted(library.active_track_ids(album_id))}


def artist_names(library, value):
    ids = [value["artist_id"], *(e["artist_id"] for e in value["artists_additional"])]
    return {str(i): library.artist_name(i) for i in ids}


def same_artists(left, right):
    """The service may omit empty phrases or normalize an absent performer role."""
    def identity(value):
        return (value["artist_id"], [(e["artist_id"], e.get("type") or "artist", e.get("phrase") or None)
                                     for e in value["artists_additional"]])
    return identity(left) == identity(right)


def checked_mapping(category, label=None, replacements=None, remove=False):
    """The checked choice for one exact genre label; empty for the other categories."""
    if not isinstance(category, str) or category not in CATEGORIES:
        raise LibraryError("Choose genres, album artists, track artists, composers, featured artists or review genre labels.")
    if not isinstance(remove, bool) or (remove and category != "genre-labels"):
        raise LibraryError("Label removal requires the review genre labels category.")
    if category != "genre-labels":
        return {}
    if not isinstance(label, str) or not label.strip() or len(label) > 1000:
        raise LibraryError("Choose an existing genre label.")
    if remove and replacements != []:
        raise LibraryError("Removing a label requires an empty replacement list.")
    if not isinstance(replacements, list) or not (0 if remove else 1) <= len(replacements) <= MAX_GENRES \
            or any(not isinstance(n, str) or not n.strip() or len(n.strip()) > MAX_GENRE_LENGTH
                   for n in replacements):
        raise LibraryError("Enter 1–20 replacement labels of at most 200 characters each.")
    names, seen = [], set()
    for name in replacements:
        name = name.strip()
        if name.casefold() not in seen:
            names.append(name)
            seen.add(name.casefold())
    return {"label": label.strip(), "replacements": names, **({"remove": True} if remove else {})}


class Cleanup:
    def __init__(self, studio):
        self.studio = studio
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.task = studio._read("cleanup.json") or None
        if self.task and self.task.get("state") == "running":
            self.task["state"] = "stopped"
            self.task["error"] = "Tagcast stopped. Resume will first check any outstanding writes."
        self.running = False
        self.counted = (None, {})

    def count(self, library, rule):
        """How many tracks (album discs for album artists) a saved choice would change now."""
        if rule["category"] == "genre-labels":
            if rule.get("replacements") == [rule["label"]]:
                return 0
            return next((i["tracks"] for i in library.genre_labels() if i["label"] == rule["label"]), 0)
        with self.lock:
            if self.counted[0] is not library:
                self.counted = (library, {})
            counts = self.counted[1]
        category = rule["category"]
        if category not in counts:
            total = 0
            for album_id in library.album_ids():
                for item_id in [album_id] if category == "album-artists" else library.active_track_ids(album_id):
                    try:
                        total += candidate(library, item_id, category) is not None
                    except LeftAlone:
                        pass
                    except LibraryError:
                        total += 1  # shown as blocked in the preview
            counts[category] = total
        return counts[category]

    def _persist(self):
        self.studio._write("cleanup.json", self.task)

    def _owner(self, client):
        if client is not self.studio.client:
            raise LibraryError("The account connection changed. Stop and open cleanup again.")
        if self.task and self.task["owner"] != self.studio.library_user:
            raise LibraryError("This cleanup belongs to another iBroadcast account.")

    def labels(self, query="", offset=0, limit=50):
        self.studio._require_client()
        try:
            offset, limit = int(offset), int(limit)
        except (ValueError, TypeError):
            raise LibraryError("Invalid genre label page.") from None
        if offset < 0 or not 1 <= limit <= 100:
            raise LibraryError("Invalid genre label page.")
        library, _ = self.studio._library()
        query = text(query).casefold().strip()
        labels = sorted((i for i in library.genre_labels() if query in i["label"].casefold()),
                        key=lambda i: i["label"].casefold())
        return {"labels": labels[offset:offset + limit], "total": len(labels),
                "offset": offset, "limit": limit}

    def prepare(self, category, label=None, replacements=None, remove=False):
        mapping = checked_mapping(category, label, replacements, remove)
        client = self.studio._require_client()
        if not self.studio.save_lock.acquire(blocking=False):
            raise LibraryError("Another save is still running.")
        try:
            library, _ = self.studio._current(client)
            if category == "album-artists" and library.album_writes_blocked:
                raise LibraryError("Disable Combine Multi-Disc Album Sets in iBroadcast before changing album artists.")
            library._browse_index("genres")  # displayed, merged album membership
            with self.lock:
                if self.running:
                    raise LibraryError("Stop the running cleanup first.")
                items, left = [], []
                for album_id in library.album_ids():
                    album = library.albums[album_id]
                    album_artists = category == "album-artists"
                    for track_id in [album_id] if album_artists else library.active_track_ids(album_id):
                        record = album if album_artists else library.tracks[track_id]
                        try:
                            draft = candidate(library, track_id, category, mapping)
                            if draft and album_artists and len(library.active_track_ids(album_id)) > BATCH_TRACKS:
                                raise LibraryError(f"This album exceeds the {BATCH_TRACKS}-track cleanup batch limit. Edit its album artists individually.")
                        except LeftAlone:
                            left.append({"id": str(track_id), "album_id": str(album_id), "title": text(record.get("title")),
                                         "album": text(album.get("name"))})
                            continue
                        except LibraryError as error:
                            draft = {"before": snapshot(library, record, category),
                                     "after": None, "display_before": [str(error)],
                                     "display_after": [], "blocked": str(error)}
                        if draft:
                            items.append({**draft, "id": track_id, "album_id": album_id,
                                          "original_album_id": number(record.get("album_id")),
                                          "group": str(library._browse_albums[album_id]),
                                          "album": text(album.get("name")),
                                          "album_artist": library.artist_name(album.get("artist_id")),
                                          "title": (f"Disc {number(album.get('disc')) or 1}" if album_artists else text(record.get("title"))),
                                          **({"context": album_context(library, album_id),
                                              "before_names": artist_names(library, draft["before"]),
                                              "tracks": len(library.active_track_ids(album_id))} if album_artists else {}),
                                          "status": "blocked" if draft.get("blocked") else "pending"})
                self.task = {"id": secrets.token_urlsafe(16), "owner": self.studio.library_user,
                             "category": category, "state": "preview", "items": items,
                             "artists": {}, "error": "", "excluded": []}
                if category == "album-artists":
                    self.task["combine_sets"] = bool(library.combine_sets)
                if mapping:
                    self.task["mapping"] = mapping
                if category == "featured":
                    self.task["left"] = left
                self._persist()
            return self.view()
        finally:
            self.studio.save_lock.release()

    def view(self, offset=0, limit=25, report=False):
        self.studio._require_client()
        try:
            offset, limit = int(offset), int(limit)
        except (ValueError, TypeError):
            raise LibraryError("Invalid cleanup page.") from None
        if offset < 0 or not 1 <= limit <= 100:
            raise LibraryError("Invalid cleanup page.")
        # Obtain the account ID on startup before returning a persisted report.
        self.studio._library()
        with self.lock:
            self._owner(self.studio.client)
            if not self.task:
                return {"state": "empty"}
            task = self.task
            groups = {}
            for item in task["items"]:
                g = groups.setdefault(item["group"], {"id": item["group"], "album": item["album"],
                    "artist": item["album_artist"], "tracks": 0, "examples": []})
                g["tracks"] += item.get("tracks", 1)
                if task["category"] in ("album-artists", "featured") or len(g["examples"]) < 2:
                    g["examples"].append({"title": item["title"], "before": item["display_before"],
                                          "after": item["display_after"],
                                          **({"primary": item["after"]["primary"],
                                              "additional": item["display_after"][1:]} if task["category"] == "album-artists" and item["after"] else {}),
                                          **{key: item[key] for key in ("guest", "guest_state", "blocked") if item.get(key)}})
            result = {k: copy.deepcopy(task[k]) for k in ("id", "category", "state", "error", "excluded")}
            if "mapping" in task:
                result["mapping"] = copy.deepcopy(task["mapping"])
            result.update(tracks=sum(i.get("tracks", 1) for i in task["items"]), albums=len(groups), offset=offset,
                          counts=dict(Counter(i["status"] for i in task["items"])),
                          batch_tracks=BATCH_TRACKS, batch_albums=BATCH_ALBUMS,
                          groups=list(groups.values())[offset:offset + limit],
                          selection=[{"id": g["id"], "tracks": g["tracks"]} for g in groups.values()])
            if task["category"] == "album-artists":
                result["records"] = len(task["items"])
            if "left" in task:
                result.update(left=copy.deepcopy(task["left"] if report else task["left"][:MAX_LEFT]), left_total=len(task["left"]))
            if report:
                result["items"] = copy.deepcopy(task["items"])
            return result

    def start(self, task_id, excluded=None):
        client = self.studio._require_client()
        if not self.studio.save_lock.acquire(blocking=False):
            raise LibraryError("Another save is still running.")
        try:
            library, _ = self.studio._current(client)
            with self.lock:
                self._owner(client)
                if not self.task or self.task["id"] != task_id or self.running:
                    raise LibraryError("This preview is no longer available.")
                if self.task["state"] == "done":
                    raise LibraryError("This cleanup has already finished.")
                self._settings(library)
                if self.task["state"] == "preview":
                    if not isinstance(excluded, list) or any(not isinstance(i, str) for i in excluded):
                        raise LibraryError("Choose which albums to exclude.")
                    groups = {i["group"] for i in self.task["items"]}
                    if not set(excluded) <= groups:
                        raise LibraryError("An excluded album is not in this preview.")
                    if any(i.get("blocked") and i["group"] not in excluded for i in self.task["items"]):
                        raise LibraryError("Some split names or genre labels are invalid. Exclude their albums or correct them individually.")
                    self.task["excluded"] = excluded
                    for item in self.task["items"]:
                        if item["group"] in excluded:
                            item["status"] = "excluded"
                if any(i["status"] == "blocked" for i in self.task["items"]):
                    raise LibraryError("Some split names or genre labels are invalid. Exclude their albums or correct them individually.")
                self.stop.clear()
                self.task["state"], self.task["error"] = "running", ""
                self._persist()
                self.running = True
            threading.Thread(target=self._run, args=(client,), daemon=True).start()
        except Exception:
            self.studio.save_lock.release()
            raise
        return self.view()

    def cancel(self, task_id):
        with self.lock:
            self._owner(self.studio._require_client())
            if not self.task or self.task["id"] != task_id:
                raise LibraryError("This cleanup is no longer available.")
            self.stop.set()
        return self.view()

    def _wire(self, library, client, item):
        if self.task["category"] in ("genres", "genre-labels"):
            return dict(item["after"])

        def resolve(name):
            found = library.find_artist(name)
            if found is None:
                found = self.task["artists"].get(name)
            if found is None:
                self._owner(client)
                if self.stop.is_set():
                    raise LibraryError("Cleanup stopped before creating another artist.")
                # Never retry create_artist after an ambiguous reply. A resumed job
                # looks for the name in a fresh download before trying again.
                found = number(client._jsonrequest("create_artist", name=name).get("artist_id"))
                if not found:
                    raise LibraryError(f"No ID returned for new artist “{name}”.")
                with self.lock:
                    self.task["artists"][name] = found
                    self._persist()
            return found

        primary_id = item["after"]["primary_id"]
        wire = {"artist_id": primary_id if primary_id is not None else resolve(item["after"]["primary"]),
                "artists_additional": []}
        if self.task["category"] == "featured":
            wire["title"] = item["after"]["title"]
        for credit in item["after"]["credits"]:
            wire["artists_additional"].append({"artist_id": credit.get("artist_id") or resolve(credit["name"]),
                                               "phrase": credit.get("phrase"), "type": credit.get("type")})
        if self.task["category"] == "album-artists":
            item["wire_names"] = {str(wire["artist_id"]): library.artist_name(wire["artist_id"])
                if wire["artist_id"] in library.artists else item["after"]["primary"]}
            for credit, resolved in zip(item["after"]["credits"], wire["artists_additional"]):
                item["wire_names"][str(resolved["artist_id"])] = (library.artist_name(resolved["artist_id"])
                    if resolved["artist_id"] in library.artists else credit["name"])
        return wire

    def _settings(self, library):
        if self.task["category"] == "album-artists" and (library.album_writes_blocked
                or bool(library.combine_sets) != self.task.get("combine_sets", False)):
            raise LibraryError("Combine Multi-Disc Album Sets changed or is enabled. Prepare a new album artist preview.")

    def _check(self, library, item):
        if self.task["category"] == "album-artists":
            self._settings(library)
            if album_context(library, item["id"]) != item["context"]:
                return "conflict"
            now = snapshot(library, library.albums[item["id"]], "album-artists")
            names = artist_names(library, now)
            if item.get("wire") and same_artists(item["wire"], now) and names == item["wire_names"]:
                return "confirmed"
            if item.get("wire") and any(number(i) not in library.artists or library.artist_name(i) != name
                                        for i, name in item["wire_names"].items()):
                return "conflict"
            return "pending" if now == item["before"] and names == item["before_names"] else "conflict"
        try:
            album_id = library.active_track_album(item["id"])
        except LibraryError:
            return "conflict"
        if album_id != item["album_id"] or number(library.tracks[item["id"]].get("album_id")) != item["original_album_id"]:
            return "conflict"
        now = snapshot(library, library.tracks[item["id"]], self.task["category"])
        if item.get("wire") == now or (self.task["category"] == "featured" and item.get("wire")
                                       and item["wire"]["title"] == now["title"] and same_artists(item["wire"], now)):
            return "confirmed"
        return "pending" if now == item["before"] else "conflict"

    def _run(self, client):
        try:
            first = True
            while not self.stop.is_set():
                self._owner(client)
                fresh, _ = self.studio._current(client, refresh=first)
                first = False
                self._owner(client)
                self._settings(fresh)
                batch, albums, tracks = [], set(), 0
                with self.lock:
                    for item in self.task["items"]:
                        if item["status"] in ("confirmed", "excluded"):
                            continue
                        checked = self._check(fresh, item)
                        if checked == "confirmed":
                            item["status"] = checked
                            continue
                        if checked == "conflict":
                            item["status"] = "conflict"
                            raise LibraryError(f"“{item['title']}” changed since the preview. Prepare a new preview.")
                        weight = item.get("tracks", 1)
                        if weight > BATCH_TRACKS:
                            raise LibraryError("An album exceeds the cleanup batch limit. Edit its album artists individually.")
                        if tracks + weight > BATCH_TRACKS or (item["group"] not in albums and len(albums) >= BATCH_ALBUMS):
                            break
                        item["status"] = "pending"
                        albums.add(item["group"])
                        batch.append(item)
                        tracks += weight
                    self._persist()
                if not batch:
                    with self.lock:
                        self.task["state"] = "done"
                    break
                rows = []
                for item in batch:
                    if self.stop.is_set():
                        break
                    wire = self._wire(fresh, client, item)
                    with self.lock:
                        item["wire"] = wire
                    rows.append({"album_id" if self.task["category"] == "album-artists" else "file_id": item["id"], **wire})
                if self.stop.is_set():
                    break
                # Creating missing names may take time. Compare once more immediately
                # before writing; a changed timestamp triggers a fresh download.
                current, _ = self.studio._current(client)
                self._owner(client)
                self._settings(current)
                if any(self._check(current, item) not in ("pending", "confirmed") for item in batch):
                    raise LibraryError("Metadata changed while preparing the batch. Prepare a new preview.")
                if self.stop.is_set():
                    break
                with self.lock:
                    for item in batch:
                        item["status"] = "sent"
                    self._persist()  # persist intent before a possibly interrupted request
                error = None
                try:
                    if self.task["category"] == "album-artists":
                        client._jsonrequest("update_album", albums=rows)
                    else:
                        client._jsonrequest("update_track", tracks=rows)
                except Exception as failure:
                    error = failure
                try:
                    after, _ = self.studio._current(client, refresh=True)
                    self._owner(client)
                    with self.lock:
                        for item in batch:
                            check = self._check(after, item)
                            item["status"] = "confirmed" if check == "confirmed" else "unconfirmed"
                        self._persist()
                except Exception:
                    with self.lock:
                        for item in batch:
                            item["status"] = "unconfirmed"
                    raise
                if error:
                    raise LibraryError(f"iBroadcast did not confirm the request: {error}")
                if any(i["status"] != "confirmed" for i in batch):
                    raise LibraryError("Some writes could not be confirmed. Processing stopped; resume checks them first.")
        except Exception as failure:
            log.warning("Cleanup stopped: %s", failure)
            with self.lock:
                self.task["state"], self.task["error"] = "error", str(failure)
        finally:
            with self.lock:
                if self.task["state"] == "running":
                    self.task["state"] = "stopped"
                try:
                    self._persist()
                finally:
                    self.running = False
                    self.studio.save_lock.release()
