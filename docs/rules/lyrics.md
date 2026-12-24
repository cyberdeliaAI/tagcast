# Lyrics

Stored lyrics, online lyrics and importing lyric files. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Stored lyrics

- `src/tagcast/lyrics.py`: lazy native `gettrackuserdata` reads, an account/track-bound
  native text cache and a separate public LRCLIB SQLite cache; separately reviewed, single-use lyrics
  saves preserve all other native userdata and read back without ambiguous retries.
- Track lyrics have a separate textarea/review/save, independent of ordinary metadata
  patches. Now playing and the visited track read native userdata lazily; never scan
  lyrics automatically or read audio. Native lyrics take priority. LRCLIB is explicit, follows its source
  switch and reuses the bounded LRCLIB search/matching/parser from Now playing,
  never Unison. Known duration permits recognized release labels and whole artist
  credits with the two-second guard; preserve live/acoustic/remix/demo/instrumental.
  Unknown duration requires full names, album identity and a unique candidate.
  Prefer available ordinary LRCLIB text; otherwise convert parsed LRC/enhanced
  LRC/Lyricsfile lines to plain text, preserving verse
  breaks and the 50,000-character limit; no word/line timestamps enter the editor
  cache or reviewed save. Share only LRCLIB provider spacing/backoff, not Now playing
  cancellation or RAM results. Explicit editor work survives a player-track change
  but rejects replaced accounts/libraries/sessions or a disabled source between
  provider steps. Keep existing native-read/save serialization and all write guards.
  Public cache keys include a lookup-version and full album identity, so old misses
  or legacy marker-bearing public results cannot hide the improved explicit lookup;
  never migrate/delete native lyrics for this. Public results enter the bounded
  30-day SQLite cache (missing results expire after one day). Native lyrics text and
  empty results persist separately in native-lyrics.sqlite3 (5,000 rows / 20 MiB text,
  no timed expiry), keyed by account, native track ID and exact track/album identity.
  Other native/custom userdata and review tokens stay in memory. Premium saves bind one track/account/session and the full
  userdata snapshot, recheck fresh membership/userdata, preserve unknown custom fields,
  consume the review before sending once and verify text plus unchanged custom data.
  No automatic retry or metadata Undo; blank reviewed lyrics remove only that field.
  Album track titles show a subtle Lyrics button only for already-known, nonempty
  text in the current account/session/library cache. Its modal reads that same text
  without requests, playback or history changes; preserve focus and source attribution.
  Refresh only label slots when text arrives; hide missing, stale or invalidated results.
  Free accounts retain native/public reading and explicit LRCLIB lookup, while lyrics
  editing/copy/review/save controls and Premium streaming choices are hidden.
  Explicit Check album lyrics in the album's More menu reads only the open album/set,
  at most 100 distinct loaded tracks, one at a time. Reuse successful/negative results
  without a timer in the bounded memory cache, backed by the separate native text cache; no
  provider searches, writes, playlist checks or automatic scans. Coalesce a concurrent
  per-track read, update label slots/progress without rebuilding the album, and stop
  before the next request on Stop, navigation, replacement, source changes or errors.
  A library/account/session replacement invalidates browser memory, while unchanged
  account/track identities can reuse saved text across restarts. Opening one album
  reads only its bounded local cache, never iBroadcast/providers; restore only current
  identities without replacing fresher/in-flight results. Restore again on a new album
  visit after memory eviction; do not retain an unbounded per-album restoration index.
  Source invalidation releases pending browser reads; late replies cannot clear or
  overwrite a newer read. Explicit per-track Check
  iBroadcast again bypasses the native cache. A disk-cached edit first rereads native
  userdata, preserves the typed draft and blocks review if lyrics changed; review/save
  still use fresh complete snapshots. Invalidate saved text before sending any lyrics
  write, restore only confirmed read-back, and retain no stale cache after uncertainty.

## Online lyrics while playing

- Online Now playing lyrics (`playback_lyrics.py`, `static/playback-lyrics.js`) are a
  separate opt-in, display-only path: native-only by default, native-first or
  Unison-first with consented LRCLIB fallback. Fetch only while the lyrics view is
  open/visible. Only title, artist, album and duration go to fixed HTTPS endpoints;
  no cookies, credentials, audio or redirects. Results remain bounded RAM only
  (12 entries / five minutes), never editor/native/public SQLite caches or saves.
  Unison `/lyrics` omits duration; send rounded duration and rely on its server
  filter when absent, validating a supplied duration. LRCLIB searches before get;
  max three distinct queries, duration within two seconds, then synced/album ranking.
  Known duration permits recognized release-label/typography/diacritic normalization
  and whole credited-artist matching, never partial names. Preserve live/acoustic/
  remix/demo/instrumental identity; unknown duration requires full names and album,
  with ambiguous LRCLIB results rejected. No ten-second widening or free-text search.
  Unison errors may fall back only to enabled/consented LRCLIB; healthy Unison keeps
  priority. Keep separate provider backoff, literal Retry-After, one short 429/503
  retry (at most two seconds) within a twelve-second provider budget. Do not hold
  cache/library locks across network/waits. Coalesce same-track reads; newest track
  selection invalidates old work before another request/cache publication. Outages
  remain retryable, not cached as missing. Cancellation cannot interrupt OS DNS.
  TTML chooses one absolute/relative document reading by containment, absolute if
  both fit; invalid optional words retain readable lines. Positive LRC offsets
  subtract from both line/word times. Retain bounded safe Lyricsfile 1.0 parsing,
  word reconstruction checks, source attribution and the authoritative track-relative
  player clock. No prefetch or playback architecture changes from this fix.

## Importing files

- Album lyrics sidecar import is an explicitly reviewed album-local extension to
  individual lyrics saves. Keep tracks on the left, selected LRC/TXT files on the
  right, and match only unique track-number/full-title combinations (optional disc
  prefixes); preserve version text and leave ambiguities manual. Files, links and
  text stay in browser memory until explicit review. Bound to 100 tracks/files,
  5 MB total, 500 KB/file and 50,000 text characters. Decode UTF-8/BOM-marked UTF-16;
  remove timing/metadata markers and store ordinary text. Review fresh native text
  for linked tracks only, keep existing lyrics by default and require per-track
  replacement choices. Reuse existing single-use per-track prepare/save gates,
  with a complete displayed album/set membership/identity/combine snapshot checked
  before writes. Serialize browser requests, preserve unknown userdata, read back
  each write, stop after conflicts/errors/unconfirmed results or explicit Stop,
  and distinguish confirmed/kept/unchanged/blocked/not-sent/unconfirmed results.
  Never automatically retry uncertain saves, contact LRCLIB, read audio or write
  local music files. Invalidate late reads/results on library/account/navigation
  changes; warn before discarding unsaved imports, preserve focus/history/playback,
  keep local Help and respect free-account save restrictions.
