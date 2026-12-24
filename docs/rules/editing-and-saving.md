# Editing and saving

The metadata editor, credits, years, artwork and every write to iBroadcast. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Editor

- A single-album/set editor has Edit album / Edit tracks tabs in the existing dialog.
  Keep both panels in the same metadata form, preserve DOM inputs and drafts on tab
  changes, and include both in the existing review. Tabs make no requests/history or
  playback changes; keep keyboard arrows/Home/End and reveal invalid fields before
  validation. Track selection uses an independently scrolling list beside one form,
  stacked on mobile, retaining disc headings and the separate lyrics review. Bulk
  artist editing keeps its shared fields without individual-track tabs.
  Escape, Close and Cancel ask before discarding real changes or unsaved lyrics
  (`confirmEditorLeave`), also on repeated Escape; an untouched editor, a preselected
  default or a value typed back closes at once. Declining keeps the draft and focus.
- Artist, genre and composer fields in the metadata editor offer local suggestions,
  with at most 40 choices in the DOM. Reuse native artist names and compact summaries;
  exact active genre labels and composer names are collected during the existing summary
  pass, cached per library copy and returned with library loads and album read-backs.
  Never fetch library/track details or write to populate/select a choice. Genre/composer
  selections add one whole chip, preserving stored semicolons; free typing retains Enter
  and semicolon delimiters, validation and explicit Split. Preserve credit IDs, main-genre
  order, keyboard selection, Escape/Tab dismissal, bulk gates and Various Artists.
  Invalidate the chooser on library/draft/catalogue replacement.
- Online suggestions fill the editor; metadata writes follow only after review.
  Hide healthy album-source sections with no matches; show one compact No match state
  only after all requested sources are empty. Keep loading, errors and missing-key
  guidance visible. This changes presentation, not lookup requests or candidate actions.
  Artwork has a separate comparison and explicit save.

## Saving

- A normal editor metadata save remains limited to one album or one album artist.
  Only changed, supported fields are sent.
- Compare `before` values with the current library view before writes.
  Verify accepted writes afterwards through a fresh library download.
  Preserve the distinction between sent, confirmed, unconfirmed, failed,
  not sent and blocked.
- Saves are not transactional. Preserve error handling for partial saves and
  stop subsequent metadata requests after a request error.
- `create_artist` is not automatically retried after temporary failures.
- Creation receipts for artists, uploaded artwork and split destinations are separate
  from assignment/read-back confirmation. Preserve bounded write_effects in errors,
  results and browser History/export, including failures before a read-back job exists.
  Show possible leftovers only for incomplete saves, distinguishing confirmed creation
  from a lost receipt. Never infer an object is unused, clean it up, retry it or offer
  metadata Undo for a creation-only failure. Keep existing save gates and payloads.
  Albums opened from a Discover card label their breadcrumb origin as Discover from
  the seed artist, not that artist's discography. Keep the actual artist-page route,
  cached results and browsing/scroll restoration; ordinary album links keep their normal origin.
- iBroadcast write and artwork modes partly follow undocumented endpoints.
  Verify assumptions before changing their payloads or behavior.
- `history_check.py` / `history-check.js`: **Check again** in Change history compares every
  unverified change with one fresh library download. It never writes or repeats a request.
  Only a library that shows the new values turns a change into saved; the old values turn it
  into failed. Anything else (other values, a missing item, another disc view, equal names)
  stays unverified, with the current value beside it.

## Years, genres and credits

- Album year edits change track years only when the user chooses that option.
  Individual track edits take precedence over album-wide edits.
  Settings → Library & editing → Metadata editing has an off-by-default browser/profile-local
  `tagcast-apply-album-year-to-tracks` preference. It only preselects the existing
  track-year checkbox in new album drafts; per-draft overrides and normal review/save
  guards remain. Bulk selection starts unchecked until Release year is enabled;
  disabling that field clears the track-year choice. Mixed disc years start unchecked
  so their blank placeholder never clears track years merely from the preference.
  Changing the preference never alters an existing draft, metadata, playback or the queue.
- Genres: the first label goes to `genre`, the rest to `genres_additional`.
  Editor, legacy single-genre writes and cleanup accept at most 200 Unicode code points per
  label, 20 labels per track. Reject oversized input visibly and retain it; never truncate.
  Split existing combined labels only on request.
