# Tagcast UI redesign brief

Handoff for Claude Code. It collects a layout review of Tagcast v1.9.9 (42 screens), the agreed direction and four mockup screens. Several patterns come from the Tagcast Lite redesign, so both apps end up looking and behaving the same where they overlap.

Work through it in phases. Each phase lands as its own PR.

Suggested location in the repo: `docs/ui-redesign/`. Start with: "Read `docs/ui-redesign/README.md` and do phase 1."

## What's in this folder

| Folder | Contents |
| --- | --- |
| `mockups/` | Rendered target screens for Tagcast, 1440×900 at 2x |
| `mockups/from-lite/` | Tagcast Lite mockups for patterns Tagcast should reuse: sections with jump index, Up next, search and Now playing |
| `current/` | 42 screenshots of Tagcast v1.9.9 as it is today, numbered and named by screen |
| `mockup-source/` | `.dc.html` source of the Tagcast mockups. Not runnable on its own. Read it for exact colours, sizes, spacing and states. `{{...}}`, `<sc-for>` and `<sc-if>` are template syntax. |

### Mockups

| File | Screen |
| --- | --- |
| `mockups/01-albums-selection-mode.png` | New frame: grouped sidebar, compact header, one toolbar, smart filter chips, jump index, selection mode with bulk action bar |
| `mockups/02-albums-browse-mode.png` | Same view outside selection mode, with play on hover |
| `mockups/03-artist-page.png` | Artist page: hero with stats and actions, tabs, albums first, About and Similar in a side column |
| `mockups/04-album-page.png` | Album page: tracks first, About excerpt, Details and Album checks in a side column |
| `mockups/from-lite/lite-albums-sections-and-up-next.png` | Section headers, jump index, cover size and the Up next panel |
| `mockups/from-lite/lite-search-results.png` | Global search results page |
| `mockups/from-lite/lite-now-playing-*.png` | Now playing with Lyrics and Up next tabs |

Interactive versions exist on the design canvas: the Select toggle, checkboxes, clear selection, filter chips, cover size, artist tabs and playing a track on the album page.

## Ground rules

- **Both builds.** Tagcast ships as an Electron app and as a Python/browser version. Every change must work in both.
- **i18n.** Every new or changed string goes through the existing translation system (EN, NL, DE, FR, ES, JA). English stays the source. Layouts must handle German and French strings that run about 35% longer, plus Japanese. No fixed-width buttons that clip text. Pills and chips never wrap.
- **Themes.** Keep the theme system: built-in palettes, My themes, Light/Dark/Auto and the theme editor. New colours map to existing theme slots or get a default derived from them.
- **Sidebar customisation.** Settings > Interface > Sidebar already lets people hide and move items. The new grouping becomes the default. Migrate saved layouts so nobody loses their order or hidden items.
- **Scale.** The library has 19,587 albums, 2,619 album artists, 14,435 track artists, 8,544 composers and 300,528 tracks. Grids and tables stay virtualised. Section headers and the jump index must work with virtualisation.
- **No rewrite.** Read the codebase first and map this brief onto the existing components. Don't change the architecture.
- **Real data.** The mockups contain sample data in a few places. See "Sample data in the mockups" at the end.
- **Accessibility.** Text contrast at least 4.5:1, a visible focus ring, labels on icon-only buttons and every action reachable by keyboard.

## Design tokens

These are the "iBroadcast inspired" dark palette values used in the mockups. Map them to the theme editor slots (Page background, Cards and controls and so on).

| Token | Value | Use |
| --- | --- | --- |
| Page background | `#0d1828` | Main content |
| Sidebar | `#152234` | Sidebar |
| Cards and controls | `#1e2d43` | Inputs, toolbar controls, chips |
| Side cards | `#122034` | About, Details, Similar, Album checks |
| Border | `#2d405b` | Control and chip outlines |
| Divider | `#22344d` | Rules, tab underline track |
| Active nav | `#184e8e` | Selected sidebar item |
| Selected control | `#223d61` bg, `#3f6fa3` border | Pressed toggles, active filter chip |
| Accent text / link | `#9adaf8` | Links, title dot, active states, progress |
| Primary button | `#1d559b` | Play, Play all |
| Player bar | `#0d131a` | Bottom bar |
| Text | `#eceef2` | Primary text |
| Secondary text | `#b0bdcd` | Meta lines |
| Subtle text | `#8d9bb0` | Counts, labels. Don't go darker on these backgrounds. |
| Warning | `#f2c76b` on `#3a2f17` | Health badge, checks that need work |
| Success | `#7fd1a0` | Passed checks |
| Live | `#60ba73` | Connection dot |
| Danger text | `#ffb4ab` | Move to trash in menus and bars |

