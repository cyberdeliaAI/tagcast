"use strict";

// Albums and album artists in lists: covers, disc sets, sorting, filters and the library page.

function largeArtworkUrl(url) {
  // Known iBroadcast sizes only; keep other providers' URLs intact.
  return url.replace(/(\/artwork\/\d+)-(?:150|300)(?=$|[?#])/, "$1-1000");
}

function coverPreviewAttrs(album) {
  return album.artwork ? `data-cover-preview data-cover-src="${escapeHtml(album.artwork)}" data-cover-name="${escapeHtml(album.name)}" data-cover-artist="${escapeHtml(album.artist)}" title="${TagcastI18n.html("library.cover.enlarge")}"` : "";
}

function cover(album, small = false, enlarge = false) {
  const initials = nameInitials(album.artist);
  const art = album.artwork ? `<img src="${escapeHtml(album.artwork)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-image-error="album">` : "";
  return `<div class="cover ${art ? "has-art" : ""}" ${!small && enlarge ? coverPreviewAttrs(album) : ""} style="--cover-color:${album.color}">${art}<span class="cover-letter" aria-hidden="true">${escapeHtml(initials)}</span>${small || art ? "" : `<span class="cover-caption" aria-hidden="true">${TagcastI18n.html("library.cover.placeholder")}</span>`}</div>`;
}

const EDITION = /remaster|deluxe|anniversary|re-record|live|edition|expanded/i;
// [interface text key, test]; render() translates the key.
const FILTERS = {
  all: ["library.filter.all", () => true],
  year: ["library.filter.year", a => !a.year],
  genre: ["library.filter.genre", a => a.no_genre > 0],
  artist_image: ["library.filter.artistImage", a => !a.artist_image && a.artist !== "Various Artists"],
  cover: ["library.filter.cover", a => a.no_cover > 0],
  combined: ["library.filter.combined", a => a.combined_genres > 0],  // tags like "Pop;Rock" stored as one genre
  composer: ["library.filter.composer", a => a.no_composer > 0],  // search "classical" to narrow it down
  small: ["library.filter.small", a => a.track_count <= 2],
  incomplete: ["library.filter.incomplete", a => a.track_gaps > 0],
  duplicates: ["library.filter.duplicates", hasDuplicateTracks],
  edition: ["library.filter.edition", a => EDITION.test(a.name)],
};
function compareRating(a, b, descending = true) {
  return !a !== !b ? (a ? -1 : 1) : descending ? b - a : a - b;
}

function compareUpload(a, b, descending = true) {
  const first = a.uploaded_at || "", second = b.uploaded_at || "";
  return !first !== !second ? (first ? -1 : 1) : descending ? second.localeCompare(first) : first.localeCompare(second);
}

const SORTS = {
  artist: (a, b) => compareLibraryNames(a.artist, b.artist) || compareLibraryNames(a.name, b.name),
  artist_za: (a, b) => compareLibraryNames(b.artist, a.artist) || compareLibraryNames(a.name, b.name),
  title: (a, b) => compareLibraryNames(a.name, b.name),
  title_za: (a, b) => compareLibraryNames(b.name, a.name),
  year: (a, b) => (a.year || 9999) - (b.year || 9999) || compareLibraryNames(a.name, b.name),
  newest: (a, b) => b.year - a.year || compareLibraryNames(a.name, b.name),
  rating_high: (a, b) => compareRating(a.rating || 0, b.rating || 0) || SORTS.artist(a, b),
  rating_low: (a, b) => compareRating(a.rating || 0, b.rating || 0, false) || SORTS.artist(a, b),
  uploaded_newest: (a, b) => compareUpload(a, b) || SORTS.artist(a, b),
  uploaded_oldest: (a, b) => compareUpload(a, b, false) || SORTS.artist(a, b),
};
// Getters keep these shared tables plain value → label maps in the current interface language.
const albumSortLabels = {
  get artist() { return TagcastI18n.text("library.sort.artistAz"); },
  get artist_za() { return TagcastI18n.text("library.sort.artistZa"); },
  get title() { return TagcastI18n.text("library.sort.titleAz"); },
  get title_za() { return TagcastI18n.text("library.sort.titleZa"); },
  get random() { return TagcastI18n.text("library.sort.randomAlbums"); },
  get year() { return TagcastI18n.text("library.sort.yearOldest"); },
  get newest() { return TagcastI18n.text("library.sort.yearNewest"); },
  get rating_high() { return TagcastI18n.text("library.sort.ratingHigh"); },
  get rating_low() { return TagcastI18n.text("library.sort.ratingLow"); },
  get uploaded_newest() { return TagcastI18n.text("library.sort.uploadedNewest"); },
  get uploaded_oldest() { return TagcastI18n.text("library.sort.uploadedOldest"); }};
const artistSortLabels = {
  get az() { return TagcastI18n.text("library.sort.nameAz"); },
  get za() { return TagcastI18n.text("library.sort.nameZa"); },
  get random() { return TagcastI18n.text("library.sort.random"); },
  get rating_high() { return TagcastI18n.text("library.sort.ratingHigh"); },
  get rating_low() { return TagcastI18n.text("library.sort.ratingLow"); }};
const albumOrder = {ids: [], library: 0};
const browseChoices = {views: new Map(), kind: null, trigger: null, details: null};

// Hidden values retain the independent filter/order used by history and discovery links.
// One visible menu changes either value while preserving the other.
function browseChoiceInputs(kind) {
  return {filter: $(kind === "artists" ? "#artists-filter" : "#filter"),
    sort: $(kind === "artists" ? "#artists-sort" : "#sort")};
}

function syncBrowseChoices(kind, filters, sorts, defaultSort) {
  const inputs = browseChoiceInputs(kind);
  if (!filters.some(option => option.value === inputs.filter.value)) inputs.filter.value = "all";
  if (!Object.hasOwn(sorts, inputs.sort.value)) inputs.sort.value = defaultSort;
  const filter = filters.find(option => option.value === inputs.filter.value);
  const options = [
    ...Object.entries(sorts).map(([value, label]) => ({key: `sort:${value}`, label, selected: value === inputs.sort.value})),
    ...filters.filter(option => option.value === "all" || option === filter || option.count > 0).map(option => ({
      key: `filter:${option.value}`, label: !libraryCountsPending() ? TagcastI18n.text("library.browse.optionCount", {label: option.label, count: option.count}) : option.label,
      selected: option.value === inputs.filter.value, disabled: Boolean(option.disabled)})),
  ];
  browseChoices.views.set(kind, options);
  const trigger = $(`#${kind}-browse-options`);
  const scoped = kind === "albums" && state.artist;
  const filterLabel = TagcastI18n.text("workspace.filters");
  let current = filter.label;
  if (scoped) current = filter.value === "all" ? filterLabel : options.find(option => option.key === `filter:${filter.value}`).label;
  const label = `<svg class="browse-filter-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>
    <span id="${kind}-current-filter">${escapeHtml(current)}</span>
    <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg>`;
  if (trigger.innerHTML !== label) trigger.innerHTML = label;
  if (kind === "artists") {
    const sortLabel = sorts[inputs.sort.value];
    $("#artists-display-summary").textContent = filter.value === "all" ? sortLabel : `${filter.label} · ${sortLabel}`;
  }
  trigger.title = scoped && filter.value === "all" ? filterLabel : `${filterLabel} · ${current}`;
  trigger.setAttribute("aria-label", trigger.title);
  if (typeof syncWorkspaceSort === "function") syncWorkspaceSort(kind);
  if (browseChoices.kind === kind) {
    if (browseChoices.details !== state.details) closeBrowseOptions(true);
    else paintBrowseOptions();
  }
}

function closeBrowseOptions(restoreFocus = false) {
  const trigger = browseChoices.trigger;
  $("#browse-options-menu").hidden = true;
  trigger?.setAttribute("aria-expanded", "false");
  browseChoices.kind = null; browseChoices.trigger = null; browseChoices.details = null;
  if (restoreFocus && trigger?.isConnected) trigger.focus();
}

function paintBrowseOptions() {
  const menu = $("#browse-options-menu"), options = browseChoices.views.get(browseChoices.kind) || [];
  const html = options.filter(option => option.key.startsWith("filter:")).map(option => `<button type="button" role="menuitemradio" aria-checked="${option.selected}" data-browse-choice="${option.key}" tabindex="-1" ${option.disabled ? "disabled" : ""}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg><span>${escapeHtml(option.label)}</span></button>`).join("");
  if (menu.innerHTML === html) return;
  const focused = document.activeElement?.getAttribute?.("data-browse-choice"), scroll = menu.scrollTop;
  menu.innerHTML = html;
  if (focused) [...menu.querySelectorAll("[data-browse-choice]")].find(option => option.dataset.browseChoice === focused)?.focus();
  menu.scrollTop = scroll;
}

function openBrowseOptions(trigger, last = false) {
  const kind = trigger.dataset.browseOptions, same = browseChoices.trigger === trigger;
  closeBrowseOptions();
  if (same || !["albums", "artists"].includes(kind) || state.screen !== kind) return;
  if (typeof closeQueueActions === "function") closeQueueActions();
  if (typeof closeAlbumActions === "function") closeAlbumActions();
  browseChoices.kind = kind; browseChoices.trigger = trigger; browseChoices.details = state.details;
  paintBrowseOptions();
  const menu = $("#browse-options-menu"), anchor = trigger.getBoundingClientRect();
  const height = document.documentElement.clientHeight, width = document.documentElement.clientWidth;
  menu.hidden = false; menu.scrollTop = 0; menu.style.maxHeight = `${Math.max(100, height - 16)}px`;
  const size = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(anchor.right - size.width, width - size.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(anchor.bottom + 6, height - size.height - 8))}px`;
  trigger.setAttribute("aria-expanded", "true");
  const options = [...menu.querySelectorAll("button:not(:disabled)")];
  (last ? options.at(-1) : menu.querySelector('[aria-checked="true"]') || options[0])?.focus();
}

function chooseBrowseOption(key) {
  const kind = browseChoices.kind, option = browseChoices.views.get(kind)?.find(value => value.key === key);
  if (!option || option.disabled || state.screen !== kind || browseChoices.details !== state.details) { closeBrowseOptions(); return; }
  const [field, value] = key.split(":"), input = browseChoiceInputs(kind)[field];
  const changed = input.value !== value;
  input.value = value; closeBrowseOptions(true);
  if (!changed) return;
  if (kind === "artists") {
    if (field === "sort") artistBrowse.randomNames = [];
    artistBrowse.page = 0; renderArtistBrowse();
  } else {
    if (field === "sort") albumOrder.ids = [];
    state.page = 0; render();
  }
}

document.addEventListener("click", event => {
  const trigger = event.target.closest("[data-browse-options]"), option = event.target.closest("[data-browse-choice]");
  if (trigger) openBrowseOptions(trigger);
  else if (option) chooseBrowseOption(option.dataset.browseChoice);
  else if (!event.target.closest("#browse-options-menu")) closeBrowseOptions();
});
document.addEventListener("keydown", event => {
  const trigger = event.target.closest("[data-browse-options]");
  if (trigger && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    event.preventDefault(); openBrowseOptions(trigger, event.key === "ArrowUp"); return;
  }
  if (!browseChoices.trigger) return;
  if (["Escape", "Tab"].includes(event.key)) {
    closeBrowseOptions(true); if (event.key === "Escape") event.preventDefault(); return;
  }
  if (!event.target.closest("#browse-options-menu") || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const options = [...$("#browse-options-menu").querySelectorAll("button:not(:disabled)")];
  const index = options.indexOf(document.activeElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
    : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
  options[next]?.focus();
});
window.addEventListener("resize", () => closeBrowseOptions(true));
window.addEventListener("scroll", event => { if (!event.target.closest?.("#browse-options-menu")) closeBrowseOptions(); }, true);
const initials = nameInitials;
const pageSize = () => state.perPage || (state.view === "list" ? 100 : 24);

// Discs of one set (matching title, artist, year and upload dates) are separate albums in iBroadcast
// while "Combine Multi-Disc Album Sets" is off.
let discCache = {albums: null, sets: new Map()};
const discSetKey = a => JSON.stringify([a.name.trim().toLocaleLowerCase(), a.artist,
  Number(a.year) || 0, a.upload_dates || [""], albumArtistEntries(a).slice(1).map(entry => entry.id)]);
function discSet(album) {
  if (albumMetadataBlocked(album)) return null;
  if (discCache.albums !== state.albums) {
    const sets = new Map();
    for (const a of state.albums) {
      if (live() && a.combined_view) continue;
      const key = discSetKey(a);
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push(a);
    }
    for (const set of sets.values()) set.sort((a, b) => (a.disc || 0) - (b.disc || 0));
    discCache = {albums: state.albums, sets};
  }
  const set = discCache.sets.get(discSetKey(album)) || [];
  return set.length > 1 && new Set(set.map(a => a.disc)).size === set.length ? set : null;
}
// Plain text for display only; history labels keep their own English form.
const discLabel = album => { const set = discSet(album); return set ? TagcastI18n.text("library.disc.ofSet", {disc: album.disc || "?", count: set.length}) : ""; };

// The album lists show the discs of a set as one album; saving still goes per disc,
// because each disc is its own album in iBroadcast.
let shelfCache = {albums: null, items: []};
function albumShelf() {
  if (shelfCache.albums !== state.albums) {
    const items = [];
    for (const a of state.albums) {
      const set = discSet(a);
      if (!set) items.push(a);
      else if (set[0] === a) items.push(mergeDiscs(set));
    }
    shelfCache = {albums: state.albums, items};
  }
  return shelfCache.items;
}

// A set's numbers add up; its year is missing when one of the discs has none.
function mergeDiscs(set) {
  const sum = key => set.reduce((n, a) => n + (a[key] || 0), 0), years = set.map(a => a.year || 0);
  return {...set[0], rating: Math.min(...set.map(a => a.rating || 0)), ratingMixed: new Set(set.map(a => a.rating || 0)).size > 1, discs: set, year: years.includes(0) ? 0 : Math.min(...years),
    uploaded_at: set.map(a => a.uploaded_at || "").sort().at(-1) || "",
    artwork: set.find(a => a.artwork)?.artwork || "", genres: [...new Set(set.flatMap(a => a.genres))].sort(),
    track_count: sum("track_count"), no_genre: sum("no_genre"), combined_genres: sum("combined_genres"),
    no_composer: sum("no_composer"), track_gaps: sum("track_gaps"), no_cover: sum("no_cover"), duplicates: sum("duplicates"),
    repeated_numbers: sum("repeated_numbers")};
}

// The album IDs behind one album in the lists: every disc of its set, or just itself.
const itemIds = item => (item.discs || [item]).map(a => String(a.id));
function shelfIds(id) {
  const album = state.albums.find(a => String(a.id) === String(id)), set = album && discSet(album);
  return set ? set.map(a => String(a.id)) : [String(id)];
}

// Full albums of one set as one album, tracks in disc order, for the album page and playback.
const joinDiscs = albums => albums.length === 1 ? albums[0]
  : {...albums[0], artwork: albums.find(a => a.artwork)?.artwork || "", tracks: albums.flatMap(a => a.tracks)};

function albumDisplayDiscs(albums) {
  return albums.flatMap(album => {
    const groups = new Map();
    for (const track of album.tracks) {
      const source = String(track.album_id || album.id);
      const key = JSON.stringify([source, track.encoded_disc ? track.disc : null]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(track);
    }
    if (groups.size < 2) return [album];
    return [...groups].map(([, tracks]) => {
      const source = String(tracks[0].album_id || album.id);
      const numbers = new Set(tracks.map(t => Number(t.disc) || 0));
      return {...album, source_album_id: source, virtualDisc: true,
        disc: numbers.size === 1 ? [...numbers][0] : 0, tracks};
    });
  });
}
function sourceDiscLabel(disc) {
  return disc.disc ? TagcastI18n.html("common.disc", {disc: disc.disc})
    : TagcastI18n.html("combined.sourceDisc", {id: disc.source_album_id || disc.id});
}

function thumb(album) {
  const art = album.artwork ? `<img src="${escapeHtml(album.artwork.replace(/-300$/, "-150"))}" alt="" loading="lazy" referrerpolicy="no-referrer" data-image-error="remove">` : "";
  return `<span class="thumb" style="--cover-color:${album.color}">${art}<span>${escapeHtml(initials(album.artist))}</span></span>`;
}

function avatar(name, image, variant = "") {
  const img = image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-image-error="remove">` : "";
  return `<span class="artist-avatar${variant ? " " + variant : ""}" aria-hidden="true">${img}${escapeHtml(initials(name))}</span>`;
}

function artistGroups() {
  const groups = new Map(), ratings = new Map();
  for (const album of albumShelf()) for (const name of new Set(albumArtistEntries(album).map(a => a.name))) {
    const artist = albumArtistEntries(album).find(a => a.name === name);
    const group = groups.get(name) || {count: 0, image: artist.image || "", ids: new Set()};
    group.image ||= artist.image || ""; group.count += 1; groups.set(name, group);
  }
  for (const album of state.albums) for (const artist of albumArtistEntries(album)) {
    if (Number(artist.id) > 0) { groups.get(artist.name)?.ids.add(String(artist.id)); ratings.set(String(artist.id), artist.rating || 0); }
  }
  return [...groups].map(([name, group]) => [name, {...group, ids: [...group.ids].sort((a, b) => Number(a) - Number(b)),
    rating: group.ids.size ? Math.min(...[...group.ids].map(id => ratings.get(id) || 0)) : 0}]).sort((a, b) => a[0].localeCompare(b[0]));
}

let albumOverviewFilter = "all";
function setAlbumArtistScope(artist) {
  if (artist === state.artist) return;
  if (!state.artist) albumOverviewFilter = $("#filter").value;
  state.artist = artist;
  if (typeof artistPage !== "undefined") artistPage.appearancesPage = 0;
  $("#filter").value = artist ? "all" : albumOverviewFilter;
  $("#search").value = "";
  closeBrowseOptions();
}

function currentAlbumSort() {
  const sort = $("#sort").value;
  return state.artist && (sort === "artist" || sort === "artist_za") ? "title" : sort;
}

function setArtist(artist) {
  if (artist !== state.artist) {
    artistPage.tab = "albums";
    leaveArtistDiscover();
  }
  setAlbumArtistScope(artist); state.selected.clear(); state.page = 0;
  $("#search").value = "";
  if (state.screen && state.screen !== "albums") showScreen("albums");
  render();
}

function resetAlbumOrder() {
  albumOverviewFilter = "all"; albumOrder.ids = []; albumOrder.library += 1;
}

function randomAlbumSummaries(albums) {
  const byId = new Map(albums.map(album => [String(album.id), album]));
  const ids = albumOrder.ids.filter(id => byId.has(id)), known = new Set(ids);
  const added = [...byId.keys()].filter(id => !known.has(id));
  for (let i = added.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [added[i], added[j]] = [added[j], added[i]];
  }
  // Shuffle the complete shelf once, before search, artist scope or paging.
  // Metadata read-backs retain existing positions and append any new albums.
  albumOrder.ids = [...ids, ...added];
  return albumOrder.ids.map(id => byId.get(id));
}

// Every album that fits the current artist, filter and search; filteredAlbums() sorts them.
function matchingAlbums(all = albumShelf()) {
  const query = foldText($("#search").value), keep = (FILTERS[$("#filter").value] || FILTERS.all)[1];
  return all.filter(a => (!state.artist || albumHasArtist(a, state.artist)) && keep(a)
    && (!query || foldText([a.name, albumArtistsText(a), ...a.genres].join(" ")).includes(query)));
}

function filteredAlbums() {
  const sort = currentAlbumSort();
  return sort === "random" ? matchingAlbums(randomAlbumSummaries(albumShelf())) : matchingAlbums().sort(SORTS[sort] || SORTS.artist);
}

function badge(a) {
  return !a.year ? `<span class="pill missing">${TagcastI18n.html("library.badge.missingYear")}</span>` : a.no_genre ? `<span class="pill missing">${TagcastI18n.html("library.badge.missingGenre")}</span>` : "";
}

function hasDuplicateTracks(album) {
  return album.repeated_numbers > 0 || album.duplicates > 0;
}

function duplicateAlbumBadge(album) {
  return hasDuplicateTracks(album) ? `<span class="pill missing" title="${TagcastI18n.html("library.badge.duplicatedTitle")}">${TagcastI18n.html("library.badge.duplicated")}</span>` : "";
}

// Markup (the disc note can hold icons); list items joined with " · ".
function albumCardMetadata(a) {
  const kind = EDITION.test(a.name) ? "library.card.edition" : "library.card.album";
  return [a.year || TagcastI18n.html("library.card.yearUnknown"), TagcastI18n.html("common.count.tracks", {count: a.track_count}),
    TagcastI18n.html(kind), discNote(a)].filter(Boolean).join(" · ");
}

const isSelected = a => itemIds(a).every(id => state.selected.has(id));
// The discs of a set as CD icons: up to six, then the number.
function discIcons(count) {
  const cd = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13zM8 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4z"/></svg>';
  const label = TagcastI18n.html("library.disc.count", {count});
  return `<span class="disc-icons" role="img" aria-label="${label}" title="${label}">${cd.repeat(Math.min(count, 6))}${count > 6 ? `<small>${count}</small>` : ""}</span>`;
}
const discNote = a => a.discs ? discIcons(a.discs.length) : a.disc > 1 ? TagcastI18n.html("common.disc", {disc: a.disc}) : "";

function selectBox(a) {
  return state.artist || live() ? `<label class="album-select"><input type="checkbox" data-select="${escapeHtml(a.id)}" aria-label="${TagcastI18n.html("library.select.album", {name: a.name})}" ${isSelected(a) ? "checked" : ""}></label>` : "";
}

function gridView(items, selectable = true) {
  const header = typeof albumSectionHeader === "function" ? albumSectionHeader : () => "";
  return items.map(a => `${header(a)}<article class="album-card ${selectable && isSelected(a) ? "selected" : ""}">${selectable ? selectBox(a) : ""}<button class="album-open" data-album="${escapeHtml(a.id)}">${cover(a)}<span class="album-name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span><span class="album-artist">${escapeHtml(albumArtistsText(a))}</span>${hasDuplicateTracks(a) ? `<span class="album-duplicate">${duplicateAlbumBadge(a)}</span>` : ""}</button><div class="card-meta"><div class="album-card-meta-text"><span>${albumCardMetadata(a)}</span>${badge(a)}</div>${typeof albumCardActions === "function" ? albumCardActions(a) : ""}</div></article>`).join("");
}

function listView(items, {selectable = Boolean(state.artist) || live(), header = typeof albumSectionHeader === "function" ? albumSectionHeader : null} = {}) {
  const genre = a => a.genres.length ? escapeHtml(a.genres.slice(0, 3).join(", ") + (a.genres.length > 3 ? " …" : "")) : "";
  const missing = a => a.no_genre ? `<span class="pill missing">${a.no_genre === a.track_count ? TagcastI18n.html("library.list.genreNone") : TagcastI18n.html("library.list.genreMissing", {count: a.no_genre})}</span>` : "";
  return `<table class="album-table"><thead><tr>${selectable ? `<th class="col-check"><span class="visually-hidden">${TagcastI18n.html("library.list.selectAlbums")}</span></th>` : ""}<td class="col-thumb"></td><th>${TagcastI18n.html("library.list.album")}</th><th>${TagcastI18n.html("library.list.albumArtist")}</th><th class="col-num">${TagcastI18n.html("library.list.year")}</th><th class="col-num">${TagcastI18n.html("library.list.tracks")}</th><th>${TagcastI18n.html("library.list.genre")}</th><th><span class="visually-hidden">${TagcastI18n.html("library.list.playOrQueue")}</span></th></tr></thead><tbody>${items.map(a => `${header?.(a, selectable ? 8 : 7) || ""}<tr class="${selectable && isSelected(a) ? "selected" : ""}">${selectable ? `<td class="col-check">${selectBox(a)}</td>` : ""}<td class="col-thumb"><button class="row-open" data-album="${escapeHtml(a.id)}" aria-label="${TagcastI18n.html("library.open.album", {name: a.name})}">${thumb(a)}</button></td><td><button class="row-open row-title" data-album="${escapeHtml(a.id)}">${escapeHtml(a.name)}</button> ${duplicateAlbumBadge(a)}${discNote(a) ? ` <span class="muted">· ${discNote(a)}</span>` : ""}</td><td>${albumArtistLinks(a)}</td><td class="col-num">${a.year || '<span class="pill missing">—</span>'}</td><td class="col-num">${a.track_count}</td><td>${genre(a)} ${missing(a)}</td><td>${typeof albumCardActions === "function" ? albumCardActions(a) : ""}</td></tr>`).join("")}</tbody></table>`;
}

function render() {
  if (typeof syncMetadataExport === "function") syncMetadataExport();
  renderLibrary();
  if (typeof renderAlbumView === "function") renderAlbumView();
  if (typeof renderArtistBrowse === "function") renderArtistBrowse();
  if (typeof renderArtistProfile === "function") renderArtistProfile();
  if (typeof renderArtistDiscover === "function") renderArtistDiscover();
  if (typeof renderTrackSearch === "function") renderTrackSearch();
  if (typeof renderFavourites === "function") renderFavourites();
  if (typeof renderFavouriteArtists === "function") renderFavouriteArtists();
  if (typeof renderRecentlyPlayed === "function") renderRecentlyPlayed();
  if (typeof renderAlbumGuide === "function") renderAlbumGuide();
  if (typeof renderCollections === "function" && collectionsView.details !== state.details) renderCollections();
  if (typeof renderBrowse === "function") renderBrowse();
  if (typeof updateRandomControls === "function") updateRandomControls();
  if (typeof updateFavouriteControls === "function") updateFavouriteControls();
  if (typeof syncHistory === "function") syncHistory();
  if (typeof syncAudioDownloadsPage === "function") syncAudioDownloadsPage();
  if (typeof renderArtistPage === "function") renderArtistPage();
  if (typeof refreshOverviewLibrary === "function") refreshOverviewLibrary();
  if (state.screen === "health" && typeof renderHealth === "function") renderHealth();
  if (typeof renderGlobalSearch === "function") renderGlobalSearch();
}

function libraryCountsPending() { return Boolean(state.loading && !state.albums.length); }

// The album shelf with its header, counts, selection and pagination, from memory only.
// A language change repaints just this part (relabel keeps an artist page title, which
// artists.js decorates with the favourite heart; the artist name itself is never translated).
function renderLibrary(relabel = false) {
  const scope = albumShelf().filter(a => !state.artist || albumHasArtist(a, state.artist));
  syncBrowseChoices("albums", Object.entries(FILTERS).map(([value, [label, keep]]) => ({value, label: TagcastI18n.text(label), count: scope.filter(keep).length})), albumSortLabels, "artist");
  $("#cleanup-filter").hidden = Boolean(state.artist) || !live() || $("#filter").value !== "combined";
  $("#duplicate-cleanup-open").hidden = Boolean(state.artist) || !live() || $("#filter").value !== "duplicates";
  // While the first copy of a library loads there is nothing to count yet: show a dash, not 0.
  const pending = libraryCountsPending(), count = value => pending ? "–" : TagcastI18n.number(value);
  $("#browse-artist-count").textContent = count(artistGroups().length);
  $("#total-albums").textContent = $("#album-count").textContent = count(albumShelf().length);
  $("#total-albums-label").textContent = TagcastI18n.text("library.total.albumWord", {count: pending ? 0 : albumShelf().length});
  const trackCount = state.albums.reduce((sum, a) => sum + a.track_count, 0);
  $("#track-count").textContent = count(trackCount);
  $("#total-tracks").textContent = pending ? "" : TagcastI18n.text("library.total.tracks", {count: trackCount});
  $("#history-count").textContent = state.history.length;
  if (typeof updateHealthBadge === "function") updateHealthBadge();
  if ((!state.screen || state.screen === "albums") && typeof screenTrail === "function") setBreadcrumb(screenTrail("albums"));
  if (!relabel || !state.artist) $("#page-title").textContent = state.artist || TagcastI18n.text("library.page.title");
  $("#page-eyebrow").textContent = TagcastI18n.text(state.artist ? "library.page.eyebrowArtist" : "library.page.eyebrow");
  renderArtistPanel();
  $("#page-subtitle").textContent = state.artist && typeof artistStatsText === "function" ? artistStatsText()
    : TagcastI18n.text($("#filter").value === "duplicates" ? "library.page.subtitleDuplicates" : live() ? "library.page.subtitleLive" : "library.page.subtitleDemo");
  document.body.classList.toggle("artist-view", Boolean(state.artist));
  if (typeof renderArtistPage === "function") renderArtistPage();
  $("#selection-help").textContent = TagcastI18n.text(state.artist ? "library.selection.helpArtist" : live() ? "library.selection.helpLive" : "library.selection.helpDemo");
  $("#all-albums").classList.toggle("active", !state.artist && (!state.screen || state.screen === "albums"));
  for (const button of document.querySelectorAll("[data-view]")) button.setAttribute("aria-pressed", String(button.dataset.view === state.view));
  const items = filteredAlbums(), size = pageSize(), maxPage = Math.max(0, Math.ceil(items.length / size) - 1);
  $("#per-page").value = albumContinuous.enabled ? "continuous" : String(size);
  state.page = Math.min(state.page, maxPage);
  if (typeof planAlbumSections === "function") planAlbumSections(items, currentAlbumSort());
  const sectioned = view => typeof sectionedAlbumView === "function" ? sectionedAlbumView(view) : view;
  const empty = state.loading ? `<div class="empty"><span class="spinner"></span>${TagcastI18n.html("library.empty.loading")}</div>` : `<div class="empty">${TagcastI18n.html("library.empty.noMatch")}</div>`;
  if (albumContinuous.enabled) {
    albumContinuous.update({items, key: JSON.stringify([state.artist, state.view, $("#search").value, $("#filter").value, $("#sort").value]),
      scope: state.details, host: $("#albums"), footer: $("#pagination"), layout: state.view === "list" ? "album-list" : "album-grid",
      showCompletedCount: Boolean(state.artist) && items.length !== scope.length,
      render: sectioned(state.view === "list" ? listView : gridView), empty, changed: render});
  } else {
    $("#albums").className = state.view === "list" ? "album-list" : "album-grid";
    const page = items.slice(state.page * size, (state.page + 1) * size);
    $("#albums").innerHTML = (page.length ? sectioned(state.view === "list" ? listView : gridView)(page) : "") || empty;
  }
  const page = albumContinuous.enabled ? albumContinuous.selection(items) : items.slice(state.page * size, (state.page + 1) * size);
  $("#select-page").checked = page.length > 0 && page.every(isSelected);
  $("#select-page").indeterminate = page.some(isSelected) && !page.every(isSelected);
  $("#select-page").disabled = !page.length || saving || checking > 0;
  $("#select-page-label").textContent = TagcastI18n.text(albumContinuous.enabled ? (page.length && page.every(isSelected) ? "continuous.deselectLoaded" : "continuous.selectLoaded") : (page.length && page.every(isSelected) ? "library.selectPage.deselect" : "library.selectPage.select"), {count: page.length});
  $("#selection-bar").hidden = !state.selected.size;
  if (typeof updateAlbumMergeControls === "function") updateAlbumMergeControls();
  if (typeof updateSelectedAlbumTagControls === "function") updateSelectedAlbumTagControls();
  $("#trash-selection").hidden = !live();
  $("#download-selection").hidden = !live();
  $("#download-selection").disabled = saving || checking > 0 || state.loading || !state.selected.size;
  $("#trash-selection").disabled = saving || checking > 0 || !state.selected.size;
  $("#edit-selection").hidden = !state.artist;
  const chosen = albumShelf().filter(a => itemIds(a).some(id => state.selected.has(id)));
  const visible = new Set(items), outside = chosen.filter(a => !visible.has(a)).length;
  $("#selection-count").textContent = [TagcastI18n.text("library.selection.count", {count: chosen.length}), state.artist,
    outside ? TagcastI18n.text("library.selection.outside", {count: outside}) : ""].filter(Boolean).join(" · ");
  if (typeof renderAlbumJumpIndex === "function") { renderAlbumJumpIndex(); syncAlbumSelectionMode(items); }
  if (!albumContinuous.enabled) $("#pagination").innerHTML = maxPage > 0 ? `<button class="button small" data-page="-1" ${state.page === 0 ? "disabled" : ""}>${TagcastI18n.html("common.pagination.previous")}</button><span>${TagcastI18n.html("common.pagination.pageCounted", {page: state.page + 1, pages: maxPage + 1})}</span><button class="button small" data-page="1" ${state.page === maxPage ? "disabled" : ""}>${TagcastI18n.html("common.pagination.next")}</button>` : "";
  if (typeof renderArtistAppearances === "function") renderArtistAppearances();
}

// On an artist's page the artist image takes the place of the library total.
function renderArtistPanel() {
  const panel = $("#artist-panel"), albums = state.artist ? albumShelf().filter(a => albumHasArtist(a, state.artist)) : [];
  $("#library-total").hidden = Boolean(state.artist);
  panel.hidden = !state.artist;
  if (!state.artist) return;
  const people = albums.flatMap(albumArtistEntries).filter(a => a.name === state.artist);
  const imageArtist = people.find(a => a.image), image = imageArtist?.image || "";
  const imageArtistId = Number(imageArtist?.id) > 0 ? String(imageArtist.id) : String(people.find(a => Number(a.id) > 0)?.id || "");
  const canChange = live() && people.some(a => Number(a.id) > 0);
  const photo = `${image ? `<img src="${escapeHtml(image.replace(/-150$/, "-300"))}" alt="" referrerpolicy="no-referrer" data-image-error="remove">` : ""}<span aria-hidden="true">${escapeHtml(initials(state.artist))}</span>`;
  panel.innerHTML = `${canChange ? `<button type="button" class="artist-photo image-edit-button" id="change-artist-page-image" data-artist-page-image-id="${escapeHtml(imageArtistId)}" aria-label="${TagcastI18n.html(image ? "library.artistImage.changeFor" : "library.artistImage.addFor", {artist: state.artist})}">${photo}<span class="image-edit-label">${TagcastI18n.html(image ? "library.artistImage.change" : "library.artistImage.add")}</span></button>` : `<div class="artist-photo">${photo}</div>`}`;
}

// The album after this one in the current list, for working through a filter.
function nextAlbumId(id) {
  const items = filteredAlbums(), index = items.findIndex(a => itemIds(a).includes(String(id)));
  return index >= 0 && index + 1 < items.length ? String(items[index + 1].id) : null;
}