- `credits.js` edits separate native album artists and track additional credits. Keep
  primary artist fields separate; never infer separators in names. Preserve native IDs,
  order, unknown existing roles and optional phrases until explicitly changed. Track roles
  are artist, band, composer, lyricist, conductor, publisher, involved_person,
  original_lyricist and original_artist; album additions allow artist/band. Validate
  at most 100 additional credits and 1000-character names/phrases. Full track credits
  override the album-wide composer shortcut only for that track. Review before writing
  artists_additional, create missing names only for unblocked reviewed records, and
  read back IDs/roles/phrases. Combined-set restrictions still block album changes.
  Compact summaries include every album artist for browsing, native stars, local hearts
  and images; distinct additional album-artist IDs keep disc sets separate.
- Composers use `artists_additional` with type `composer`; preserve other
  credits. An artist marked `trashed` can still be a valid album artist.

## Multi-disc sets

- Support both `Combine Multi-Disc Album Sets` states without changing the account preference.
  Keep supplied track `album_id` separate from the visible container when they differ.
  The service may instead rewrite every track’s `album_id` to the container and encode positions
  as 101/201. Never reconstruct missing original album IDs from those positions. Track
  writes target `file_id`; validate received ownership, native position, before-values and
  the setting/view snapshot. Source rows may be absent; never invent their album fields.
  Display-only numeric decoding requires combining on and at least two complete consecutive
  disc blocks starting at 101/201, each starting at track 1 without gaps. Preserve raw numbers
  in reviews, writes and export; a lone/mixed/ambiguous native 101 stays unchanged.
  A complete source row nested in exactly one larger container is not another visible album;
  ambiguous membership fails closed. Display original disc groups inside native containers,
  and do not apply Tagcast's separate-disc grouping to that view.
  With the setting on, album-field/track-number writes stay blocked across the library.
  With it off, those writes stay blocked for albums with combined data, including implicated
  original discs. Review and read-back use the target album's view. Splitting, merging and
  album-artist cleanup still require an uncombined library. A lagging combined response with
  the setting off must not be reused as the final cache. Track read-back validates original
  membership; uncertainty never triggers a resend. The separate
  multi-disc advice banner is dismissible per account/browser and never hides save guards.
- With that setting off, the album lists and the album page show the discs of a
  set (same title, album artist, album year and active-track upload-date set, different disc numbers) as one album
  (`albumShelf`, `mergeDiscs`); every write still goes to the disc's own album.
  Never offer one disc number for two discs of the same set. A set's cover is
  saved disc by disc (`/api/artwork` per disc, reusing the first upload's
  `artwork_id`), with one History entry per disc.

## Artwork

- `src/tagcast/artwork.py`: image validation, base64 decoding and downloads.
- Artwork uses JPEG, PNG, WebP or GIF, up to 15 MB. Preserve checks for local
  addresses and redirects. Album covers are applied to active tracks;
  undo retains previous artwork IDs per track.

## Compare track list

- Album More → Compare track list is explicit and read-only (`track_comparison.py` /
  `track-comparison.js`). Opening uses loaded album/disc-set details only. Search
  sends only the entered artist/title to MusicBrainz; an explicit edition choice
  fetches that release's bounded track list through the existing paced public HTTP
  cache. Respect source selection and capture/recheck account, session, library and
  album ownership around I/O without holding Studio.lock. Never refresh iBroadcast,
  scan audio, match/reorder automatically or add an Apply/Save action. Preserve
  repeats, version text, known/unknown disc/track positions and duration. Positional
  differences are observations, not proof of incorrect/missing music; incomplete
  references remain visibly incomplete. Bound to 200 search results and 1,000 audio
  tracks. Invalidate and clear on close, navigation, source/account/library changes;
  preserve audio/history/focus, and do not restore an old route's scroll after navigation.
  Explicit per-track title/artist choices (`track-comparison-drafts.js`) may fill the
  existing editor only; comparison/staging never sends a mutation. Pairing is manual,
  with positional display not proof of identity, and one bounded reference selector at
  a time. Preserve native track IDs, positions, versions and all existing/unknown credits;
  add separate guest artist credits from structured provider data, never one combined
  artist name. Reuse native names without global case renaming. Capture and recheck the
  complete source snapshot/session before and after opening the editor, suppress extra
  automatic source suggestions, then use normal review/save/read-back. Confirm before
  discarding choices or replacing their reference; invalidate stale ownership outright.
  Initial correction display defers native lyrics, including background repaints, until
  explicit track/tab selection. Keep ordinary editor lyrics behavior and position the
  initial draft without scroll animation so a late read cannot move Review under input.