Type: Inter.

| Role | Size / weight |
| --- | --- |
| Page title | 30 / 700, tracking -0.02em, accent dot after the title ("Albums.") |
| Hero title (artist, album) | 40 to 42 / 700 |
| Section and card headings | 14 to 20 / 700 |
| Body, table rows | 13 to 14 |
| Meta | 12 to 13 |
| Group labels | 11 / 600, uppercase, tracking 0.08em |

Layout: sidebar 248 px, player bar 84 px, content padding 32 px, side column 280 to 340 px. Radii: controls 8, side cards 12, covers 6 to 8, chips and pills fully rounded.

## Shared with Tagcast Lite

Build these so they look and behave the same in both apps. Share code where the stacks allow it, otherwise share the spec.

- Sort key: strip leading punctuation and quotes, case-insensitive, locale collation, natural number order, optional "ignore leading The".
- Initials for placeholder avatars: same rule, so `"Jack" Haney` gives "JH", not `"H`.
- One duration formatter: `m:ss` for tracks and `h:mm:ss` only above an hour. Totals in summaries are "18 hr 35 min".
- Section headers with a jump index, and cover size S/M/L.
- Up next panel, Now playing layout, player bar and the global search page (`mockups/from-lite/`).

## Phase 1: quick fixes

Small and independent. One PR is fine.

- [ ] **Sort keys and initials** for albums, album artists, track artists, composers and playlists. `"Weird Al" Yankovic` now sorts first (`current/01`, `current/04`). Placeholder tiles show `"H`, `"C`, `"M` and `?` (`current/18`, `current/19`).
- [ ] **One duration formatter.** The same track shows 2:38 in the album table and queue but 2:37 in the player. Also 5:54 against 5:53 and 4:40 against 4:39. One place rounds and another floors.
- [ ] **Duration style.** Playlist cards show "18:35:27" and playlist detail "1:56:17". Use the shared formatter.
- [ ] **File size and dates.** "226,598,710 bytes" becomes "226.6 MB" (`current/37`). "07/04/2022" is ambiguous. Use the locale's date format with the month as a word, so it can't be read as 4 July or 7 April.
- [ ] **Consistent counts.** Overview shows 22,236 albums while everywhere else says 19,587. It shows 13 playlists while the sidebar and Playlists say 11 (`current/25`, `current/31`). Decide what each number counts (album discs, merged sets, folders or system lists) and label it.
- [ ] **Chart ticks.** The Uploads per year axis shows 175,001 and 87,501 (`current/26`). Use round tick values.
- [ ] **Loading state.** During loading every count shows 0 ("0 album artists", "Showing 0 of 0") (`current/35`). Show a dash or skeleton until data arrives.
- [ ] **Recently played** shows "Masayoshi Takanaka · Masayoshi Takanaka" (`current/30`). Show the album artist only when it differs from the track artist.
- [ ] **Album page second line.** Under every track it shows `"Musical Mike" Kieffer`, while the queue shows `"Weird Al" Yankovic` for the same tracks (`current/10`, `current/17`). Find out which field that line shows. Label it, or show it only when it differs from the album artist.
- [ ] **Active nav height.** The active "Now playing" item is taller than other active items (`current/17`).
- [ ] **Back label.** On the artist page the button says "Back to "Weird Al" Yankovic" while you're on that artist (`current/14`). Phase 2 replaces back buttons with the breadcrumb. Fix the label until then.
- [ ] **Right panel tab** "Playlist" is the play queue (`current/36`). Rename it "Queue" until phase 2 moves it.
- [ ] **Repeated footer.** "Your collection. Your choices." and the sources line repeat on Tags, Decades, Downloads, Uploads and Playlists. Move them to About.
- [ ] **Visualiser label.** In the full-screen player, "Off · Artwork" reads unclearly. Use "Visualiser: Off" (`current/39`).

