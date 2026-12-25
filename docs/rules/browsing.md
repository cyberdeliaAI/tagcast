# Browsing and discovery

Lists, search, browse groups, favourites, discovery and background texts. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Album artists, albums and groups

- Album artists and Albums have fixed sort buttons below search in the existing sticky
  toolbar and a separate Filters menu. Retain the hidden filter/order values for history,
  saved sorts and discovery links. Repeated clicks reverse direction; show the active
  button and direction. Filters retain active checkmarks and the selected filter on the
  trigger. Omit zero-count
  filters except All; counts use loaded artist groups or the merged album shelf within
  the current artist scope, before text search. A selected filter can remain active
  when its count drops to zero; keep All reachable without silently resetting search.
  Remove the former no_genre/fewest/most sort choices and fall back to artist ordering
  for their old history states. Opening/dismissing never adds history or fetches data.
  Preserve keyboard arrows/Home/End, Enter/Space, Escape/Tab dismissal, outside click,
  focus return and touch scrolling. Close on navigation/library replacement; ignore
  stale menu choices without changing playback, selections or metadata.
- Select shows the album checkboxes; Done or Escape ends selecting, clears the selection
  and leaves the focus on Select. Escape also works while a ticked checkbox has the focus;
  a text field, an open menu and an open dialog keep their own Escape.
- `browse.js` provides Track artists, Composers, Genres and Release year. Index
  active displayed album membership on the server, lazily per library copy.
  Track artist/composer selections use IDs; genres use stored main/additional
  labels without automatic splitting. Years use track year with album-year
  fallback and an Unknown year group. Cards open matching albums (one matching
  track is enough); the API sends album IDs, and the frontend reuses album
  summaries, merging discs and paginating locally. Preserve exact group membership,
  browser history, genre links and stale-response guards across library changes.
  Card album counts match the merged shelf; duplicate disc numbers remain separate.
- Decades reuses the browse indexes and effective track/album years. Exclude unknown
  years, use full decade labels (1980s, 2020s), sample merged album summaries locally
  without duplicates, and preserve the random order on Back. Surprise me again
  reshuffles without downloading tracks or writing to iBroadcast.
- Upload folders and Date uploaded are optional sidebar shortcuts, hidden for new
  and existing profiles until enabled in Settings. Read only the already loaded
  account/session-bound library. Group exact stored `path` labels behind bounded
  opaque keys, or validated `uploaded_on` days without timezone conversion; keep
  missing/invalid values under Unknown. These are historical upload labels, not
  local files or playlist folders. Group details return compact qualifying album
  IDs from matching upload tracks, never full track lists. At least one matching
  track qualifies the complete displayed album/set, which can appear in several
  groups. Reuse album cards, sorting and pagination; open/play/queue uses the whole
  album/set. Preserve track/artist/album/composer search within the upload group,
  Back/Forward state and keyboard access; no bulk writes or extra library downloads.
- Play random album in discovery groups uses all filtered merged albums, before paging or the decade
  display sample. Load only the chosen set, play from its first track and replace
  the queue. Avoid the current album when alternatives exist. Clear, explicit Play
  and library changes cancel pending random playback; previews cannot play.
- The album browser has no separate Play random album shortcut. Its Random sort
  button follows Rating in the fixed search toolbar and never starts playback.
  Compact, aligned Play and + menu buttons on album cards/lists let the user play
  one chosen complete set without navigation. Load only that set, replace the queue
  explicitly and cancel pending playback on clear, another Play or library replacement.

## Album page

- Covers in grids/lists open the album immediately; compact-player covers immediately
  open Now playing. Enlarge covers only from the album detail page: double-click
  its real cover, or use Enter on its cover button, to open a modal lightbox.
  Other covers have no enlargement tooltip or action. Load larger known iBroadcast
  artwork only when opening, with one fallback
  to the existing image. Keep other provider URLs intact. Escape, close and backdrop
  dismissal restore focus without changing audio, the queue or browser history.
  Close on library replacement; cancel pending cover clicks on navigation. Preserve
  fullscreen focus handling when a lightbox is above Now playing.
