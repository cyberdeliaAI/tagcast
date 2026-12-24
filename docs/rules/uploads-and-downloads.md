# Uploads and downloads

Audio leaving or entering this computer, always after an explicit start. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Downloads

- Tagcast does not modify local music files. Explicit downloads create separate local copies;
  existing files are never retagged or automatically adopted.
- `src/tagcast/downloads.py`: explicit album/disc download queue and single-use review,
  bound to the existing account/session and loaded library; no second login or library fetch.
  `download_engine.py` adapts ibfetch 1.3.1's MIT-licensed transfer, ZIP, safe naming,
  partial-resume, checksum, local-lock and work-folder code. Preserve its on-disk
  integrity contract (`.ibfetch.json`), original/stream source distinction and visible
  metadata fallback notes. Never overwrite or silently trust existing unverified files.
  Defaults: one worker, Original/download service for Premium, 128 kbps streaming for
  Free. Only explicit Start downloads reads audio or creates music files. Queue/review
  are memory-only; options persist in download-options.json. Do not hold Studio.lock
  across planning, file/network I/O or transfers. Stop on session/account replacement,
  close in-flight readers off the request thread, and release the captured library
  after transfer completion. Keep playback and metadata saves independent.

## Uploads

- `src/tagcast/uploads.py`: reviewed v3 OAuth music upload engine; `music_uploads.py`
  integrates opt-in `user.upload`, background preparation of explicitly chosen paths,
  account/session-bound single-use reviews, paginated results and serialized uploads.
  Default off; reconnect explicitly for permission. No watching, remote deletion or
  local edits. Never send audio on opening, preparing or reloading; only explicit
  Start uploads sends reviewed new files. Stop on disable/disconnect/replacement.
  Never hold Studio.lock during file/network I/O or socket abort. Keep uncertain
  uploads distinct and never retry them automatically. Only the local hash index
  persists, using the existing private atomic storage. Playback remains independent.
  Keep a bounded, memory-only account/session guard for recent accepted and uncertain
  MD5 outcomes across upload reviews and Clear. Never treat remembered uncertainty
  as success or silently evict unlisted outcomes; release them on fresh native membership
  or owner replacement. Before the first audio request, refresh MD5 membership and
  skip newly present reviewed files; a failed check sends no audio. A machine-readable
  storage limit stops the queue, preserving uncertainty and checking earlier results.
