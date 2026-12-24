"""Local album inspection for Uploads. No provider, hash index or upload plan."""

import base64
import hashlib
import math
import re
import unicodedata
from collections import Counter, defaultdict

from . import artwork, uploads
from ._vendor.tinytag import TinyTag, TinyTagException

# Local reader capabilities are independent of the live upload service's list.
AUDIO = set(TinyTag.SUPPORTED_FILE_EXTENSIONS) | {".alac", ".aac", ".ape", ".wv"}
PICTURES = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
MAX_PICTURES = 1000
PREVIEW_BYTES = 24 * 1024 * 1024
DISC_FOLDER = re.compile(
    r"(?:(.+?)[\s._-]+)?[([]?\s*(?:cd|disc|disk|disque|schijf|d)[\s._-]*"
    r"(\d{1,3})(?:\s+of\s+\d+)?\s*[)\]]?(?:\s*[-–:]\s*.+)?", re.I)
TEXT = ("album", "albumartist", "title", "artist", "year", "genre", "composer")
EXTRA = {"disc_title": ("set_subtitle",), "release": ("musicbrainz_albumid", "musicbrainz album id"),
         "albumartist": ("album artist", "band"), "year": ("_year",)}
NUMBERS = ("track", "track_total", "disc", "disc_total")


class _Reader:
    """Bound even malformed tag lengths and repeated frame searches."""

    def __init__(self, stream, stop):
        self.stream, self.stop = stream, stop
        self.remaining, self.calls = 32 * 1024 * 1024, 100_000

    def read(self, size):
        self.calls -= 1
        if not 0 <= size <= self.remaining or self.calls < 0 or self.stop.is_set():
            raise OSError("Stopped reading tag")
        data = self.stream.read(size)
        self.remaining -= len(data)
        return data

    def seek(self, offset, whence=0):
        return self.stream.seek(offset, whence)

    def tell(self):
        return self.stream.tell()


class _Previews:
    """One bounded pool for the entire response, including separate images."""

    def __init__(self):
        self.images = {}
        self.keys = {}
        self.remaining = PREVIEW_BYTES

    def add(self, data):
        mime = artwork.sniff(data)
        if not mime or len(data) > artwork.MAX_IMAGE:
            return None
        digest = hashlib.sha256(data).digest()
        if digest not in self.keys:
            key = self.keys[digest] = str(len(self.images) + 1)
            preview = None
            if len(data) <= self.remaining:
                preview = f"data:{mime};base64," + base64.b64encode(data).decode("ascii")
                self.remaining -= len(data)
            self.images[key] = {"size": len(data), "src": preview, "type": artwork.EXTENSIONS[mime]}
        return self.keys[digest]


def _open(item):
    stat = uploads._regular_stat(item.path)
    if not stat or stat.st_size != item.size:
        raise uploads.FileChanged()
    return uploads.open_checked(item.path, uploads.file_identity(stat))


def _label(item):
    return uploads.path_label(item.path, item.root)


def _track(item, previews, stop):
    row = {"file": _label(item), "size": item.size, "format": item.path.suffix[1:].upper(),
           "issues": [], "pictures": []}
    if item.size > uploads.MAX_FILE_BYTES:
        row["issues"].append("large")
    if item.path.suffix.lower() not in TinyTag.SUPPORTED_FILE_EXTENSIONS:
        row["issues"].append("unsupported")
        return row
    try:
        with _open(item) as stream:
            tag = TinyTag.get(filename=item.path, file_obj=_Reader(stream, stop), image=previews is not None)
        if not (tag.duration or tag.samplerate or tag.title or tag.album or tag.artist):
            raise ValueError("No readable audio header or tags")
        # Keep a small allow-list. Exclude free-form comments, URLs and lyrics.
        for key in (*TEXT, "disc_title", "release"):
            values = [getattr(tag, key, None), *tag.other.get(key, [])[:15]]
            if not any(values):
                values = next((tag.other[k][:16] for k in EXTRA.get(key, ()) if tag.other.get(k)), [])
            row[key] = " · ".join(s.strip()[:512] for s in values if isinstance(s, str) and s.strip())[:512]
        for key in NUMBERS:
            n = getattr(tag, key)
            row[key] = n if isinstance(n, int) and 0 < n < 10000 else None
        for key in ("duration", "samplerate", "bitrate", "bitdepth"):
            n = getattr(tag, key)
            if n and math.isfinite(n) and 0 < n < 10_000_000:
                row[key] = round(n)
        if previews is None:
            return row
        images = tag.images.as_dict()
        for kind in ("front_cover", "generic", "back_cover", "media", "leaflet"):
            for image in images.get(kind, [])[:4]:
                key = previews.add(image.data)
                if key:
                    row["pictures"].append({"kind": kind, "key": key})
                elif "image" not in row["issues"]:
                    row["issues"].append("image")
        if len(images.get("front_cover", [])) > 1:
            row["issues"].append("manyCovers")
    except (TinyTagException, OSError, uploads.FileChanged, ValueError, OverflowError):
        row["issues"].append("unreadable")
    return row


def review_tags(item, stop):
    """Only parse the same audio file that passed the plan's identity checks."""
    uploads.check_unchanged(item)
    row = _track(uploads.LocalFile(item.path, item.path, item.size), None, stop)
    uploads.check_unchanged(item)
    match = DISC_FOLDER.fullmatch(item.path.parent.name)
    if match:
        row["hint"] = int(match[2])
    return row