- Album details offer Play in disc/track order and an accessible icon-only Shuffle in a newly mixed
  queue order, including every disc. Both explicitly replace the queue and reuse the same
  native audio and ownership guards. Shuffle never reorders library tracks or metadata;
  ordinary Play restores disc/track order. Preserve Repeat and Play next semantics.
  Add to playlist is in More and opens the existing chooser/review for the complete
  displayed set. Preserve menu keyboard/focus behavior and reject stale album,
  library and session captures before preparing the chooser.
- Album-detail tracklists omit the album artist from performer credits and render no
  empty metadata line. Keep distinct track artists/additional performers, composer
  credits, tags and format exceptions; tag management remains in row actions even
  without tags. Derive a common stored format from loaded tracks only, flag differences
  in amber and identify ties/incomplete data honestly. Search/favourite tables keep
  their own format labels. Cleanup mode retains per-track formats and upload advice.
  Playing rows replace the number with a speaker and a quiet background, without
  recolouring the title or credits. Mouse hover and focus-within reveal actions;
  filled/pending favourite hearts and expanded queue triggers remain visible. Never
  remove keyboard focusability to hide actions. Always show actions with hover:none
  or coarse pointers; preserve normal playback, queue menus, tag dialogs and trash checks.
- Player album artist and album title links open their respective pages. Show a
  third line only for a different track artist; its ID links to matching albums.
  Keep track artist in MediaSession metadata.
- Track format labels reuse the stored MIME type in album details, search and
  favourites. Omit unknown formats; never download audio or infer bitrate/resolution
  just to show a label.

## Favourites and recently played

- One Favourites sidebar shortcut opens a shared heading and accessible Tracks, Albums
  and Album artists tabs. Retain the existing track/album routes and add
  `#/artist-favourites`; all three mark the same shortcut active. Preserve each list's
  search, ordering, page and Back/Forward state independently, including when visiting
  playlists. Keep track pagination on the server and derive album/artist lists and
  counts only from loaded compact summaries. Switching tabs never changes hearts,
  ratings, audio or the queue and never fetches track details or biographies. Migrate
  the former separate album-favourites shortcut without losing access when either old
  shortcut was visible. Arrow keys and Home/End select tabs; all work on touch.
- Recently played appears only with optional iBroadcast play reporting enabled. Read
  the native playlist by type `recently-played`, never its display name. Preserve
  its ordering and unique track IDs; omit trashed or missing tracks and do not
  invent play timestamps. Keep only this ID list in the account-scoped library
  cache, upgrading older caches on first use. Search/paginate on the server;
  check on page opening and explicit refresh, never on each playback. Hide/reset
  the page when disabled, guard late responses across library/session changes,
  and keep audio unchanged. Metadata saves use Change history separately.

## Discovery

- `src/tagcast/discover.py`: explicitly requested artist discovery from loaded genres/ratings,
  Last.fm or ListenBrainz, with snapshot-local indexes and strict local artist matching.
  `discover_lastfm.py` and `discover_listenbrainz.py` own bounded public reads and RAM caches.
