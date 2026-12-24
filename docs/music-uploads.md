# Music uploads: engine and integration notes

Available in Tagcast 1.2.0 as an optional feature, disabled by default. The reviewed
v3 engine remains in `src/tagcast/uploads.py`; `music_uploads.py` adds account/session
binding, background preparation, single-use reviews and bounded API responses.
The same page is shared by browser and Electron. No real uploads were made during
integration testing by the agent; synthetic files and a fake upload service were used.
The user subsequently reported two complete albums uploaded successfully and visible
in both iBroadcast and Tagcast. This does not establish every error/recovery behaviour.

## Using Uploads

1. Open **Settings → Data & files → Music uploads**, enable the option and **Save changes**.
2. If upload permission has not been granted, choose **Approve upload permission…**
   and sign in again on iBroadcast. This adds the optional `user.upload` scope; it
   does not upload music or reset preferences. After approval the button is hidden
   and Settings confirms that permission is approved.
3. Open **Uploads** in the sidebar. In Electron, choose files or a folder with the
   native picker or drop files or multiple album folders onto the drop area.
   **File and folder paths** can also be expanded for manual entry.
   In browser mode, enter complete paths on the computer running Tagcast, one per
   line. A folder includes its non-hidden subfolders.
   Optionally choose **Check albums** to inspect tags, artwork and disc numbering
   locally. Close the report to keep the selection or run the check again after
   correcting files in your own tag editor.
