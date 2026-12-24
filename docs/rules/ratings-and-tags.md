# Ratings, hearts and tags

Native ratings, local hearts and iBroadcast tags. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Tracks

- Track favourites use native ratings (`ratetrack`, `track_id` array): 5 to like,
  1 for thumbs-down, 0 to clear either control. Dislikes neither skip nor trash tracks.
  Active/pending thumbs-down controls remain visible alongside active hearts. Ratings >= 5 appear as favourites; lower nonzero ratings require
  frontend confirmation before replacement. Compare the displayed rating before
  writing and read back afterwards. These writes are separate from metadata
  History/Undo. `/api/favourites` searches and paginates on the server; never load
  every favourite into the browser. Invalidate pending frontend results when the
  library/session changes.

## Albums

- Native album ratings use scalar `album_id` with `ratealbum`, one request per disc of
  one displayed set. Check the current rating before writing and read back each disc;
  do not add metadata History entries. Album hearts are independent local favourites,
  persisted per account in album-favourites.json. On first use, import existing active
  five-star albums once; preserve an empty account entry so later ratings never reimport.
  Heart changes never write to iBroadcast or change stars; star changes never toggle hearts.
  Share favourites through the local server/settings folder, not browser storage. Check
  session, loaded account/library, displayed set and previous heart values before atomic
  local writes; preserve other accounts and inactive IDs, and read back before confirming.
  Use original disc IDs inside native combined views. A set is a favourite when all its
  discs are marked. Report file errors without replacing damaged data or blocking library
  loading or star ratings. Ignore late frontend responses after library/account replacement.
  Track favourites retain their existing native rating behavior.
  Show requested ratings/hearts immediately as saving/checking; update confirmed
  cached ratings only after read-back. Rating jobs return only their results, without
  serializing the full album index. Keep playback intact and suppress stale results.

## Album artists

- Artist hearts are local account-scoped favourites in `artist-favourites.json`, keyed
  by native artist IDs. A named group is a favourite only when all its active album
  artist IDs are marked. Validate the session, exact name, complete group membership
  and previous heart before atomic writes and read-back. Preserve inactive IDs and
  other accounts; malformed files must not be overwritten or prevent library loading.
  Reuse compact album summaries for the Favourite artists filter and card hearts.
  Use the shared SVG heart on artist buttons and cards, with a 44px button hit area;
  do not render platform-dependent heart text glyphs.
  Never change native ratings, album/track hearts, metadata History or playback.
  Metadata/tag detail-cache replacement alone must not discard a confirmed local
  heart reply for the same account/generation; always retire its pending state.
- Native artist stars use documented `rateartist` with scalar `artist_id`, 0–5,
  scoped to one exact displayed artist group and at most 20 native IDs. Validate the
  account/session, full active group and previous ratings before writing, serialize
  saves, stop on the first error and never retry ambiguous artist writes. Read back
  native ratings through the existing compact result job; missing artists cannot
  confirm a cleared rating. Keep sent/uncertain/not-sent results distinct, suppress
  late frontend responses, and never toggle local hearts or metadata History.
  Compact album summaries/details include native `artist_rating` and the latest
  validated active-track `uploaded_at`. Keep existing day-based `upload_dates` set
  grouping unchanged and never invent missing timezones or clock precision. Album
  sorts support rating and Date uploaded in both directions, using all displayed
  discs, with unknown/unrated entries last and stable name tie-breakers. Artist and
  favourite-artist sorts use native artist ratings (minimum for mixed named IDs),
  independently of album stars. Upload-date sorting belongs only to albums.
  Album Random album order shuffles the complete merged shelf once before search,
  artist scope, filters and pagination. Preserve it through metadata read-backs and
  Back/Forward within the same library; reset on library/account replacement or a
  different sort choice. Clicking the fixed Random sort again explicitly reshuffles;
  disable it while loading or with fewer than two matching albums.
  The separate Filters menu preserves keyboard dismissal/focus; fixed sorting buttons
  share the sticky search toolbar and preserve independent filtering and history.
  Derive all sorting data from loaded summaries; never fetch details for sorting.
  Album-rating read-back invalidates copied multi-disc shelf ratings (including
  partial results) and refreshes visible album ordering. Confirm unnamed native
  artists by their displayed identity while still rejecting missing records.

## Tags

- `src/tagcast/tags.py`: native tag browsing and reviewed creation, rename, deletion
  and per-album/track assignments, separate from genres and metadata saves.
- Native iBroadcast tags are separate from genres. Cache only tag names, track IDs
  and archived flags. Show loaded album tags alongside distinct genre chips in the
  hero, with a persistent + Tag control for the existing reviewed manager. Never add
  reads or writes just to choose the display. Preserve partial/archived chips and track controls.
  Upgrade caches missing tags with one explicit feature read.
  Browse Tags by ID, including empty tags and archived labels, using the same active
  membership and merged album counts as other browse groups. Never send complete tag
  track lists to the browser. Album/track tag management reads compact counts and
  prepares explicit add/remove operations; Keep as is preserves partial assignments.
  Scope assignments to one complete displayed album/set or one of its tracks, or an explicit
  multi-album selection of at most 20 complete displayed albums / 100 native discs. Keep
  the multi-album snapshot session-bound, show all selected album names before review, and
  preserve every disc and selections outside filters/paging until assignment finishes.
  After fully confirmed multi-album assignments, deselect only the reviewed albums and
  refresh the selection bar/cards; return focus to a visible control. Cancel, errors,
  uncertain results and empty-tag creation retain the selection. All scopes allow at most
  500 tracks / 20 tag operations, checking account, full album membership, tag names,
  archived flags and assignments before sending. Preserve all outside memberships.
  Archived tags cannot be added here because they can hide music; do not archive or
  unarchive automatically. Create makes an empty label; rename/delete explicitly review
  their global scope, including hidden/trashed memberships. Delete only the tag, never
  music. Use documented createtag/tagtracks/updatetag/deletetags payloads, serialize
  against other saves, stop subsequent requests after errors and read back all writes.
  Never retry ambiguous tag writes or create metadata Undo entries. Keep partial,
  not-sent and unconfirmed results distinct. Tag dialogs preserve playback, history,
  focus and scroll, reject late reads/writes after library replacement, and have local
  Help. Invalidate loaded tag metadata and browse indexes after checked writes.
