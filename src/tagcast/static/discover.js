"use strict";

// Discovery starts only on a click, using the saved preference rather than a page selector.
const artistDiscover = {albums: null, details: null, session: null, entries: new Map(), request: 0, settings: null};

function discoverSource() { return lookup.discoverSource; }
function lastfmDiscoveryBlocked() {
  return discoverSource() === "lastfm" && !lookup.sources.some(s => s.name === "lastfm" && s.enabled);
}

function discoverSourceLabel(source) {
  if (source === "listenbrainz") return "ListenBrainz";
  if (source === "lastfm") return "Last.fm";
  return TagcastI18n.text("discover.yourLibrary");
}

function applyDiscoverSettings(data) {
  const legacy = data.discover_lastfm;
  const source = ["local", "listenbrainz", "lastfm"].includes(data.discover_source)
    ? data.discover_source : typeof legacy === "boolean" ? (legacy ? "lastfm" : "local") : "listenbrainz";
  if (source === lookup.discoverSource) return;
  lookup.discoverSource = source;
  resetArtistDiscover();
  if (state.screen === "albums" && state.artist) renderArtistDiscover();
}

function resetArtistDiscover() {
  artistDiscover.request += 1;
  artistDiscover.entries.clear();
  artistDiscover.albums = state.albums; artistDiscover.details = state.details;
  artistDiscover.session = state.connection.playback_session;
  artistDiscover.settings = lookup.settingsRevision;
  $("#artist-discover").hidden = true;
  syncArtistTabs();
  $("#artist-discover-cards").innerHTML = "";
}

function discoverSelection() {
  if (!live() || state.loading || state.screen !== "albums" || !state.artist) return null;
  const selection = artistProfileSelection(state.artist);
  return selection?.artists.length <= 100 && selection.session ? selection : null;
}

function discoverEntryKey(selection) { return JSON.stringify([discoverSource(), selection.name]); }
function discoverExpired(entry) { return entry?.expires !== undefined && Date.now() >= entry.expires; }

