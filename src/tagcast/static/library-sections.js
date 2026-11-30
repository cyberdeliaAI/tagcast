"use strict";

// Lists: section headers with a jump index, smart filter chips, selection mode and the one
// "Long lists" display setting. Everything here reads the summaries already in memory.

// Section headers follow the sort: letters for name sorts, decades for year sorts. Other sorts
// (rating, upload date, random) have no sections. Only the Albums list marks its starts, so
// other pages that reuse the card markup never show headers.
const albumSections = {starts: new Map(), list: [], sort: "", rendering: false};

function albumSectionLabel(album, sort) {
  if (sort === "artist" || sort === "artist_za") return librarySortLetter(album.artist);
  if (sort === "title" || sort === "title_za") return librarySortLetter(album.name);
  if (sort === "year" || sort === "newest") {
    const year = Number(album.year);
    return year > 0 ? TagcastI18n.text("library.section.decade", {decade: Math.floor(year / 10) * 10}) : TagcastI18n.text("library.section.noYear");
  }
  return null;
}

function planAlbumSections(items, sort) {
  albumSections.starts = new Map(); albumSections.list = []; albumSections.sort = sort;
  // An artist's page is short enough to read without sections.
  if (state.artist) return;
  let previous = null;
  items.forEach((album, index) => {
    const label = albumSectionLabel(album, sort);
    if (label === null || label === previous) return;
    previous = label;
    albumSections.starts.set(album, label);
    albumSections.list.push({label, index});
  });
}

// Wraps a card or row renderer so that only the Albums list inserts headers, also for chunks
// that continuous scrolling renders later.
function sectionedAlbumView(view) {
  return items => {
    albumSections.rendering = true;
    try { return view(items); } finally { albumSections.rendering = false; }
  };
}
function albumSectionHeader(album, columns = 0) {
  if (!albumSections.rendering) return "";
  const label = albumSections.starts.get(album);
  if (!label) return "";
  const text = escapeHtml(label);
  return columns ? `<tr class="library-section-row" data-section="${text}"><th colspan="${columns}" scope="colgroup">${text}</th></tr>`
    : `<h3 class="library-section" data-section="${text}">${text}</h3>`;
}

// Letters always show A–Z (absent letters disabled) so the index keeps its place; decades show
// the ones present.
function renderAlbumJumpIndex() {
  const host = $("#albums-jump");
  if (!host) return;
  const sections = albumSections.list, letters = ["artist", "artist_za", "title", "title_za"].includes(albumSections.sort);
  host.hidden = sections.length < 2 || libraryCountsPending();
  if (host.hidden) { host.innerHTML = ""; return; }
  const present = new Set(sections.map(section => section.label));
  let labels = letters ? ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"] : sections.map(section => section.label);
  if (albumSections.sort.endsWith("_za")) labels = labels.reverse();
  const html = labels.map(label => `<button type="button" data-jump="${escapeHtml(label)}" ${present.has(label) ? "" : "disabled"}>${escapeHtml(label)}</button>`).join("");
  if (host.innerHTML !== html) host.innerHTML = html;
}

function jumpToAlbumSection(label) {
  const section = albumSections.list.find(item => item.label === label);
  if (!section) return;
  if (albumContinuous.enabled) {
    const needed = Math.ceil((section.index + 1) / albumContinuous.batch) * albumContinuous.batch;
    if (albumContinuous.count < needed) { albumContinuous.count = needed; render(); }
    albumContinuous.mount?.(Math.floor(section.index / albumContinuous.batch));
  } else {
    const page = Math.floor(section.index / pageSize());
    if (page !== state.page) { state.page = page; render(); }
  }
  const target = document.querySelector(`#albums [data-section="${CSS.escape(label)}"]`);
  target?.scrollIntoView?.({block: "start"});
  target?.setAttribute?.("tabindex", "-1");
  target?.focus?.({preventScroll: true});
}
document.addEventListener("click", event => {
  const jump = event.target.closest?.("[data-jump]");
  if (jump && !jump.disabled) jumpToAlbumSection(jump.dataset.jump);
});

// Smart filter chips: one per check that currently matches something, plus All and the active one.
function filterChipsHtml(kind, filters, current) {
  return filters.filter(option => option.value === "all" || option.value === current || option.count > 0).map(option => {
    const count = libraryCountsPending() ? "" : `<span class="filter-chip-count">${TagcastI18n.number(option.count)}</span>`;
    return `<button type="button" class="filter-chip" data-filter-chip="${kind}:${escapeHtml(option.value)}" aria-pressed="${option.value === current}" ${option.disabled ? "disabled" : ""}><span>${escapeHtml(option.label)}</span>${count}</button>`;
  }).join("");
}
function renderFilterChips(kind, filters, current) {
  const host = $(`#${kind}-chips`);
  if (!host) return;
  const html = filterChipsHtml(kind, filters, current);
  if (host.innerHTML !== html) host.innerHTML = html;
}
document.addEventListener("click", event => {
  const chip = event.target.closest?.("[data-filter-chip]");
  if (!chip || chip.disabled) return;
  const [kind, value] = chip.dataset.filterChip.split(":"), input = browseChoiceInputs(kind).filter;
  if (input.value === value) return;
  input.value = value;
  if (kind === "artists") { artistBrowse.page = 0; renderArtistBrowse(); }
  else { state.page = 0; render(); }
});

