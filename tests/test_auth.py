"""OAuth HTTP controls without contacting a real account."""

import threading
import unittest
from unittest.mock import Mock, patch

import requests

from tagcast import auth


def response(data, ok=True):
    return Mock(ok=ok, status_code=200 if ok else 400, json=lambda: data)


TOKENS = {"access_token": "test-access", "refresh_token": "test-refresh", "expires_in": 3600}


class AuthTests(unittest.TestCase):
    def test_all_oauth_requests_have_a_timeout(self):
        with patch.object(auth.requests, "get", return_value=response({"device_code": "test"})) as get, \
                patch.object(auth.requests, "post", return_value=response(TOKENS)) as post, \
                patch.object(auth.time, "sleep"):
            auth.device_code_request("test", ["user.library:read"])
            auth.poll_for_token("test", "device", 1)
            auth.exchange_auth_code("test", "code", "http://localhost/callback", "verifier")
            auth.refresh_access_token("test", "refresh")
            auth.revoke_token("test", "refresh")
        self.assertEqual(len(get.call_args_list) + len(post.call_args_list), 5)
        for call in [*get.call_args_list, *post.call_args_list]:
            self.assertEqual(call.kwargs["timeout"], 45)
        self.assertEqual(post.call_args_list[1].kwargs["data"]["code_verifier"], "verifier")

    def test_polling_keeps_pending_and_slow_down_semantics(self):
        replies = [response({"error": "authorization_pending"}, False),
                   response({"error": "slow_down"}, False), response(TOKENS)]
        with patch.object(auth.requests, "post", side_effect=replies), \
                patch.object(auth.time, "sleep") as sleep:
            tokens = auth.poll_for_token("test", "device", 2)
        self.assertEqual(tokens.refresh_token, "test-refresh")
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [2, 2, 7])

    def test_polling_stops_on_denial_expiry_or_timeout(self):
        for error in ("access_denied", "expired_token"):
            with self.subTest(error=error), patch.object(auth.time, "sleep"), \
                    patch.object(auth.requests, "post", return_value=response({"error": error}, False)):
                with self.assertRaises(auth.oauth.OAuthError):
                    auth.poll_for_token("test", "device", 1)
        with patch.object(auth.time, "sleep"), \
                patch.object(auth.requests, "post", side_effect=requests.Timeout):
            with self.assertRaises(requests.Timeout):
                auth.poll_for_token("test", "device", 1)

    def test_a_short_network_failure_does_not_end_a_valid_sign_in(self):
        unavailable = Mock(ok=False, status_code=503, json=lambda: {"error": "server_error"})
        page = Mock(ok=False, status_code=502, json=Mock(side_effect=ValueError("not JSON")))
        replies = [requests.ConnectionError(), unavailable, page, requests.Timeout(), response(TOKENS)]
        with patch.object(auth.requests, "post", side_effect=replies) as post, \
                patch.object(auth.time, "sleep") as sleep:
            tokens = auth.poll_for_token("test", "device", 5, expires_in=600)
        self.assertEqual(tokens.access_token, "test-access")
        self.assertEqual(post.call_count, 5)
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [5, 10, 15, 20, 25])

    def test_network_failures_end_the_sign_in_when_the_code_has_expired(self):
        clock = iter(range(0, 10000, 200))
        with patch.object(auth.requests, "post", side_effect=requests.Timeout) as post, \
                patch.object(auth.time, "sleep"), patch.object(auth.time, "monotonic", lambda: next(clock)):
            with self.assertRaises(requests.Timeout):
                auth.poll_for_token("test", "device", 5, expires_in=600)
        self.assertEqual(post.call_count, 3)
        with patch.object(auth.requests, "post", side_effect=requests.exceptions.SSLError) as post, \
                patch.object(auth.time, "sleep"), self.assertRaises(requests.exceptions.SSLError):
            auth.poll_for_token("test", "device", 5, expires_in=600)
        self.assertEqual(post.call_count, 1)

    def test_cancelled_poll_never_requests_or_returns_credentials(self):
        stop = threading.Event()
        stop.set()
        with patch.object(auth.requests, "post") as post:
            self.assertIsNone(auth.poll_for_token("test", "device", 0, stop=stop))
            post.assert_not_called()
        stop.clear()

        def response_after_cancel(*args, **kwargs):
            stop.set()
            return response(TOKENS)

        with patch.object(auth.requests, "post", side_effect=response_after_cancel) as post:
            self.assertIsNone(auth.poll_for_token("test", "device", 0, stop=stop))
            self.assertEqual(post.call_count, 1)

    def test_refresh_preserves_the_refresh_token_when_not_rotated(self):
        with patch.object(auth.requests, "post", return_value=response(
                {"access_token": "new", "expires_in": 3600})):
            tokens = auth.refresh_access_token("test", "existing-refresh")
        self.assertEqual(tokens.refresh_token, "existing-refresh")

    def test_failed_requests_do_not_return_tokens(self):
        with patch.object(auth.requests, "post", return_value=response({}, False)):
            for call in (lambda: auth.refresh_access_token("test", "refresh"),
                         lambda: auth.exchange_auth_code("test", "code", "uri", "verifier"),
                         lambda: auth.revoke_token("test", "refresh")):
                with self.assertRaises(auth.oauth.OAuthError):
                    call()

    def test_only_explicit_client_errors_invalidate_refresh_credentials(self):
        for status, payload, rejected in [(400, {'error': 'invalid_grant'}, True),
                (401, {'error': 'invalid_client'}, True), (403, {'error': 'unauthorized_client'}, True),
                (503, {'error': 'invalid_grant'}, False), (429, {}, False),
                (400, {}, False), (401, 'Bad gateway', False)]:
            with self.subTest(status=status, payload=payload):
                reply = response(payload, False)
                reply.status_code = status
                with patch.object(auth, '_token_request', return_value=reply):
                    with self.assertRaises(auth.oauth.OAuthError) as caught:
                        auth.refresh_access_token('test', 'refresh')
                self.assertEqual(isinstance(caught.exception, auth.RefreshRejected), rejected)
