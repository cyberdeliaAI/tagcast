"use strict";

// "Search everything": one results page across artists (all roles), albums and songs, with tabs
// and a top result. Albums and album artists come from the loaded summaries; songs use the same
// server track search as the Tracks page (or the local preview in demo mode). Read-only.
const SEARCH_PAGE_SIZE = 200;
const globalSearch = {query: "", tab: "all", request: 0, tracks: [], total: 0, people: [],
  artistLimit: SEARCH_PAGE_SIZE, albumLimit: SEARCH_PAGE_SIZE, trackLimit: SEARCH_PAGE_SIZE, loading: false, error: null,
  details: null, session: null, snapshot: "", waiting: false};
const GLOBAL_SEARCH_TABS = ["all", "artists", "albums", "songs"];

function globalSearchWords(query) { return foldText(query).split(" ").filter(Boolean); }
function globalSearchMatches(words, ...values) {
  const text = foldText(values.filter(Boolean).join(" "));
  return words.every(word => text.includes(word));
}

// Artists merged across roles: album artists from the summaries, track artists and composers
// from the full local index, independently of the visible song window.
function globalSearchArtists(words) {
  const people = new Map();
  const add = (name, role, group) => {
    if (!name || !globalSearchMatches(words, name)) return;
    const key = foldText(name);
    if (!people.has(key)) people.set(key, {key, name, roles: new Set(), albums: 0});
    const person = people.get(key);
    person.roles.add(role);
    if (group) {
      person.albums += group.count;
      if (group.image && person.name === name) person.image = group.image;
    }
  };
  for (const [name, group] of artistGroups()) add(name, "album", group);
  for (const person of globalSearch.people) {
    for (const role of person.roles) add(person.name, role);
  }
  if (!live()) {
    for (const album of state.details.values()) {
      for (const track of album.tracks || []) {
        add(track.artist, "track");
        for (const performer of track.performers || []) add(performer.name, "track");
        for (const composer of track.composers || []) add(composer, "composer");
      }
    }
  }
  const query = foldText(globalSearch.query);
  return [...people.values()].sort((a, b) => (b.key === query) - (a.key === query)
    || b.key.startsWith(query) - a.key.startsWith(query) || b.roles.has("album") - a.roles.has("album")
    || compareLibraryNames(a.name, b.name));
}
function globalSearchAlbums(words) {
  const query = words.join(" ");
  function rank(album) {
    if (foldText(album.name) === query) return 0;
    if (albumArtistEntries(album).some(a => foldText(a.name) === query)) return 1;
    return globalSearchMatches(words, album.name) ? 2 : 3;
  }
  return albumShelf().filter(album => globalSearchMatches(words, album.name, albumArtistsText(album)))
    .map(album => ({album, rank: rank(album)}))
    .sort((a, b) => a.rank - b.rank || SORTS.artist(a.album, b.album)).map(item => item.album);
}

function artistRoleText(person) {
  return ["album", "track", "composer"].filter(role => person.roles.has(role)).map(role => TagcastI18n.text(`search.role.${role}`)).join(" · ");
}
function globalArtistButton(person) {
  // Album artists open their page; other people open the songs they appear on.
  return person.roles.has("album") ? `data-browse-artist="${escapeHtml(person.name)}"` : `data-global-search-songs="${escapeHtml(person.name)}"`;
}
function globalArtistChip(person) {
  return `<button type="button" class="search-artist" ${globalArtistButton(person)}>${avatar(person.name, person.image, "search-avatar")}<span><strong>${escapeHtml(person.name)}</strong><small>${escapeHtml(artistRoleText(person))}</small></span></button>`;
}
function globalSongRow(track, words) {
  const viaAlbumArtist = !globalSearchMatches(words, track.title, track.artist, ...(track.performers || []).map(p => p.name), ...(track.composers || []), track.album);
  return `<li class="search-song"><button type="button" class="search-song-play" data-track-play="${escapeHtml(track.id)}" data-track-album="${escapeHtml(track.album_id)}" aria-label="${TagcastI18n.html("tracks.row.play", {title: track.title})}" ${live() ? "" : "disabled"}>▶</button>
    <button type="button" class="search-song-open" data-track-open="${escapeHtml(track.id)}" data-track-album="${escapeHtml(track.album_id)}"><strong>${escapeHtml(track.title)}</strong><small>${escapeHtml(track.artist || "")}</small></button>
    <span class="search-song-album">${escapeHtml(track.album || "")}${viaAlbumArtist ? ` <span class="search-via">${TagcastI18n.html("search.viaAlbumArtist")}</span>` : ""}</span><span class="search-song-time">${trackDuration(track.length)}</span></li>`;
}