// Selection mode: checkboxes, the accent ring and the floating bar appear only while selecting.
const albumSelection = {mode: false, anchor: null, shift: false};
function albumsSelectable() { return Boolean(state.artist) || live(); }
function setAlbumSelectionMode(on) {
  albumSelection.mode = on;
  if (!on) { albumSelection.anchor = null; if (state.selected.size) state.selected.clear(); }
  render();
}
function syncAlbumSelectionMode() {
  if (state.selected.size) albumSelection.mode = true;
  if (!albumsSelectable()) albumSelection.mode = false;
  document.body.classList.toggle("selecting", albumSelection.mode);
  const button = $("#select-mode");
  button.hidden = !albumsSelectable();
  button.setAttribute("aria-pressed", String(albumSelection.mode));
  button.textContent = TagcastI18n.text(albumSelection.mode ? "library.selectMode.done" : "library.selectMode.start");
  const items = filteredAlbums(), all = items.length > 0 && items.every(isSelected);
  $("#select-matching").hidden = all || !items.length;
  $("#select-matching").textContent = TagcastI18n.text("library.selectMode.matching", {count: items.length});
}
$("#select-mode").addEventListener("click", () => setAlbumSelectionMode(!albumSelection.mode));
$("#select-matching").addEventListener("click", () => {
  for (const album of filteredAlbums()) for (const id of itemIds(album)) state.selected.add(id);
  render();
});
// Shift-click selects the range from the previous checkbox; the change event has no modifier keys.
document.addEventListener("click", event => {
  if (event.target.matches?.("[data-select]")) albumSelection.shift = Boolean(event.shiftKey);
}, true);
function selectAlbumRange(id, checked) {
  const items = filteredAlbums(), index = items.findIndex(album => String(album.id) === String(id));
  const anchor = albumSelection.shift && albumSelection.anchor !== null ? items.findIndex(album => String(album.id) === albumSelection.anchor) : -1;
  albumSelection.shift = false; albumSelection.anchor = String(id);
  if (index < 0 || anchor < 0 || anchor === index) return false;
  for (const album of items.slice(Math.min(anchor, index), Math.max(anchor, index) + 1)) {
    for (const item of itemIds(album)) { if (checked) state.selected.add(item); else state.selected.delete(item); }
  }
  return true;
}
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.defaultPrevented || !albumSelection.mode || state.screen !== "albums"
    || document.querySelector("dialog[open]") || event.target.closest?.("input, textarea, select")) return;
  event.preventDefault?.(); setAlbumSelectionMode(false);
});

// One setting for every long list: pages of a size, or continuous scrolling where a list offers it.
const LIST_DISPLAY_SELECTS = ["#per-page", "#artists-per-page", "#browse-per-page", "#favourites-per-page", "#recently-played-per-page", "#favourite-artists-per-page", "#guide-per-page"];
function listDisplaySettingsPanel() {
  const current = $("#per-page").value || "24";
  const options = [["24", "page.perPage.size24"], ["50", "page.perPage.size50"], ["100", "page.perPage.size100"], ["200", "page.perPage.size200"], ["continuous", "continuous.mode"]];
  return `<section class="list-display-settings" data-settings-category="interface"><h3>${TagcastI18n.html("settings.lists.heading")}</h3><p class="muted">${TagcastI18n.html("settings.lists.note")}</p><label>${TagcastI18n.html("settings.lists.label")} <select id="list-display">${options.map(([value, key]) => `<option value="${value}" ${value === current ? "selected" : ""}>${TagcastI18n.html(key)}</option>`).join("")}</select></label></section>`;
}
function applyListDisplay(value) {
  for (const selector of LIST_DISPLAY_SELECTS) {
    const select = document.querySelector(selector);
    if (!select?.querySelectorAll) continue;
    const values = [...select.querySelectorAll("option")].filter(option => !option.hidden).map(option => option.value);
    const sizes = values.filter(option => option !== "continuous").map(Number);
    const choice = values.includes(value) ? value : String(value === "continuous" ? Math.max(...sizes) : sizes.reduce((best, size) => Math.abs(size - value) < Math.abs(best - value) ? size : best, sizes[0]));
    if (!values.length || select.value === choice) continue;
    select.value = choice;
    select.dispatchEvent(new Event("change", {bubbles: true}));
  }
}
document.addEventListener("change", event => {
  if (event.target.id === "list-display") applyListDisplay(event.target.value);
});

// Cover size S/M/L sets how many album columns a wide window shows: 6, 5 or 4, so the 60-card
// batches of continuous scrolling still fill whole rows.
function applyCoverSize(size) {
  const value = ["s", "m", "l"].includes(size) ? size : "m";
  document.documentElement.dataset.coverSize = value;
  for (const button of document.querySelectorAll("[data-cover-size]")) button.setAttribute("aria-pressed", String(button.dataset.coverSize === value));
  return value;
}
(() => {
  let stored = "m";
  try { stored = localStorage.getItem("tagcast-cover-size") || "m"; } catch { /* private window */ }
  applyCoverSize(stored);
})();
document.addEventListener("click", event => {
  const button = event.target.closest?.("[data-cover-size]");
  if (!button) return;
  const value = applyCoverSize(button.dataset.coverSize);
  try { localStorage.setItem("tagcast-cover-size", value); } catch { /* private window */ }
  albumContinuous.resize?.();
});
