"use strict";

const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

// As on the server: case, accents and spacing don't count ("bjork" finds "Björk").
const foldText = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().split(/\s+/).filter(Boolean).join(" ");

function setActionStatus(selector, message, working = false) {
  const node = $(selector);
  if (!node) return;
  if (message !== undefined) node.textContent = message;
  node.classList.add("operation-status");
  node.setAttribute("data-working", String(working));
  node.setAttribute("role", "status");
}

function searchClearButton(id, value = "", disabled = false) {
  return `<button type="button" class="search-clear" data-search-clear="${escapeHtml(id)}" aria-controls="${escapeHtml(id)}" aria-label="${TagcastI18n.html("common.clearSearch")}" title="${TagcastI18n.html("common.clearSearch")}" ${!value || disabled ? "hidden" : ""}><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 4 8 8m0-8-8 8"/></svg></button>`;
}

function clearableSearchInput(id, attributes, value = "", disabled = false) {
  return `<span class="clearable-search"><input id="${escapeHtml(id)}" ${attributes} value="${escapeHtml(value)}" ${disabled ? "disabled" : ""}>${searchClearButton(id, value, disabled)}</span>`;
}

function syncSearchClearButtons() {
  for (const button of document.querySelectorAll("[data-search-clear]")) {
    const input = document.getElementById(button.dataset.searchClear);
    button.hidden = !input || !input.value || input.disabled || input.readOnly;
  }
}

document.addEventListener("input", syncSearchClearButtons);
document.addEventListener("click", event => {
  const button = event.target.closest("[data-search-clear]");
  if (!button) return;
  const id = button.dataset.searchClear, input = document.getElementById(id);
  if (!input || !input.value || input.disabled || input.readOnly) return;
  input.value = "";
  syncSearchClearButtons();
  // Reuse each search's input handling; explicit Search forms still wait for submit.
  input.dispatchEvent(new Event("input", {bubbles: true}));
  document.getElementById(id)?.focus();
});

const colors = ["#627b70", "#ab7555", "#6c7b89", "#a98a56", "#836d7b", "#71856b"];
// state.albums holds small album summaries (no tracks); full albums live in state.details.
const state = {playlistsCount: null, albums: [], details: new Map(), albumFavourites: new Set(), albumFavouriteError: "", artistFavourites: new Set(), artistFavouriteError: "", artistNames: [], editorNames: {genres: [], composers: []}, artist: null, view: storedView(), perPage: storedPageSize("tagcast-per-page"), history: storedHistory(), selected: new Set(), page: 0, mode: "demo", loading: false, connection: {connected: false, configured: false, account: ""}};
const metadataEditingDefaults = {applyYearToTracks: storedTrackYearDefault()};
const libraryNotice = {visible: document.documentElement.dataset.libraryNotice !== "hidden"};
let libraryLoadRequest = 0;
let loadedLibrarySession = null;
let preparingAlbumOverview = false;
let startupSync = "";
let deferredStartupCheck = null;
let combinedNoticeProfile = "";

const combinedAlbumView = () => live() && Boolean(state.connection.combine_sets || state.connection.combined_view);
const albumMetadataBlocked = (album, combineSets = state.connection.combine_sets) =>
  live() && Boolean(combineSets || album.combined_view);
