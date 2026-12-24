# Playlists and exports

Playlists, folders, imports and the metadata export. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Playlists

- `src/tagcast/collections.py`: local account-scoped album favourites, native album ratings, private playlists, reviewed
  append/replace operations, and bounded metadata for explicitly chosen queued tracks.
- Playlist browsing offers browser-local cards/list layout, independent of album layout.
  Switching uses the current response, preserving search, paging, navigation and audio.
  List totals use loaded-library active playlist positions (including repeats), with
  unavailable positions and missing duration reported separately; folder IDs are never
  counted as tracks. Summarize only bounded catalogue pages, without extra downloads.
  Playlist/folder browsing and destination choices reuse the loaded account library,
  without a remote status request on opening, searching or paging. Upgrade an older
  cache missing playlists once. Reload library and existing write read-backs refresh
  that shared copy; all write preconditions still use a fresh remote revision check.
  Reviewed name/description-only edits send only changed text fields via updateplaylist,
  never tracks, retaining every native position, cover and playlist type. Bind these
  reviews to session and the complete before snapshot, serialize saves, never retry an
  ambiguous write, and read back both text fields plus unchanged membership and artwork.
  Unchecking tracks retains the separate full replacement review and its limits.
- Playlist details show the duration of all active playlist positions from the loaded
  server library, including repeats across pages; flag missing durations explicitly.
  Playlist covers and the larger rounded-square artist-page photo open the existing
  artwork comparison through an image overlay on hover/focus, always visible on touch.
  Artist overview cards only open albums; they have no image-editing action.
  Edit the native identity supplying the displayed image. The artist-page header shows
  only its photo; its album count remains above the album list, without a track total.
- Playlist detail search filters title, artist and album across all loaded playlist positions
  on the server, returning at most 100 row details. Preserve original active position numbers,
  repeats, full totals/duration and full-playlist editing/playback; above 10,000 positions,
  playback uses only the displayed result page. Search makes no remote library/status reads
  or writes, preserves focus/history and rejects stale replies.
- Playlists use native create/append/update after an explicit review. Reject stale
  track/name snapshots, protect system playlists and keep folders out of track writes, validate active tracks, keep
  first occurrence/order, and read back. Never automatically retry creation or append.
  Stored playlists may exceed 10,000 tracks: read only 100 row details per page, returning
  only current-page IDs for large lists. Use account/session/playlist-bound SHA-256
  snapshots of the full stored definition for reviewed append/deletion, rejecting stale
  membership/name/description or account changes. Submitted lists and full replacement
  remain limited to 10,000; large-list playback explicitly queues only the current page.
  Retain only whitelisted playlist cache fields, excluding sharing keys and credentials.
  Playlist deletion requires an explicit review and matching name/track snapshots;
  use `deleteplaylist` with `playlist`, protect system lists and folders from ordinary playlist deletion, read back and
  never retry automatically. Delete only the playlist definition, never its tracks.
  A track's + menu can add that single track to a playlist using bounded metadata;
  never load all album tracks for that action or interrupt the play queue.
- Native playlist covers use the shared image comparison/file/URL validation, then an
  explicit separate save via `updateplaylist` with only playlist/artwork IDs. No
  album/track image writes or metadata History entry. Recheck the bound session,
  client and full playlist snapshot before uploading/applying; read back artwork plus
  unchanged definition. No ambiguous retries. Covers appear in compact browse cards
  and playlist headers; provider image suggestions are not requested for playlists.

## Order and removal

- Playlist reordering is a separate local dialog/draft, limited to 2–10,000 stored
  positions. Keep repeated and unavailable positions distinct using their original
  indices; never deduplicate or validate unavailable IDs as new additions. Drag handles
  show before/after insertion lines; Up/Down and Move to position provide keyboard/touch
  and cross-page alternatives. Search this draft by title/artist/album through loaded
  server metadata, returning only original position IDs and at most 100 row details.
  Apply matches to the current local permutation, preserving unsaved moves and hidden
  positions. Result numbers, arrows, drag and Move to position use the complete draft.
  Search never saves or reads remote state; reject late queries/pages and retain focus.
  Show at most 100 row details and retain only that page's
  metadata, fetched from the loaded library without remote status reads. Focus/reveal
  the moved position. Save order is explicit and sends a complete index permutation
  plus the account/session/full playlist snapshot; recheck fresh native state, serialize
  writes, send updateplaylist with tracks only and no retry, and verify exact order,
  repeats, membership, name/description/type/system/artwork. Reject folders/system lists,
  stale snapshots, missing/duplicate indices and unchanged order. Cancel/Close discards
  local moves, navigation/library replacement invalidates late results, and uncertain
  sends cannot replay. No playback, queue, metadata history or music-file changes.
- Playlist row removal reviews one original stored position and track ID, not a filtered
  row index or every matching ID. Preserve repeats, unavailable positions, all other order
  and playlist metadata. Bind to the full account/session snapshot, recheck native state,
  serialize the tracks-only update without retries and verify the exact result. Limit to
  10,000 stored positions; retain search/paging and leave library tracks and playback alone.