- Artist Discover starts only on an explicit artist-page action or Refresh. Settings → Discovery
  offers local genres, ListenBrainz and Last.fm. Default to ListenBrainz with no saved choice.
  Resolve existing `discover_lastfm` preferences when `discover_source` is absent.
  Saving a preference retires cached/pending results and makes
  no provider requests. The server only uses the enabled online choice. Last.fm reuses the
  enabled Sources & keys API key server-side and sends only the chosen full artist name
  to artist.getSimilar (autocorrect off). Match up to 100 returned artists strictly with
  unique local NFC/case/whitespace identities; never strip punctuation, accents or version
  text, infer aliases or use fuzzy MBIDs. Provider similarity ranks artists; native ratings
  choose their albums. Healthy results without local matches fall back to the existing
  genres with a visible notice. Last.fm errors and missing keys remain visible errors.
  Keep Last.fm attribution, catalogue and terms links; do not claim album/audio similarity.
  discover_lastfm.py uses one fixed HTTPS endpoint, no redirects/cookies/auth/netrc, shared
  pacing and bounded responses/timeouts. No automatic retries; respect origin cache headers
  and Retry-After. Keep at most 64 public RAM entries / 2 MiB / six hours and obey no-store.
  ListenBrainz uses a bounded, exact MusicBrainz name search followed by a keyless ListenBrainz
  Radio read using only the resolved public artist ID. Skip disabled MusicBrainz, ambiguous
  names or native artist groups. Missing results, blocked lookups and provider errors fall back
  to labelled local genres. Keep provider attribution and related MusicBrainz artist links,
  at most 30 returned artists and 64 RAM entries with the shorter provider cache lifetime.
  Keep six results and one album per represented artist, with native additional credits
  and conservative disc grouping. Artist ID zero identifies compilations, never a name.
  The local index belongs to its Library; coalesce outside Studio.lock. Reject replaced
  accounts/sessions/libraries/combine/preference/source/key generations before publishing. Browser
  memory holds at most twelve artist/source results, respecting online expiry without
  timers or automatic refresh. Opening pages, Back and translation make no new requests.
  Do not refresh the library, scan audio, write metadata or persist discovery reports.
  Explicit Open/Play/Queue and artwork retain existing routes, permissions and guards.
  Keep both providers' privacy explanations in Settings → Discovery and Help, without a
  repeated paragraph in the Similar tab. Keep the active source and Refresh in the
  tab. New artist pages show Albums. Only selecting Similar or Refresh starts
  discovery. Restoring a tab uses existing results.
- `src/tagcast/album_guide.py`: opt-in, explicitly started comparison with the bundled
  cleaned 1001 Albums reference; account-scoped local results, no iBroadcast requests.
- The 1001 Albums discovery page is off by default (`album_guide` in Settings); this
  preference controls its page/shortcut, not offline album background text. Enabling or opening only
  reads the saved report; analysis requires an explicit button. Compare loaded album
  metadata locally, never audio, external sources or individual track details.
  Preserve meaningful title/version text; fuzzy results remain possible matches and
  do not count as found. Count each reference entry once, merging displayed discs.
  `album-guide.json` is scoped to the account, library revision, combine setting and
  catalogue hash. Stale reports require explicit reanalysis; unknown revisions cannot
  be reused across server restarts. Disable/reset and reject late responses across
  library/account changes without changing playback. Reference corrections retain
  entry order, stable IDs and the original selection hash; log original/final values
  and sources for reviewed title/artist/year corrections. They never modify the
  original CSV or the user's metadata.
  Explicit manual links use `album-guide-links.json`, scoped by account and original
  reference selection. Confirm a candidate or search compact album summaries to
  choose one displayed album/set; never fetch tracks or write to iBroadcast for it.
  Preserve links across reanalysis and spelling repairs, compare previous links to
  reject concurrent changes, and support change/undo. An unavailable linked album
  must not silently become a different match. Manual links count as found only while
  all linked discs remain active. Keep distinct numbered volumes out of fuzzy matches.
  Compact decade filters and ascending/descending year sorting use reference years,
  combine with status/search before pagination, and survive Back/Forward without
  triggering analysis or extra library requests.
  The page-local **Show matching details** checkbox remembers its display preference
  in local server settings (`guide_matching_details`), surviving restarts, ports and
  browsers; retain browser storage as an immediate fallback for earlier servers.
  Serialize changes and ignore late reads after a local choice. It controls status
  labels and link controls only. Hiding them never changes
  reports, links, counts, filters, editions or playback; restore the same controls
  by re-enabling the checkbox. Keep missing-cover styling independent.
  Bundled background excerpts live separately in `1001-album-notes.json`, with
  Wikipedia/CC BY-SA attribution and an accompanying license notice. Capture only
  explicit Wikipedia-attributed summaries, never reviews or book excerpts, through
  the manually run `tools/import_album_notes.py`. Keep our reference IDs/selection;
  unique normalized artist/title pairs may import automatically, fuzzy/ambiguous
  candidates require reviewed source links and an unresolved report. Runtime never
  contacts external sites for notes. Lazily load the local file once and show an
  escaped, collapsible About this album above tracks independently of the discovery
  setting. `/api/album-guide/album` validates the visited active album/session/identity
  and checks only that album against a lazily indexed local catalogue using existing
  exact title/artist normalization (including safe edition suffixes), never fuzzy matching.
  Honour account/selection-scoped explicit manual links only while all linked discs
  remain active; a manual copy choice overrides the automatic identity. This per-album
  read never scans the library, reads/writes the full report, starts analysis, downloads
  track details or contacts iBroadcast/external sites. Preserve independent explicit
  analysis/counts semantics and source/license links; cache visited identities only in
  bounded browser memory and reject late results across identity/session/library changes.