## Phase 2: frame

Mockups: `01`, `02`.

### Sidebar

- [ ] Default groups:
  - **Listen:** Now playing (with an equaliser icon while playing), Favourites, Recently played, Playlists.
  - **Library:** Albums, Artists, Tracks, Browse.
  - **Manage:** Health (warning badge), Overview, Change history, Uploads, Downloads.
  - That makes 13 items instead of 20, so the sidebar fits without scrolling on a 14-inch MacBook (`current/25` shows it scrolling now).
- [ ] **Artists** merges Album artists, Track artists and Composers. Inside the view, a role switch picks Album artists, Track artists or Composers.
- [ ] **Browse** holds Genres, Tags, Years, Decades, Upload folders, Date uploaded and 1001 Albums as tabs (phase 7).
- [ ] **Health** gets a badge with the number of smart checks that currently report problems.
- [ ] **Global search** at the top of the sidebar ("Search everything", ⌘K). It opens the Lite search results page pattern: tabs, top result, songs, artists, albums and playlists. Today every page only searches within itself.
- [ ] **Footer:**
  - connection status "Live · Cyberdelia · iBroadcast" with the dot (moved from the top bar).
  - "Reload library", Help and Settings.
  - Disconnect moves into a connection menu on the status line.
  - The version number moves to Settings > About.

### Top bar

- [ ] Sidebar toggle, breadcrumb and details panel toggle only.
- [ ] Language and Theme move to Settings. A Light/Dark/Auto quick switch may stay in the connection or account menu.
- [ ] The breadcrumb drops "Workspace" and always ends with the current item: Playlists / De Week van de Jaren 60 - B-kantjes. Artists / "Weird Al" Yankovic.
- [ ] The breadcrumb replaces the separate back buttons ("← Back to Decades", "← Playlists", "← Back to …").
- [ ] It never wraps to two rows. `current/36` shows it breaking with the right panel open.

### Page headers

- [ ] One row: title with the accent dot, the count inline and actions on the right. "Albums. 19,587 albums · 300,528 tracks".
- [ ] Drop the eyebrow and the explanatory sentence on list pages ("A little order. One album at a time.", "Explore your collection by artist…"). Move those texts into the onboarding tour and the help panel, which already exist (`current/09`).
- [ ] Pages where the text is content keep it: Overview, a decade detail and 1001 Albums.
- [ ] Result: on Album artists at 1440×900 you see at least two full rows of cards instead of one (`current/01`).

### Player bar

- [ ] Lite layout:
  - **Left:** cover (opens Now playing), title, "artist · album" links, Favourite and Dislike.
  - **Centre:** controls with a full-width progress bar (max 620 px) under them. The current pill squeezes the scrubber to about 180 px.
  - **Right:** format pill, Lyrics, Up next, Output device, volume and full screen.
- [ ] The third line "File: FLAC · Stream: MP3 128 kbps" becomes a pill: "FLAC · Original". If the stream differs from the file, show both ("FLAC → MP3 128"). The tooltip spells it out.
- [ ] "Devices" from the Now playing page moves to the Output device button.

### Right panel

- [ ] Becomes a Details panel only: track and album metadata, as in `current/37`. The queue moves to the Up next panel (phase 6).
- [ ] Below about 1200 px it overlays the content instead of squeezing it.

## Phase 3: lists, smart filters and selection

Mockups: `01`, `02`. Current: `current/01` to `06`, `18`, `19`, `30`.

- [ ] **One LibraryToolbar** on Albums, Artists, Tracks, the Browse tabs, Playlists, Recently played and 1001 Albums:
  - filter field.
  - Sort dropdown plus a direction button ("A to Z", "Oldest first").
  - cover size S/M/L, grid/list.
  - Remove the per-page "Continuous scroll", "24 per page" and "50 per page" controls. Scroll versus pages becomes one setting in Settings > Interface.
- [ ] **Smart filter chips** under the toolbar replace the Filters dropdown.
  - Albums: All albums 19,587, Missing genre 1,879, Artist without image 892, Missing composer 17,502, 1–2 tracks 289, Possibly incomplete 464, Duplicate tracks 192, Named editions 3,190.
  - Artists: All, Without image 400, Favourite artists 7.
  - One chip is active. The row scrolls horizontally when it doesn't fit.
