# Independent technical and product review

Date: 2026-12-24. Version: 2.1.0, branch `codex/compilations-artist-credits`, commit `46e29ff`
plus the uncommitted work that was already in the checkout.

This review looked at the code, tests, documentation, Git history, plans and earlier audits.
Confirmed bugs were fixed with regression tests. Architecture changes and new features are
proposals only. Nothing was committed, and no existing uncommitted work was reverted.

Contents: [verdict](#verdict) · [what was fixed](#what-was-fixed) ·
[remaining findings](#remaining-findings) · [architecture](#architecture-proposals) ·
[product ideas](#product-ideas) · [verification](#verification) ·
[not verified](#not-verified)

## Verdict

Tagcast is in good shape for its purpose: a careful editor and player for people who maintain a
large iBroadcast library themselves.

**Strong points**

- Writes are reviewed, sent once, read back, and reported as confirmed, unconfirmed or not sent.
  Few hobby-scale editors are this honest about uncertain results. It is the product's most
  distinctive quality.
- The local server is well defended: loopback only, Host and Fetch Metadata checks, a required
  POST header, a content security policy, and tokens that never reach the page.
- The test suite is large and fast. All translations are complete and checked by a tool.

**Weak points**

- Most bugs found were not in the write path. They were in state that survives an `await`: a
  dialog, queue or history entry that had changed by the time a reply arrived. The shared global
  scope of 74 scripts makes that mistake easy to repeat.
- Error paths were less polished than normal paths: full disks, damaged caches, closing during a
  save, unusual names.
- The interface has grown faster than its guidance. Someone with a messy library gets many good
  tools and little help in deciding what to do next.

Severity below means: **High** wrong data or lost work, **Medium** a feature fails or misleads,
**Low** inconvenience, polish or an unlikely case.

## What was fixed

Almost all of these bugs were in code that is already committed, not in the current
uncommitted work. Behaviour fixes have regression tests. The exceptions are keyboard focus, the
Downloads result lists and contrast: the test harness has no real page, so those were checked in
Chromium.

### High

| Problem | Fix |
| --- | --- |
| Saving a cover, closing the dialog and opening another album could close or overwrite the second dialog. For a disc set, the first album's image could be assigned to the second album. | Progress belongs to one opened dialog (`static/artwork.js`). |
| Stopping the desktop launcher, or pressing Ctrl+C, during a save stopped the server before the read-back. | Both now wait for accepted writes and their read-back, like the Electron app (`server_lifecycle.py`, `desktop.py`, `app.py`). |
| Reloading the library from Settings silently discarded an unsaved editor draft. | The existing "leave without reviewing" question is asked first (`static/settings.js`). |
| Escape, × and Cancel closed the metadata editor without asking and lost the draft (earlier audit: R-15). | They ask first, but only when something really changed. This was your decision after the first version of this review. Chromium closes a dialog anyway after repeated Escape presses, so the key is handled before that (`static/app.js`). |
| Cleanup could offer "Various Artists" as an extra track artist or composer credit. | That proposal is blocked with an explanation (`cleanup.py`). |
| The download guard against local addresses could be bypassed with a URL that Python and the HTTP library read differently (a backslash before `@`). | The guard checks the host that is actually contacted, also after each redirect (`artwork.py`). |

### Medium

| Problem | Fix |
| --- | --- |
| A save or cleanup with many artist names scanned the whole artist table for every name. 500 lookups in 60,000 artists took 13.9 s. | A name index per library copy: 0.03 s (`library.py`). |
| Back could get stuck after an artist was renamed or an album was removed: each press returned to the same page. | The dead history entry is replaced by the page that is shown (`static/navigation.js`). |
| Play next on an artist page queued the albums in reverse order. An existing test had fixed the wrong order in place. | Release order (`static/artist-page.js`). |
| Play all on an artist page queued the remaining albums even when the first one failed or playback had been cleared. | Nothing is added unless the first album starts. |
| A full, read-only or unwritable disk made a download batch fail file by file. | The batch stops with one clear reason (`download_engine.py`). |
| A damaged lyrics cache blocked reading lyrics. | Lyrics are read from iBroadcast and the problem is logged (`lyrics.py`). A lyrics save still refuses to continue if the old cached text cannot be cleared. |
| A failure to store a renewed token could end a working session. | The session continues and a warning is logged (`client.py`). |
| Provider errors sent with HTTP 200 were cached as answers. | They are no longer cached (`sources.py`). |
| Several queue problems: a drag could move another track after the queue changed, Repeat queue could empty the queue, Shuffle could not be turned off after a restart, and a row click ignored that another device was in control. | Fixed separately (`player.js`, `up-next.js`, `queue-memory.js`, `playback.js`, `mini-player.js`). |
| The review did not warn about new artist names in additional credits. | It now does (`static/app.js`). |
| History could keep saying "sent" after the library or session was replaced. | Such an entry becomes "unverified" (`album-merge.js`, `trash.js`, `album-split.js`). |
| A name with an unusual character pair made the metadata export fail. | The value is escaped and the export completes (`metadata_export.py`). |

### Accessibility and polish

- Thirteen dialogs had no accessible name. All dialogs now have one.
- Keyboard focus dropped to the page after selecting an album, choosing a track for the trash,
  rating, liking, changing a tag or switching cleanup category. It now stays on the control.
- Secondary text meets a 4.5:1 contrast ratio. The jump index no longer covers Select.
- Result lists on the Downloads page no longer close every two seconds.
- Favourite albums search ignores accents and spaces, like the Albums search.
- Names such as Æther, Łona and Øya appear under A, L and O in the jump index instead of `#`.
- Two texts pointed to Settings pages that no longer exist. They are corrected in all six
  languages, as are five documentation pages.
- Album pages sort the library once per redraw instead of three times. In Chromium that took one
  redraw from about 150 ms to 65 ms with the largest test library.
- Smaller fixes: accented names typed in a different Unicode form now match, drive roots work as a
  download folder, Windows folder names with accents survive the folder picker, a line of timed
  lyrics after the track's stated end is shown, and a crashed desktop window can be closed without
  a dialog that nobody can answer.

## Remaining findings

Not fixed, because they need a decision, more evidence or a larger change.

| # | Severity | Impact | Effort | Finding and recommendation |
| --- | --- | --- | --- | --- |
| 1 | Medium | Incomplete downloads | Medium | A stream without `Content-Length` that ends early counts as complete (TC-11). First check which headers iBroadcast really sends. |
| 2 | Medium | Slow pages | Medium | An open queue of 10,000 tracks takes about half a second to redraw. Update only the changed rows. |
| 3 | Medium | Slow, heavy page | Small | The Artists tab of the new search shows every match at once. "the" gave 8,000 artists in a synthetic library of 20,000 albums. Use the 200-row window that Albums and Songs already have. |
| 4 | Medium | Stalls | Medium | Queue synchronisation can hold the main server lock during network requests (TC-17), and a slow or offline network folder can do so for downloads (R-11). |
| 5 | Low | Confusing upload flow | Small | When preparation reports that the library changed, the text says to reload but the page's own Reload button stays hidden. This is in the uncommitted upload work. |
| 6 | Low | Two very short tracks | Medium | Experimental gapless playback stalls between two consecutive FLAC tracks of about 2 seconds. After 8 seconds it falls back, but stays paused. Tracks of 3, 5 and 9.5 seconds passed. The oldest version tested behaves the same in current Chromium. |
| 7 | Low | A test tool that cannot pass | Small | `tools/check_browser_csp.cjs` sets the quality in a way the player no longer uses, and its sample is 2 seconds long (see 6). Everything before that step passes. |
| 8 | Low | Sign-in | Small | One failed poll ends a device sign-in attempt (R-01). Retry within the existing time limit. |
| 9 | Low | Accessibility | Small to medium | Jump letters and track links are smaller than 24 px, some labels differ from the visible text, two pages skip a heading level, and links in the light Amber theme have low contrast (2.96–3.65). |
| 10 | Low | Translation | Small | Some update and service-status errors have no code, so they stay in English. |
| 11 | Low | Wording | Small | "See the terminal" is shown in the desktop app, which has none. "Downloaded 1,252 albums" sits next to a sidebar that counts disc sets as 1,200. |
| 12 | Low | Unlikely race | Medium | A file created by another program at the exact target during a download can be overwritten (TC-12). A delayed cache read can replace a newer library copy (TC-18). |
| 13 | Low | Security hardening | Medium | The artwork guard checks an address before connecting, so a hostile DNS server could still change its answer in between. The request would need to connect to the checked address. |
| 14 | Low | Discovery | Small | An artist with more than 25 MusicBrainz matches always falls back to local genres. |
| 15 | Low | Memory | Small | Lyrics and paused import screens can keep an old library copy in memory after a reload. It is bounded, at roughly 190 MB for 240,000 tracks. |
| 16 | Low | Leftover code | Small | Unused: `Library.albums_view`, the old queue-remove path with its CSS, the hidden `#visual-lyrics-follow` switch and parts of the adapted download engine. |

Possible but unproven: empty tag or playlist lists from iBroadcast may be treated as "not loaded",
and one invalid stored playlist member would make the Playlists page fail. Both need a real
response to confirm.

## Architecture proposals

None of these are implemented.

1. **One helper for "is this still current?"** (high value, medium effort). Many scripts write
   their own check on account, library, dialog and request. Nearly every state bug above was a
   missing or incomplete check. A small shared object, captured before an `await` and asked
   afterwards, would prevent the whole group. It can be introduced per feature.
2. **Shorten `AGENTS.md`** (medium value, small effort). It has almost 1,400 lines and mixes hard
   rules, feature history and design detail. Keep about 150 lines of rules and move the rest to
   one document per feature. People and tools will follow a short list more reliably.
3. **JavaScript modules, gradually** (medium value, large effort). Browsers support them without a
   build step, so this fits the project's principles. Start with files that have few links to
   others. The test harness loads scripts into one scope and must change first.
4. **Split `client.py` and `app.js`** (medium value, medium effort). Both combine several unrelated
   jobs in about 2,000 to 2,500 lines. Connection state, library cache and saving are natural
   boundaries.
5. **Faster and more independent tests** (low value, small effort). `tests/test_client.py` takes
   over 110 seconds, mostly real waiting time, and reloads a module in a way that makes other tests
   depend on their order. A replaceable clock would solve both.

I would not adopt a frontend framework, a database or background synchronisation. They would cost
much and weaken what makes Tagcast predictable.

## Product ideas

These are proposals, in the order I would consider them.

1. **Fix later** (small to medium). Tagcast is both a player and an editor, yet they hardly help
   each other. While listening you notice a wrong year or a bad cover. One button in the player
   would put that track on a local list, with an optional short note. Later you work through the
   list in the normal editor. No other iBroadcast client can do this, and it needs no new write path.
2. **Check again for uncertain saves** (small). History honestly says "unverified", but then leaves
   the user with that. A button could read the current values and settle the status without sending
   anything. It would complete the product's strongest promise.
3. **A worklist from Health** (medium). Health shows what is wrong; the user must decide where to
   start. "Work through these" could open the affected albums one by one, remember which were done
   or skipped, and show progress. It combines existing parts: Health, the editor and "then next".
4. **Compare two library exports** (medium). The export already is a complete snapshot. Showing
   what changed between two of them gives a safety net before a large cleanup, and insight into
   changes made by other apps.
5. **Saved cleanup rules** (large). For example: move "feat. X" from titles to credits, or always
   replace one genre label. Always with the existing preview and review, never automatic. Useful
   for people who upload regularly, but it needs careful limits.

A simplification to consider: the sidebar, Settings and Help each explain optional features. A
single "Optional features" page with a short description and one switch each would make first use
calmer.

## Verification

| Check | Before | After |
| --- | --- | --- |
| Python tests | 1,167 passed | 1,187 passed |
| Frontend tests | 971 passed | 997 passed |
| Electron tests | 84 passed, 1 failed | 85 passed, same 1 failed |
| Ruff, release versions, script syntax, generated CSS and translations | passed | passed |
| CI browser regression (`tools/check_library_views.cjs`) | not run | passed |

- The failing Electron test, `update-transfer.test.cjs`, needs a file that is missing from the
  local `electron-updater` installation. I did not download packages, so the updater transfer is
  untested here.
- The new frontend tests were also run against the old code, where they fail as intended.
- Focus, dialogs, Back, downloads, artwork and reload were repeated in real Chromium with a
  synthetic library. Accessibility was scanned with axe on eleven pages.
- All work used mock servers and temporary settings. No iBroadcast account or music provider was
  contacted, and `~/.tagcast` was not touched.

## Not verified

- Behaviour against the real iBroadcast service. Several write formats are undocumented, and the
  mock only shows what the project believes about them.
- Windows and Linux. The Windows folder picker and drive-root fixes are tested through simulated
  input only.
- Safari and Firefox, screen readers, and sound through physical devices.
- An actual signed update from one released version to the next.
- Packaged desktop downloads. No builds were made.
- Timings come from synthetic libraries on one Mac and will differ elsewhere.