## Background texts

- `src/tagcast/artist_bios.py`: opt-in TheAudioDB biographies, fetched only for a visited
  album artist and held in a separate bounded local SQLite cache.
- `artist_biographies` is off by default. Enabling does not scan or fetch. Visiting one
  album artist first reads `artist-biographies.sqlite3`, then looks up only missing or
  expired text through the shared paced free TheAudioDB adapter. Cache English public
  text by source, strict artist name and language for 30 days; missing/ambiguous text
  for one day. Bound cached text to 20 MiB / 5,000 entries and back off on source errors.
  Never fetch track details or contact iBroadcast for a biography. Use exact name matches;
  leave multiple matches unresolved. Strip provider HTML, escape display text, preserve
  attribution and construct the provider link from its numeric ID. Reject late results
  after settings, account, session or library changes. Cached text and source/cache errors
  must not block albums or playback. The About tab presents the full text and attribution. Show the tab for an
  available biography or a retryable error. Tab selection adds no history entry. No shared Premium key is bundled.
  Retire stale biography entries after metadata/tag detail-cache replacement;
  recover only the visible unchanged artist, leaving hidden artists lazy. Never
  look up empty stored names via display placeholders. Provider failure backoff
  exposes a bounded retry_after; disable retry until it expires without fetching
  automatically or bypassing shared pacing.
- `src/tagcast/album_info.py`: opt-in TheAudioDB album background text for a visited
  album, with exact artist/title matching, a conservative edition fallback and a separate bounded SQLite cache.
- `album_information` is independently off by default. Enabling alone never scans or
  fetches. A visited album reads `album-information.sqlite3` first; only missing/expired
  text starts a provider request. Try its stored primary artist and full album title
  first, never display placeholders, credentials or tracks. Only a missing match may
  try one title without recognised trailing edition labels using `guide_title_text`;
  keep live/remix distinctions, unknown subtitles, accents, punctuation and numbered volumes.
  Require one exact artist/title result for each request; ambiguity, unavailable English
  text and source errors never widen the search. Keep the original title/cache identity
  and library unchanged. Revisit old edition misses once; new misses retain normal expiry.
  Cache public English text by source, strict identity and language for 30 days, negative
  matches for one day; bound to 5,000 records / 20 MiB plus SQLite overhead. Share source
  pacing with artist biographies and suggestions, coalesce simultaneous lookups and back
  off for one minute on failures. Keep cached text visible during refresh and explicit
  retry; errors never block albums/playback. Strip HTML and escape text, construct numeric
  provider links, preserve source attribution and 85ch prose. Reject late results across
  settings, account, library, session or identity changes; recover only the visible same
  album after detail-cache replacement. Preserve disclosure/focus on routine updates and
  Back. Available confirmed 1001 Albums texts take priority with their licenses unchanged:
  wait for the independent local visited-album identity check and bundled notes before
  reading/requesting TheAudioDB text, even when discovery is disabled or has never been
  analysed. Fall back only when no valid note is available. A matched TheAudioDB album
  without English text is distinct from a missing album and keeps its numeric source link.
  Hide cached/late TheAudioDB results and disallow retry while a guide text has priority. No metadata or
  artwork writes, bulk prefetch, new API keys or Premium integration follow from enabling.