function updateCombinedNotice() {
  const banner = $("#combined-albums-notice");
  if (!banner) return;
  let dismissed = false;
  if (combinedNoticeProfile) try {
    const key = `tagcast-combined-notice:${combinedNoticeProfile}`;
    dismissed = localStorage.getItem(key) === "hidden";
    if (live() && !state.connection.combine_sets && !state.connection.combined_view && !state.loading) localStorage.removeItem(key);
  } catch { /* private window */ }
  banner.hidden = !combinedAlbumView() || !state.connection.connected || state.loading || !combinedNoticeProfile || dismissed;
  const message = $("#combined-albums-message");
  const key = state.connection.combine_sets ? "combined.notice" : "combined.noticeOff";
  message.dataset.i18n = key;
  message.textContent = TagcastI18n.text(key);
}
function updateSettingsMultiDiscAdvice() {
  const advice = $("#settings-multi-disc-limits");
  if (!advice) return;
  const combined = state.connection.connected && !state.loading && combinedAlbumView();
  advice.className = combined ? "warn-box" : "muted";
  const key = !combined ? "combined.settings.limits"
    : state.connection.combine_sets ? "combined.settings.active" : "combined.noticeOff";
  advice.textContent = TagcastI18n.text(key);
}
$("#combined-notice-dismiss").addEventListener("click", () => {
  if (combinedNoticeProfile) try { localStorage.setItem(`tagcast-combined-notice:${combinedNoticeProfile}`, "hidden"); } catch { /* private window */ }
  $("#combined-albums-notice").hidden = true; $("#mode-badge").focus();
});
// Interface text keys; the visible text follows the interface language.
const libraryLoadingMessages = [
  "library.loading.void",
  "library.loading.cloud",
  "library.loading.sofa",
  "library.loading.counting",
  "library.loading.cable",
  "library.loading.humming",
  "library.loading.records",
  "library.loading.hamsters",
];
let libraryLoadingMessageIndex = -1;
let libraryLoadingRefresh = false;

function nextLibraryLoadingMessage() {
  libraryLoadingMessageIndex = libraryLoadingMessageIndex < 0
    ? Math.floor(Math.random() * libraryLoadingMessages.length)
    : (libraryLoadingMessageIndex + 1) % libraryLoadingMessages.length;
  return TagcastI18n.text(libraryLoadingMessages[libraryLoadingMessageIndex]);
}

// Whole sentences: the playful message, a fresh download note and the patience note.
function libraryLoadingText(message, refresh) {
  if (preparingAlbumOverview) return TagcastI18n.text("library.loading.overview");
  return [message, refresh ? TagcastI18n.text("library.loading.fresh") : "", TagcastI18n.text("library.loading.patience")].filter(Boolean).join(" ");
}

function playbackLibraryReady() {
  return live() && (!state.loading || (preparingAlbumOverview && state.connection.connected
    && loadedLibrarySession === state.connection.playback_session));
}

$("#notice-dismiss").addEventListener("click", () => {
  libraryNotice.visible = false;
  document.documentElement.dataset.libraryNotice = "hidden";
  $("#library-notice").hidden = true;
  try { localStorage.setItem("tagcast-library-notice", "hidden"); } catch { /* private window */ }
  $("#mode-badge").focus();
});
const live = () => state.mode === "live";
let devicePoll = null;
let saving = false;
let reloadOnApply = false;
let editing = null;
let pending = null;
let toastTimer, toastAction;
let searchTimer;
let opening = false;
let checking = 0; // background read-backs still running
let pendingAlbums = null; // read-back albums waiting for the editor to close
let saveOrder = 0; // only the newest save's read-back replaces the album list

// Saves to iBroadcast are kept in this browser, so History (and Undo) survive a reload.
function storedHistory() {
  try {
    const entries = JSON.parse(localStorage.getItem("tagcast-history") || localStorage.getItem("library-studio-history") || "[]");
    return Array.isArray(entries) ? entries.map(h => h.status === "sent" ? {...h, status: "unverified", changes: h.changes.map(c => c.status === "sent" ? {...c, status: "unverified"} : c)} : h) : [];
  } catch { return []; }
}

function rememberHistory() {
  try { localStorage.setItem("tagcast-history", JSON.stringify(state.history.filter(h => h.source === "ibroadcast").slice(0, 300))); } catch { /* private window or full */ }
}

function storedView() {
  try { return localStorage.getItem("tagcast-view") === "list" ? "list" : "grid"; } catch { return "grid"; }
}