4. Choose **Prepare & review**. Tagcast reads only your selection, gets the supported
   formats and current remote MD5 list, and compares eligible tracks against the
   loaded library. Review the [matches and replacement choices](#comparing-copies)
   before starting. This does not send audio. Up to 100 chosen paths and 1,000
   discovered files are accepted per review, with at most 1.5 GB per file.
5. Review the filenames and choose **Start uploads**. Only files marked **Ready to
   upload** are sent, one at a time. The reviewed selection stays locked until you
   choose **Change selection**. Reviews expire after 15 minutes or a library change.
   Before sending the first file, Tagcast checks a fresh remote MD5 list again and
   skips reviewed files that are now present. If that check fails, no audio is sent
   and a new preparation/review is required.
6. **Pause after this file** waits between files. **Stop** cancels preparation or
   interrupts a transfer where possible. A file already sent may still arrive.
   No uncertain upload is automatically repeated. Recent accepted and uncertain
   outcomes remain protected across new reviews in the same upload session, even
   when iBroadcast's MD5 list has not caught up. Check iBroadcast before starting
   a new session for an unresolved file.
7. Use **Reload library** after processing to see new music. Processing time belongs
   to iBroadcast; Tagcast does not automatically reload the library or disturb playback.
8. After a fully successful upload, the old path selection is cleared. Results remain
   visible until **New upload**. Failed, uncertain or incomplete results retain the
   selection for inspection; changing it never resends files automatically.

Files are grouped by source folder. **Uploaded** means a strict upload acknowledgement
or subsequent MD5 confirmation was received. The additional uploaded-file list check
is described under **Details**; a delayed list entry does not undo a successful
acknowledgement. **Needs checking** is reserved for genuinely uncertain uploads and
always retains the warning to check iBroadcast before preparing again.

Recent outcomes are kept only in RAM for the captured account and upload session,
separate from the persistent local hash index. Changing the selection, clearing
results or visiting another page does not clear them. A fresh native MD5 listing
releases the remembered entry once membership is confirmed. Disconnecting,
disabling uploads, replacing the account/session or restarting Tagcast clears this
guard. It is bounded to 10,000 unlisted MD5 outcomes: preparation stops before
exceeding the limit instead of silently forgetting accepted or uncertain files.
Remembered uncertain files remain **Needs checking**, not **Uploaded**.

If iBroadcast returns the machine-readable `storage_limit: true` flag, the whole
upload task stops before sending subsequent files. Earlier uploads are still
checked against a fresh MD5 list. A clear refusal leaves the current file failed;
a contradictory/missing result or a 429/5xx response retains uncertainty. Remaining
files are **Not sent**. Freeing storage never resumes the job automatically;
prepare and review a new selection explicitly. Ordinary file refusals still affect
only their own file.

Uploaded copies use the original local files and embedded metadata. Local music files
stay untouched. Changing tags changes the MD5, even if the recording sounds identical.

### Comparing copies

**Check albums** shows possible matches from the library already in memory. Open
a track to compare the two versions. **Prepare & review** checks again, even if
you skipped album inspection. Identical files, repeats in the selection and previous
uncertain outcomes keep their existing upload safeguards.

- **Keep existing** is the default for possible matches. It skips that local file.
- **Replace with local FLAC** includes the file in the reviewed upload. FLAC is a
  good upgrade from MP3 when the source was lossless. Converting an MP3 to FLAC
  cannot restore lost detail. Tagcast does not listen to or compare audio samples.
- **Select suggested FLAC upgrades on this page** selects only the unambiguous
  MP3-to-FLAC suggestions on the visible page. Adjust any track or choose **Keep
  all matches on this page**. Other pages keep their choices.
- **Upload anyway** is available for uncertain matches. Compare versions first.
  This choice carries the same risk of automatic replacement and offers no
  assisted removal of the earlier copy.

Tagcast compares active tracks using the album and track titles, artist, album
artist, track number, disc and duration. It keeps version labels and uses the
library's disc decoding for combined sets. Conflicting years, a duration difference
over two seconds, missing key details, ambiguous matches and incomparable formats
require manual comparison. Different spellings, missing tags or edits in iBroadcast
can hide a match. The local comparison cannot predict every provider decision.

**Replace** is an upload followed by verification. The account's
[iBroadcast Duplicate Checks](https://play.ibroadcast.com/) can move an earlier
copy to Unavailable Files during processing. See also the
[iBroadcast upload guide](https://help.ibroadcast.com/uploading-music).
Tagcast leaves those settings alone. A new copy may have a different track ID.
Do not assume playlists, ratings, play counts or edits will transfer.

After processing, choose **Reload library**. If the confirmed upload is present
and the old track is gone, the result shows that replacement was verified. If
both are still active, **Review old copies on this album** opens the normal
album trash confirmation for the verified old copies you chose to replace.
Cancel to leave them in place. Check the results before choosing **New upload**,
which clears the in-memory comparison. Restarting Tagcast also clears it.
No automatic trash operation or permanent deletion is performed by Tagcast.

### Optional album check

Selecting files or dropping folders only updates the path list. **Check albums**
reads the selection once. Choose an album, expand a track to inspect the tags and
relative filename, or use the image selector and click the cover to enlarge it.
The image number in a track's details refers to that selector. Separate images in
selected folders, including common artwork subfolders, are labelled separately.
Choosing individual audio files does not grant access to neighbouring artwork.

The check groups albums by folder, keeping separate editions apart. It recognises
disc folders such as `CD1` and `Disc 02`. A folder number is a display hint when a
disc tag is missing. A conflicting embedded disc number takes precedence. Track
numbering starts independently on each disc. Missing positions can also indicate
a partial selection. Matching artist, title, album and track number on different
discs is a reason to compare the versions, never a reason to omit either file.
Tracks with different artists are normal on a compilation.

The report is advisory. It never writes tags, starts the upload review timer,
creates a hash index, calls a provider, changes the selection or approves a file.
Changing the selection, closing the report, leaving Uploads or preparing a review
discards it. **Prepare & review** always checks the current files, supported types
and remote MD5 membership independently.

The local reader supports FLAC, MP3, M4A, Ogg, Opus, WAV, AIFF and WMA among
other formats. Its format list is independent of iBroadcast. A file the reader
cannot inspect can still be prepared. The check accepts 1,000 audio files and
1,000 images. Reads are bounded per file. JPEG, PNG, GIF and WebP previews are
limited to 15 MiB per image and 24 MiB of distinct image data per report.
Embedded images are compared byte for byte, so two encodings can look identical.

The Python reader in `src/tagcast/_vendor/tinytag.py` comes from TinyTag 2.1.2
(`tinytag-2.1.2-py3-none-any.whl`, SHA-256
`1a6b7b19c59ac4846b2446ec7a85cfaa17fbee6970592eaa5926702c261bad69`).
Only a Ruff directive was added. The MIT notice is included alongside the reader
and in the native build licenses. No extra installation step is required.

### Privacy and lifetime

The optional permission is requested only while Music uploads is enabled. Disabling
it stops the task and hides the sidebar entry, without disconnecting your account.
The current OAuth grant may still include the scope until you revoke/reapprove it
on iBroadcast. No credentials are exposed to the renderer or file picker.

Preparation sends no audio. Starting sends the selected audio bytes and a relative
`file_path` label (folder/filename) to iBroadcast, together with the existing app
identity and authorization. Absolute local paths, cached file MD5s and file identity
stay in `upload-hashes.json` in the private Tagcast settings directory. They are not
written into music folders. The remote MD5 list is read for matching and confirmation.
Selections, review IDs, recent upload outcomes and job results are memory-only and disappear when Tagcast
stops. Navigating to another page keeps an existing task running, but stops its
page-local status polling. Disconnecting, replacing the account or shutting down
stops it. Opening Uploads never scans or starts a transfer. No watch-folder/sync or
remote deletion protocol is used.

## Which iBroadcast route

There are two upload routes. Tagcast uses the first.

| Route | Auth | Status | Used by |
| --- | --- | --- | --- |
| `POST upload.ibroadcast.com` | OAuth bearer token, `user.upload` scope | Documented permission; request shape from ibroadcast-python 2.0.1 (`iBroadcast.upload`, `_download_md5s`) and community uploaders | ibroadcast-python, community uploaders; the desktop app uses it for its MD5 list |
| `PUT/DELETE sync.ibroadcast.com/directory/{uuid}/files/{md5}` | Legacy `user_id` + `token` from an email/password `status` login | Observed only, in the official desktop app 1.0.0-beta1 (Electron); not publicly documented | Official desktop app folder sync |

The sync route is not used because it needs the legacy password login (Tagcast signs in
with OAuth device code only), is undocumented, and its `DELETE` removes library tracks
when a local file disappears. That conflicts with Tagcast's explicit, reviewed writes.

### Protocol as implemented

- **MD5 list:** `POST` with an empty `application/x-www-form-urlencoded` body. Accepted
  answer: `{"result": true, "md5": [...]}`.
- **Upload:** `POST multipart/form-data` with fields `client`, `version`, `file_path`,
  `method` and the audio in field `file`.
- **Confirmation:** only `result: true` with a message matching
  `(TRACK_ID) uploaded successfully` counts as sent. `result: false` or another 4xx is
  a refusal. 429, 5xx, a dropped connection after audio was sent, and any other answer
  (including `result: true` without that message, or non-JSON) are **uncertain**.
- **Redirects are never followed** (`allow_redirects=False` on both requests), because
  `requests` would otherwise send the file again by itself, outside the stop and
  session checks. A 3xx answer to an upload is uncertain (the file was sent once); a
  3xx answer to the MD5 list is an error and is not retried.
- **Supported types:** explicitly request `status` with `supported_types: true`,
  then parse its `supported` list (`[{"extension": ".flac", ...}]`). The current
  service omits this list without that request flag. This was verified with a
  read-only live request on 31 October 2026 and matches the official desktop app's
  API request. Preparation fails closed if the list is missing; errors identify
  the failed preparation step without exposing provider details or credentials.
- **Limit:** 1.5 GB per file (help center).

## What MD5 can and cannot tell

iBroadcast lists the MD5 of each uploaded file. The MD5 covers the complete file, so it
recognises **byte-identical files only**. The same recording with different tags,
artwork or encoding has a different MD5 and is planned as new. "Already in iBroadcast"
and "duplicate" in a plan mean "an identical file", nothing more.

Absence from the list does not prove that an upload failed: how quickly iBroadcast
lists a newly received file is not verified. Likewise, how iBroadcast treats an
incomplete or cut-off request is not verified. The engine therefore makes no promises
about either and reports such files as uncertain.

## Engine behaviour

- **Scan** (`scan`): explicit files/folders only. Regular files; hidden entries
  (including macOS `._` AppleDouble files) and links are skipped and never followed.
  Other files in chosen folders are counted, not listed. At most 100,000 files.
- **Plan** (`plan_uploads`): checks every file again, because it can change after the
  scan: file type, regular file (not a link), current size against the empty/1.5 GB
  limits. States: `new`, `uploaded` (identical file already listed), `duplicate`
  (identical file selected twice), `empty`, `too_large`, `unreadable`, `not_regular`,
  `unsupported`. Reads files to hash them; sends nothing.
- **File identity:** size, modification time, inode and (outside Windows) change time,
  recorded at planning. Files are opened without following links (`O_NOFOLLOW`
  where available) and must keep the same identity while being read.
- **Hash index** (`HashIndex`): MD5 per local path, reused only while the identity
  matches, so a replaced file with the same size and time is read again. Stored as
  `upload-hashes.json` through `Studio._read` / `Studio._write`, in the Tagcast folder,
  never inside a music folder (the official app writes `.ibsync/` there). Bounded to
  200,000 entries.
- **`file_path` label** (`path_label`): `relative` by default, starting at the chosen
  folder's own name (`Music/Artist/Album/01.flac`), so home folders and drive layout
  stay local. `absolute` matches the official apps.
- **Before sending** (`check_unchanged`, `MultipartBody`): the path must still be the
  planned regular file with the same identity; otherwise the file fails without any
  request. The opened file is checked again, and while sending, the audio must match
  the planned size and MD5. A mismatch or a stop abandons the request before its
  closing boundary.
- **Transfer** (`UploadService`, `Transfer`): streamed body with a known
  `Content-Length`. Requests go through `StudioClient._with_fresh_token`, so the shared
  OAuth refresh gate applies. Each request checks the stop flag and `valid()` first,
  including the resend after a token refresh. Its sockets are tracked once connected
  (direct and HTTP proxy connections), so a stop attempts to cut off the request.
  See the Windows and connection-phase limits below.
- **Job** (`UploadJob`): one file at a time; pause waits between files.
  - Before the first audio request, a fresh MD5 listing skips reviewed files now
    present and can confirm remembered uncertain files. A failed pre-upload check
    leaves all queued files `not_sent`. This narrows the review/start window but
    cannot prevent another client uploading the same bytes immediately afterwards.
  - An uncertain answer is **never resent**. The engine checks the MD5 list after 2 s
    and 6 s: listed → `confirmed`; not listed → `uncertain`, and the job continues.
    If that check itself fails, the job ends and the remaining files are not sent.
  - A refusal fails that file; the job continues.
    The structured storage-limit flag is an account-wide exception: no subsequent
    audio is sent, earlier outcomes are read back, and a new explicit review is needed.
  - No connection before any audio left the computer → `failed` ("Not uploaded"),
    job ends. A rejected token or permission → `failed`, job ends.
  - A stop or session change before any audio was sent → `stopped` ("Not sent").
    After audio was sent → `uncertain`, never "not uploaded".
  - Every file ends in a final state: `sent`, `confirmed`, `uncertain`, `failed`,
    `stopped` or `not_sent`.
  - After the last file, one fresh MD5 list is read back. `sent` files are marked
    verified when listed; `uncertain` files that are listed become `confirmed`.

## Known limits

- **DNS lookup:** the system resolver looks up the host name before any connection.
  Neither the request timeouts nor a stop bound that lookup; how long it can take
  depends on the operating system's resolver settings. There is no guaranteed upper
  limit from Tagcast's side.
- **Connect and TLS handshake:** a stop cannot cut these off, because a socket is
  tracked only once it is connected. The 15-second connect timeout applies per socket
  operation and per address tried, not as a total for the phase. After the phase ends,
  the stop takes effect before any request data is sent.
- **Read timeout:** 600 seconds per socket operation while waiting for an answer, not
  a total. On Windows, a stop cannot wake an already blocked read from a silent peer;
  the current request may wait for a reply, remote closure or this timeout. No later
  file is sent and no ambiguous upload is retried. A clear late acknowledgement can
  still confirm the file already sent. Stop may therefore remain pending on Windows.
- **SOCKS proxies** are not tracked (they need PySocks, which Tagcast does not ship).
- **Windows:** file identity uses size, modification time and file index, without a
  change time.

The Windows blocked-read limit was reproduced in both Python 3.11 and 3.13 CI.
The regression checks prompt interruption on POSIX, and on Windows releases a
delayed ambiguous reply after Stop to verify uncertain state, no read-back retry
and no second upload. See [urllib3's independent report](https://github.com/urllib3/urllib3/issues/5337).

## Integration boundaries

- `Studio.music_uploads` captures the client, account, session and a generation. A
  late preparation cannot publish into another session. Review also captures the
  loaded library identity and a monotonic expiry. Start consumes its server-side
  random review token before the worker can send audio.
- Local inspection uses `POST /api/uploads/check` with paths, session and a check
  ID. `POST /api/uploads/cancel-check` only stops the matching check. The bounded
  report is returned once and never included in status polling.
- `upload_comparison.py` compares local tags with the loaded snapshot. The
  account's normal status response can reject a known stale snapshot. A reviewed
  match defaults to `kept`. Only `POST /api/uploads/choose` can include one in
  the plan. Choices are indexed on the current page and rotate the review token
  without extending its deadline. Before sending any selected match, the job
  checks the library revision, owner and combine setting after its MD5 check.
- `POST /api/uploads/review-copies` prepares a single-use review for up to 500
  old tracks on one album. A new track ID from a successful upload, verified
  MD5 membership, a reloaded library and matching old and new metadata are required.
  The existing `/api/trash` action consumes this approval, downloads a fresh
  library and rechecks both copies before sending. Read-back verifies that the
  new copy remains and the reviewed old copy is no longer active.
- API: `GET /api/uploads?session=…&page=…`; explicit POST actions `prepare` (paths),
  `start` (review token), `pause`, `resume`, `stop`, `clear` (all session-bound).
  The existing Host, GET Fetch Metadata and POST `X-Tagcast` guards remain intact.
  Responses show 50 files per page, counts and status; no absolute file paths,
  hashes, file identities, tokens or complete service URLs are returned.
- Preparation and uploads use background workers; Studio's state lock is never held
  while scanning, hashing, waiting for sockets, or transferring. Hash-index writes
  are serialized. Stop signals session validity immediately and aborts sockets off
  the request thread. The existing upload engine handles the transfer outcomes.
- `uploads.js` owns presentation only. It never changes the player queue, stream
  settings, Gapless engine, metadata drafts, or save/review semantics. One status
  poll runs only while the Uploads page is visible and work is active.
- `electron/upload-picker.cjs` accepts only `files` or `folder` from the trusted
  main frame. It does not expose arbitrary dialog options, file reads or general
  IPC. Cancellation, reload, remote frames and stale picker results are rejected.
- Tests: `tests/test_upload_check.py` (album inspection), `tests/test_uploads.py` (reviewed engine), `tests/test_music_uploads.py`
  (integration and API guards), frontend regression cases in `frontend.test.cjs`,
  and `electron/tests/upload-picker.test.cjs`. Real browser checks use a separate
  synthetic service that cannot contact iBroadcast.

## Validation and remaining live checks

Read-only validation on 31 October 2026 confirmed that the granted OAuth token
can read the upload service's MD5 list and that the explicit supported-types
request above returns the file formats. No real audio was sent by these checks.

Separately, the user reported that two complete album uploads succeeded and appeared
in both iBroadcast and Tagcast. This supports the ordinary real-account workflow;
it does not validate interrupted uploads or every possible service response.

The following cases remain unverified against the live service:

- the exact answers for a new upload, an identical file and a refused file;
- how soon a new MD5 appears in the list;
- what happens to a request cut off before its closing boundary;
- how the `file_path` label appears in the library `path` field.

Until then, keep the uncertain/unverified wording above.
