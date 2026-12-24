"use strict";

// The artist page: hero actions (Play all, Shuffle, Queue, Edit albums…) and the section tabs.
// It works on the album summaries and the existing queue functions; nothing here writes metadata.
const artistPage = {tab: "albums", queueOpen: false, appearancesPage: 0};
let artistAppearances = null;

function artistPageAlbums() {
  if (!state.artist) return [];
  return albumShelf().filter(album => albumHasArtist(album, state.artist)).sort(SORTS.year);
}
function artistStatsText() {
  const albums = artistPageAlbums(), tracks = albums.reduce((sum, album) => sum + (album.track_count || 0), 0);
  if (libraryCountsPending()) return "";
  return [TagcastI18n.text("browse.count.albums", {count: albums.length}), TagcastI18n.text("library.total.tracks", {count: tracks})].join(" · ");
}

// Keep the read-only appearances beside the discography without changing the
// scope of its bulk editing, selection or playback actions.
async function loadArtistAppearances(entry, ids) {
  entry.loading = true;
  const current = () => artistAppearances === entry
    && entry.albums === state.albums && entry.details === state.details && entry.session === state.connection.playback_session;
  try {
    const matches = new Set();
    for (let offset = 0; offset < ids.length; offset += 100) {
      const {album_ids} = await api(`/api/artist/appearances?ids=${encodeURIComponent(ids.slice(offset, offset + 100).join(","))}`);
      if (!current()) return;
      for (const id of album_ids) matches.add(id);
    }
    entry.matches = matches;
  } catch (error) {
    if (current()) entry.error = error;
  } finally {
    if (current()) {
      entry.loading = false;
      renderArtistAppearances();
      if (typeof syncHistory === "function") syncHistory();
    }
  }
}

function renderArtistAppearances() {
  const section = $("#artist-appearances"), title = $("#artist-own-albums");
  const visible = Boolean(state.artist) && state.screen === "albums" && artistPage.tab === "albums" && !state.loading;
  const {artist, albums, details} = state, session = state.connection.playback_session;
  title.hidden = !visible;
  if (!visible || live() && (!state.connection.connected || !session)) { section.hidden = true; return; }
  let entry = artistAppearances;
  if (!entry || entry.artist !== artist || entry.albums !== albums || entry.details !== details || entry.session !== session) {
    entry = artistAppearances = {artist, albums, details, session, matches: new Set(), loading: false, error: null};
    if (live()) {
      const ids = artistProfileSelection(artist)?.artists;
      if (ids?.length) loadArtistAppearances(entry, ids);
    } else {
      for (const album of details.values()) {
        if (album.tracks.some(track => track.performers?.length
          ? track.performers.some(person => person.name === artist) : track.artist === artist)) {
          entry.matches.add(String(album.id));
        }
      }
    }
  }
  const sort = currentAlbumSort();
  const shelf = entry.matches.size ? albumShelf() : [];
  const rows = (shelf.length && sort === "random" ? randomAlbumSummaries(shelf) : shelf)
    .filter(album => !albumHasArtist(album, artist) && itemIds(album).some(id => entry.matches.has(id)));
  if (sort !== "random") rows.sort(SORTS[sort] || SORTS.title);
  const size = pageSize(), lastPage = Math.max(0, Math.ceil(rows.length / size) - 1);
  if (!entry.loading && !entry.error) artistPage.appearancesPage = Math.min(artistPage.appearancesPage, lastPage);
  const page = artistPage.appearancesPage, items = rows.slice(page * size, (page + 1) * size);
  section.hidden = !(rows.length || entry.loading || entry.error);
  const list = $("#artist-appearances-list"), status = $("#artist-appearances-status"), pagination = $("#artist-appearances-pagination");
  list.className = state.view === "list" ? "album-list" : "album-grid";
  const html = !items.length ? "" : state.view === "list"
    ? listView(items, {selectable: false, header: null}) : gridView(items, false);
  if (html !== list.appearanceHtml) {
    keepFocusWhile(list, () => { list.innerHTML = html; });
    list.appearanceHtml = html;
    updateFavouriteControls();
  }
  status.textContent = entry.loading ? TagcastI18n.text("common.loading") : entry.error ? TagcastI18n.errorText(entry.error) : "";
  $("#artist-appearances-retry").hidden = !entry.error;
  pagination.innerHTML = lastPage > 0
    ? `<button class="button small" data-appearance-page="-1" ${page === 0 ? "disabled" : ""}>${TagcastI18n.html("common.pagination.previous")}</button><span>${TagcastI18n.html("common.pagination.pageCounted", {page: page + 1, pages: lastPage + 1})}</span><button class="button small" data-appearance-page="1" ${page === lastPage ? "disabled" : ""}>${TagcastI18n.html("common.pagination.next")}</button>`
    : "";
}

