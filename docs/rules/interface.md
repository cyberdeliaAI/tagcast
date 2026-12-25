# Interface

Layout, navigation, appearance, Help and languages. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Pages and navigation

- Tagcast starts on Album artists. Back and Forward follow the browser history;
  dialogs get no history entry, and Back never closes an open editor.
  Album details use a clickable breadcrumb for their browsing origin (artist, tag,
  genre, playlist or discovery page), with Albums as the direct-link fallback. Restore
  source filters, ordering, pagination and scroll; never infer a unique album hierarchy
  from its metadata. Invalidate remembered origins when the loaded library changes.
  The hero aligns cover/title at the top, groups distinct genre/tag chips with a persistent
  + Tag control, and uses neutral unset rating controls; Clear appears only for rated discs.
  More album actions contains Check album lyrics and Move to trash, opening the
  existing reviewed trash selection only on explicit choice. Menu dismissal/navigation
  never selects tracks or affects playback.
  A known release year in the hero opens the existing years browse group; unknown
  years stay plain text. Preserve the same displayed set year and existing browse semantics.
  At mobile widths (760px and below), show the cover at full available width above
  the album title, album artist, metadata and actions. Keep desktop cover/title alignment.
  Album background prose and artist biographies are limited to 85ch; attribution stays visible.
- The mobile sidebar is a disclosure menu; its open/closed state adds no history
  entry. Keep connection and source settings reachable and support Escape.
  Desktop navigation starts open and has a separate browser-local manual collapse preference and an external
  header button that remains reachable while collapsed. Restore mobile access on resize;
  do not mix this state with shortcut visibility or change playback/history. Opening the
  right panel never collapses navigation automatically.
  Browser-local `tagcast-sidebar` preferences hide optional shortcuts and reorder
  navigation in DOM/keyboard order. Album artists, Albums and Change history cannot
  be hidden; connection controls and Settings remain outside customization. Hiding
  a shortcut never disables its feature or changes the current page/audio. Preserve
  opt-in gates for Recently played and 1001 Albums, support restoring defaults, and
  ignore unknown/duplicate stored IDs. Routine updates preserve focus and scroll.
- The existing right side panel has Playlist and Details tabs; Playlist is the current
  local play queue, separate from the native Playlists page. Reuse that same queue/audio
  view and preserve the full Now playing page. Details follows the current queued track and its
  original native album, independently of browsing, in read-only accordions. Use only loaded
  metadata, without provider/API requests or playback changes; pause retains the subject and
  an empty/cleared queue shows no album fallback. Retire old rendered details on library/session replacement,
  even when closed. Keep tab keyboard navigation, Escape and opening-control focus return.
  Its header toggle follows Live at the far right. Keep desktop sorting and segmented
  tabs compact, with larger mobile/coarse-pointer targets. Devices belongs beside the
  Play queue heading in the shared Playlist/Now playing view, including an empty queue;
  preserve its existing queue-sync opt-in, ownership checks and explicit connection actions.
- Browsing search/filter toolbars stay at the viewport top during document scrolling;
  do not introduce a second page scrollbar. Very short windows retain normal scrolling.
  Explicit pagination scrolls to the toolbar's original document position, including
  when it is already stuck. Ordinary Back/Forward keeps its existing saved scroll.
  Persist validated fixed sort codes per listing/group kind, independently of filters,
  queries and metadata. Ignore obsolete values and tolerate unavailable browser storage.
- Optional continuous browsing uses `continuous-browse.js` over compact summaries,
  in 60-item chunks with measured placeholders and focus retention. Keep numeric
  pagination as the default, explicit Show more, independent saved display choices,
  history restoration and loaded-only selections. Group pages may request bounded
  summary prefixes; never load tracks or audio for scrolling. Decades keeps its
  existing bounded sample. The Albums Random order shortcut reshuffles the existing
  random sort, resets the visible prefix and preserves filters, selections and playback.

- `navigation.js` gives every page a hash address (`#/artists`, `#/artist/<name>`, `#/albums`,
  `#/album/<id>`, `#/tracks`, `#/favourites`, `#/overview`, and `#/track-artists`, `#/composers`,
  `#/genres`, `#/years` and `#/decades` with their group keys) and owns browser history; it loads last.

