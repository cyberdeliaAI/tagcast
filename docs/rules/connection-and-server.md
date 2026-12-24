# Connection and local server

Sign-in, tokens, local security, settings and online sources. These rules describe behavior to preserve; the hard rules for every change are
in [AGENTS.md](../../AGENTS.md).

## Server and security

- The server binds only to `127.0.0.1`, on port 8912 by default.
- Preserve Host validation, the `X-Tagcast` POST header, Fetch Metadata checks
  for GET APIs and existing security headers.
  Serve local HTML/JavaScript/CSS with `Cache-Control: no-store` and ignore their
  conditional cache validators, including HEAD, so source updates cannot reuse older
  UI files with an unchanged version/timestamp. Keep normal caching for static
  reference data/images and the separate account-bound library cache.
- Tokens and source keys stay server-side and must not appear in frontend API
  responses or in the repository.
- Settings, tokens, cache and logs default to `~/.tagcast/`; `TAGCAST_HOME` can
  override this. Preserve existing migration support for the earlier name
  `library-studio`.

## Sign-in and tokens

- New installations use Tagcast's public OAuth client ID and device-code sign-in,
  without a client secret or user-created app. Existing environment/saved client IDs
  and their tokens take precedence; switching to the default is explicit after
  Disconnect. Preserve browser-redirect sign-in for existing custom configurations.
- OAuth refresh has a per-client lock and shared in-flight result across JSON API,
  streaming and artwork uploads. Recheck token generation/expiry inside the gate;
  bind each request to its captured token so a late rejection never refreshes a newer
  generation. Share success/failure with waiting requests, preserve bounded auth retries
  and existing no-retry rules for ambiguous writes. Publish new credentials atomically;
  release the gate and wake waiters before token persistence, since queue actions may
  hold Studio.lock. Persist only the active client's current TokenSet so delayed callbacks
  cannot overwrite newer tokens or restore a disconnected/replaced session.

## Library copy

- Preserve compact album summaries, lazy track details and caching keyed by
  account, `lastmodified` and `combine_sets`. Track search runs on the server's
  library copy. The Tracks page and its playback actions use up to 1,000 results.
  Global search expands results in pages of 200 on request, in stable order within
  one library snapshot. Artist roles cover the full index independently of those pages.
- Library loading shows a global, accessible indeterminate progress indicator, independent
  of the dismissible information banner, on startup and explicit reload. Do not invent a
  percentage for the current whole-response API or add requests just to measure progress.
  Hide it on success, error, disconnect or local replacement; reject older load responses
  after a newer request/session so they cannot replace data or hide its indicator. Keep
  current audio and queue intact during an ordinary live reload.

## Settings and sources

- Online metadata/artwork sources are selected by default; Settings persists a validated
  `disabled_sources` list. Keep user selection separate from key availability, preserve
  saved/environment keys, skip disabled sources in automatic/manual/image searches and
  reject direct provider lookups server-side. Invalidate in-flight suggestion channels
  after source preferences change. Biography/album-information opt-ins remain separate.
- Settings contains online sources/keys, playback recording, update checks and
  Export changes under Change history. Export downloads the same browser-local JSON
  history as the History dialog, never submits settings and is disabled when empty;
  keep it out of the topbar. Electron's Help menu opens the GitHub Wiki, r/Tagcast
  and the repository home through the existing HTTPS external-link handler. The
  library information banner is dismissible with a browser-local remembered preference
  and can be restored in Settings. Never hide other warnings or errors with it.
- Settings → Optional features (`optional-features.js`) lists every opt-in feature with one short
  description, what it sends and one switch. It stores nothing itself: a switch changes the existing
  control in its own category, so the draft, the save bar, the defaults and the refusal rules stay
  those of that control. A feature that is unavailable stays disabled there too. Add a new opt-in
  feature to this list as well.
- `src/tagcast/sources.py`: external source adapters, matching, request pacing
  and a shared response cache.
