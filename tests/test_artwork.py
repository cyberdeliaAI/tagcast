import base64
import unittest
from unittest import mock

from tagcast import artwork
from tagcast.artwork import ArtworkError

PNG = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489")


class ArtworkTests(unittest.TestCase):
    def test_image_types_are_recognized_by_content(self):
        self.assertEqual(artwork.sniff(PNG), "image/png")
        self.assertEqual(artwork.sniff(b"\xff\xd8\xff\xe0rest"), "image/jpeg")
        self.assertIsNone(artwork.sniff(b"<svg></svg>"))

    def test_uploads_are_decoded_named_and_size_checked(self):
        data, name, mime = artwork.from_data_url(
            "data:image/png;base64," + base64.b64encode(PNG).decode(), "My Cover?.jpeg")
        self.assertEqual((data, name, mime), (PNG, "My Cover.png", "image/png"))
        with self.assertRaises(ArtworkError):
            artwork.from_data_url("data:image/png;base64,!!!")
        with mock.patch.object(artwork, "MAX_IMAGE", 10), self.assertRaises(ArtworkError):
            artwork.checked(PNG)

    def test_local_and_non_http_addresses_are_refused(self):
        for url in ("file:///etc/passwd", "http://127.0.0.1/x.png", "http://192.168.1.1/a.jpg",
                    "ftp://example.com/a.png"):
            with self.assertRaises(ArtworkError, msg=url):
                artwork.from_url(url)

    def test_the_checked_host_is_the_host_that_is_contacted(self):
        def resolve(host, _port):
            return [(None, None, None, None, ("127.0.0.1" if host == "127.0.0.1" else "93.184.216.34", 0))]
        redirect = mock.MagicMock(is_redirect=True, headers={"Location": "http://127.0.0.1:9\\@example.com/x.png"})
        with mock.patch.object(artwork.socket, "getaddrinfo", resolve), \
                mock.patch.object(artwork.requests.Session, "get", return_value=redirect) as get:
            with self.assertRaisesRegex(ArtworkError, "local network"):
                artwork.from_url("http://127.0.0.1:9\\@example.com/x.png")
            get.assert_not_called()
            with self.assertRaisesRegex(ArtworkError, "local network"):
                artwork.from_url("https://example.com/start.png")
            self.assertEqual(get.call_count, 1)

    def test_malformed_addresses_and_broken_downloads_are_reported_as_artwork_errors(self):
        for url in ("http://[::1", "http://", "https://" + "a" * 70 + ".com/x.png", "http://exa mple/x.png", None):
            with self.subTest(url=url), self.assertRaises(ArtworkError), \
                    mock.patch.object(artwork.requests.Session, "get", side_effect=AssertionError("contacted")):
                artwork.from_url(url)

        def broken(_size):
            yield PNG
            raise artwork.requests.exceptions.ChunkedEncodingError("connection lost")
        response = mock.MagicMock(is_redirect=False, ok=True, iter_content=broken)
        with mock.patch.object(artwork.requests.Session, "get", return_value=response), \
                self.assertRaisesRegex(ArtworkError, "Could not download the image"):
            artwork.from_url("https://example.com/x.png", allow_private=True)


if __name__ == "__main__":
    unittest.main()