## Status and progress

- Long-running reviewed actions use a compact animated status line while requests and
  read-back are active. Keep the phase text accessible, respect reduced motion, stop
  animation on completion/error/reset, and never infer a percentage or add polling.
  Cleanup running reports and the Checking saves badge retain this subtle activity cue;
  full-library loading keeps its separate larger indicator.
- Collection, album artist and browse group totals emphasize albums, with track
  counts shown smaller underneath. Reuse existing summary and group counts;
  never download track details or add requests just to display these totals.

## Health and local worklists

- `worklist.py` keeps two lists per account in `worklist.json`: tracks to **Fix later** with an
  optional note, and albums that a Health check should leave as they are. They stay on this
  computer. An unreadable file is reported and never replaced.
- `fix-later.js`: the flag in the player and **Fix later…** in track menus add a track without
  touching playback, the queue or an open draft. Health shows the list. **Edit** opens the
  normal editor on that track, and only **Done** removes an entry. Tracks that left the library
  stay listed by their stored names.
- `health-worklist.js`: **Work through these** opens the albums of one Health check one by one in
  the normal editor. Every save still goes through review, and a draft is never dropped without
  asking. Albums solved meanwhile are passed over. Closing the editor pauses the run; it ends with
  the session. In the demo library nothing is stored.

## Help

- Help uses a compact **?** button to start only the current page or dialog’s
  read-only tour; there is no topic chooser or automatic start. Scope highlights
  and explanations to that context, including distinct editor/review/chooser help. Use a native modal
  spotlight above existing dialogs, preserving drafts, playback, queue and history.
  Dialog Help and Close share the right-aligned dialog-heading-actions group; the
  circular Close icon uses centered CSS strokes, independent of font metrics.
  Hidden/missing controls get explanatory fallback text; an action inside a closed menu
  points at the menu's button and its text names the route; a setting in another category
  names that category; never enable a feature,
  navigate, fetch data or invoke writes just to demonstrate it. Preserve keyboard
  dismissal, focus/scroll return and close Help on navigation or library replacement.

## Appearance

- Keep document scrolling for the main content. Use thin, translucent native scrollbars throughout the workspace, including the sidebar, queue, lyrics and dialogs; increase visibility on hover/focus and retain native forced-colour fallbacks. Desktop sidebar shortcuts retain scroll-aware edge fades; preserve keyboard focus and mobile overflow.
- A ResizeObserver callback never changes the size of the page directly. Apply the result in the next
  animation frame: on Linux and Windows a new page scrollbar takes up width and resizes what is being
  measured.
- `palettes.css` defines Ocean, Warm, iBroadcast inspired, Apple Music Classic and Amber through named colour
  roles. Forest uses the original fallback colours. Keep palette selection
  (`tagcast-palette`) independent of Light/Dark/Auto (`tagcast-theme`), local to
  the browser, and restore before painting. The Theme disclosure contains both choices; opening it changes
  neither preference. Preserve outside-click and Escape dismissal and focus return.
  Preserve semantic warning/error colours
  and the same audio element when changing appearance.
- The original Powered by iBroadcast SVG is displayed with its original colours and
  proportions. Keep Tagcast's independent identity explicit; do not imply endorsement.
  The sidebar header shows Tagcast with an accent-coloured dot and the small, muted
  Metadata editor & player subtitle directly below the name, alongside the icon.
  Omit the for iBroadcast subtitle. The sidebar footer shows connection status and
  Reload library (or Connect), followed by the original Powered by logo, Settings and
  the neutral version text. Keep account details accessible from the status button.
  Disconnect sits below the Settings categories. Page Help precedes the right panel
  toggle in the header. Keep these controls outside sidebar customization.
  Album artists uses a microphone, Genres a label and Tags a hash icon. One heart
  shortcut opens all three favourite lists.

## Languages

