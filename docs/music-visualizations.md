# Optional music visualizations

The expanded player can replace the artwork with an audio-reactive
visualization. This is off by default. Choose **Visualization** in the expanded
player or **Settings → Playback → Fullscreen visualizations**. The preference is
local to the current browser/app profile. Choose Cover, CD or Vinyl to return to
artwork. Vinyl places a record behind the cover and uses the tonearm to show
progress through the track. The artwork choice is remembered on the current
profile and can also be set under **Settings → Playback → Now playing artwork**.
Lyrics can remain visible alongside an effect.

Available presentations:

- MilkDrop · Aurora, Orbit and Ribbons: three original bundled Butterchurn presets.
- **MilkDrop · Ember Tunnel and Kaleido Bloom** bring a bass-reactive orange tunnel and
  rotating, mirrored purple shapes, adapted from
  [Audiofilus](https://github.com/juanvillacortac/audiofilus/tree/f8b1e3f7d6357ea8ef7a300d1e96228e618cc96d/internal/milkdrop/presets).
  The [MIT notice](../src/tagcast/static/vendor/audiofilus/LICENSE) is bundled with Tagcast.
- Retro · LED spectrum: amber segmented frequency bars.
- Retro · Oscilloscope: a green waveform with a grid and rising-edge alignment.
- **Stereo · Vectorscope** shows the phase relationship between both channels. The sum runs
  vertically and the difference runs horizontally.
- Spectrum · Neon ring: a circular frequency spectrum.
- Space · Starfield: moving stars with bass-reactive trails.
- Spectrum · Waterfall: a rolling coloured frequency history.
- Random: a shuffled rotation through all eleven effects, every 30 seconds of
  visible playback. Every effect gets a turn before the bag repeats, with no
  adjacent repeat between bags. Pause, buffering, seeking and hidden views do
  not advance the clock. Choosing a fixed effect stops the rotation.

Random MilkDrop-to-MilkDrop changes crossfade for two seconds in the same
renderer. Changes between Canvas and WebGL release the previous surface/context.
The waterfall history exists only in the bounded canvas, without retained audio.

VisualBee informed the retro presentation ideas; no VisualBee code/assets or
LRCLIBee changes are included. Lyrics lookup, attribution and saving are unchanged.
This does not import arbitrary MilkDrop presets or provide the MilkDrop desktop app.

## Audio, resources and security

Effects read samples from Tagcast's existing `captureStream` analyser and share its
animation loop. There is one authoritative audio element. Butterchurn receives a
null AudioContext and sample arrays, so it creates no audio nodes or output path.
Its left/right inputs both contain the existing mono mix. The vectorscope shares
the listening page's two-channel analyser, which disconnects when neither view
uses it. Native speed/output controls, queue and Gapless continue through the
existing playback path.

Rendering is capped at 30 frames/second and a 1280 × 720 backing surface, with a
32 × 24 Butterchurn mesh. These are upper limits, not a guaranteed frame rate.
Pause freezes the effect; closing/hiding it releases its canvas and GPU context.
Reduced-motion preferences and unsupported audio capture show artwork instead.
WebGL2 is needed for MilkDrop effects. A load/context/render failure returns to
artwork without stopping music; selecting an effect again permits recovery.

Butterchurn 2.6.7 is bundled locally under MIT with its license and provenance in
`src/tagcast/static/vendor/butterchurn/README.md`. It loads only when a MilkDrop
effect is first needed. Bundled presets use function equations; the
upstream string-to-code compiler is removed from the vendored build. No CDN,
external visualization service, preset downloads, `unsafe-eval`, CSP relaxation,
Electron permission changes or sandbox changes are introduced.

## Checking the effects

Use the project's frozen environment and normal Electron test prerequisites:

```sh
node --test tests/*.test.cjs
node --test electron/tests/*.test.cjs
.venv/bin/python -m pytest -q
.venv/bin/ruff check src tests tools
python3 tools/build_i18n.py --check
python3 tools/build_dark_css.py --check
python3 tools/release_info.py
node tools/gapless_lab/fixtures.cjs build/music-visualizations-fixtures --stress
```

Run the existing `tools/gapless_lab/electron.cjs` runner with those fixtures and
`--suite smoke --stress`, then `--suite diagnostics --stress`, using separate
`--out` directories. Run `tools/gapless_lab/application.cjs` with `--stress` first
normally and then with `--music-visualization aurora`. Verify each result directory
with `node tools/gapless_lab/verify.cjs DIRECTORY`. These use Electron with the
Chromium sandbox enabled; no `--no-sandbox` flag is needed.

`tools/check_music_visualizations.cjs` is an optional development-only Playwright
probe; it uses the real frontend, Electron's production CSP, intercepted account
APIs and generated synthetic audio. Install Playwright outside the runtime app;
if needed set `NODE_PATH` to its module directory and `TAGCAST_CHROMIUM` to an
existing Chromium executable. Run `node tools/check_music_visualizations.cjs`.
It writes screenshots and `report.json` under `build/music-visualizations-browser`.
No real library or music file is read or modified.
