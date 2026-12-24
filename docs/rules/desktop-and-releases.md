# Desktop app, updates and releases

The Electron shell, the launcher, update checks and builds. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Desktop app

- `electron/` is the standalone desktop shell since 0.60.0; Python/source
  startscripts retain browser use. `tools/build_electron.py` freezes the same server
  with `electron/backend.spec`, packages the shell and verifies extracted apps with
  `tools/check_electron.py`. `src/tagcast/electron_host.py` owns/reuses only a matching
  local server, speaks bounded readiness JSON on stdout and stops on parent EOF.
  Keep the editor/player/static assets shared; never introduce a second frontend.
  The frozen `tagcast-cli` browser entry point shares the backend runtime and remains
  available in each download; keep extracted CLI help/version checks and Homebrew's
  terminal command working when changing the package layout.
- Electron uses the shared loopback server and API guards. `/api/app` is a compact,
  account-free version/protocol identity, under the same Host/Fetch Metadata checks.
  Reuse only matching application/version/protocol servers; reject occupied foreign
  ports and stop only owned servers. Close warns for unsaved state, stops cleanup
  between batches and waits for accepted writes/read-backs without forced killing.
  The separate finishing window follows the current resolved interface colours,
  including Auto and custom palettes, through a bounded colour-only report from the
  active main frame. Keep a safe startup fallback and forced-colour accessibility;
  appearance changes never affect the shutdown drain/accepted-write handshake.
  Keep renderer sandbox/context isolation/webSecurity enabled, Node integration and
  webviews disabled, and no generic preload/IPC bridge. Restrict navigation to the
  app entry pages, external opening to parsed credential-free HTTPS, and permissions
  to the app main frame's fullscreen/output/sanitized clipboard; never grant capture.
  Hash existing inline theme scripts in CSP. The updater has only fixed, main-frame-bound
  IPC actions; never expose feeds, file paths, commands or a generic IPC bridge.
  Automatic download defaults off; installation and restart always stay explicit.
  Electron profiles/browser-local histories are separate; server credentials/settings
  and local account favourites retain their normal folder. Fuses disable RunAsNode,
  Node options/inspect injection and loading unpackaged application code.

## Launcher

- `tools/build_binary.py` and `tools/pyinstaller_entry.py`: build a stand-alone
  desktop launcher and CLI with `tagcast.spec`. `src/tagcast/desktop.py` owns
  only the local server it starts; the main interface stays in the browser.
  `tools/bundle_check.py` verifies extracted downloads with temporary settings.
  `.github/workflows/builds.yml` builds macOS (Apple Silicon and Intel), Windows
  and Linux archives and checksums. See `docs/native-builds.md`.
- The desktop launcher remembers automatic browser opening in `launcher.json`,
  separately from server settings. Default to enabled; the manual browser button
  stays available. CLI `--open` remains explicit.
- Closing the desktop launcher stops only its own server. Reusing an existing
  Tagcast instance must not stop it when the launcher closes. The launcher and Ctrl+C
  in the CLI drain accepted writes/read-backs (`drain_browser_server`) before stopping.

## Updates

- `src/tagcast/updates.py`: public stable-release checks, version comparison and a
  daily persistent cache, independent of iBroadcast credentials.
- Update checks use only GitHub's public latest stable release endpoint, without
  credentials or library data. Cache attempts (including failures) for 24 hours in
  `updates.json`; manual checks bypass the interval. `auto_updates` is a local
  setting. Keep failures separate from library loading, validate versions and
  construct release URLs for this repository. Release notes stay bounded untrusted text;
  render only a fixed Markdown subset with escaped text/attributes, credential-free HTTPS
  links and bounded inline/table work. Keep unsupported content visible as text and flat
  nested lists; never execute provider HTML or load its embedded images or styles. Browser/source and portable
  builds retain manual installation. The desktop updater uses fixed, version-pinned
  GitHub release feeds and exact platform filenames, with SHA-512 package verification.
  Downloading is opt-in; installation always needs explicit native confirmation.
  Never install on ordinary quit. Keep Homebrew copies with their package manager.
  Drain the owned backend and all accepted writes/read-backs before installation;
  defer on uncertainty, canceled shutdown or a reused server. Never force-stop a write.
  Publish update feeds only with all final verified release packages, including the
  additional tested Windows NSIS installer; preserve portable ZIP/TAR and the CLI.

## Versions and releases

- Keep package, `__version__`, sidebar footer badge and lockfile versions consistent;
  `python3 tools/release_info.py` checks them. Native build dependencies are
  separate in `requirements-build.txt`; runtime dependencies stay unchanged.
- Native builds use Python 3.13 with Tk and check both executables after archive
  extraction, CLI help/version, HTTP assets and macOS signature integrity.
  Preserve symlinks, license notices, SHA-256 files and tag/version checks.
- Release creation uses the matching `Publish Tagcast VERSION` commit after
  tests pass; stable releases also wait for all four native builds to pass.
  Stable/beta conventions and rebuilds are in `docs/native-builds.md`.
