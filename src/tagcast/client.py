"""The local server's account state: one ``Studio`` with its connection, library and features.

``Studio`` is composed from parts with one job each: ``connection`` (sign-in and tokens),
``library_cache`` (the library copy), ``library_reads`` (search and browsing), ``saving``
(reviewed writes) and ``streaming`` (the player). Requests themselves live in ``transport``.
"""

import logging
import os
import shutil
import threading
from pathlib import Path

from ibroadcast import oauth

from .album_guide import AlbumGuide
from .album_info import AlbumInformation
from .album_merge import AlbumMerge
from .album_split import AlbumSplit
from .artist_bios import ArtistBiographies
from .cleanup import Cleanup
from .cleanup_rules import CleanupRules
from .collections import Collections
from .connection import Connection
from .discover import DISCOVER_SOURCES, ArtistDiscover, discovery_source
from .downloads import AudioDownloads
from .duplicate_cleanup import DuplicateCleanup
from .i18n import valid_interface_language
from .library import number, text
from .library_cache import CACHE_FILE, LibraryCache
from .library_reads import LibraryReads
from .lyrics import Lyrics
from .metadata_export import MetadataExport
from .mp3_playback import Mp3Buffer
from .music_uploads import MusicUploads, upload_authorized
from .playlist_import import PlaylistImport
from .queue_sync import QueueSync
from .saving import Saving
from .service_status import ServiceStatus
from .sources import KEYS as SOURCE_KEYS
from .sources import Lookup
from .streaming import Streaming
from .tags import Tags
from .transport import (
    ApiError,
    ConnectionSecurityError,
    ConnectionUnavailable,
    DownloadBandwidthLimit,
    NotConnected,
    StudioClient,
    UncertainWrite,
)
from .trash_emptying import TrashEmptying
from .updates import UpdateChecker
from .worklist import Worklist
from .year_review import YearReview

__all__ = ["ApiError", "ConnectionSecurityError", "ConnectionUnavailable", "DownloadBandwidthLimit",
           "NotConnected", "Studio", "StudioClient", "UncertainWrite", "account_view", "mask_email"]

log = logging.getLogger("tagcast")

KEY_ENV = {"lastfm_api_key": "LASTFM_API_KEY", "discogs_token": "DISCOGS_TOKEN",
           "fanart_api_key": "FANART_API_KEY"}


def mask_email(value):
    name, at, domain = str(value or "").partition("@")
    if not at:
        return ""
    return f"{name[:1]}•••••@{domain}"  # the same length for every name


def account_view(data):
    """The account details worth showing. Leaves out tokens, payment details, IP addresses,
    sessions and messages."""
    def section(key):
        value = data.get(key)
        return value if isinstance(value, dict) else {}
    user, status, lastfm = section("user"), section("status"), section("lastfm")
    prefs = user.get("preferences") if isinstance(user.get("preferences"), dict) else {}
    profiles = user.get("profiles") if isinstance(user.get("profiles"), list) else []
    profile = profiles[0].get("settings", {}) if profiles and isinstance(profiles[0], dict) else {}
    sub = user.get("subscription") if isinstance(user.get("subscription"), dict) else {}
    plan = sub.get("plan") if isinstance(sub.get("plan"), dict) else {}

    def flag(value):
        return str(value) in ("1", "True", "true")

    return {
        "username": text(user.get("username")),
        "email": mask_email(user.get("email_address")),
        "verified": bool(user.get("verified")),
        "verified_on": text(user.get("verified_on"))[:10],
        "premium": user.get("premium") in (True, 1, "1"),
        "tester": bool(user.get("tester")),
        "subscription": {"name": text(plan.get("name") or sub.get("display_title")),
                         "frequency": text(plan.get("frequency")),
                         "started_on": text(sub.get("started_on"))[:10],
                         "renews_on": text(sub.get("due_on"))[:10],
                         "canceled": bool(sub.get("canceled")), "expired": bool(sub.get("expired"))}
        if sub else None,
        "plays": number(status.get("plays")),
        "tracks": number(status.get("available")),
        "achievements": len(status.get("achievement_status") or {}),
        "lastmodified": text(status.get("lastmodified")),
        "preferences": {
            "bitrate": text(prefs.get("bitratepref") or profile.get("bitratepref")),
            "one_queue": flag(prefs.get("onequeue")),
            "combine_sets": flag(prefs.get("combine_sets")),
            "artist_images": profile.get("artistimages") if "artistimages" in profile else None,
            "replay_gain": profile.get("replaygain") if "replaygain" in profile else None,
        },
        "linked": {"lastfm": text(lastfm.get("user")) if lastfm.get("linked") else "",
                   "dropbox": bool(section("dropbox").get("linked")),
                   "googledrive": bool(section("googledrive").get("linked"))},
    }