function artistActionsHtml() {
  const disabled = !live() || state.loading ? "disabled" : "";
  return `<button type="button" class="button primary" data-artist-play ${disabled}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5 12 8l-7 4.5z"/></svg>${TagcastI18n.html("artistPage.playAll")}</button>
    <button type="button" class="button" data-artist-shuffle title="${TagcastI18n.html("artistPage.shuffleTitle")}" ${disabled}>${TagcastI18n.html("artistPage.shuffle")}</button>
    <span class="artist-queue"><button type="button" class="button" data-artist-queue aria-haspopup="menu" aria-expanded="${artistPage.queueOpen}" aria-controls="artist-queue-menu" ${disabled}>${TagcastI18n.html("artistPage.queue")} ▾</button>
    <span class="artist-queue-menu" id="artist-queue-menu" role="menu" ${artistPage.queueOpen ? "" : "hidden"}><button type="button" role="menuitem" data-artist-enqueue="end">${TagcastI18n.html("artistPage.addToQueue")}</button><button type="button" role="menuitem" data-artist-enqueue="next">${TagcastI18n.html("artistPage.playNext")}</button></span></span>
    ${live() ? `<button type="button" class="button" data-artist-edit ${state.loading ? "disabled" : ""}>${TagcastI18n.html("artistPage.edit")}</button>` : ""}`;
}

function syncArtistTabs() {
  const about = $("#artist-tab-about"), similar = $("#artist-tab-similar");
  about.hidden = $("#artist-biography").hidden;
  similar.hidden = $("#artist-discover").hidden;
  if ((artistPage.tab === "about" && about.hidden) || (artistPage.tab === "similar" && similar.hidden)) {
    artistPage.tab = "albums";
  }
  for (const key of ["albums", "about", "similar"]) {
    $("#artist-tab-" + key).setAttribute("aria-selected", String(artistPage.tab === key));
  }
  document.body.dataset.artistTab = state.artist && state.screen === "albums" ? artistPage.tab : "";
}

function renderArtistPage() {
  const actions = $("#artist-actions"), tabs = $("#artist-tabs");
  const on = Boolean(state.artist) && state.screen === "albums";
  actions.hidden = tabs.hidden = !on;
  if (!on) { artistPage.tab = "albums"; artistPage.queueOpen = false; document.body.dataset.artistTab = ""; return; }
  const html = artistActionsHtml();
  if (actions.artistHtml !== html) {
    const focused = actions.contains?.(document.activeElement) ? [...actions.querySelectorAll("button")].indexOf(document.activeElement) : -1;
    actions.innerHTML = html; actions.artistHtml = html;
    if (focused >= 0) actions.querySelectorAll("button")[focused]?.focus();
  }
  const albums = artistPageAlbums();
  $("#artist-tab-album-count").textContent = TagcastI18n.number(albums.length);
  $("#artist-tab-track-count").textContent = TagcastI18n.number(albums.reduce((sum, album) => sum + (album.track_count || 0), 0));
  $("#artist-tab-tracks").hidden = !live();
  syncArtistTabs();
}