- [ ] **Section headers and jump index** (letters for name sorts, years or decades for year sorts). The same component as Lite.
- [ ] **Selection mode:**
  - A Select button in the header turns it on.
  - Checkboxes only show in selection mode. Today every cover always has one.
  - Selected covers get an accent ring.
  - A floating bar shows "N albums selected", Tag…, Edit…, Merge…, Add to playlist…, Download…, Move to trash… and clear.
  - Esc leaves selection mode. Shift-click selects a range.
  - "Select all N matching" in the bar replaces "Select loaded albums (60)" and the hint link.
- [ ] **Album cards:** title on two lines with a tooltip and meta on one line ("1983 · 12 tracks"). Play appears on hover. Add to queue and the rest move to the context menu. Today every card carries a button row (`current/07`).
- [ ] **List view:** give Album artist enough width to stay on one line and ellipsis long genres. Rows about 48 px (`current/06`).
- [ ] **Artists:** smaller round avatars and a denser grid. Composers default to list view: 8,544 entries, mostly with one album, give a wall of initial tiles today (`current/19`).

## Phase 4: artist page

Mockup: `03`. Current: `current/14` to `16`.

- [ ] Hero:
  - round photo (initials fallback).
  - eyebrow with roles ("Artist · album artist and track artist").
  - name with a favourite button.
  - "18 albums · 246 tracks" and the iBroadcast rating inline.
- [ ] Actions: Play all, Shuffle, Queue ▾ (Add to queue, Play next), Edit artist… and •••.
- [ ] Tabs: Albums (count), Tracks (count), About and Similar (count).
- [ ] **Albums tab:** a small toolbar (Sort: Year, direction, Select) and the grid straight away. A side column holds About (clamped to four lines with "Read full biography", which opens a side sheet) and Similar in your library (compact rows with cover, album, artist and play, plus Refresh and the Last.fm credit).
- [ ] Today the albums start around 620 px down because of two collapsibles and a full toolbar. In the mockup they start at about 360 px.
- [ ] Optional: group albums by release type (albums, compilations, live) when iBroadcast or MusicBrainz data has it.

## Phase 5: album page

Mockup: `04`. Current: `current/10` to `13`.

- [ ] Header:
  - cover 220 px.
  - eyebrow "Album", title, artist link.
  - "1983 · 12 tracks · 33:04 · FLAC".
  - genre chips and "+ Tag".
- [ ] Action row: Play, Shuffle, Queue ▾, Edit and ••• (keep the current menu: Check album lyrics, Add to playlist, Import lyrics, Download album, Compare track list, Split album, Move to trash). Favourite and rating stars sit at the end of the same row instead of on their own line.
- [ ] Two columns. Tracks on the left. A side column on the right holds:
  - **About this album:** a short excerpt with "Read full review" opening a side sheet. Today the expanded text pushes the tracks a full screen down (`current/11`).
  - **Details:** Released, Disc, Format, Size, Uploaded and Plays. This content comes from the right panel's Details tab.
  - **Album checks:** the smart checks for this album (Genre, Year, Cover, Artist image, Composer and Lyrics). Each shows a status and, where it applies, an action that opens the existing tool (Fix…, Check, Compare track list…). The header shows "N to fix".
- [ ] Track table: the same now playing and hover states as Lite (accent title and equaliser icon for the playing row, play icon plus favourite and options on hover).
- [ ] Below the tracks: "12 tracks · 33:04 · FLAC · disc 1 of 1".
- [ ] Columns wrap to one on narrow windows.

## Phase 6: Now playing, Up next and search

Reference: `mockups/from-lite/`. Current: `current/17`, `36`, `38` to `42`.

- [ ] **Up next panel** from Lite replaces the right panel's queue tab and the full queue table on Now playing. It has:
  - a Now playing section, Next with count, duration and Clear.
  - drag to reorder.
  - Save queue as playlist.
  - "Clear queue & stop" in a menu instead of a red outlined button.
- [ ] **Now playing** uses the Lite layout:
  - cover, then title, artist, album and year grouped beside it.
  - chips and composer.
  - an optional small visualiser.
  - a side panel with Lyrics and Up next tabs. It opens on Up next when the track is instrumental or has no lyrics, so there's no large empty lyrics card.
  - Keep "Edit tags…" and "Add to playlist…". Tagcast is an editor.