## Folders

- Playlist folders are native `type=folder` records whose `tracks` field contains
  playlist/folder IDs, never music track IDs. Browse 100 references at a time, show
  unavailable references, preserve native order, nesting, browser history and global
  search. Root views keep legacy cyclic groups reachable without auto-repair. Ordinary
  track destination choices exclude folders. Create/rename/add/remove/empty-delete use
  their own explicit review, current session and full definition hashes (including
  type/system/artwork), selected child snapshots, global save lock and fresh read-back.
  Use observed `createplaylistfolder`, `updateplaylist`, `deleteplaylist` payloads.
  Never retry ambiguous folder mutations or resolve folder IDs as tracks. Prevent self/
  ancestor cycles. Changes select at most 100 references; additions keep at most 10,000,
  while explicit removals can reduce an existing larger folder. Preserve all unselected
  references. Removal only unlinks; deletion requires an empty folder with no parents,
  and never deletes member playlists or music. Schema 2 metadata exports put folders
  and ordered references in `playlist_folders` / `playlist_folder_items`, separate from
  ordinary `playlists` / `playlist_tracks`; preserve missing/repeated/cyclic references
  without traversal or extra provider requests. Keep artwork IDs in both export forms.

## Import

- `src/tagcast/playlist_import.py`: bounded local CSV drafts, explicit column mapping, conservative
  loaded-library track matching, manual choices and reviewed single-use private playlist creation.
  `playlist_import_store.py` stores explicitly paused, account-scoped CSV checkpoints.
  `playlist_sources.py` performs bounded explicit reads of public Deezer and test ListenBrainz playlists.
- Playlist URL is a separate explicit input beside Import CSV, reusing the same draft,
  matching, pause and final review. Only public Deezer playlists and experimental public
  ListenBrainz playlists are supported; no login, audio, artwork or per-track follow-up
  requests. Parse fixed HTTPS hosts/native IDs, discard tracking queries and never fetch
  arbitrary URLs from input or returned cells/links. Deezer short links have at most four
  checked redirects to known short hosts and a Deezer playlist; API pagination is validated
  but reconstructed on its fixed host. A separate credential-free HTTP session disables
  automatic redirects/netrc; bound time, request count, streamed bytes, rows and text.
  Respect disabled Deezer before and during requests. Fetch one URL at a time, capture
  client/account/session/library/combine context and reject replacement before publication.
  Validate public visibility, complete pagination/counts and Deezer revision markers;
  reject empty/private/oversized/changed/truncated/error/non-JSON responses entirely.
  Retain order, repeats, unavailable positions, missing metadata and full version text;
  never infer artist-name separators. URL defaults map title, performer and seconds only;
  optional album/year/position remain available. Store normalized rows with only a validated
  provider/native-ID origin in an explicitly paused checkpoint. Resume never refetches the
  provider or restores an old approval. Older CSV checkpoints need no origin. Display the
  source and test status, allow CSV export and keep close protection. Late URL responses
  cannot restore a closed dialog; discard their local draft only in the same active session.