// Play all keeps release order; Shuffle plays the albums in a random order. The first album
// replaces the queue and the rest follow it through the ordinary queue, in click order.
async function playArtistAlbums(shuffle = false) {
  const albums = artistPageAlbums();
  if (!albums.length || !live()) return;
  if (shuffle) for (let i = albums.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1)); [albums[i], albums[j]] = [albums[j], albums[i]];
  }
  await playCardAlbum(albums[0].id);
  for (const album of albums.slice(1)) addToQueue(album.id);
}
function queueArtistAlbums(next) {
  const albums = artistPageAlbums();
  // Play next inserts each album right after the current track, so add them in reverse.
  for (const album of next ? albums.reverse() : albums) addToQueue(album.id, null, next);
}
function setArtistQueueMenu(open, restoreFocus = false) {
  artistPage.queueOpen = open;
  const menu = $("#artist-queue-menu"), trigger = document.querySelector("[data-artist-queue]");
  if (menu) menu.hidden = !open;
  trigger?.setAttribute("aria-expanded", String(open));
  if (open) menu?.querySelector("button")?.focus();
  else if (restoreFocus) trigger?.focus();
}

function selectArtistTab(tab) {
  if (tab === "tracks") {
    $("#tracks-search").value = state.artist;
    showTracks(0);
    return;
  }
  if (artistPage.tab === "similar" && tab !== "similar") {
    leaveArtistDiscover();
    renderArtistDiscover();
  }
  artistPage.tab = tab;
  syncArtistTabs();
  renderArtistAppearances();
  if (artistPage.tab === "similar") openArtistDiscover();
  syncHistory();
}

document.addEventListener("click", event => {
  const target = event.target;
  const pageButton = target.closest?.("[data-appearance-page]");
  if (target.closest?.("#artist-appearances-retry")) {
    artistAppearances = null; renderArtistAppearances(); $("#artist-appearances-heading").focus();
  } else if (pageButton) {
    const direction = Number(pageButton.dataset.appearancePage);
    artistPage.appearancesPage = Math.max(0, artistPage.appearancesPage + direction);
    renderArtistAppearances();
    $("#artist-appearances-heading").focus();
    if (typeof syncHistory === "function") syncHistory();
  } else if (target.closest?.("[data-artist-play]")) playArtistAlbums(false);
  else if (target.closest?.("[data-artist-shuffle]")) playArtistAlbums(true);
  else if (target.closest?.("[data-artist-queue]")) setArtistQueueMenu(!artistPage.queueOpen);
  else if (target.closest?.("[data-artist-enqueue]")) { queueArtistAlbums(target.closest("[data-artist-enqueue]").dataset.artistEnqueue === "next"); setArtistQueueMenu(false, true); }
  else if (target.closest?.("[data-artist-edit]")) openEditor(artistPageAlbums().flatMap(itemIds));
  else if (target.closest?.("button[data-artist-tab]")) selectArtistTab(target.closest("[data-artist-tab]").dataset.artistTab);
  else if (target.closest?.("[data-biography-expand]")) {
    const button = target.closest("[data-biography-expand]"), box = button.closest(".artist-biography");
    const expanded = !box.classList.contains("expanded");
    box.classList.toggle("expanded", expanded);
    button.setAttribute("aria-expanded", String(expanded));
    button.textContent = TagcastI18n.text(expanded ? "artists.biography.readLess" : box.id === "album-information" ? "albumInfo.readFull" : "artists.biography.readFull");
  }
  if (artistPage.queueOpen && !target.closest?.(".artist-queue")) setArtistQueueMenu(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && artistPage.queueOpen) { event.preventDefault?.(); setArtistQueueMenu(false, true); }
});
TagcastI18n.subscribe(() => { $("#artist-actions").artistHtml = ""; renderArtistPage(); });
