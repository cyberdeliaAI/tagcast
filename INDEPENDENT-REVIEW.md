# Independent technical and product review

Date: 2026-12-24. Version: 2.1.0, branch `codex/compilations-artist-credits`, commit `46e29ff`
plus the uncommitted work that was already in the checkout.

This review looked at the code, tests, documentation, Git history, plans and earlier audits.
Confirmed bugs were fixed with regression tests. After reading the first version, you asked for all
its recommendations to be carried out. That is done, and this version describes the result. The two
exceptions are finding 6, which could not be reproduced, and the parts under
[not verified](#not-verified).

Contents: [verdict](#verdict) · [what was fixed](#what-was-fixed) ·
[second round](#second-round-of-findings) · [architecture](#architecture) ·
[new features](#new-features) · [repository cleanup](#repository-cleanup) ·
[verification](#verification) · [still open](#still-open) ·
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

**Weak points found, and since addressed**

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

Almost all of these bugs were in code that was already committed, not in the uncommitted work
of that moment. Behaviour fixes have regression tests. The exceptions are keyboard focus, the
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

## Second round of findings

The first version listed these as remaining. All are now handled.

| # | Severity | Finding | Result |
| --- | --- | --- | --- |
| 1 | Medium | A stream without a stated size that ends early counted as complete. | The download stays, with a "Check:" note that its size could not be confirmed. |
| 2 | Medium | An open queue of 10,000 tracks was slow to redraw. | Only changed rows are updated. Removing a track went from about 720–840 ms to 150–180 ms, adding one from about 700–800 ms to 55–60 ms. |
| 3 | Medium | The Artists tab of the search showed every match at once. | It uses the same 200-row window as Albums and Songs. |
| 4 | Medium | Queue synchronisation and a slow downloads folder could hold the main server lock. | Queue synchronisation has its own locks, and the folder is checked outside the lock. |
| 5 | Low | The upload page asked for a reload but hid its Reload button. | The button is shown. |
| 6 | Low | Gapless playback stalled between two very short FLAC tracks. | **Not reproduced:** 71 transitions in Chromium without a stall. The code was not changed, because a fix without a failing case would be a guess. |
| 7 | Low | `tools/check_browser_csp.cjs` could not pass. | Repaired; it passes in Chromium. |
| 8 | Low | One failed poll ended a device sign-in. | It retries within the existing time limit. |
| 9 | Low | Small touch targets, labels that differ from the visible text, skipped headings, low contrast in Amber. | Fixed. |
| 10, 11 | Low | Untranslated errors, "see the terminal" in the desktop app, unclear album counts. | Error codes with translations and corrected wording. |
| 12 | Low | A download could overwrite a file created at the same moment; an old cache read could replace a newer library. | Files are published without overwriting, and the newest library copy wins. |
| 13 | Low | The artwork guard checked an address before connecting. | The address that is really connected to is checked as well. |
| 14 | Low | Artists with more than 25 MusicBrainz matches always used local genres. | The limit is 100. |
| 15 | Low | Some screens kept an old library copy in memory. | It is released when the library is replaced. |
| 16 | Low | Leftover code. | Removed. |

An empty tag or playlist list from iBroadcast now also counts as loaded.

## Architecture

1. **One check for "is this still current?"** `still-current.js` captures the account, library and
   request before a wait and is asked afterwards. The page scripts use it instead of their own checks.
2. **A short `AGENTS.md`.** From 1,397 to about 140 lines. The rules per feature are in
   `docs/rules/`, unchanged in meaning.
3. **JavaScript modules, gradually.** 23 of the 89 page scripts are modules with private names. The
   others still share one scope; they can follow when someone works on them.
   `tools/check_scripts.cjs` checks that every shared name exists.
4. **`client.py` and `app.js` are split.** `client.py` went from 1,913 to 361 lines and `app.js` from
   2,332 to 345. Connection, library cache, reading, saving and streaming have their own files.
5. **Faster tests.** `tests/test_client.py` went from over 110 seconds to about 4, and no longer
   depends on test order.

I would still not adopt a frontend framework, a database or background synchronisation.

## New features

All work in six languages, use the existing review before anything is written, and were tried in a
real browser at desktop and phone width.

1. **Fix later.** A flag in the player puts the current track on a local list with an optional note.
   The list is on the Health page and opens the normal editor.
2. **Check again** in Change history reads the current values of an uncertain save and settles its
   status. It never sends anything.
3. **Work through a Health check.** Opens the affected albums one by one in the editor, with progress
   and a "Leave as is" button. Albums you leave as they are are remembered and not offered again.
4. **Compare exports** in Settings → Data & files shows what changed between two metadata exports, or
   between an export and the loaded library. The files stay on the computer.
5. **Saved cleanup rules**, and a new cleanup category that moves a guest such as "(feat. X)" from
   the title to the artist credits. Titles that may name several artists are left alone and listed.
   A rule only prepares a preview.
6. **Optional features** in Settings lists every opt-in feature with a short description, what it
   sends and one switch.

## Repository cleanup

- Removed from the repository: dated internal reports and plans, an unpublished announcement draft
  and unused images. They remain in Git history. The images that the Wiki, website, manual and
  release notes use are still there.
- Old local branches, a stash and three unused branches on GitHub were removed. Everything that was
  not in `main` was first saved in Git bundles, and restoring from them was tested. The archive is in
  a folder next to the repository: `tagcast-archive-2026-12-24`.
- Git history was not rewritten, so a full clone is still about 1.5 GB, mostly old images. Making it
  smaller would break existing clones and links.

## Verification

| Check | Before the review | Now |
| --- | --- | --- |
| Python tests | 1,167 passed | 1,230 passed |
| Frontend tests | 971 passed | 1,031 passed |
| Electron tests | 84 passed, 1 failed | 85 passed, same 1 failed |
| Ruff, release versions, script syntax, generated CSS and translations | passed | passed |
| `tools/check_library_views.cjs` in Chromium | not run | passed |
| `tools/check_browser_csp.cjs` in Chromium | could not pass | passed |

- The failing Electron test, `update-transfer.test.cjs`, needs a file that is missing from the
  local `electron-updater` installation. The same test passes on GitHub, where the package is
  installed.
- The regression tests of the first round were also run against the old code, where they fail as
  intended.
- Focus, dialogs, Back, downloads, artwork and reload were repeated in real Chromium with a
  synthetic library. Accessibility was scanned with axe on the existing pages and on the six new
  screens, in light and dark and at phone width. The new screens have no reported problems.
- All work used mock servers and temporary settings. No iBroadcast account or music provider was
  contacted, and `~/.tagcast` was not touched.
- After this review, the three open Dependabot updates for GitHub Actions were checked and merged.

## Still open

- 66 page scripts still share one global scope (see [architecture](#architecture)).
- The Wiki still names 1.9.9 as the current release and describes parts of the interface from before
  the 2.0.0 redesign. The text for 2.2.0 and the updated guides are prepared and go online with the
  release. Most of its screenshots still show the earlier layout; their captions name the version.

## Not verified

- Behaviour against the real iBroadcast service. Several write formats are undocumented, and the
  mock only shows what the project believes about them.
- Windows and Linux by hand. The Windows folder picker and drive-root fixes are tested through
  simulated input only.
- The new cleanup category and Check again on a real library. They use the write and read requests
  that already existed, but only the mock service has answered them.
- Safari and Firefox, screen readers, and sound through physical devices.
- An actual signed update from one released version to the next.
- The packaged desktop apps with a real library. They are built and start in automated checks on
  macOS, Windows and Linux.
- Timings come from synthetic libraries on one Mac and will differ elsewhere.