def _sidecar(item, previews):
    key = None
    if 0 < item.size <= artwork.MAX_IMAGE:
        try:
            with _open(item) as stream:
                key = previews.add(stream.read(item.size))
        except (OSError, uploads.FileChanged):
            pass
    return {"file": _label(item), "key": key, "kind": "separate"}


def _norm(value):
    return " ".join(unicodedata.normalize("NFC", value).casefold().split())


def _positions(rows, field):
    totals = {r[field + "_total"] for r in rows if r.get(field + "_total")}
    total = next(iter(totals)) if len(totals) == 1 else 0
    key = "group" if field == "disc" else "track"
    positions = Counter(r[key] for r in rows if r.get(key))
    issues = []
    if len(totals) > 1:
        issues.append(field + "Totals")
    for row in rows:
        number = row.get(key)
        if number and number > (row.get(field + "_total") or total or 9999):
            row["issues"].append(field + "Exceeds")
        if field == "track" and number and positions[number] > 1:
            row["issues"].append("repeated")
    end = max(total, max(positions, default=0))
    gaps = []
    for n in range(1, end + 1):
        if n not in positions:
            gaps.append(str(n))
            if len(gaps) == 13:
                gaps[-1] = "…"
                break
    return {"issues": issues, "gaps": ", ".join(gaps)}


def _album(rows, sidecars):
    readable = [r for r in rows if "album" in r]
    multi = any(r.get("hint") or (r.get("disc") or 0) > 1 or (r.get("disc_total") or 0) > 1
                for r in rows) or len({r["disc"] for r in readable}) > 1
    discs, matches = defaultdict(list), defaultdict(list)
    for row in rows:
        row["group"] = row.get("disc") or row.get("hint") or (None if multi else 1)
        discs[row["group"]].append(row)
    for row in readable:
        row["missing"] = [k for k in (*TEXT[:-1], "track") if not row[k]]
        if multi and not row["disc"]:
            row["missing"].append("disc")
        if row.get("hint") and row["disc"] and row["disc"] != row["hint"]:
            row["issues"].append("mismatch")
        row["front"] = next((p["key"] for p in row["pictures"]
                             if p["kind"] in ("front_cover", "generic")), None)
        if not row["front"]:
            row["issues"].append("noCover")
        identity = (row["track"], *(_norm(row[k]) for k in ("title", "artist", "album")))
        if row["group"] and all(identity):
            matches[identity].append(row)
    for copies in matches.values():
        if len({r["group"] for r in copies}) > 1:
            for row in copies:
                row["issues"].append("across")

    album = _positions(readable, "disc")
    album.update(discs=[], pictures=sidecars, files=len(rows), size=sum(r["size"] for r in rows))
    for field in ("album", "albumartist", "year", "release", "front"):
        values = Counter(r[field] for r in readable if r[field])
        album[field] = values.most_common(1)[0][0] if values else None
        if len(values) > 1:
            album["issues"].append(field)
    if any(not p["key"] for p in sidecars):
        album["issues"].append("image")
    for number in sorted(discs, key=lambda n: n or 10000):
        tracks = sorted(discs[number], key=lambda r: (r.get("track") or 10000, r["file"].casefold()))
        disc = _positions(tracks, "track") if number else {"issues": [], "gaps": ""}
        album["discs"].append(dict(disc, number=number, tracks=tracks))
    return album


def inspect(paths, stop, current, limit):
    files, _ = uploads.scan(paths, AUDIO | PICTURES, stop=stop, limit=limit + MAX_PICTURES)
    music, pictures = [], defaultdict(list)
    picture_count = 0
    for item in files:
        if item.path.suffix.lower() in PICTURES:
            folder = item.path.parent
            pictures[folder].append(item)
            picture_count += 1
        else:
            music.append(item)
    if len(music) > limit or picture_count > MAX_PICTURES:
        raise uploads.UploadError("Selection too large")

    previews, groups, folders = _Previews(), defaultdict(list), defaultdict(set)
    scanned = {item.path.parent for item in music if item.root != item.path}
    for item in music:
        if not current():
            raise uploads.Stopped()
        row = _track(item, previews, stop)
        folder = item.path.parent
        match = DISC_FOLDER.fullmatch(folder.name)
        root = folder
        if match and int(match[2]):
            row["hint"] = int(match[2])
            root = folder.parent / (match[1] or "")
        # Keep distinct physical editions apart, including identically named selected roots.
        key = root
        if folder not in scanned and not match and row.get("album"):
            key = root, _norm(row["album"])
        groups[key].append(row)
        folders[key].update((folder, root))

    albums = []
    sidecars = {}
    # Include images in common scan folders only if the user selected them.
    for folder in list(pictures):
        if folder.name.casefold() in {"artwork", "cover", "covers", "scans", "booklet", "images"}:
            pictures[folder.parent].extend(pictures[folder])
    for key, rows in groups.items():
        art = {}
        for folder in sorted(folders[key]):
            for item in pictures.get(folder, []):
                if not current():
                    raise uploads.Stopped()
                if item.path not in sidecars:
                    sidecars[item.path] = _sidecar(item, previews)
                art[item.path] = sidecars[item.path]
        album = _album(rows, list(art.values()))
        root = key[0] if isinstance(key, tuple) else key
        album["folder"] = root.name or rows[0]["file"].split("/")[0]
        albums.append(album)
    return {"albums": albums, "images": previews.images, "files": len(music)}
