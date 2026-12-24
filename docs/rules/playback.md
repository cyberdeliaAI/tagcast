# Playback

The queue, Now playing, sound, gapless playback and other devices. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Streams and reporting

- Playback goes through the local server, supports Range requests and does
  report no plays by default. Optional `record_plays` in Settings sends the documented
  `history` payload after more than ten seconds of actual listening, excluding pauses,
  buffering and seeks. Bind events to the current playback session and library;
  deduplicate local requests and never automatically retry an ambiguous history write.
  Use cached membership; never download the whole library per play. Keep these events
  separate from metadata History. Tagcast itself does not send Last.fm scrobbles.
- Streaming quality is a local server setting (`stream_quality`), default 128. It
  applies on the next track; show it separately from the stored file format. Original
  playback may fall back to 128 once, preserving the listening event and marking the
  fallback. Require Premium for every choice other than 128; keep all stream tokens server-side.

## Queue

- The browser/profile remembers up to 10,000 queue occurrences, current track, Repeat and
  shuffle state in an opaque account-scoped localStorage namespace. Store only track IDs,
  occurrence flags and ordered-album origin positions, never credentials, URLs or metadata.
  After loading the same account, resolve IDs against the current loaded library through
  the existing bounded queue-track endpoint; skip removed tracks, preserve duplicates and
  reject stale responses after new playback, Stop or account/library replacement. Restore
  paused without loading audio; explicit Play starts the selected track from its beginning.
  Clearing forgets the saved queue; disconnect/demo must not erase the previous live queue.
  Remote queue-sync ownership takes precedence. Storage failures never interrupt playback.
  Explicit Play replaces it; Add to queue
  appends a single track or all discs of an album, preserving click order. Store
  each queued track's album metadata for covers and navigation across albums.
  Clear queue stops audio and cancels pending additions. Guard lazy loads against
  library changes and clears. The pinned Now playing shortcut above the scrolling sidebar
  opens the normal `#/now-playing` listening page and follows browser history. The
  player cover and track title open that page. The separate side panel adds no history entry. Mount the same
  queue panel in either place, preserve the queued occurrences and native lyrics reads,
  and never create a second playback state. Favourites/dislikes share the existing bottom-bar controls in normal and expanded views;
  queue rows offer the existing track actions through one ellipsis menu, using the shared
  queue menu for appending, Play next and playlists plus tags, like/dislike and removal choices.
  Opening never reads/writes library data; reject stale queue occurrences and restore
  focus on dismissal or routine rendering. Never duplicate the current-track rating controls.
  The listening page groups one song heading, a conservatively separated trailing edition,
  cover, performer links, album/album-artist links, loaded year/format/composer metadata and
  the existing meters. Edition separation is visual only; stored titles stay unchanged.
  Edit tags opens the normal track editor without adopting display lyrics. Keep the lyrics
  card's source, status/errors, retry and shared Follow state; no lyrics-save action here.
  Queue rows show small loaded covers; the header groups queue position/count and existing
  save/clear controls. Desktop lyrics and queue scroll independently of the current track. Bound the cover/metadata column and let lyrics fill the remaining width (at least 320px), with their lower edges aligned. Use a neutral current-row wash, keeping the accent on its title/icon; match the player gutter to the workspace.
  The page has no Close control; focus its heading when opening or removing the last
  queued entry. Keep Close in the optional side panel and expanded view. The active
  queue occurrence has one continuous highlight behind its Play button and row actions,
  including while paused. Desktop lyrics use the space beside the page heading.
  Now playing offers Remove from play queue through each stored position's ellipsis menu.
  Keep it separate from the row's Play button, keyboard accessible and bound to the rendered
  entry/revision.
  Removing another position preserves the current audio/time and adjusts its index;
  removing the current position selects the following entry, preserving paused state,
  or pauses on the preceding retained entry if none follows, keeping the queue reachable. Removing one of
  several identical track IDs affects only that occurrence, including Up next.
  Preserve focus/scroll, queue-sync player/controller ownership and the stopped state;
  never edit saved playlists, library metadata or music files for queue removal.