- CSV playlist import is a page-local modal under Playlists. Read a file up to 5 MB
  or pasted CSV/TSV text, choose encoding/separator/header and map distinct title/performer
  columns plus optional album, album artist, duration (seconds/ms/mm:ss), year and track
  number. The suggested mapping also recognises common headings in every interface language
  (`ALIASES`, compared after `fold()`); it is only a suggestion and never changes the parsing.
  Never evaluate cells or follow CSV URLs/Spotify/ISRCs. No metadata/audio/provider
  fetches for parsing, matching or manual search; use one lazy server-side active-membership
  catalogue and return only 50 CSV rows / 10 suggestions or 50 manual search results.
  By default, full title/performer exact matching preserves version text and requires a unique copy
  consistent with all mapped optional fields; invalid cells and fuzzy/version alternatives
  remain unresolved. Multiple eligible copies default to manual choice. An explicit per-import
  copy_preference may select FLAC, oldest known effective track/album year, first (lowest ID),
  or FLAC then oldest year, using the full eligible index. Unknown years come last; ties
  fall back to lowest native track ID. Preferences never relax eligibility or CSV warnings,
  fetch metadata/audio, or establish audio identity. Explain preference choices, allow manual
  correction and preserve the final creation review. Column mapping explains that Album
  title is a strict condition when used. Persist the preference in paused checkpoints;
  older checkpoints without it use manual. Changing it resets prior matching decisions.
  Native additional performers count, composers do not.
  Explain nonautomatic decisions on each row and compare every bounded suggestion with
  the CSV using the same eligibility checks (title/version, performer, album/album artist,
  year, track number and the three-second duration margin). Identify duplicate eligible
  copies, missing native values, invalid CSV fields and absent suggestions explicitly.
  Preserve the original explanation after manual choices/skips; suggestions remain manual.
  Split artist names only on an explicitly chosen semicolon option. Alternative generation
  is bounded, while automatic matching and explicit paginated search cover the full index.
  Bind at most two in-memory drafts (one-hour expiry) to client/account/session/library copy
  and combine setting. Revision checks reject concurrent choices; close clears/discards,
  library changes invalidate, late replies cannot restore a closed/replaced draft. Never
  persist ordinary unsaved drafts or credentials to disk/history. Playback/history stay intact.
  Explicit Pause import is an authorized exception: save the original parsed CSV cells,
  column mapping, playlist text, manual choices/signatures, skips, filter and page locally.
  Keep at most 10 checkpoints / 64 MB per account in a validated private atomic JSON file;
  never evict a paused import, overwrite a corrupt file, or expose another account's copies.
  Paused copies survive restart without the active draft's one-hour expiry. Resume explicitly
  refreshes the shared library, then rematches conservatively. Retain only unchanged manual
  identities/signatures and explicit skips; changed/missing manual choices stay unresolved
  even through another pause. Mapping changes reset choices. No review token, credentials,
  library object, source lookup, audio or automatic iBroadcast write is persisted/resumed.
  Closing/discarding a resumed active draft keeps its checkpoint; removing that saved copy
  requires a separate review and token comparison. Re-pausing replaces only that same,
  unchanged checkpoint. Before creation persist its consumed intent, so concurrent resumes
  and uncertain requests cannot resend it after restart. Remove the checkpoint on confirmed
  creation; retained uncertain entries are read-only and direct users to check Playlists.
  Once an import has input or a draft, Close, Cancel and Escape ask before discarding
  unsent progress; declining preserves choices, text, filter, page, focus and scroll.
  Warn separately that closing during creation does not cancel the accepted request.
  Empty/finished dialogs and automatic account/library invalidation need no prompt;
  programmatic success closure and the single-use save protections stay unchanged.
  Matching initially shows Unresolved records, using a server-filtered bounded page.
  Users may resolve/skip more rows or explicitly review only their selected automatic/manual
  matches, leaving unresolved rows out. Require a boolean omit_unresolved choice for a
  partial review and at least one selected track; show the omitted count in every final
  review page. Keep unresolved rows and choices intact on Back, restoring filter/page.
  Retain CSV order and distinguish unresolved omissions, explicit skips, blank records
  and duplicate counts. Keep repeated selected IDs once at their first occurrence.
  Explicit unresolved CSV export covers all pages, excluding selected and explicitly skipped
  records, with original columns/cells/order. Use UTF-8 BOM/comma/CRLF and reversible
  spreadsheet escaping with a Tagcast format line; re-import removes only that escape.
  Ordinary files remain limited to 5 MB; identified Tagcast exports may be re-imported up
  to 12 MB (also bounded server-side). Export never persists a file; only explicit paused
  checkpoints may retain parsed CSV contents locally. Export is
  read-only and revision/client/account/session/combine-bound; only this source-file read
  may survive a newer library copy, including the import's own save/read-back. Never relax
  matching or write guards. Offer export in matches, review, uncertain results and the
  completion dialog for a partial import, before Open imported playlist closes/discards it.
  The final review contains ordered native track metadata, name/description and a server-only
  track list behind a single-use review token. Explicit confirmation creates only a new
  private playlist via existing createplaylist, under the shared save lock; recheck current
  library, active selected memberships and identities, then read back its complete definition.
  Consume the draft before sending; never retry an ambiguous creation, overwrite an existing
  playlist, edit music metadata, follow CSV links, fetch audio or enqueue anything.

## Metadata export

- `src/tagcast/metadata_export.py`: explicit, read-only JSON / linked CSV ZIP snapshots of the loaded library,
  account/session/library-bound background preparation and private temporary streamed downloads.
- Settings also offers full loaded-library metadata export as JSON or a ZIP of linked CSV
  tables, separate from browser-local Export changes. Prepare only on explicit choice,
  then download a private temporary file without buffering all tracks in browser JS.
  Preserve native album membership/IDs, separate ordered credits/roles/phrases, exact
  stored genres, ratings and upload precision. Optional loaded tags/playlists and
  account-local saved favourites report missing/unavailable data; never fetch library
  details, migrate favourites or write to iBroadcast to prepare an export. Exclude
  tokens, source keys, signed URLs, settings and provider prose. Keep CSV null/text
  encoding reversible and spreadsheet formulas escaped. Bind jobs/downloads to the
  captured account, client, playback session, library copy/revision and combine setting;
  reject stale results. One preparation / two retained jobs, 15-minute expiry,
  explicit cancellation and shutdown cleanup; preserve audio, drafts and history.
- **Compare two exports** (`library-compare.js`, `worklets/library-compare.js`) shows what was added,
  removed or changed between two JSON exports, or between one export and the loaded library. A worker
  reads the files in the window; they are never uploaded or stored. Match records by ID, credits by
  artist ID, role and phrase, and always treat the older export as "before". Say so when optional data
  is missing from one export, when both have no track in common, or when only one was made with combined
  discs. Reading the loaded library uses the normal export job and releases it at once. It never writes.
  A new table or column in `metadata_export.py` needs a decision here: compare it or leave it out.