- Interface language: every interface text of the web interface, the Mini Player and the desktop
  shell is translatable; English, Dutch, German, French, Spanish and Japanese ship. Interface text goes through `TagcastI18n.text()` (plain
  text for `textContent`, attributes, toasts, `confirm()`) or `TagcastI18n.html()` inside every HTML
  template (escapes the message and every value; only `TagcastI18n.trusted()` fragments built from
  fixed markup and escaped text stay markup) with keys in `static/i18n/en.json` (namespaced per feature,
  for example `album.*`, `playlistImport.*`, `page.*` for static markup, `common.*` for shared texts);
  static HTML uses `data-i18n` / `data-i18n-attr` and keeps its English text, but never on an element
  whose text or attribute a script also writes. Numbers use `{{x, number}}` or `TagcastI18n.number()`
  and dates `TagcastI18n.dateTime()` (English keeps en-GB formats). English output must stay exactly as
  it was: an English `_one` form may deliberately repeat the old plural wording. Each feature script
  re-renders its visible, read-only views from memory in a `TagcastI18n.subscribe()` listener (no
  requests, no state, focus or timer changes); forms and dialogs with drafts (editor, review, imports,
  cleanup, merge, theme editor, unsaved Settings form) are never rebuilt for a language change. Codes
  for `TagcastI18n.failure()` live under `errors.<code>`. Desktop menus, window titles and native dialogs
  use `desktop.*` texts that `language.js` sends to the main process (`electron/desktop-text.cjs`,
  `userData/interface.json`); English menus keep Electron's role labels. Catalogs are a strict i18next JSON v4 subset:
  flat keys, `{{name}}` / `{{name, number}}`, plural suffixes chosen by `Intl.PluralRules` (`_one`/`_other`,
  French and Spanish also `_many`, Japanese only `_other`; a catalog has every category its language needs),
  no markup or nesting. `manifest.json` marks a language `complete` (offered automatically for a matching
  system language) or `preview` (only by explicit choice). Japanese uses its own font stack, strict line
  breaking, phrase breaking for headings and buttons, no letter spacing and no italics (`:lang(ja)` rules
  at the end of `style.css`).
  Never build sentences by concatenation or pluralize with `=== 1`; never use a global `t`.
  Translation is presentation only: never translate, store or send a label as data. Metadata, device
  names, tags, playlist names, lyrics, settings keys, codes, history, reports, export formats and file or
  folder names (including download fallbacks such as "Unknown Artist") stay unchanged; server placeholders
  such as "Various Artists" and "Untitled album" stay English in data. Never pass the interface language
  to sorting, matching or comparisons. English is always the per-key fallback; a failed catalog keeps
  English and the choice. The choice is stored only in local `config.json` (`interface_language`, via
  `/api/settings/interface`, no other side effects) and cached as `tagcast-language`; the server value
  wins at start unless the page chose later. Switching never reloads and never changes audio, output,
  volume, the queue, drafts, history or iBroadcast; open dialogs keep their DOM. The passive Mini Player
  receives `language`, `labels` and `idle` in its snapshot; metadata fields carry only metadata. Server
  errors may add `code`/`params`; `TagcastI18n.errorText()` translates a known code and otherwise shows
  the English message. Logic never depends on message text.
- `static/i18n.js` (synchronous, right after `themes.js`; `themes.js` must not call it while loading) provides the `TagcastI18n` namespace;
  `static/i18n-en.js` is generated from `static/i18n/en.json` by `tools/build_i18n.py` and is always
  loaded; other catalogs in `static/i18n/` load on demand. `language.js` owns Settings → Interface →
  Language. `src/tagcast/i18n.py` lists the offered languages; `src/tagcast/errors.py` adds optional
  machine-readable error codes beside the English message.
- `tests/i18n.test.cjs` fails on missing or unused keys, missing texts or plural forms in a complete
  language, key-like literals that are not keys and `TagcastI18n.text()` inside HTML templates. For a
  real-browser check, `tools/i18n/text-scan.cjs` opens the screens in Chromium (with
  `mock_ibroadcast.py`) in any shipped language or pseudo-localization (`TagcastI18n.usePseudo()`), and
  `text-compare.py` compares English output between builds or lists text that is still English. A new
  English text needs a translation in every complete language, or that language moves back to `preview`.