// Albums or album artists per page, as chosen; 0 when nothing was chosen yet.
function storedPageSize(key) {
  try { const n = Number(localStorage.getItem(key)); return [24, 50, 100, 200].includes(n) ? n : 0; } catch { return 0; }
}

function rememberPageSize(key, size) {
  try { localStorage.setItem(key, String(size)); } catch { /* private window */ }
}

function storedTrackYearDefault() {
  try { return localStorage.getItem("tagcast-apply-album-year-to-tracks") === "1"; }
  catch { return false; }
}

function setTrackYearDefault(enabled) {
  metadataEditingDefaults.applyYearToTracks = enabled === true;
  try { localStorage.setItem("tagcast-apply-album-year-to-tracks", enabled === true ? "1" : "0"); }
  catch { /* private window */ }
}

function demoLibrary() {
  const examples = [
    ["Pink Floyd", "Wish You Were Here", 1975, "Progressive Rock", ["Shine On You Crazy Diamond (Parts I–V)", "Welcome to the Machine", "Have a Cigar", "Wish You Were Here", "Shine On You Crazy Diamond (Parts VI–IX)"]],
    ["Pink Floyd", "The Dark Side of the Moon (2011 Remaster)", 2011, "Progressive Rock", ["Speak to Me", "Breathe (In the Air)", "On the Run", "Time", "The Great Gig in the Sky", "Money", "Us and Them", "Any Colour You Like", "Brain Damage", "Eclipse"]],
    ["Kate Bush", "Hounds of Love", 0, "", ["Running Up That Hill (A Deal with God)", "Hounds of Love", "The Big Sky", "Mother Stands for Comfort", "Cloudbusting", "And Dream of Sheep", "Under Ice", "Waking the Witch", "Watching You Without Me", "Jig of Life", "Hello Earth", "The Morning Fog"]],
    ["Kate Bush", "The Dreaming", 1982, "Art Pop", ["Sat in Your Lap", "There Goes a Tenner", "Pull Out the Pin", "Suspended in Gaffa", "Leave It Open", "The Dreaming", "Night of the Swallow", "All the Love", "Houdini", "Get Out of My House"]],
    ["Massive Attack", "Mezzanine", 1998, "Trip Hop", ["Angel", "Risingson", "Teardrop", "Inertia Creeps", "Exchange", "Dissolved Girl", "Man Next Door", "Black Milk", "Mezzanine", "Group Four", "(Exchange)"]],
    ["Massive Attack", "Blue Lines", 1991, "", ["Safe from Harm", "One Love", "Blue Lines", "Be Thankful for What You've Got", "Five Man Army", "Unfinished Sympathy", "Daydreaming", "Lately", "Hymn of the Big Wheel"]],
  ];
  return examples.map(([artist, name, year, genre, titles], i) => ({
    id: i + 1, artist, name, year, disc: 1, color: colors[i],
    tracks: titles.map((title, t) => ({id: (i + 1) * 100 + t, title, artist, year, genre, uploaded_on: `2025-01-0${i + 1}`, track: t + 1})),
  }));
}