function discoverCardReason(row, source) {
  if (source === "local") return TagcastI18n.html("discover.sharedGenres", {genres: row.shared_genres.join(" · ")});
  const lastfm = source === "lastfm";
  const url = lastfm ? row.lastfm_url : "https://musicbrainz.org/artist/" + row.related_artist_mbid;
  const label = TagcastI18n.html(lastfm ? "discover.relatedArtist" : "discover.relatedListenBrainz", {artist: row.related_artist});
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

function renderArtistDiscover() {
  if (artistDiscover.albums !== state.albums || artistDiscover.details !== state.details
    || artistDiscover.session !== state.connection.playback_session || artistDiscover.settings !== lookup.settingsRevision) resetArtistDiscover();
  const selection = discoverSelection(), section = $("#artist-discover");
  section.hidden = !selection;
  syncArtistTabs();
  if (!selection) return;
  const key = discoverEntryKey(selection), entry = artistDiscover.entries.get(key), opened = Boolean(entry);
  const source = discoverSource(), effective = entry?.data?.source ?? source;
  const blocked = lastfmDiscoveryBlocked();
  $("#artist-discover-setup").hidden = !blocked;
  const results = $("#artist-discover-results");
  $("#artist-discover-label").textContent = TagcastI18n.text("discover.action");
  $("#artist-discover-source").textContent = discoverSourceLabel(effective);
  // Restoring a completed result never starts a provider request.
  results.hidden = !opened || blocked;
  $("#artist-discover-refresh").textContent = TagcastI18n.text("discover.refresh");
  $("#artist-discover-refresh").disabled = blocked || Boolean(entry?.loading);
  $("#artist-radio").hidden = !entry?.data?.albums.some(row => row.playable) || blocked;
  $("#artist-radio").disabled = Boolean(entry?.preparingRadio);
  const intro = {lastfm: "discover.introLastfm", listenbrainz: "discover.introListenBrainz"};
  $("#artist-discover-intro").textContent = TagcastI18n.text(intro[entry?.data?.source] || "discover.intro", {artist: selection.name});
  const fallback = $("#artist-discover-fallback");
  fallback.hidden = !entry?.data?.fallback;
  fallback.textContent = TagcastI18n.text(source === "listenbrainz" ? "discover.fallbackListenBrainz" : "discover.fallback");
  $("#artist-discover-attribution").hidden = entry?.data?.source !== "lastfm";
  $("#artist-discover-listenbrainz-attribution").hidden = entry?.data?.source !== "listenbrainz";
  const message = entry?.loading ? TagcastI18n.text("discover.loading") : entry?.error ? TagcastI18n.errorText(entry.error)
    : entry?.data?.status === "missing_genres" ? TagcastI18n.text("discover.missingGenres")
    : entry?.data?.status === "no_matches" ? TagcastI18n.text("discover.noMatches") : "";
  setActionStatus("#artist-discover-status", message, Boolean(entry?.loading));
  $("#artist-discover-status").classList.toggle("error-text", Boolean(entry?.error));
  if (!opened) return;
  const shelf = new Map(albumShelf().map(a => [String(a.id), a]));
  const cards = (entry?.data?.albums || []).map(row => {
    const album = shelf.get(String(row.id));
    if (!album) return "";
    return `<article class="discover-card"><button type="button" class="row-open discover-cover" data-album="${escapeHtml(album.id)}" aria-label="${TagcastI18n.html("library.open.album", {name: album.name})}">${thumb(album)}</button><div class="discover-card-text"><button type="button" class="row-open row-title" data-album="${escapeHtml(album.id)}">${escapeHtml(album.name)}</button><div>${albumArtistLinks(album)}</div><p class="muted">${discoverCardReason(row, entry.data.source || "local")}</p></div>${row.playable ? albumCardActions(album) : `<small class="muted">${TagcastI18n.html("discover.playbackUnavailable")}</small>`}</article>`;
  }).join("");
  const list = $("#artist-discover-cards");
  // Routine renders do not replace focused Play/Queue buttons or restart image loading.
  if (list.innerHTML !== cards) keepFocusWhile(list, () => { list.innerHTML = cards; });
}

// Leaving a page retires pending work, but retains completed, bounded results for Back.
function leaveArtistDiscover() {
  for (const [name, entry] of artistDiscover.entries) {
    if (entry.loading || discoverExpired(entry)) artistDiscover.entries.delete(name);
  }
  artistDiscover.request += 1;
}

async function loadArtistDiscover() {
  renderArtistDiscover();
  const selection = discoverSelection();
  if (!selection || lastfmDiscoveryBlocked()) return;
  const key = discoverEntryKey(selection), source = discoverSource(), settings = lookup.settingsRevision;
  if (artistDiscover.entries.get(key)?.loading) return;
  const entry = {loading: true, data: null, error: null};
  const albums = state.albums, details = state.details, request = ++artistDiscover.request;
  artistDiscover.entries.set(key, entry);
  while (artistDiscover.entries.size > 12) artistDiscover.entries.delete(artistDiscover.entries.keys().next().value);
  const current = () => request === artistDiscover.request && albums === state.albums && details === state.details
    && state.connection.playback_session === selection.session && state.screen === "albums"
    && state.artist === selection.name && live() && !state.loading
    && artistDiscover.entries.get(key) === entry && discoverSource() === source && lookup.settingsRevision === settings;
  renderArtistDiscover();
  try {
    const data = await api("/api/discover", {...selection, source});
    if (!current()) return;
    if (data.artist !== selection.name || data.session !== selection.session || !Array.isArray(data.albums)
      || (data.requested_source || "local") !== source
      || (data.source && data.source !== "local" && data.source !== source)
      || (source !== "local" && (typeof data.fallback !== "boolean" || !data.source
        || data.fallback !== (data.source === "local")))
      || (source !== "local" && (!Number.isInteger(data.expires_in) || data.expires_in < 0 || data.expires_in > 21600))
      || data.albums.length > 6 || !["ready", "missing_genres", "no_matches"].includes(data.status)
      || data.albums.some(row => !row || typeof row.id !== "string" || typeof row.playable !== "boolean"
        || !Array.isArray(row.shared_genres) || row.shared_genres.length > 3
        || row.shared_genres.some(g => typeof g !== "string" || g.length > 200)
        || (data.source && data.source !== "local" && (typeof row.related_artist !== "string" || !row.related_artist.trim() || row.related_artist.length > 200))
        || (data.source === "lastfm" && row.lastfm_url !== "https://www.last.fm/music/" + encodeURIComponent(row.related_artist).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase()))
        || (data.source === "listenbrainz" && (typeof row.related_artist_mbid !== "string"
          || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(row.related_artist_mbid))))) {
      throw TagcastI18n.failure("discover.invalid_response");
    }
    entry.data = data;
    if (source !== "local") entry.expires = Date.now() + data.expires_in * 1000;
  } catch (error) {
    if (current()) entry.error = error;
  } finally {
    if (current()) { entry.loading = false; renderArtistDiscover(); }
  }
}

