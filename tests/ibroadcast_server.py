"""One shared fake iBroadcast for test classes that need real HTTP round trips.

``ServerTests`` points Tagcast at it only while such a class runs, so other tests never
depend on which modules were imported first. Waiting for sign-in approval is shortened;
the requests themselves are unchanged.
"""

import os
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

import mock_ibroadcast

from tagcast import auth, transport

_server = None


def address():
    """Start the server on first use; it stays available for the rest of the test run."""
    global _server
    if _server is None:
        _server = ThreadingHTTPServer(("127.0.0.1", 0), mock_ibroadcast.H)
        threading.Thread(target=_server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{_server.server_port}"


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.addClassCleanup(transport.use_server, transport.TEST_SERVER)
        transport.use_server(address())
        quick = patch.object(auth, "wait", lambda stop, seconds: stop.wait(min(seconds, .005)))
        environment = patch.dict(os.environ)
        for patcher in (quick, environment):
            patcher.start()
            cls.addClassCleanup(patcher.stop)
        os.environ.pop("IBROADCAST_CLIENT_ID", None)
