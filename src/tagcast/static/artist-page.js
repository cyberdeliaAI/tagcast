"use strict";

// The artist page: hero actions (Play all, Shuffle, Queue, Edit artist…) and the section tabs.
// It works on the album summaries and the existing queue functions; nothing here writes metadata.
const artistPage = {tab: "albums", queueOpen: false};

function artistPageAlbums() {
  if (!state.artist) return [];
  return albumShelf().filter(album => albumHasArtist(album, state.artist)).sort(SORTS.year);
}
function artistStatsText() {
  const albums = artistPageAlbums(), tracks = albums.reduce((sum, album) => sum + (album.track_count || 0), 0);
  if (libraryCountsPending()) return "";
  return [TagcastI18n.text("browse.count.albums", {count: albums.length}), TagcastI18n.text("library.total.tracks", {count: tracks})].join(" · ");
}

function artistActionsHtml() {
  const disabled = !live() || state.loading ? "disabled" : "";
  return `<button type="button" class="button primary" data-artist-play ${disabled}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5 12 8l-7 4.5z"/></svg>${TagcastI18n.html("artistPage.playAll")}</button>
    <button type="button" class="button" data-artist-shuffle title="${TagcastI18n.html("artistPage.shuffleTitle")}" ${disabled}>${TagcastI18n.html("artistPage.shuffle")}</button>
    <span class="artist-queue"><button type="button" class="button" data-artist-queue aria-haspopup="menu" aria-expanded="${artistPage.queueOpen}" aria-controls="artist-queue-menu" ${disabled}>${TagcastI18n.html("artistPage.queue")} ▾</button>
    <span class="artist-queue-menu" id="artist-queue-menu" role="menu" ${artistPage.queueOpen ? "" : "hidden"}><button type="button" role="menuitem" data-artist-enqueue="end">${TagcastI18n.html("artistPage.addToQueue")}</button><button type="button" role="menuitem" data-artist-enqueue="next">${TagcastI18n.html("artistPage.playNext")}</button></span></span>
    ${live() ? `<button type="button" class="button" data-artist-edit ${state.loading ? "disabled" : ""}>${TagcastI18n.html("artistPage.edit")}</button>` : ""}`;
}

function artistTabsHtml() {
  const albums = artistPageAlbums(), tracks = albums.reduce((sum, album) => sum + (album.track_count || 0), 0);
  const tab = (key, label, count) => `<button type="button" role="tab" class="artist-tab" data-artist-tab="${key}" aria-selected="${artistPage.tab === key}">${TagcastI18n.html(label)}${count === undefined || count === null ? "" : ` <span class="artist-tab-count">${TagcastI18n.number(count)}</span>`}</button>`;
  const about = !$("#artist-biography").hidden, discover = !$("#artist-discover").hidden;
  return tab("albums", "artistPage.tabs.albums", albums.length) + (live() ? tab("tracks", "artistPage.tabs.tracks", tracks) : "")
    + (about ? tab("about", "artistPage.tabs.about") : "") + (discover ? tab("similar", "artistPage.tabs.similar") : "");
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
  if (!["albums", "about", "similar"].includes(artistPage.tab)) artistPage.tab = "albums";
  const tabsHtml = artistTabsHtml();
  if (tabs.innerHTML !== tabsHtml) tabs.innerHTML = tabsHtml;
  document.body.dataset.artistTab = artistPage.tab;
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
  artistPage.tab = tab;
  if (tab === "similar" && !$("#artist-discover").open) $("#artist-discover-toggle")?.click();
  renderArtistPage();
}

document.addEventListener("click", event => {
  const target = event.target;
  if (target.closest?.("[data-artist-play]")) playArtistAlbums(false);
  else if (target.closest?.("[data-artist-shuffle]")) playArtistAlbums(true);
  else if (target.closest?.("[data-artist-queue]")) setArtistQueueMenu(!artistPage.queueOpen);
  else if (target.closest?.("[data-artist-enqueue]")) { queueArtistAlbums(target.closest("[data-artist-enqueue]").dataset.artistEnqueue === "next"); setArtistQueueMenu(false, true); }
  else if (target.closest?.("[data-artist-edit]")) openEditor(artistPageAlbums().flatMap(itemIds));
  else if (target.closest?.("[data-artist-tab]")) selectArtistTab(target.closest("[data-artist-tab]").dataset.artistTab);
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
