"""Account connection: sign-in, stored tokens and what the page may know about them."""

import json
import logging
import os
import secrets
import threading
import time

import requests
from ibroadcast import oauth

from . import auth
from .library import number, text
from .library_cache import CACHE_FILE
from .music_uploads import upload_authorized
from .queue_sync import QUEUE_SCOPES
from .transport import (
    ApiError,
    ConnectionSecurityError,
    ConnectionUnavailable,
    NotConnected,
    StudioClient,
)

log = logging.getLogger("tagcast")

SCOPES = ["user.library:read", "user.library:write", "user.account:read"]
# Public OAuth identifier; device-code sign-in never uses a client secret.
DEFAULT_CLIENT_ID = "5d8e2ee2bfee11f1b50eb49691aa2236"


class Connection:
    """The part of ``Studio`` that signs in, keeps tokens and retires replaced sessions.

    A request captures ``self.client`` and checks it again before publishing an answer:
    ``_check_client`` raises once the account was replaced or disconnected.
    """

    def _read(self, name):
        try:
            return json.loads((self.home / name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def _write(self, name, data):
        self._write_bytes(name, json.dumps(data, indent=2).encode())

    def _write_bytes(self, name, data):
        self.home.mkdir(parents=True, exist_ok=True)
        path = self.home / name
        tmp = path.with_name(path.name + ".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            if name != CACHE_FILE:  # a lost library cache only costs a download
                handle.flush()
                os.fsync(handle.fileno())  # else a power cut can leave an empty file after the rename
        os.replace(tmp, path)

    @property
    def client_id(self):
        return (os.environ.get("IBROADCAST_CLIENT_ID") or self.config.get("client_id")
                or DEFAULT_CLIENT_ID)

    @property
    def scopes(self):
        return SCOPES + (QUEUE_SCOPES if self.config.get("queue_sync") is True else []) \
            + (["user.upload"] if self.config.get("music_uploads") is True else [])

    def set_client_id(self, client_id):
        client_id = str(client_id or "").strip()
        if not client_id or len(client_id) > 200 or any(c.isspace() for c in client_id):
            raise ApiError("Enter the client ID of your iBroadcast app.")
        with self.lock:
            if client_id != self.client_id:
                self._disconnect()
            self.config["client_id"] = client_id
            self._write("config.json", self.config)

    def use_default_client(self):
        """Switch explicitly after disconnecting; never migrate an existing session."""
        with self.lock:
            if os.environ.get("IBROADCAST_CLIENT_ID"):
                raise ApiError("The client ID is set by IBROADCAST_CLIENT_ID. Remove that override and restart to use Tagcast sign-in.")
            if self.client:
                raise ApiError("Disconnect before switching to Tagcast sign-in.")
            if self.client_id != DEFAULT_CLIENT_ID:
                self._disconnect()
            self.config.pop("client_id", None)
            self._write("config.json", self.config)

    def _save_tokens(self, token_set, client):
        with self.lock:
            if client is self.client and token_set is client.token_set:
                saved = {"client_id": self.client_id, "token_set": token_set.to_dict()}
                if self.saved_identity:
                    saved["library_identity"] = self.saved_identity
                self._write("tokens.json", saved)

    def _remember_tokens(self, token_set, client):
        """The session works without the file; a full disk must not undo a sign-in or refresh."""
        try:
            self._save_tokens(token_set, client)
        except OSError:
            log.warning("Could not save the sign-in. Tagcast stays connected until it stops; "
                        "after a restart you may need to connect again.")

    def _retire_connection_services(self):
        """Detach the current owner's services under Studio.lock without waiting on I/O."""
        if self.client is not None:
            # Downloads have a separate lock. Close only the retiring owner's
            # work, without waiting for that lock while holding Studio.lock.
            threading.Thread(target=self.audio_downloads.close,
                             args=((self.client, self.playback_session),),
                             daemon=True, name="tagcast-retire-downloads").start()
        self.music_uploads.close()
        self.queue_sync.disconnect(background=True)
        self._release_replaced()

    def _connect(self, token_set, save=True):
        with self.lock:
            client = StudioClient(access_token=token_set.access_token,
                                  refresh_token=token_set.refresh_token,
                                  client_id=self.client_id,
                                  token_refreshed_callback=lambda tokens: self._remember_tokens(tokens, client))
            client.token_set = token_set
            self._retire_connection_services()
            self.client, self.library, self.library_user, self.account = client, None, None, None
            self.account_id, self.saved_identity = "", None
            self.combine_sets = self.premium = False
            self.jobs.clear()
            self.trash_emptying.reviews.clear()
            self.playback_session = secrets.token_hex(16)
            self.stream_results.clear()
            self.mp3_buffer.clear()
            if save:
                self._remember_tokens(token_set, client)

    def _disconnect(self, *, expected_client=None):
        with self.lock:
            if expected_client is not None and expected_client is not self.client:
                return
            self._retire_connection_services()
            self.client = self.library = self.library_user = self.account = self.device = None
            self.account_id, self.saved_identity = "", None
            self.combine_sets = self.premium = False
            self.jobs.clear()
            self.trash_emptying.reviews.clear()
            self.playback_session = ""
            self.stream_results.clear()
            self.mp3_buffer.clear()
            self._device_gen += 1
            self._device_request_id = None
            self._device_stop.set()
            self._pkce.clear()
            self._pkce_gen += 1
            try:
                (self.home / "tokens.json").unlink()
            except OSError:
                pass

    def status(self):
        with self.lock:
            client = self.client
            needs_name = client is not None and self.account is None
        if needs_name:
            account = self._account_name(client)
            with self.lock:
                if self.client is client:
                    self.account = account
        with self.lock:
            client = self.client
            return {
                "configured": bool(self.client_id),
                "client_id_from_env": bool(os.environ.get("IBROADCAST_CLIENT_ID")),
                "using_default_client": self.client_id == DEFAULT_CLIENT_ID,
                "connected": bool(client),
                "startup_cache": bool(client and self.account_id and (self.library or (self.home / CACHE_FILE).is_file())),
                "combine_sets": self.combine_sets,
                "premium": self.premium,
                "account": self.account or "",
                "device": dict(self.device) if self.device else None,
                "scopes": self.scopes,
                "music_uploads_authorized": upload_authorized(client),
                "playback_session": self.playback_session if client else "",
            }

    def _account_name(self, client):
        try:
            data = client._jsonrequest("status")
        except NotConnected:
            self._disconnect(expected_client=client)
            return None
        except (ConnectionUnavailable, ConnectionSecurityError):
            return None
        except ApiError:
            return ""
        user = data.get("user") if isinstance(data.get("user"), dict) else {}
        with self.lock:
            if client is not self.client:
                return None
            self._accept_account(client, user)
            return self.account or ""

    def _accept_account(self, client, user, *, remember=False):
        """Bind cached playback to the owner identified by this credential's status response."""
        user_id = text(user.get("id") or user.get("user_id"))
        if self.account_id and not user_id:
            raise ApiError("iBroadcast did not identify the library owner. Try reloading the library.")
        if self.account_id and user_id != self.account_id:
            self._disconnect(expected_client=client)
            raise NotConnected("The iBroadcast account changed. Connect again.")
        self.account_id = user_id
        name = user.get("username") or user.get("email")
        if name:
            self.account = str(name)
        self.premium = user.get("premium") in (True, 1, "1")
        prefs = user.get("preferences") if isinstance(user.get("preferences"), dict) else {}
        self.combine_sets = text(prefs.get("combine_sets")) in ("1", "true", "True")
        identity = {"id": user_id, "name": self.account or "", "premium": self.premium, "combine_sets": self.combine_sets}
        if remember and user_id and identity != self.saved_identity and isinstance(getattr(client, "token_set", None), oauth.TokenSet):
            self.saved_identity = identity
            try:
                self._save_tokens(client.token_set, client)
            except OSError:
                self.saved_identity = None
                log.warning("Could not remember the library owner for startup playback.")

    def start_device(self):
        if not self.client_id:
            raise ApiError("Enter your app's client ID first.")
        with self.lock:
            self._device_gen += 1
            self._device_stop.set()
            self._device_stop = stop = threading.Event()
            self._device_request_id = request_id = secrets.token_urlsafe(18)
            self.device = None
            gen, client_id = self._device_gen, self.client_id
        try:
            code = auth.device_code_request(client_id, self.scopes)
        except (oauth.OAuthError, requests.RequestException, ValueError) as error:
            raise ApiError(f"iBroadcast did not start the sign-in: {error}") from None
        if "device_code" not in code or "user_code" not in code:
            raise ApiError("iBroadcast returned an unexpected sign-in response.")
        with self.lock:
            if gen != self._device_gen:
                raise ApiError("This sign-in was canceled. Try again.")
            self.device = {
                "state": "pending",
                "request_id": request_id,
                "user_code": code["user_code"],
                "verification_uri": code.get("verification_uri", "https://oauth.ibroadcast.com/device"),
                "verification_uri_complete": code.get("verification_uri_complete", ""),
                "expires_at": time.time() + number(code.get("expires_in") or 600),
                "error": "",
            }
        threading.Thread(target=self._poll, args=(gen, client_id, code["device_code"],
                                                  number(code.get("interval")) or 5, stop,
                                                  number(code.get("expires_in") or 600)),
                         daemon=True).start()
        return dict(self.device)

    def _poll(self, gen, client_id, device_code, interval, stop, expires_in=None):
        try:
            token_set = auth.poll_for_token(client_id, device_code, interval, stop=stop, expires_in=expires_in)
        except Exception as error:  # report any failure to the browser
            with self.lock:
                if gen == self._device_gen and self.device:
                    self.device.update(state="error", error=str(error) or "Sign-in failed.")
            return
        with self.lock:
            if gen != self._device_gen or stop.is_set() or token_set is None:
                return
            self._connect(token_set)
            self.device = {"state": "done"}

    def cancel_device(self, request_id=None):
        # Window-close notifications may arrive after a new sign-in has started.
        # Keep the legacy unbound Cancel action, but bind all new UI cancellations.
        if request_id is not None and (not isinstance(request_id, str) or len(request_id) > 96):
            raise ApiError("Invalid sign-in request.")
        with self.lock:
            if request_id is not None and request_id != self._device_request_id:
                return False
            self._device_gen += 1
            self._device_request_id = None
            self._device_stop.set()
            self.device = None
            return True

    def browser_url(self, redirect_uri):
        if not self.client_id:
            raise ApiError("Enter your app's client ID first.")
        state = secrets.token_urlsafe(24)
        verifier = oauth.generate_code_verifier()
        with self.lock:
            self._pkce_gen += 1
            self._pkce = {state: (verifier, redirect_uri, time.time(), self._pkce_gen)}
        return oauth.build_authorize_url(self.client_id, state,
                                         oauth.generate_code_challenge(verifier),
                                         self.scopes, redirect_uri)

    def finish_browser(self, code, state):
        with self.lock:
            entry = self._pkce.pop(state, None)
            client_id = self.client_id
        if not entry or time.time() - entry[2] > 900:
            raise ApiError("This sign-in link expired or was not started here. Try again.")
        try:
            token_set = auth.exchange_auth_code(client_id, code, entry[1], entry[0])
        except (oauth.OAuthError, requests.RequestException, KeyError, ValueError) as error:
            raise ApiError(f"iBroadcast did not complete the sign-in: {error}") from None
        with self.lock:
            if entry[3] != self._pkce_gen:
                raise ApiError("This sign-in was canceled. Try again.")
            self._connect(token_set)

    def logout(self):
        with self.lock:
            client = self.client
            client_id = self.client_id
            self._disconnect()
        self._forget_cache()
        if client and client._refresh_token:
            try:
                auth.revoke_token(client_id, client._refresh_token)
            except Exception:  # still forget the tokens locally
                pass

    def _require_client(self):
        with self.lock:
            if not self.client:
                raise NotConnected("Connect your iBroadcast account first.", code="account.not_connected")
            return self.client

    def _check_client(self, client):
        if client is not self.client:
            raise NotConnected("You disconnected from iBroadcast.")
