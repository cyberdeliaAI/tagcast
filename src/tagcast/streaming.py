"""Playback for the local player: streams, the MP3 buffer and optional play reports."""

import math
import re
import time
from datetime import datetime, timezone

from .library import LibraryError, number
from .mp3_playback import REQUEST_ID
from .transport import ApiError, ConnectionSecurityError, ConnectionUnavailable, NotConnected


class Streaming:
    """The part of ``Studio`` behind the player. Stream addresses and tokens stay here."""

    def record_play(self, body):
        """Send one opted-in play, using cached membership and no ambiguous retries.

        The documented history API adds counts, unlike metadata setters. Keep each
        event's outcome for this connection so repeated local requests cannot add it
        again. A new connection gets a different playback session; old pages cannot
        send their events to another account. No whole-library read-back per play.
        """
        track_id, event_id = body.get("track_id"), body.get("event_id")
        session, stamp, listened = body.get("session"), body.get("played_at"), body.get("listened")
        if not isinstance(track_id, str) or not track_id.isdigit() or int(track_id) <= 0 \
                or not isinstance(event_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{16,100}", event_id) \
                or not isinstance(session, str) or not isinstance(stamp, str) \
                or type(listened) not in (int, float) or not math.isfinite(listened) \
                or not 10 < listened <= 86400:
            raise ApiError("Choose a track, playback event and more than ten seconds of listening.")
        try:
            played_at = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
            if played_at.utcoffset() is None:
                raise ValueError
            played_at = played_at.astimezone(timezone.utc)
        except (ValueError, OverflowError):
            raise ApiError("Choose a valid playback timestamp with a timezone.") from None
        now = time.time()
        if not now - 86400 <= played_at.timestamp() <= now + 60:
            raise ApiError("This playback event is too old or is in the future.")
        with self.play_lock:
            with self.lock:
                if self.config.get("record_plays") is not True:
                    return {"status": "disabled"}
                client = self._require_client()
                if session != self.playback_session:
                    raise NotConnected("The playback connection changed. Reload Tagcast.")
                bridge = self.queue_sync
                if body.get("browser") == bridge.owner and bridge.owner \
                        and bridge.binding == session and (bridge.target != bridge.own_session
                        or bridge.state.get("role") != "player"):
                    return {"status": "controller"}
                fingerprint = (track_id, played_at.isoformat())
                key = (session, event_id)
                if previous := self.play_events.get(key):
                    if previous["fingerprint"] != fingerprint:
                        raise ApiError("This playback event was already used for another play.")
                    return {"status": previous["status"]}
                # Keep all eligible event IDs; never evict a recent ID and risk counting it twice.
                self.play_events = {k: v for k, v in self.play_events.items() if v["created"] >= now - 86400}
                if len(self.play_events) >= 10000:
                    raise ApiError("Too many playback events. Recording is temporarily unavailable.")
                library, _ = self._library()
                library.active_track_album(int(track_id))
                event = {"fingerprint": fingerprint, "created": now, "status": "unconfirmed"}
                self.play_events[key] = event  # remember the attempt before sending anything
            history = [{"day": played_at.strftime("%Y-%m-%d"), "plays": {track_id: 1},
                        "detail": {track_id: [{"event": "play", "ts": played_at.strftime("%Y-%m-%d %H:%M:%S")}]}}]
            try:
                result = client._jsonrequest("status", history=history)
                if result.get("result") is not True:
                    raise ApiError("iBroadcast did not acknowledge the play.")
            except ApiError:
                raise ApiError("The play could not be confirmed and will not be retried automatically.") from None
            event["status"] = "sent"
            return {"status": "sent"}

    def record_stream_result(self, request_id, session, state):
        """Observe an existing request, never contact the service to classify it."""
        if not isinstance(request_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{16,100}", request_id):
            return
        priority = {"available": 0, "network": 1, "unavailable": 2, "auth": 2, "security": 2}
        with self.lock:
            if not self.client or not session or session != self.playback_session:
                return
            now = time.monotonic()
            self.stream_results = {key: value for key, value in self.stream_results.items() if value[2] > now}
            previous = self.stream_results.get(request_id)
            # A later browser Range request cannot hide a terminal rejection.
            if previous and previous[0] == session and priority[previous[1]] > priority[state]:
                state = previous[1]
            self.stream_results.pop(request_id, None)
            self.stream_results[request_id] = (session, state, now + 120)
            while len(self.stream_results) > 64:
                self.stream_results.pop(next(iter(self.stream_results)))

    def stream_status(self, request_id, session):
        if not isinstance(request_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{16,100}", request_id):
            raise ApiError("Invalid playback request.")
        with self.lock:
            self._require_client()
            if not session or session != self.playback_session:
                raise NotConnected("The playback session changed. Connect again.")
            result = self.stream_results.get(request_id)
            return {"state": result[1] if result and result[0] == session and result[2] > time.monotonic() else "unknown"}

    def _mp3_session(self, session):
        self._require_client()
        if not session or session != self.playback_session:
            raise NotConnected("The playback session changed. Connect again.")

    def begin_mp3_buffer(self, key, order):
        with self.lock:
            if not self.client or key[0] != self.playback_session:
                return False
            return self.mp3_buffer.begin(key, order)

    def read_mp3_buffer(self, key):
        with self.lock:
            self._mp3_session(key[0])
            return self.mp3_buffer.read(key)

    def mp3_buffer_status(self, request, session):
        if not isinstance(request, str) or not REQUEST_ID.fullmatch(request):
            raise ApiError("Invalid playback request.")
        with self.lock:
            self._mp3_session(session)
            return {"state": self.mp3_buffer.status(session, request)}

    def release_mp3_buffer(self, body):
        request, session = body.get("request"), body.get("session")
        if not isinstance(request, str) or not REQUEST_ID.fullmatch(request):
            raise ApiError("Invalid playback request.")
        with self.lock:
            if self.client and session and session == self.playback_session:
                self.mp3_buffer.release(session, request)
        return {"released": True}

    def stream(self, track_id, range_header=None, quality=None, *, request_id=None, playback_session=None):
        """Open a track's audio from iBroadcast. Returns (response, mime); close the response."""
        with self.lock:
            client = self._require_client()
            session = self.playback_session
            if playback_session is not None and playback_session != session:
                raise NotConnected("The playback session changed. Connect again.")
        try:
            library, user_id = self._library()
            with self.lock:
                if client is not self.client or session != self.playback_session:
                    raise NotConnected("The playback session changed. Connect again.")
            quality = quality or self.config.get("stream_quality", "128")
            if quality not in ("96", "128", "192", "256", "320", "orig"):
                raise ApiError("Choose a supported streaming quality.")
            if quality != "128" and not self.premium:
                raise ApiError("This streaming quality requires iBroadcast Premium.")
            path, mime = library.stream_info(number(track_id), quality)
            if quality != "orig":
                mime = "audio/mpeg"
            response = client.open_stream(path, number(track_id), user_id, library.expires, range_header)
        except (ApiError, LibraryError) as error:
            state = ("auth" if isinstance(error, NotConnected) else "security" if isinstance(error, ConnectionSecurityError)
                     else "network" if isinstance(error, ConnectionUnavailable) else "unavailable")
            self.record_stream_result(request_id, session, state)
            raise
        status = response.status_code
        state = ("auth" if status in (401, 403) else "network" if status in (408, 500, 502, 503, 504)
                 else "available" if response.ok else "unavailable")
        self.record_stream_result(request_id, session, state)
        if response.status_code in (401, 403):
            response.close()
            raise NotConnected("iBroadcast did not accept the session for playback. Connect again.")
        if not response.ok and response.status_code != 416:
            response.close()
            raise ApiError(f"iBroadcast could not play this track (HTTP {response.status_code}).")
        return response, mime