- [ ] **Full-screen player** stays as it is (Cover, CD, Vinyl, Lyrics and visualiser). It's the strongest screen. Only the label fix from phase 1 applies.
- [ ] **Search page** from Lite (`lite-search-results.png`): tabs with counts, a top result, songs with "via album artist" labels, artists merged across roles, albums and playlists.

## Phase 7: Browse and Health

Not mocked. Use the patterns above.

- [ ] **Browse** page with tabs: Genres, Tags, Years, Decades, Upload folders, Date uploaded and 1001 Albums.
- [ ] One card component for genre, tag, year and decade: the name on its own line and one meta line ("1,467 albums · 22,041 tracks"). Decades are centred today and years left-right aligned (`current/22`, `current/23`).
- [ ] Merge Release year and Decades into one Years tab with decade sections. The decade detail keeps its description, "Surprise me again" and "Play random album" (`current/24`).
- [ ] **Health** page:
  - the Metadata health bars from Overview plus the smart filter counts.
  - each row opens the matching filtered Albums or Artists view.
  - Clean up metadata… and Artist cleanup… live here.
- [ ] **Overview** keeps the stats, account, formats, uploads per year and most played.
  - The service status card shrinks to one line ("All five services operational · checked 21:59") with details on demand. Today it shows three timestamps and a paragraph.

## Phase 8: playlists, settings and smaller pages

Current: `current/31` to `34`, `07`, `08`, `28`, `29`.

- [ ] **Playlists overview:** search plus one "New ▾" menu (Playlist, Folder, Import CSV, From URL) instead of five buttons. "Paused imports" only shows, as a chip with a count, when there are paused imports.
- [ ] **Playlist detail:** use the CollectionHeader from the album page. Play and Shuffle are primary. Edit, Reorder tracks and Add current queue move into Edit mode or •••. Delete playlist moves into ••• with a confirmation. Today it sits in red next to Play (`current/32`). The breadcrumb includes the playlist name.
- [ ] **Settings** stays a page with section navigation. That works well and Lite will copy it.
  - Appearance shows themes as preview tiles. The 15-item Theme dropdown in the top bar goes away (`current/07`).
  - Language lives under Interface, which it already does, and leaves the top bar.
- [ ] **Downloads and Uploads** stay as they are, without the repeated footer. Give the disabled "Review download" button enough contrast to read as disabled rather than broken.

## What to keep

These work well. Don't redesign them, just align them with the new frame:

- full-screen player.
- Settings page with section navigation.
- theme editor with hex values and JSON import and export.
- onboarding tour.
- 1001 Albums.
- Similar in your library.
- the smart filter set.
- the album ••• menu.
- Queue ▾ (Add to queue, Play next).

## Acceptance checklist (every phase)

- [ ] It matches the mockup layout and tokens within reason, with real artwork and data.
- [ ] It works in the Electron build and the browser version.
- [ ] It works at 1440×900 and in a narrow window (about 1000 px). Panels overlay or wrap instead of clipping, and the top bar stays on one row.
- [ ] All new strings are translated keys. Check the layout in Dutch, German and Japanese.
- [ ] Custom themes and the sidebar customisation keep working after the update.
- [ ] Text contrast is at least 4.5:1. Focus is visible. Esc closes panels, sheets and selection mode. ⌘K searches.
- [ ] Every icon-only button has an aria-label or tooltip.
- [ ] Large views stay smooth: albums grid, artists and composers, the tracks table, with section headers and the jump index on.

## Sample data in the mockups

Don't copy these values. Use real data.

- Covers are flat colour tiles and the artist photo is an initials avatar.
- The About texts on the artist and album page are short placeholder summaries, not TheAudioDB text.
- "Plays" in Details is a placeholder.
- In Album checks, the Composer status ("Missing on 12 tracks") and the Lyrics status ("Not checked yet") are examples.
- "7 Apr 2022" is one reading of the ambiguous "07/04/2022" from the current Details panel.
- The Health badge "6" counts the smart filters in `current/05` that report a problem.
- Album titles and years for "Weird Al" Yankovic, the track list with durations and the Similar list come from the current screenshots.