function renderGlobalSearch() {
  const host = $("#search-results");
  if (!host || state.screen !== "search") return;
  const query = globalSearch.query, words = globalSearchWords(query);
  if (globalSearch.details !== state.details || globalSearch.session !== state.connection.playback_session) {
    resetSearchResults();
    runGlobalSearch();
    return;
  }
  if (globalSearch.waiting && !state.loading) { runGlobalSearch(); return; }
  const artists = words.length ? globalSearchArtists(words) : [], albums = words.length ? globalSearchAlbums(words) : [];
  const songs = globalSearch.tracks, songTotal = Math.max(globalSearch.total, songs.length);
  const counts = {artists: artists.length, albums: albums.length, songs: songTotal};
  const tab = GLOBAL_SEARCH_TABS.includes(globalSearch.tab) ? globalSearch.tab : "all";
  const tabs = `<div class="section-tabs search-tabs" role="group" aria-label="${TagcastI18n.html("search.tabs")}">${GLOBAL_SEARCH_TABS.map(key =>
    `<button type="button" class="section-tab" data-search-tab="${key}" ${key === tab ? 'aria-current="page"' : ""}>${TagcastI18n.html(`search.tab.${key}`)}${key !== "all" && counts[key] ? ` <span class="filter-chip-count">${TagcastI18n.number(counts[key])}</span>` : ""}</button>`).join("")}</div>`;
  $("#search-heading").textContent = query ? TagcastI18n.text("search.heading", {query}) : TagcastI18n.text("search.global.label");
  if (!words.length) { host.innerHTML = `<p class="empty">${TagcastI18n.html("search.empty")}</p>`; return; }
  const status = globalSearch.loading ? `<p class="muted search-status" role="status"><span class="spinner"></span>${TagcastI18n.html("tracks.list.searching")}</p>`
    : globalSearch.error ? `<p class="error-text" role="alert">${escapeHtml(TagcastI18n.errorText(globalSearch.error))}</p>` : "";
  const showAll = key => `<button type="button" class="text-action" data-search-tab="${key}">${TagcastI18n.html("search.showAll")}</button>`;
  const artistList = list => `<div class="search-artists">${list.map(globalArtistChip).join("")}</div>`;
  const songList = list => `<ol class="search-songs">${list.map(track => globalSongRow(track, words)).join("")}</ol>`;
  const albumGrid = list => `<div class="album-grid search-albums">${gridView(list, false)}</div>`;
  const resultWindow = (list, total, markup, kind) => {
    const count = TagcastI18n.html("continuous.progress", {shown: list.length, total});
    const more = list.length < total ? `<button type="button" class="button small" data-search-more="${kind}" ${globalSearch.loading && kind === "songs" ? "disabled" : ""}>${TagcastI18n.html("continuous.more")}</button>` : "";
    return `<p class="muted" role="status">${count}</p>${markup(list)}${more}`;
  };
  let body = "";
  if (tab === "all") {
    const top = artists.find(person => foldText(person.name) === foldText(query)) || artists[0];
    const topAlbum = !top && albums[0];
    const showArtistSection = artists.some(person => person !== top);
    const topCard = top ? `<div class="search-top-card">${avatar(top.name, top.image, "search-avatar large")}<button type="button" class="search-top-name" ${globalArtistButton(top)}>${escapeHtml(top.name)}</button><p><span class="pill">${TagcastI18n.html("search.result.artist")}</span> ${escapeHtml(artistRoleText(top))}</p></div>`
      : topAlbum ? `<div class="search-top-card"><button type="button" class="search-top-album" data-album="${escapeHtml(topAlbum.id)}">${cover(topAlbum, true)}</button><button type="button" class="search-top-name" data-album="${escapeHtml(topAlbum.id)}">${escapeHtml(topAlbum.name)}</button><p><span class="pill">${TagcastI18n.html("search.result.album")}</span> ${escapeHtml(albumArtistsText(topAlbum))}</p></div>` : "";
    body = `<div class="search-top-row">${topCard ? `<section class="search-top"><h2>${TagcastI18n.html("search.topResult")}</h2>${topCard}</section>` : ""}
      <section class="search-songs-section"><div class="search-section-head"><h2>${TagcastI18n.html("search.tab.songs")}</h2>${songs.length > 5 ? showAll("songs") : ""}</div>${songs.length ? songList(songs.slice(0, 5)) : globalSearch.loading ? "" : `<p class="muted">${TagcastI18n.html("search.noSongs")}</p>`}</section></div>
      ${showArtistSection ? `<section><div class="search-section-head"><h2>${TagcastI18n.html("search.tab.artists")}</h2>${artists.length > 6 ? showAll("artists") : ""}</div>${artistList(artists.slice(0, 6))}</section>` : ""}
      ${albums.length ? `<section><div class="search-section-head"><h2>${TagcastI18n.html("search.tab.albums")} <span class="muted">${TagcastI18n.number(albums.length)}</span></h2>${albums.length > 6 ? showAll("albums") : ""}</div>${albumGrid(albums.slice(0, 6))}</section>` : ""}
      ${!artists.length && !albums.length && !songs.length && !globalSearch.loading ? `<p class="empty">${TagcastI18n.html("search.noResults", {query})}</p>` : ""}`;
  } else if (tab === "artists") {
    body = artists.length ? resultWindow(artists.slice(0, globalSearch.artistLimit), artists.length, artistList, "artists") : `<p class="empty">${TagcastI18n.html("search.noResults", {query})}</p>`;
  } else if (tab === "albums") {
    body = albums.length ? resultWindow(albums.slice(0, globalSearch.albumLimit), albums.length, albumGrid, "albums") : `<p class="empty">${TagcastI18n.html("search.noResults", {query})}</p>`;
  } else {
    body = songs.length ? resultWindow(songs, songTotal, songList, "songs") : globalSearch.loading ? "" : `<p class="empty">${TagcastI18n.html("search.noResults", {query})}</p>`;
  }
  host.innerHTML = tabs + status + body;
  if (typeof markPlaying === "function") markPlaying();
}