- Play next inserts a FIFO album block; its entries are consumed after playback while
  the base queue remains intact. Repeat none/queue/track retains base album order.
  The shared + dropdown offers Add to queue and Play next for tracks and albums;
  opening or dismissing it never changes playback. Keep keyboard navigation, Escape,
  outside-click dismissal and focus return, and reject selections after library replacement.

## Now playing

- Fullscreen Now playing reuses the existing audio element and queued metadata.
  Opening or closing never restarts audio or adds a history entry. Request native
  fullscreen only on a click; fall back to a window-filling view when unavailable.
  Escape, stopping and library replacement close it; restore focus and inert state.
  Settings offers Fullscreen (existing default) or In app window, remembered locally
  in `tagcast-player-view`. Apply on the next opening without requests or audio/queue
  changes. The softened cover-colour background is always shown in both listening views,
  using the already loaded current cover; clear it on navigation or missing artwork.
  Cover tint inherits the active Light/Dark/Auto palette; never force local dark
  palette roles onto the listening page, its menus or the expanded player.
  The listening page shares the expanded view’s timed lyrics region and consented source
  selection; move the same region between views and cancel hidden or obsolete reads.
  On sufficiently large windows only the queue and lyrics scroll; keep current-track
  information visible. Narrow or short windows retain normal page scrolling.
  In app window never requests native fullscreen or exits another element's
  fullscreen session. Keep button labels and the Settings Help explanation aligned.
  Optional CD artwork (`player-disc.js` / `player-disc.css`) is presentation only;
  album covers remain the default. The Cover/CD segmented control and Playback setting share the
  profile-local `tagcast-player-artwork` choice. Reuse the same artwork and audio;
  never fetch, seek, restart playback or change the queue when toggling. Rotate only
  while the large view is visible and audio is ready/playing; pause during waiting,
  seeking or pause, preserve the angle on resume and respect reduced motion.
  Keep the sleeve upright. Animate only the bounded title/artist/album lettering and
  accent band on the decorative disc at four seconds per turn; keep its reflection and hub
  stationary. Use loaded metadata as text only, and retain its original values. Expanded
  views share one centred cover/info layout, with lyrics alongside on wide screens.
  Show queue position/next-track context, the shared Follow switch and readable source attribution;
  fade lyric edges without hiding errors or retry. Hide the stop/close button only while expanded;
  both exit controls restore the existing view without stopping audio.

## Output and system controls

- `playback.js` owns optional output selection and Media Session controls for the same
  audio element. The stream-quality button opens Sound with speed, volume and output settings.
  At wide widths a dedicated output picker and inline volume slider sit beside mute and fullscreen.
  A narrow bar stacks metadata, controls and timeline automatically. Use the same custom controls
  with native and Gapless playback, including previous/play/next, shuffle and three-state repeat.
  Bind seek previews to the current queue occurrence, playback epoch and Gapless segment.
  Keep volume and mute synchronized with the shared audio element and acknowledge device limits.
  Do not persist volume
  or change it on opening. Discover permitted output devices only on explicit dialog opening
  or device changes while open; never request microphone access. Feature-detect the
  output picker, sink selection and native AirPlay picker, with system sound settings
  as fallback. Never restart/resume audio or change source/queue when switching outputs;
  reject late picker results after closing, stopping or library/queue replacement.
  Keep device IDs out of persistent settings. The output dialog works inside fullscreen,
  preserves focus/history, and has local read-only Help. Register supported system
  play/pause/stop, previous/next and seek actions independently; keep metadata, state and
  bounded position current. Stop clears the queue. Clear handlers and metadata on stop,
  library replacement or queue-sync controller role; stale handlers must not play audio.

## Gapless

- Experimental gapless playback uses `gapless.js`, `gapless-media.js` and the track-relative
  `gapless-controls.js` over the same native audio element. Preserve the existing opt-in
  `tagcast-gapless-test` preference (off for new profiles), ordered-album scope, active
  queue-sync exclusion and safe ordinary fallback. Do not claim universal sample accuracy
  or optimize scheduling without reproducible evidence. Optional diagnostics are bounded,
  off per launch and never record identifiers, URLs, credentials or audio.
  Production Electron retains its normal app/profile/home and stable default port; do not
  carry the isolated listening app's temporary port or write restrictions into releases.

