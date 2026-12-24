"""Requests to iBroadcast: service addresses, error types and ``StudioClient``.

Built on the ``ibroadcast`` package (https://github.com/ctrueden/ibroadcast-python).
Everything here talks to the network or describes a failed request; account state, the
library copy and saves live in ``connection``, ``library_cache`` and ``saving``.
"""

import json
import logging
import os
import threading
import time
from concurrent.futures import Future

import ibroadcast
import requests
from ibroadcast import oauth

from . import __version__, auth
from .errors import CodedError
from .library import Library, number

log = logging.getLogger("tagcast")

CLIENT_NAME = "tagcast"
TIMEOUT = 120
RETRY_DELAYS = (2, 6)  # seconds before the 2nd and 3rd attempt after a temporary failure
RETRY_READS = {"library", "status", "get_artwork", "gettrackuserdata"}

OAUTH_BASE = oauth.OAUTH_BASE
TEST_SERVER = ""


def use_server(base=""):
    """Point every iBroadcast address at a test server; without an address, at iBroadcast."""
    global API_URL, LIBRARY_URL, ARTWORK_UPLOAD_URL, AUDIO_DOWNLOAD_URL, STREAM_URL, TEST_SERVER
    base = TEST_SERVER = str(base or "").rstrip("/")
    API_URL = f"{base}/api" if base else "https://api.ibroadcast.com"
    LIBRARY_URL = f"{base}/library" if base else "https://library.ibroadcast.com"
    ARTWORK_UPLOAD_URL = f"{base}/artwork-upload" if base else "https://artwork-upload.ibroadcast.com"
    AUDIO_DOWNLOAD_URL = f"{base}/download" if base else "https://download.ibroadcast.com/"
    STREAM_URL = f"{base}/stream" if base else "https://streaming.ibroadcast.com"
    oauth.OAUTH_BASE = f"{base}/oauth" if base else OAUTH_BASE
    oauth.AUTHORIZE_URL = f"{oauth.OAUTH_BASE}/authorize"
    oauth.TOKEN_URL = f"{oauth.OAUTH_BASE}/token"
    oauth.DEVICE_CODE_URL = f"{oauth.OAUTH_BASE}/device/code"
    oauth.REVOKE_URL = f"{oauth.OAUTH_BASE}/revoke"


# For example TAGCAST_IBROADCAST_BASE=http://127.0.0.1:9000
use_server(os.environ.get("TAGCAST_IBROADCAST_BASE"))


class ApiError(CodedError):
    pass


class NotConnected(ApiError):
    pass


class ConnectionUnavailable(ApiError):
    """Temporary service/transport failure; keep the existing credentials."""


class ConnectionSecurityError(ApiError):
    """TLS validation failed; never work around certificate checks."""


class DownloadBandwidthLimit(ApiError):
    """The download service explicitly reported its bandwidth limit."""


class UncertainWrite(ApiError):
    """A request may have been applied; never resend it without a fresh review."""