function resetSearchResults(saved = {}) {
  globalSearch.request += 1;
  Object.assign(globalSearch, {details: state.details, session: state.connection.playback_session,
    tracks: [], total: 0, people: [], loading: false, waiting: state.loading, error: null, snapshot: saved.snapshot || "",
    artistLimit: saved.artistLimit || SEARCH_PAGE_SIZE, albumLimit: saved.albumLimit || SEARCH_PAGE_SIZE, trackLimit: saved.trackLimit || SEARCH_PAGE_SIZE});
}

async function runGlobalSearch() {
  const {query, details, session} = globalSearch, request = ++globalSearch.request;
  const current = () => request === globalSearch.request && details === state.details && session === state.connection.playback_session;
  globalSearch.waiting = state.loading;
  globalSearch.error = null;
  if (query.length < 2 || !globalSearchWords(query).length || state.loading) { renderGlobalSearch(); return; }
  if (!live()) {
    const found = localTracks(query, "relevance");
    Object.assign(globalSearch, {tracks: found.tracks.slice(0, globalSearch.trackLimit), total: found.total});
    renderGlobalSearch();
    if (typeof syncHistory === "function") syncHistory();
    return;
  }
  globalSearch.loading = true;
  renderGlobalSearch();
  try {
    do {
      const offset = globalSearch.tracks.length;
      const data = await api(`/api/tracks?q=${encodeURIComponent(query)}&order=relevance&offset=${offset}&limit=${SEARCH_PAGE_SIZE}`);
      if (!current()) return;
      if (!data.snapshot) throw viewFailure("errors.nav.tracks_outdated");
      if (globalSearch.snapshot && data.snapshot !== globalSearch.snapshot) {
        // A server-side replacement can precede the next frontend library refresh.
        resetSearchResults();
        if (offset) { await runGlobalSearch(); return; }
      }
      globalSearch.snapshot = data.snapshot || "";
      if (!offset) globalSearch.people = data.people || [];
      const page = data.tracks || [];
      globalSearch.tracks.push(...page);
      globalSearch.total = data.total || 0;
      if (!page.length || state.screen !== "search") break;
    } while (globalSearch.tracks.length < Math.min(globalSearch.trackLimit, globalSearch.total));
  } catch (error) {
    if (!current()) return;
    globalSearch.error = error;
  }
  globalSearch.loading = false;
  renderGlobalSearch();
  if (state.screen === "search" && typeof syncHistory === "function") syncHistory();
}

function showGlobalSearch(query, tab = "all", saved = {}) {
  globalSearch.query = String(query || "").trim().slice(0, 200);
  globalSearch.tab = GLOBAL_SEARCH_TABS.includes(tab) ? tab : "all";
  resetSearchResults(saved);
  if ($("#global-search").value !== globalSearch.query) $("#global-search").value = globalSearch.query;
  showScreen("search");
  window.scrollTo?.({top: 0});
  runGlobalSearch();
}

document.addEventListener("click", async event => {
  const tab = event.target.closest?.("[data-search-tab]");
  if (tab) {
    globalSearch.tab = tab.dataset.searchTab;
    renderGlobalSearch(); window.scrollTo?.({top: 0}); syncHistory();
    if (event.detail === 0) $("#search-page .section-tab[aria-current]")?.focus({preventScroll: true});
    return;
  }
  const more = event.target.closest?.("[data-search-more]");
  if (more) {
    const kind = more.dataset.searchMore, limit = {artists: "artistLimit", albums: "albumLimit"}[kind];
    const details = state.details, query = globalSearch.query;
    const start = limit ? globalSearch[limit] : globalSearch.tracks.length;
    if (limit) {
      globalSearch[limit] += SEARCH_PAGE_SIZE;
      renderGlobalSearch(); syncHistory();
    } else if (!globalSearch.loading) {
      globalSearch.trackLimit = globalSearch.tracks.length + SEARCH_PAGE_SIZE;
      await runGlobalSearch();
    }
    if (event.detail === 0 && state.screen === "search" && globalSearch.tab === kind
      && details === state.details && query === globalSearch.query) {
      const rows = $("#search-page").querySelectorAll({artists: ".search-artist", albums: ".album-open", songs: ".search-song-open"}[kind]);
      (rows[start] || $("#search-page [data-search-more]"))?.focus();
    }
    return;
  }
  const songs = event.target.closest?.("[data-global-search-songs]");
  if (songs) { $("#tracks-search").value = songs.dataset.globalSearchSongs; showTracks(0); }
});
TagcastI18n.subscribe(() => renderGlobalSearch());