const displayedTrackNumber = track => track.display_track ?? track.track;
const trackGenres = t => t.genres ?? (t.genre?.trim() ? [t.genre.trim()] : []);
// Match the server: ignore case, spacing and quotation marks; retain version text.
const titleKey = title => String(title || "").normalize("NFC").replace(/['"‘’‚‛“”„‟«»‹›]/g, "").toLocaleLowerCase().split(/\s+/).filter(Boolean).join(" ");
function duplicateTrackNumber(track) {
  const position = Number(track.track);
  return Number.isInteger(position) && position > 0 ? position : 0;
}
function duplicateTrackPosition(track) {
  const position = duplicateTrackNumber(track);
  // iBroadcast's combined view retains the track's original disc album_id.
  return position ? JSON.stringify([Number(track.album_id) || 0, position]) : "";
}
// A repeated title elsewhere in a track list is not an extra copy. Compare per disc.
function duplicateTrackKey(track) {
  const position = duplicateTrackPosition(track), title = titleKey(track.title);
  return position && title ? JSON.stringify([position, title]) : "";
}

function repeatedTrackPositions(album) {
  const seen = new Set(), repeated = new Set();
  for (const t of album.tracks) {
    const position = duplicateTrackPosition(t);
    if (position) (seen.has(position) ? repeated : seen).add(position);
  }
  return repeated;
}

function storedUploadDay(value) {
  const day = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number(day.slice(0, 4)) > 0
    && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day ? day : "";
}

function summarize(album) {
  const genres = splitGenres(album.tracks.flatMap(trackGenres)).sort();
  return {id: String(album.id), name: album.name, artist: album.artist, year: album.year, disc: album.disc, rating: album.rating || 0,
    ...(album.combined_view ? {combined_view: true} : {}),
    album_artists: albumArtistEntries(album), artist_id: album.artist_id || 0, artist_rating: album.artist_rating || 0, artist_image: album.artist_image || "", artist_artwork_id: album.artist_artwork_id || 0,
    artwork: album.artwork || "", color: album.color, track_count: album.tracks.length, genres,
    upload_dates: [...new Set(album.tracks.map(t => String(t.uploaded_on || "").trim().slice(0, 10)))].sort(),
    uploaded_at: album.tracks.map(t => t.uploaded_at || storedUploadDay(t.uploaded_on)).sort().at(-1) || "",
    no_genre: album.tracks.filter(t => !trackGenres(t).length).length,
    combined_genres: album.tracks.filter(t => hasCombined(trackGenres(t))).length,
    no_composer: album.tracks.filter(t => !(t.composers || []).length).length,
    track_gaps: (() => {
      const groups = new Map();
      for (const t of album.tracks) {
        const key = JSON.stringify([t.album_id || album.id, t.disc || 0]);
        if (!groups.has(key)) groups.set(key, new Set());
        const n = Number(displayedTrackNumber(t)); if (n > 0) groups.get(key).add(n);
      }
      return [...groups.values()].reduce((n, positions) => n + (positions.size ? Math.max(...positions) - positions.size : 0), 0);
    })(),
    duplicates: (keys => keys.length - new Set(keys).size)(album.tracks.map(duplicateTrackKey).filter(Boolean)),
    repeated_numbers: (numbers => numbers.length - new Set(numbers).size)(album.tracks.map(duplicateTrackPosition).filter(Boolean)),
    no_cover: album.tracks.filter(t => !(t.artwork_id ?? album.artwork)).length};
}

function useLocal(albums, mode) {
  startupSync = ""; deferredStartupCheck = null;
  pendingAlbums = null;
  loadedLibrarySession = null;
  preparingAlbumOverview = false;
  saveOrder += 1;
  libraryLoadRequest += 1; state.loading = false; state.playlistsCount = null;
  $("#library-loading").hidden = true;
  closeBrowseOptions();
  resetEditorArtistChoices();
  if (typeof resetTags === "function") resetTags();
  if (typeof resetAlbumMerge === "function") resetAlbumMerge();
  if (typeof resetAlbumSplit === "function") resetAlbumSplit();
  if (typeof resetTrackComparison === "function") resetTrackComparison();
  if (typeof closeHelp === "function") closeHelp(false);
  if (typeof resetGuideAlbumNotes === "function") resetGuideAlbumNotes();
  if (typeof resetAlbumGuide === "function") resetAlbumGuide(false);
  if (typeof resetCleanup === "function") resetCleanup(true);
  if (typeof resetArtistCleanup === "function") resetArtistCleanup(true);
  if (typeof resetDuplicateCleanup === "function") resetDuplicateCleanup(true);
  if (typeof resetSelectedAlbumTrash === "function") resetSelectedAlbumTrash();
  if (typeof resetEmptyTrashReview === "function") resetEmptyTrashReview();
  resetAlbumOrder();
  if (typeof resetArtistBrowse === "function") resetArtistBrowse();
  if (typeof resetAlbumInformation === "function") resetAlbumInformation();
  if (typeof resetTrackLyrics === "function") resetTrackLyrics();
  if (typeof resetPlaylistOrder === "function") resetPlaylistOrder();
  if (typeof resetBrowse === "function") resetBrowse();
  if (typeof resetFavourites === "function") resetFavourites();
  if (typeof resetPlaylistImport === "function") resetPlaylistImport();
  if (typeof installWorklist === "function") installWorklist(null);
  if (typeof resetRecentlyPlayed === "function") resetRecentlyPlayed();
  if (typeof detachQueueMemory === "function") detachQueueMemory();
  if (typeof stopPlayer === "function") stopPlayer();
  if (typeof resetAlbumView === "function") resetAlbumView();
  for (const album of albums) for (const t of album.tracks) { t.genres = trackGenres(t); t.composers ??= []; }
  state.mode = mode; state.artistNames = []; state.editorNames = {genres: [], composers: []};
  state.albumFavourites = new Set(); state.albumFavouriteError = "";
  state.artistFavourites = new Set(); state.artistFavouriteError = "";
  state.details = new Map(albums.map(a => [String(a.id), a]));
  state.albums = albums.map(summarize);
}

async function albumDetails(ids) {
  const details = state.details;
  const missing = ids.filter(id => !details.has(String(id)));
  if (missing.length && live()) {
    const colorsById = new Map(state.albums.map(a => [String(a.id), a.color]));
    for (let i = 0; i < missing.length; i += 100) {
      const data = await api(`/api/albums?ids=${missing.slice(i, i + 100).map(encodeURIComponent).join(",")}`);
      for (const album of data.albums) details.set(String(album.id), {...album, color: colorsById.get(String(album.id))});
    }
  }
  return ids.map(id => details.get(String(id))).filter(Boolean);
}

// Use the page status line when it is on screen. Keep feedback reachable
// above the transport when the page is scrolled away or the player is expanded.
const narrowStatusView = globalThis.matchMedia?.("(max-width: 760px)");
function placeToast() {
  const box = $("#toast"), slot = $("#page-status-slot");
  const stage = $("#player-stage");
  let host = stage;
  if (narrowStatusView?.matches && !document.body.classList.contains("visual-player-open") && !document.fullscreenElement) {
    const top = slot.getBoundingClientRect().top;
    const player = $("#player");
    const visibleBottom = player.hidden ? window.innerHeight : player.getBoundingClientRect().top;
    if (top >= 0 && top < visibleBottom && !document.querySelector("dialog[open]")) host = slot;
  }
  if (box.parentElement !== host) host.appendChild(box);
}
function repositionVisibleToast() {
  if (!$("#toast").hidden) placeToast();
}
narrowStatusView?.addEventListener("change", repositionVisibleToast);
document.addEventListener("fullscreenchange", repositionVisibleToast);

function toast(text, action = null) {
  clearTimeout(toastTimer);
  const box = $("#toast");
  toastAction = action;
  placeToast();
  box.textContent = text;
  if (action) box.innerHTML = `${escapeHtml(text)} <button type="button" class="button small" data-toast-action>${TagcastI18n.html("history.undo")}</button>`;
  box.hidden = false;
  toastTimer = setTimeout(() => { box.hidden = true; toastAction = null; }, Math.max(action ? 15000 : 6000, text.length * 70));
}
$("#toast").addEventListener("click", event => {
  if (!event.target.closest("[data-toast-action]") || !toastAction) return;
  const action = toastAction;
  toastAction = null;
  clearTimeout(toastTimer);
  $("#toast").hidden = true;
  action();
});