function openArtistDiscover() {
  const selection = discoverSelection();
  if (!selection) return;
  const entry = artistDiscover.entries.get(discoverEntryKey(selection));
  if (entry && !discoverExpired(entry)) renderArtistDiscover();
  else loadArtistDiscover();
}
$("#artist-discover-refresh").addEventListener("click", loadArtistDiscover);

// Exhaust the selected albums before reshuffling. Yield small groups so long
// listening sessions never need another discovery request or an ever-growing queue.
function* artistRadioBatches(albums) {
  let lastId = null;
  while (true) {
    const seen = new Set();
    const pools = albums.map(album => {
      const tracks = queueTracks(album).filter(track => {
        if (seen.has(track.id)) return false;
        seen.add(track.id);
        return true;
      });
      shuffleQueueEntries(tracks);
      return tracks;
    }).filter(pool => pool.length);
    if (!pools.length) return;
    const first = pools[0];
    if (first.at(-1).id === lastId && seen.size > 1) {
      if (first.length === 1) pools.push(pools.shift());
      else [first[0], first[first.length - 1]] = [first.at(-1), first[0]];
    }
    while (pools.some(pool => pool.length)) {
      const batch = [];
      for (let round = 0; round < 4; round++) {
        for (const pool of pools) {
          if (pool.length) batch.push(pool.pop());
        }
      }
      lastId = batch.at(-1).id;
      yield batch;
    }
  }
}

async function startArtistRadio() {
  const selection = discoverSelection();
  if (!selection || artistPage.tab !== "similar" || lastfmDiscoveryBlocked()) return;
  if (!localPlaybackAllowed()) return toast(TagcastI18n.text("player.queue.useDevices"));
  const key = discoverEntryKey(selection), entry = artistDiscover.entries.get(key);
  const related = entry?.data?.albums.filter(row => row.playable);
  const own = artistPageAlbums().filter(album => album.track_count > 0);
  if (!own.length || !related?.length || entry.preparingRadio) return;
  const seed = own[Math.floor(Math.random() * own.length)];
  const groups = [...new Set([String(seed.id), ...related.map(row => row.id)])].map(shelfIds);
  const details = state.details, request = artistDiscover.request;
  cancelRandomPlay();
  const epoch = ++player.epoch;
  const current = () => live() && !state.loading && localPlaybackAllowed() && player.epoch === epoch
    && request === artistDiscover.request && details === state.details && state.connection.playback_session === selection.session
    && artistPage.tab === "similar" && state.screen === "albums" && state.artist === selection.name
    && artistDiscover.entries.get(key) === entry;
  entry.preparingRadio = true;
  renderArtistDiscover();
  try {
    const ids = [...new Set(groups.flat())], discs = await albumDetails(ids);
    if (!current()) return;
    if (discs.length !== ids.length) throw playbackFailure("errors.player.album_unavailable");
    const albums = groups.map(group => joinDiscs(group.map(id => details.get(id))));
    const batches = artistRadioBatches(albums);
    const first = batches.next();
    if (first.done) throw playbackFailure("errors.player.album_empty");
    startListeningQueue(first.value, false, batches);
  } catch (error) { if (current()) toast(TagcastI18n.errorText(error)); }
  finally {
    entry.preparingRadio = false;
    if (state.screen === "albums" && artistPage.tab === "similar") renderArtistDiscover();
  }
}
$("#artist-radio").addEventListener("click", startArtistRadio);

// Translation only repaints the visible, already-read results; no request or state change.
TagcastI18n.subscribe(() => {
  if (state.screen === "albums" && state.artist) renderArtistDiscover();
});
