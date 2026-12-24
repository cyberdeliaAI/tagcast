# Cleanup and trash

Reviewed operations on many tracks or whole albums. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Cleanup

- `src/tagcast/cleanup.py`: reviewed semicolon cleanup (including native album artists) and exact genre-label replacement drafts,
  account-scoped reports, bounded batches and explicit stop/resume with fresh checks.
- Cleanup is a dedicated reviewed exception to normal save scope: semicolon
  splitting for genres, album artists, track artists and composer credits, plus explicitly reviewed
  exact genre-label replacements/removals across the active library. Never infer
  slash/comma boundaries or remove ambiguous text automatically. Empty replacements
  require explicit removal mode; preserve other labels and promote the next label
  to main, or clear both genre fields if no labels remain.
  Preserve per-track values, credit roles/phrases and primary IDs when unchanged.
  Album artist cleanup writes one native album/disc at a time through update_album:
  first primary name stays primary, remaining names become additional artist credits.
  Preserve existing separate credit IDs, roles and phrases; split only performer roles.
  Review every proposed disc with explicit primary/additional labels, keeping merged-disc
  exclusions together. Validate complete active disc membership, album identity, native
  artist names/IDs and combine_sets before writes; combined sets block album cleanup.
  Count affected tracks toward batch limits; block a native disc over 200 tracks for
  individual editing. Track metadata stays unchanged. Never infer other separators. Persist the
  account-scoped draft/report in cleanup.json; never send it to another account.
  Limit batches to 200 tracks / 20 displayed albums, check before writes and read
  back after every batch. Stop on conflicts, request errors or unconfirmed writes.
  Resume explicitly and recheck outstanding writes; never retry create_artist blindly.
  Keep normal editor scope validation intact. Additional performer IDs participate
  in browse, search and links independently of composers and other credit roles.
- **Featured artists in track titles** moves a guest marked with feat., ft. or featuring at the end
  of a title to an additional artist credit (role artist, phrase `feat.`) and shortens the title.
  A name that is an artist in the library is used as it is. Another name becomes a new artist only if
  it cannot be several names; other titles are left alone and listed. An existing performer credit is
  never doubled. The preview shows every track and marks new artists. Title, main artist and credits
  must all be unchanged since the preview before anything is written.
- `cleanup_rules.py` / `cleanup-rules.js` keep up to 100 saved rules per account in
  `cleanup-rules.json`: a category, or one exact genre label with its replacements or removal. A rule
  shows how many tracks it would change in the loaded library and prepares the normal preview. It
  never starts, approves or schedules anything. An unreadable file is reported and never replaced.
- Cleanup's Album and track years category explicitly compares the loaded server library,
  with compact paginated results and the same conservative displayed disc-set grouping.
  Analysis and choice endpoints are read-only: no downloads, provider/audio requests or
  mutations. Bind the in-memory report to account, session, combine setting and library
  identity; reject stale/replaced reports. Separate differing, mixed, missing and invalid
  years. Never infer the oldest/majority/correct year or copy an unknown year. A choice
  covers one complete displayed album/set (20 discs / 500 tracks), then opens the normal
  editor/review; album-to-tracks changes only track years, tracks-to-album requires an
  explicit known track year and changes only album years; tracks-to-album-and-tracks
  applies that explicitly chosen track year to the album and all its tracks. Existing
  matching years create no patch. Override the checkbox default for this draft only.
  Combined mode blocks album changes. Preserve all normal save,
  fresh conflict checks and read-back; no automatic global fix or new write path.
  Keep the year comparison behind its editor/review. After this review's confirmed
  read-back, reanalyse only the loaded library and restore search, filter, page, scroll
  and keyboard focus. Keep uncertain/failed result warnings and never retry writes;
  closing, navigation or a replaced session cancels automatic refresh/focus return.

## Trash

- Tracks go to iBroadcast's trash (`trash`) from the album page after its trash
  review, from a reviewed selection of complete albums in the album overview or an artist's page, or
  through the dedicated reviewed duplicate-copy batch workflow. The server
  first checks active membership. Never delete permanently.
- Complete-album selection trash is separate from metadata saves and duplicate suggestions.
  Load details only for the explicitly selected sets and review all albums/tracks before
  confirming. Send bounded batches of at most 20 displayed sets / 500 tracks to
  `/api/trash/albums`; reject stale names/titles, added/missing tracks, changed combine
  settings and partial merged sets. Complete-album trash selections can span artists;
  metadata editing remains limited to one album or one album artist. Selection survives
  paging/filter changes; flag selected albums outside the current results. Read back each batch before
  proceeding; stop on request errors, unconfirmed results, close or library replacement.
  Keep sent/confirmed/blocked/unverified results in trash History without metadata Undo;
  restarting or reopening never resumes writes automatically. A single set over 500
  tracks must be handled through reviewed smaller track selections on its album page.