## Sound processing

- Optional sound processing (`sound-processing.js`, `worklets/sound-worklet.js`) adds a 10-band equalizer,
  imported AutoEQ / Equalizer APO parametric presets and ReplayGain levelling to the Sound dialog,
  with matching Settings → Playback switches. Both are off by default and stored only in the
  browser-local `tagcast-sound` (bands, extra gain, at most 12 presets of 20 PK/LSC/HSC filters);
  validate it strictly and fall back to off. Only an explicit choice followed by playback routes the
  same audio element through createMediaElementSource → AudioWorklet → destination, and only into a
  running AudioContext; missing support, a held-back context or an output the graph cannot follow
  keeps ordinary playback. Routing cannot be undone: turning both off leaves exact passthrough (gain 1,
  no filters, limiter off) until reload. Volume, mute and speed stay on the element; captureStream
  taps of the spectrum/meters stay independent. While routed, the chosen output also moves to
  AudioContext.setSinkId (rolling the element back when that fails); without it, sink selection is
  hidden, and AirPlay is unavailable. ReplayGain uses only the stored iBroadcast track `replay_gain`
  (dB) carried in queue entries and `/api/queue-tracks` rows; missing values play at 0 dB, extra gain
  is ±12 dB and the total is bounded. A linked lookahead limiter (−0.3 dBFS) runs whenever processing
  is wanted. Custom bands get an automatic preamp from their highest boost; imported presets keep
  their own. Chain changes crossfade or ramp over 512 samples; at gapless boundaries the next gain
  follows shortly after the boundary. Preset text/files (64 KB) are parsed locally and never
  fetched. No requests, audio downloads, metadata, queue or iBroadcast changes follow from this.

## Visuals

- The optional player spectrum lives in `visualizer.js` and `visualizer.css`. It only listens
  through `captureStream()` on the same audio element and never connects the analyser to an output,
  so playback, volume, `setSinkId` output selection and gapless MediaSource stay untouched. The
  browser-local `tagcast-player-visualizer` choice is Off, Next to the title (default), Over the
  cover or Along the top edge; without a stored choice, reduced motion starts with Off. Narrow
  windows show the top edge next to the title. When on, four bars replace the speaker in the
  playing row of album and playlist tracklists; Off keeps the speaker. Feature-detect capture,
  create the audio graph only after playback starts with the spectrum on, and stop the animation
  once paused bars settle or the page is hidden.
  The listening page adds an independent off-by-default `tagcast-now-playing-meter` choice:
  Off, Spectrum or Stereo VU meters. Reuse that capture/context; stereo time-domain analysers
  observe independent channels through a splitter and never connect to the audio destination.
  VU uses RMS with a visual reference of -18 dBFS for 0 VU and 300 ms smoothing, not calibrated
  output loudness. Release the stereo tap when hidden/disabled and honour reduced motion.
- Expanded-player effects in `music-visualizations.js` share the existing analyser and animation
  loop, remain off by default and preserve the same audio element. The vectorscope shares
  the listening page's two-channel tap. Keep the bundled effects, bounded Canvas/WebGL
  resources and shuffled 30-second visible-playback rotation. Pauses, stalls, seeks
  and hidden views freeze the clock. Release hidden
  surfaces; reduced motion or rendering failure returns to artwork. Butterchurn is
  bundled with its MIT license, accepts precompiled function presets only and receives
  sample arrays without another audio graph, external service or CSP relaxation.

## Other devices

- `src/tagcast/queue_sync.py`: opt-in server-side WebSocket bridge; extra OAuth queue
  scopes, sanitized account sessions, five-second reconnect pacing and controller roles.
- `queue_sync` is off by default and independent of `record_plays`. Request extra
  queue read/write scopes only when enabled. Explicitly connect one browser tab;
  sanitize sessions to the current account, validate state/revision, and keep one-use
  tokens in the server. Controllers may send commands but must never play local audio,
  report plays, or advance ended tracks. Handle role transitions, pause restoration
  until an explicit user action, and stop the bridge on account replacement/shutdown.
