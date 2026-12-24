# Project instructions for Tagcast

Tagcast is a local metadata editor and player for iBroadcast: a Python server on this
computer, a plain JavaScript page and an optional Electron shell around both. It never
modifies local music files.

This file holds what applies to **every** change. Behavior to preserve per feature is in
[docs/rules](docs/rules); read the document of each feature you touch before changing it, and
update it in the same change.

| Working on | Read first |
| --- | --- |
| Sign-in, tokens, server security, settings, sources | [connection-and-server.md](docs/rules/connection-and-server.md) |
| Layout, navigation, Help, appearance, languages | [interface.md](docs/rules/interface.md) |
| Lists, search, groups, favourites, discovery, background texts | [browsing.md](docs/rules/browsing.md) |
| The editor, credits, years, artwork, saving, disc sets | [editing-and-saving.md](docs/rules/editing-and-saving.md) |
| Cleanup, duplicates, trash, splitting albums | [cleanup-and-trash.md](docs/rules/cleanup-and-trash.md) |
| Ratings, hearts, iBroadcast tags | [ratings-and-tags.md](docs/rules/ratings-and-tags.md) |
| Lyrics | [lyrics.md](docs/rules/lyrics.md) |
| Playlists, folders, imports, metadata export | [playlists.md](docs/rules/playlists.md) |
| Queue, Now playing, sound, gapless, other devices | [playback.md](docs/rules/playback.md) |
| Uploads and downloads of audio | [uploads-and-downloads.md](docs/rules/uploads-and-downloads.md) |
| Desktop app, launcher, updates, releases | [desktop-and-releases.md](docs/rules/desktop-and-releases.md) |

## Working together

- Communicate with the user in Dutch. Keep existing English file, variable and function names,
  code comments and documentation.
- Examine the relevant source code and tests before making changes.
- Remove existing functionality, or substantially change the architecture or behavior, only with
  explicit permission from the user.
- Distinguish established facts, assumptions and potential issues. Ask when missing information
  determines how to proceed.

## Hard rules

Writing to iBroadcast:

- Nothing is written without a review that the user confirms. Opening, analysing or preparing
  never writes.
- Compare fresh values before a write, send it once, and read it back with a fresh download.
  Never repeat a request whose answer was unclear; report it as unconfirmed.
- Keep sent, confirmed, unconfirmed, failed, not sent and blocked distinct. Stop a series after a
  request error. Saves are not transactional.
- Bind a review to the account, the session and the library copy it was made for, and use it once.
- The demo library stays local and is never saved to iBroadcast.
- iBroadcast's write and artwork requests are partly undocumented. Verify before changing one.

Privacy and security:

- The server binds only to `127.0.0.1`. Keep Host validation, the `X-Tagcast` header for POST,
  the Fetch Metadata checks for GET and the existing security headers.
- Tokens and source keys stay in the server: never in responses, logs or the repository.
- Contact another service only when the user switched it on or asked for it, and send only what it
  needs. Never read audio to show, sort or compare something.
- Escape everything from a library or provider before it enters the page.

State:

- Never hold `Studio.lock` during network or file work.
- After every wait, ask whether the reply still belongs to the account, library and request that
  asked: `Studio._check_client` on the server, `stillCurrent()` / `ownerCurrent()` in the page.
- Browsing, dialogs and settings never interrupt playback, the queue or an unsaved draft.
- Local files are written atomically and per account. Never overwrite a file that cannot be read.

## Where things are

Server, `src/tagcast/`:

- `app.py`: command line, local HTTP server, routes and the streaming proxy.
- `client.py`: `Studio`, composed of `connection.py` (sign-in, tokens), `library_cache.py` (the
  library copy), `library_reads.py` (search, browsing), `saving.py` (reviewed writes) and
  `streaming.py` (the player). `transport.py` has `StudioClient`, the error types and the service
  addresses; `auth.py` the OAuth requests.
- `library.py`: `Library` reads iBroadcast's data; `plan_save()`, `write_requests()` and
  `verify()` plan and check saves. `errors.py`: errors with optional codes for translation.
- One module per feature: `cleanup.py`, `duplicate_cleanup.py`, `trash_emptying.py`,
  `album_split.py`, `album_merge.py`, `collections.py`, `tags.py`, `lyrics.py`, `sources.py`,
  `playlist_import.py`, `metadata_export.py`, `queue_sync.py`, `downloads.py`, `uploads.py` and so
  on.

Page, `src/tagcast/static/`:

- `index.html` lists every script in order. Classic scripts share one global scope: keep top-level
  names unique. Files with `type="module"` keep their names private and end with one
  `Object.assign(globalThis, {…})` line for what others use. Write new features as modules;
  convert an existing file when you work on it anyway.
- `app.js` (shared state and helpers), `still-current.js`, `album-shelf.js` (lists), `editor.js`,
  `review.js`, `history.js`, `connection.js`, `saving.js`, `appearance.js`, `startup.js`;
  `player.js` owns the queue and playback; `navigation.js` owns addresses and browser history.
  Other files carry the name of their feature.
- Start live loading on `DOMContentLoaded`, after all scripts have run.
- `i18n.js` and `i18n/`: interface texts. `worklets/`: loaded by the browser outside `index.html`.

`electron/` is the desktop shell around the same server and page; `tools/` has builds and checks;
`tests/` has pytest and Node tests.

## Conventions

- Python 3.11 or newer; Python `snake_case`, JavaScript `camelCase`. Ruff checks `E`, `F` and `I`
  with line length 100 (`E501` excluded).
- No frontend framework or build step. Runtime dependencies are in `pyproject.toml`, pinned in
  `uv.lock`; build-only ones in `requirements-build.txt`.
- Every interface text goes through `TagcastI18n` and exists in English, Dutch, German, French,
  Spanish and Japanese. Labels are never stored or sent as data.
- Generated files: `dark.css` from `style.css`, `i18n-en.js` from `i18n/en.json`. Never edit them
  by hand.
- Keep the versions in `pyproject.toml`, `__init__.py`, the sidebar badge and the lockfile equal.
- Keep the start scripts for macOS, Windows and Linux working with uv and with plain Python;
  `.bat` uses CRLF, `.sh` and `.command` use LF. Keep the explicit MIME types and platform-specific
  port handling.

## Checks

```sh
uv run --frozen pytest -q
uv run --frozen ruff check src tests tools
python3 tools/release_info.py
for f in src/tagcast/static/*.js; do node --check "$f"; done
node tools/check_scripts.cjs
node --test tests/*.test.cjs
node --test electron/tests/*.test.cjs
```

After changing `style.css`, or the English texts or manifest:

```sh
python3 tools/build_dark_css.py && python3 tools/build_dark_css.py --check
python3 tools/build_i18n.py && python3 tools/build_i18n.py --check
```

- Tests never contact iBroadcast or a provider. Use `tests/mock_ibroadcast.py`, the `ServerTests`
  base class in `tests/ibroadcast_server.py`, or `TAGCAST_IBROADCAST_BASE`, and a temporary
  `TAGCAST_HOME`.
- The frontend tests run the scripts with a simulated page, so they do not prove real browser
  behavior. `tools/check_library_views.cjs` and `tools/check_browser_csp.cjs` use a real browser.
- CI runs Python 3.11 and 3.13 on Linux, macOS and Windows.
- The [GitHub Wiki](https://github.com/cyberdeliaAI/tagcast/wiki) is the user guide; keep the
  README short. See [docs/documentation.md](docs/documentation.md).