- `src/tagcast/trash_emptying.py`: explicit Settings → Data & files review of the current iBroadcast
  trash, paged at 50 tracks and capped at 10,000 reviewed tracks. Check the remote
  revision before review/save; reuse only a matching known account/combine library,
  downloading on changed/unknown revisions. Keep fresh downloaded read-back even
  with an unchanged revision. Recheck complete trash membership/identity and
  account/session/combine state, consume the review once,
  send one empty_trash request without retry, and verify absence from the loaded library.
  Emptying moves files to iBroadcast's unavailable Dashboard records; no permanent
  dashboard deletion, restore, local-file operation or automatic follow-up is allowed.
  Keep acknowledgement plus extra confirmation, aggregate History/export and accepted
  write/read-back draining. Opening Settings never reads or empties the trash.

## Duplicates

- The Duplicate tracks filter includes repeated positive track numbers within one
  disc, even when titles differ. Summary `repeated_numbers` counts the extra numbered
  positions, per disc; merging discs sums these counts without comparing across discs.
  Within a native combined view, also keep the track's original `album_id` in the
  comparison key so separate original discs are not flagged or preselected together.
  Album grid/list badges use the same predicate as the filter and show Duplicated.
  Repeated positions also show Duplicated on track rows; tooltips distinguish matching
  and differing titles. Matching normalized titles contribute to `duplicates`. Title comparison ignores
  case, spacing and straight/curly quotation marks; retain version text and punctuation.
  Repeated titles at different positions or on different discs are not duplicates;
  missing numbers are not matched. Select extra copies keeps its stricter number/title
  rule and the first candidate; differing titles require manual selection. Every trash
  operation still requires review; metadata cannot establish audio identity or quality.
  Trash mode also presents optional format/date suggestions within these per-disc
  repeated positions: prefer FLAC over MP3, then newest upload within the same format.
  Keep unresolved ties and missing-date candidates; do not rank unknown/incomparable
  formats or different artists/durations (>2 seconds). Differing titles require
  complete artist/duration metadata and a visible comparison notice. Opening never
  preselects; Select suggested copies is explicit and remains adjustable before review.
  Show stored upload dates/times and day/format groups only from loaded album details;
  do not scan audio or fetch tracks to build suggestions. Keep uploaded_on day precision
  for set grouping; uploaded_at preserves validated date/time without inventing a timezone.
  Trash selection also marks known track years that differ from a strict majority of all
  tracks on the same original native disc. Unknown years never establish a majority or
  get marked. This is a separate comparison aid, not a duplicate/removal recommendation;
  it never changes format/date suggestions or selects automatically. Selecting these
  years is explicit and adjustable, followed by the normal trash review and confirmation.
- `src/tagcast/duplicate_cleanup.py`: explicitly analysed, account-scoped duplicate-copy
  drafts, reviewed track exclusions and bounded trash batches with persisted intent and read-back.
- The cross-album duplicate workflow is a narrow reviewed exception to album-only trash.
  Opening only reads the saved account-scoped `duplicate-cleanup.json`; explicit analysis
  compares the server's library metadata using the same rules as `trashSuggestion`
  (shared Python/JavaScript contract fixtures). It covers the whole library independently
  of frontend filters/paging, leaves uncertain copies, and allows album/track exclusions.
  Approval is explicit before processing, including on resume. Keep batches within
  200 tracks / 20 displayed albums, serialize against other saves, validate all copies
  and position membership (including keepers) before each batch, and read back afterwards.
  Stop on conflicts, connection/account/combine-setting changes, request errors or
  unconfirmed results. Persist intent before each POST; resume checks outstanding
  intent without resending any unconfirmed request. `trash` transport never retries
  ambiguous failures. Save/export a separate local report; no automatic metadata Undo.
  Never fetch audio, send all library tracks to the browser, or execute when opening
  or analysing. The page-local modal preserves playback, history, focus and scroll.

## Splitting albums

- Album splitting is a separate, explicitly reviewed membership operation in
  `album_split.py` / `album-split.js`, not a normal metadata patch. Select a proper
  subset of one native disc (2–500 active tracks), create one new album and move
  only those track IDs, preserving track metadata and numbers. Bind expiring,
  single-use reviews to the account/session and complete source snapshot. Check
  fresh source membership after creation and read back both albums. The library
  can omit a newly created empty destination: accept only a confirmed new ID
  absent from previous albums and track references, with no fresh track references.
  If returned, validate its empty stored membership and exact reviewed metadata.
  Final read-back still requires both albums and all reviewed memberships.
  Creation/movement are non-transactional and never retried after ambiguity; an
  empty/partial album can remain. Keep History without metadata Undo/retry.
  Require combine_sets off and block additional album credits until preservation
  is supported. Optional upload-day/year/restarting-number proposals select
  nothing automatically; year alone never determines a split. See
  `docs/album-splitting.md` for the native payload and current limits.