class StudioClient(ibroadcast.iBroadcast):
    """iBroadcast client that keeps server messages and refreshes tokens up front."""

    def __init__(self, **kwargs):
        super().__init__(client=CLIENT_NAME, version=__version__,
                         device_name="Tagcast", log=log, **kwargs)
        self._refresh_lock = threading.Lock()
        self._refreshing = None
        self._token_generation = 0
        self._refresh_activity_lock = threading.Lock()
        self._refresh_active = 0
        self._refresh_closing = False
        self.refresh_idle = threading.Event()
        self.refresh_idle.set()

    def _post(self, url, args, retry=True, access_token=None):
        """Retry only known reads. Even setting the same value can overwrite a later edit.

        An explicit authentication rejection is handled separately by _jsonrequest.
        Unknown modes and status requests carrying play history are send-once writes.
        """
        read = args.get("mode") in RETRY_READS and "history" not in args
        retry = retry and read
        for attempt, delay in enumerate((0, *RETRY_DELAYS) if retry else (0,)):
            time.sleep(delay)
            last = attempt == (len(RETRY_DELAYS) if retry else 0)
            headers = self._auth_headers()
            if access_token is not None:
                headers["Authorization"] = f"Bearer {access_token}"
            try:
                response = requests.post(url, data=json.dumps(args), headers=headers,
                                         timeout=TIMEOUT if url == LIBRARY_URL else 45)
            except requests.RequestException as error:
                log.warning("%s: %s (attempt %d)", args.get("mode", "library"),
                            error.__class__.__name__, attempt + 1)
                if last:
                    failure = ApiError if read else UncertainWrite
                    raise failure(f"Could not confirm iBroadcast's response ({error.__class__.__name__}).") from None
                continue
            try:
                data = response.json()
            except ValueError:
                data = {}
            if not isinstance(data, dict):
                data = {}
            if (response.status_code == 429 or response.status_code >= 500) and not last:
                log.warning("%s: HTTP %d (attempt %d)", args.get("mode", "library"),
                            response.status_code, attempt + 1)
                continue
            if response.status_code == 401:
                data.setdefault("authenticated", False)
            elif not response.ok:
                if not read and (response.status_code == 429 or response.status_code >= 500):
                    raise UncertainWrite(f"iBroadcast returned HTTP {response.status_code}; the write may have been applied.")
                raise ApiError(data.get("message") or f"iBroadcast returned HTTP {response.status_code}.")
            if not data:
                failure = ApiError if read else UncertainWrite
                raise failure("iBroadcast returned no usable confirmation.")
            return data
        raise ApiError("iBroadcast did not answer.")

    def _jsonrequest(self, mode, url=None, _retry=True, **kwargs):
        access_token, generation = self._request_token()
        url = url or f"{API_URL}/{mode}"
        args = self._request_body(mode, **kwargs)
        data = self._post(url, args, retry=_retry, access_token=access_token)
        if data.get("authenticated") is False:
            if not (self._refresh_token and self._client_id):
                raise NotConnected("Your iBroadcast session expired. Connect again.", code="session.expired")
            self._refresh_or_fail(generation)
            access_token, _ = self._token_snapshot()
            data = self._post(url, args, retry=_retry, access_token=access_token)
            if data.get("authenticated") is False:
                raise NotConnected("iBroadcast did not accept the session. Connect again.")
        if data.get("result") is False:
            raise ApiError(data.get("message") or f"iBroadcast rejected {mode}.")
        return data

    def _token_snapshot(self):
        with self._refresh_lock:
            return self._access_token, self._token_generation

    def _request_token(self):
        with self._refresh_lock:
            generation = self._token_generation
            token_set = getattr(self, "token_set", None)
            expired = token_set and token_set.is_expired and self._refresh_token and self._client_id
        if expired:
            self._refresh_or_fail(generation, expired_only=True)
        return self._token_snapshot()

    def _refresh_or_fail(self, generation=None, *, expired_only=False):
        try:
            self._refresh(generation, expired_only=expired_only)
        except auth.RefreshRejected:
            raise NotConnected("Your iBroadcast session expired. Connect again.", code="session.expired") from None
        except requests.exceptions.SSLError:
            raise ConnectionSecurityError("Could not verify iBroadcast's secure connection. Your sign-in is retained.") from None
        except (oauth.OAuthError, requests.RequestException, KeyError, ValueError, TypeError):
            raise ConnectionUnavailable("iBroadcast sign-in renewal is temporarily unavailable. Try again later; your sign-in is retained.") from None

    def quiesce_refresh(self, closing=True):
        """Freeze new renewal only after HTTP actions/read-backs have drained."""
        with self._refresh_activity_lock:
            self._refresh_closing = closing
            return self._refresh_active == 0

    def _refresh(self, generation=None, *, expired_only=False):
        with self._refresh_activity_lock:
            if self._refresh_closing:
                raise ConnectionUnavailable("Tagcast is closing; sign-in renewal was not started.")
            self._refresh_active += 1
            self.refresh_idle.clear()
        try:
            return self._refresh_shared(generation, expired_only=expired_only)
        finally:
            with self._refresh_activity_lock:
                self._refresh_active -= 1
                if not self._refresh_active:
                    self.refresh_idle.set()

    def _refresh_shared(self, generation=None, *, expired_only=False):
        """Share an in-flight refresh; late failures must not rotate a newer token."""
        with self._refresh_lock:
            if generation is not None and generation != self._token_generation:
                return
            token_set = getattr(self, "token_set", None)
            if expired_only and token_set and not token_set.is_expired:
                return
            pending = self._refreshing
            leader = pending is None
            if leader:
                pending = self._refreshing = Future()
                refresh_token = self._refresh_token
        if not leader:
            pending.result()
            return
        try:
            token_set = auth.refresh_access_token(self._client_id, refresh_token)
        except BaseException as error:
            # Wake waiting requests even if this worker is interrupted.
            with self._refresh_lock:
                self._refreshing = None
                pending.set_exception(error)
            raise
        with self._refresh_lock:
            self._access_token = token_set.access_token
            self._refresh_token = token_set.refresh_token
            self.token_set = token_set
            self._token_generation += 1
            self._refreshing = None
            pending.set_result(token_set)
        # A queue request can hold Studio.lock while waiting for this refresh.
        # Never hold the gate or keep waiters blocked while persisting tokens.
        if self._token_refreshed_callback:
            self._token_refreshed_callback(token_set)

    def fetch_library(self):
        return Library(self._jsonrequest("library", url=LIBRARY_URL))

    def _with_fresh_token(self, send):
        """Run send() and retry once with a refreshed token if iBroadcast refuses it."""
        access_token, generation = self._request_token()
        response = send(access_token)
        if response.status_code in (401, 403) and self._refresh_token and self._client_id:
            response.close()
            self._refresh_or_fail(generation)
            access_token, _ = self._token_snapshot()
            response = send(access_token)
        return response

    def upload_artwork(self, data, filename, mime, user_id):
        """Store an image in iBroadcast's artwork library and return its artwork ID.

        Mirrors the web editor's upload (artwork-upload.ibroadcast.com, field
        uploaded_file) without an album or artist, so applying it stays a separate,
        checked step (set_artwork / set_artist_artwork).
        """
        def send(access_token):
            return requests.post(
                ARTWORK_UPLOAD_URL, timeout=TIMEOUT,
                headers={"Authorization": f"Bearer {access_token}",
                         "User-Agent": self._user_agent},
                data={"client": self._client, "version": self._version,
                      "device_name": self._device_name, "user_id": user_id},
                files={"uploaded_file": (filename, data, mime)})
        try:
            response = self._with_fresh_token(send)
        except requests.RequestException as error:
            failure = ApiError(f"Could not reach iBroadcast ({error.__class__.__name__}).")
            failure.write_effects = {"artwork_uncertain": True}
            raise failure from None
        try:
            result = response.json()
        except ValueError:
            result = {}
        if not isinstance(result, dict):
            result = {}
        if not response.ok or result.get("result") is False or not number(result.get("artwork_id")):
            failure = ApiError(result.get("message")
                               or f"iBroadcast did not accept the image (HTTP {response.status_code}).")
            if response.status_code >= 500 or response.ok and result.get("result") is not False:
                failure.write_effects = {"artwork_uncertain": True}
            raise failure
        return number(result["artwork_id"])

    def open_download(self, track_id, user_id):
        """Read one original file from the official download service (streamed ZIP)."""
        def send(access_token):
            response = requests.post(AUDIO_DOWNLOAD_URL,
                data={"_user_id": str(user_id), "_token": access_token,
                      "mode": "downloadlibrary", "container_type": "track",
                      "ids": str(track_id), "end_marker": "1"},
                headers={"User-Agent": self._user_agent},
                stream=True, allow_redirects=False, timeout=(10, 30))
            content_type = response.headers.get("Content-Type", "").lower()
            if response.status_code == 200 and ("json" in content_type or content_type.startswith("text/")):
                try:
                    answer = json.loads(response.raw.read(4096, decode_content=True))
                except (ValueError, UnicodeError):
                    answer = {}
                if isinstance(answer, dict) and answer.get("bandwidth_limit") is True:
                    response.close()
                    raise DownloadBandwidthLimit("iBroadcast's download bandwidth limit has been reached. Try again later.")
                # This service can reject a token in JSON with HTTP 200. Normalize
                # only that explicit rejection for the existing shared refresh gate.
                if isinstance(answer, dict) and answer.get("authenticated") is False:
                    response.status_code = 401
            return response
        try:
            return self._with_fresh_token(send)
        except requests.exceptions.SSLError:
            raise ConnectionSecurityError("Could not verify iBroadcast's secure audio connection.") from None
        except requests.RequestException as error:
            raise ConnectionUnavailable(f"Could not reach iBroadcast ({error.__class__.__name__}).") from None

    def open_stream(self, path, file_id, user_id, expires, range_header=None, *, timeout=TIMEOUT):
        """Open the audio of one track. The caller closes the returned response."""
        def send(access_token):
            params = {"Signature": access_token, "file_id": file_id, "user_id": user_id,
                      "platform": self._client, "version": self._version}
            if expires:
                params["Expires"] = expires
            headers = {"User-Agent": self._user_agent}
            if range_header:
                headers["Range"] = range_header
            return requests.get(STREAM_URL + path, params=params, headers=headers,
                                stream=True, timeout=timeout)
        try:
            return self._with_fresh_token(send)
        except requests.exceptions.SSLError:
            raise ConnectionSecurityError("Could not verify iBroadcast's secure audio connection.") from None
        except requests.RequestException as error:
            raise ConnectionUnavailable(f"Could not reach iBroadcast ({error.__class__.__name__}).") from None