class Studio(Connection, LibraryCache, LibraryReads, Saving, Streaming):
    """Holds the connection state for the local server. Thread safe.

    ``lock`` guards the fields below and is never held during network or file work;
    ``save_lock`` serializes writes, ``download_lock`` full library downloads.
    """

    @staticmethod
    def default_home():
        if os.environ.get("TAGCAST_HOME"):
            return Path(os.environ["TAGCAST_HOME"])
        home, legacy = Path.home() / ".tagcast", Path.home() / ".library-studio"
        if not home.exists() and legacy.is_dir():  # settings from before the rename
            try:
                shutil.copytree(legacy, home, ignore=shutil.ignore_patterns("*.log*", "*.tmp"))
            except OSError as error:
                log.warning("Could not copy settings from %s: %s", legacy, error)
        return home

    def __init__(self, home=None):
        self.home = Path(home) if home else self.default_home()
        self.lock = threading.RLock()
        self.save_lock = threading.Lock()
        self.play_lock = threading.Lock()
        self.play_events = {}
        self.playback_session = ""
        self.mp3_buffer = Mp3Buffer()
        self.stream_results = {}  # Bounded, session-scoped observations; no audio or URLs.
        self.client = None
        self.library = None
        self.library_user = None
        self.premium = False
        self.collections = Collections(self)
        self.playlist_import = PlaylistImport(self)
        self.metadata_export = MetadataExport(self)
        self.audio_downloads = AudioDownloads(self)
        self.music_uploads = MusicUploads(self)
        self.lyrics = Lyrics(self)
        self.tags = Tags(self)
        self.album_merge = AlbumMerge(self)
        self.album_split = AlbumSplit(self)
        self.trash_emptying = TrashEmptying(self)
        self.queue_sync = QueueSync(self)
        self.combine_sets = False  # iBroadcast refuses update_album while this setting is on
        self.downloads = 0  # library downloads started so far; numbers each one
        self.library_started = 0  # the number of the download the copy in memory came from
        self.account = None
        self.account_id = ""
        self.saved_identity = None
        self.cache_lock = threading.Lock()
        self.download_lock = threading.Lock()  # one full library download at a time
        self.jobs = {}  # background read-backs after a save, by job ID
        self.readbacks = {}  # Active workers survive account/job-view invalidation until settled.
        self.device = None
        self._device_gen = 0
        self._device_request_id = None
        self._device_stop = threading.Event()
        self._pkce = {}
        self._pkce_gen = 0
        # First-run eligibility is read-only and excludes existing saved profiles.
        self.setup_eligible = not any((self.home / name).exists() for name in (
            "config.json", "tokens.json", CACHE_FILE, "updates.json"))
        self.config = self._read("config.json") or {}
        self.album_guide = AlbumGuide(self)
        self.updates = UpdateChecker(self._read, self._write)
        self.service_status = ServiceStatus()
        self.lookup = Lookup(self.source_keys, self.disabled_sources)
        self.artist_bios = ArtistBiographies(self)
        self.discover = ArtistDiscover(self)
        self.album_info = AlbumInformation(self)
        self.cleanup = Cleanup(self)
        self.cleanup_rules = CleanupRules(self)
        self.duplicate_cleanup = DuplicateCleanup(self)
        self.year_review = YearReview(self)
        self.worklist = Worklist(self)
        tokens = self._read("tokens.json")
        if tokens and tokens.get("client_id") == self.client_id and tokens.get("token_set"):
            try:
                self._connect(oauth.TokenSet.from_dict(tokens["token_set"]), save=False)
                identity = tokens.get("library_identity")
                if isinstance(identity, dict) and isinstance(identity.get("id"), str) and identity["id"] \
                        and isinstance(identity.get("name"), str) and type(identity.get("premium")) is bool \
                        and type(identity.get("combine_sets")) is bool:
                    self.saved_identity = identity
                    self.account_id, self.account = identity["id"], identity["name"]
                    self.premium, self.combine_sets = identity["premium"], identity["combine_sets"]
            except (KeyError, TypeError):
                pass

    # -- overview, settings and online sources ---------------------------------

    def overview(self):
        client = self._require_client()
        try:
            data = client._jsonrequest("status")
        except NotConnected:
            self._disconnect(expected_client=client)
            raise
        with self.lock:
            self._check_client(client)
        library, _ = self._library()
        result = {"account": account_view(data), "stats": library.stats()}
        with self.lock:
            self._check_client(client)
            return result

    def source_keys(self):
        return {key: os.environ.get(KEY_ENV[key]) or self.config.get(key, "") for key in KEY_ENV}

    def disabled_sources(self):
        disabled = self.config.get("disabled_sources", [])
        return disabled if isinstance(disabled, list) else []

    def settings(self):
        artist_discovery = discovery_source(self.config)
        return {"sources": self.lookup.describe(),
                "setup_eligible": self.setup_eligible and self.client is None and not self.config,
                "keys_from_env": [k for k, env in KEY_ENV.items() if os.environ.get(env)],
                "auto_lookup": self.config.get("auto_lookup", True),
                "auto_updates": self.config.get("auto_updates", True),
                "record_plays": self.config.get("record_plays") is True,
                "stream_quality": self.config.get("stream_quality", "128"),
                "queue_sync": self.config.get("queue_sync") is True,
                "music_uploads": self.config.get("music_uploads") is True,
                "music_uploads_authorized": upload_authorized(self.client),
                "album_guide": self.config.get("album_guide") is True,
                "discover_source": artist_discovery,
                "discover_lastfm": artist_discovery == "lastfm",
                "artist_biographies": self.config.get("artist_biographies") is True,
                "artist_biographies_revision": self.artist_bios.revision,
                "album_information": self.config.get("album_information") is True,
                "album_information_revision": self.album_info.revision,
                "guide_matching_details": self.config.get("guide_matching_details"),
                "interface_language": self.config.get("interface_language"),
                "premium": self.premium}

    def save_interface_language(self, body):
        """Store only the interface language locally; never send it to iBroadcast.

        No other preference, connection, queue sync or upload state changes here.
        """
        language = body.get("language") if isinstance(body, dict) else None
        if not valid_interface_language(language):
            raise ApiError("Choose a supported interface language.", code="settings.invalid_language")
        with self.lock:
            config = {**self.config, "interface_language": language}
            self._write("config.json", config)
            self.config = config
        return {"interface_language": language}

    def check_updates(self, manual=False):
        with self.lock:
            enabled = self.config.get("auto_updates", True)
        return self.updates.check(enabled=enabled, manual=manual)

    def save_settings(self, body):
        with self.lock:
            config = dict(self.config)
            if "disabled_sources" in body:
                disabled = body["disabled_sources"]
                names = {source["name"] for source in self.lookup.describe()}
                if not isinstance(disabled, list) or len(disabled) > len(names) \
                        or any(not isinstance(name, str) or name not in names for name in disabled) \
                        or len(set(disabled)) != len(disabled):
                    raise ApiError("Choose valid online sources to enable or disable.")
            if "album_information" in body and type(body["album_information"]) is not bool:
                raise ApiError("Choose whether album information is enabled.")
            if "artist_biographies" in body and type(body["artist_biographies"]) is not bool:
                raise ApiError("Choose whether artist biographies are enabled.")
            if "album_guide" in body and type(body["album_guide"]) is not bool:
                raise ApiError("Choose whether 1001 Albums is enabled.")
            if "discover_lastfm" in body and type(body["discover_lastfm"]) is not bool:
                raise ApiError("Choose whether artist discovery uses Last.fm.")
            if "discover_source" in body and body["discover_source"] not in DISCOVER_SOURCES:
                raise ApiError("Choose a discovery source in Settings.", code="discover.invalid_source")
            if "guide_matching_details" in body and type(body["guide_matching_details"]) is not bool:
                raise ApiError("Choose whether matching details are shown.")
            if "auto_lookup" in body and type(body["auto_lookup"]) is not bool:
                raise ApiError("Choose whether automatic lookup is enabled.")
            if "auto_updates" in body and not isinstance(body["auto_updates"], bool):
                raise ApiError("Choose whether automatic update checks are enabled.")
            if "record_plays" in body and not isinstance(body["record_plays"], bool):
                raise ApiError("Choose whether playback is recorded in iBroadcast.")
            if "music_uploads" in body and type(body["music_uploads"]) is not bool:
                raise ApiError("Choose whether music uploads are enabled.")
            if "stream_quality" in body:
                if body["stream_quality"] not in ("96", "128", "192", "256", "320", "orig"):
                    raise ApiError("Choose a supported streaming quality.")
                config["stream_quality"] = body["stream_quality"]
            if "queue_sync" in body:
                if type(body["queue_sync"]) is not bool:
                    raise ApiError("Choose whether queue synchronisation is enabled.")
                config["queue_sync"] = body["queue_sync"]
            if "music_uploads" in body:
                config["music_uploads"] = body["music_uploads"]
            for key in KEY_ENV:
                if key in body:
                    value = str(body[key] or "").strip()
                    if len(value) > 200 or any(c.isspace() for c in value):
                        raise ApiError(f"That {SOURCE_KEYS[key].label} key doesn't look right.")
                    if value:
                        config[key] = value
                    else:
                        config.pop(key, None)
            if "auto_lookup" in body:
                config["auto_lookup"] = bool(body["auto_lookup"])
            if "disabled_sources" in body:
                config["disabled_sources"] = list(body["disabled_sources"])
            if "auto_updates" in body:
                config["auto_updates"] = body["auto_updates"]
            if "record_plays" in body:
                config["record_plays"] = body["record_plays"]
            if "album_guide" in body:
                config["album_guide"] = body["album_guide"]
            if "discover_source" in body:
                config["discover_source"] = body["discover_source"]
                config["discover_lastfm"] = body["discover_source"] == "lastfm"
            elif "discover_lastfm" in body:
                config.pop("discover_source", None)
                config["discover_lastfm"] = body["discover_lastfm"]
            if "artist_biographies" in body:
                config["artist_biographies"] = body["artist_biographies"]
            if "album_information" in body:
                config["album_information"] = body["album_information"]
            if "guide_matching_details" in body:
                config["guide_matching_details"] = body["guide_matching_details"]
            self._write("config.json", config)
            if config.get("artist_biographies", False) != self.config.get("artist_biographies", False):
                self.artist_bios.revision += 1
            if config.get("album_information", False) != self.config.get("album_information", False):
                self.album_info.revision += 1
            if discovery_source(config) != discovery_source(self.config) or \
                    config.get("lastfm_api_key") != self.config.get("lastfm_api_key") or any(
                        (name in body.get("disabled_sources", self.disabled_sources()))
                        != (name in self.disabled_sources()) for name in ("lastfm", "musicbrainz")):
                self.discover.generation += 1
            self.config = config
        if not config.get("queue_sync"):
            self.queue_sync.disconnect()
        if not config.get("music_uploads"):
            self.music_uploads.close()
        return self.settings()
