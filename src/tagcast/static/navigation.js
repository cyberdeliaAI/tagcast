"use strict";

// Browser history for the pages: every page gets its own address (#/artists, #/artist/<name>,
// #/albums, #/album/<id>, #/tracks, #/favourites, #/overview and the four browse groups), so Back and Forward work and
// Album breadcrumbs return to the browsing context you came from. Each history entry remembers that page's
// search, filter, sort and page number. Dialogs get no entry: Back never closes an editor.

const nav = {ready: false, restoring: false, pending: null, views: new Map(), details: null, scope: 0, scroll: null, crumbs: []};
const DIALOGS_WITH_DRAFTS = ["#editor", "#review", "#artwork", "#trash-review", "#cleanup", "#duplicate-cleanup", "#playlist-dialog", "#playlist-import", "#tag-dialog", "#lyrics-import", "#album-merge", "#album-split"];

// [id, interface text key (null: a product name shown as is), always visible, hidden by default, group]
// Three groups since the 2.0 layout: Listen, Library and Manage. Album artists, Track artists and
// Composers share Artists (a role switch on the page); Genres to 1001 Albums share Browse (tabs).
// Their former shortcuts remain optional and start hidden.
const SIDEBAR_GROUPS = [["listen", "page.sidebar.listen"], ["library", "page.sidebar.library"], ["manage", "page.sidebar.manage"]];
const SIDEBAR_ITEMS = [
  ["player-queue", "player.nowPlaying.heading", true, false, "listen"], ["show-favourites", "nav.sidebar.favourites", false, false, "listen"],
  ["show-recently-played", "nav.sidebar.recentlyPlayed", false, false, "listen"], ["show-playlists", "nav.sidebar.playlists", false, false, "listen"],
  ["all-albums", "nav.sidebar.albums", true, false, "library"], ["show-artists", "nav.sidebar.artists", true, false, "library"],
  ["show-track-artists", "nav.sidebar.trackArtists", false, true, "library"], ["show-composers", "nav.sidebar.composers", false, true, "library"],
  ["show-tracks", "nav.sidebar.tracks", false, false, "library"], ["show-browse", "nav.sidebar.browse", true, false, "library"],
  ["show-genres", "nav.sidebar.genres", false, true, "library"], ["show-tags", "nav.sidebar.tags", false, true, "library"],
  ["show-years", "nav.sidebar.releaseYear", false, true, "library"],
  ["show-album-guide", null, false, true, "library"], ["show-latest-uploads", "browse.latestUploads", false, true, "library"],
  ["show-upload-folders", "nav.sidebar.uploadFolders", false, true, "library"], ["show-uploaded", "nav.sidebar.dateUploaded", false, true, "library"],
  ["show-health", "nav.sidebar.health", false, false, "manage"], ["show-overview", "nav.sidebar.overview", false, false, "manage"],
  ["show-history", "nav.sidebar.changeHistory", true, false, "manage"], ["show-uploads", "nav.sidebar.uploads", false, false, "manage"],
  ["show-downloads", "nav.sidebar.downloads", false, false, "manage"],
];
const SIDEBAR_VERSION = 3;
const sidebarItemLabel = key => key ? TagcastI18n.text(key) : "1001 Albums";
const sidebarItemGroup = id => SIDEBAR_ITEMS.find(item => item[0] === id)?.[4];
const sidebarLayout = readSidebarLayout();

function defaultHiddenSidebarItems() {
  return SIDEBAR_ITEMS.filter(item => item[3]).map(([id]) => id);
}

// Reset only the sidebar when upgrading to the compact layout. Later choices survive restarts.
function readSidebarLayout() {
  const order = SIDEBAR_ITEMS.map(([id]) => id), hidden = defaultHiddenSidebarItems();
  const defaults = {version: SIDEBAR_VERSION, order, hidden};
  try {
    const raw = localStorage.getItem("tagcast-sidebar");
    if (!raw) return defaults;
    const saved = JSON.parse(raw);
    if (saved?.version !== SIDEBAR_VERSION) {
      localStorage.setItem("tagcast-sidebar", JSON.stringify(defaults));
      return defaults;
    }
    const known = Array.isArray(saved.order) ? saved.order.filter(id => order.includes(id)) : [];
    const optional = SIDEBAR_ITEMS.filter(item => !item[2]).map(([id]) => id);
    return {version: SIDEBAR_VERSION, order: [...new Set([...known, ...order])],
      hidden: [...new Set([...(Array.isArray(saved.hidden) ? saved.hidden.filter(id => optional.includes(id)) : hidden),
        ...hidden.filter(id => !known.includes(id))])]};
  } catch { return defaults; }
}

// Only describe native scroll geometry; never move the viewport or a focused shortcut.
function updateSidebarOverflow() {
  const container = $("#workspace-nav"), more = [];
  if (container.scrollTop > 1) more.push("start");
  if (container.scrollTop + container.clientHeight < container.scrollHeight - 1) more.push("end");
  if (more.length) container.setAttribute("data-more", more.join(" "));
  else container.removeAttribute("data-more");
}

$("#nav-scroll-more").addEventListener("click", () => {
  const nav = $("#workspace-nav");
  nav.scrollBy({top: Math.max(100, nav.clientHeight * 0.7)});
});

const sidebarGroupItems = group => sidebarLayout.order.filter(id => sidebarItemGroup(id) === group);

function applySidebarLayout() {
  const container = $("#workspace-nav"), focus = document.activeElement, scroll = container.scrollTop;
  let moved = false;
  for (const [group] of SIDEBAR_GROUPS) {
    const host = $(`[data-nav-group="${group}"]`);
    const buttons = sidebarGroupItems(group).map(id => {
      const button = $(`#${id}`);
      button.hidden = sidebarLayout.hidden.includes(id)
        || (id === "show-uploads" && (typeof musicUploadsView === "undefined" || !musicUploadsView.enabled))
        || (id === "show-album-guide" && !albumGuide.enabled)
        || (id === "show-recently-played" && (!live() || !playReporting.enabled));
      return button;
    });
    // The group label stays first. DOM order also controls keyboard navigation, so leave
    // unchanged nodes in place on routine updates, preserving focus and the sidebar scroll.
    if (buttons.some((button, index) => host.children[index + 1] !== button)) {
      for (const button of buttons) host.appendChild(button);
      moved = true;
    }
    host.hidden = buttons.every(button => button.hidden);
  }
  if (moved) {
    if (container.contains?.(focus) && !focus.hidden) focus.focus({preventScroll:true});
    container.scrollTop = scroll;
  }
  updateSidebarOverflow();
}

function saveSidebarLayout() {
  applySidebarLayout();
  try { localStorage.setItem("tagcast-sidebar", JSON.stringify(sidebarLayout)); }
  catch { toast(TagcastI18n.text("nav.sidebarSettings.notSaved")); }
}

function sidebarSettingsRows() {
  return SIDEBAR_GROUPS.map(([group, heading]) => {
    const ids = sidebarGroupItems(group);
    return `<section class="sidebar-setting-group" aria-labelledby="sidebar-heading-${group}"><h4 id="sidebar-heading-${group}">${TagcastI18n.html(heading)}</h4><ul>` + ids.map((id, index) => {
      const [, key, required] = SIDEBAR_ITEMS.find(item => item[0] === id), label = sidebarItemLabel(key);
      const note = required ? "nav.sidebarSettings.alwaysAvailable" : id === "show-album-guide" && !albumGuide.enabled ? "nav.sidebarSettings.enableGuide"
        : id === "show-uploads" && (typeof musicUploadsView === "undefined" || !musicUploadsView.enabled) ? "nav.sidebarSettings.enableUploads"
        : id === "show-recently-played" && !playReporting.enabled ? "nav.sidebarSettings.enableRecentlyPlayed" : "";
      return `<li class="sidebar-setting-row"><label><input type="checkbox" data-sidebar-item="${id}" ${sidebarLayout.hidden.includes(id) ? "" : "checked"} ${required ? "disabled" : ""}><span>${escapeHtml(label)}${note ? `<small>${TagcastI18n.html(note)}</small>` : ""}</span></label><div><button type="button" class="button small" data-sidebar-move="${id}" data-direction="-1" aria-label="${TagcastI18n.html("nav.sidebarSettings.moveUp", {label})}" ${index === 0 ? "disabled" : ""}>↑</button><button type="button" class="button small" data-sidebar-move="${id}" data-direction="1" aria-label="${TagcastI18n.html("nav.sidebarSettings.moveDown", {label})}" ${index === ids.length - 1 ? "disabled" : ""}>↓</button></div></li>`;
    }).join("") + "</ul></section>";
  }).join("");
}

function sidebarSettingsPanel() {
  return `<section class="sidebar-layout-settings" data-settings-category="interface" data-sidebar-settings><h3>${TagcastI18n.html("nav.sidebarSettings.heading")}</h3><p class="muted">${TagcastI18n.html("nav.sidebarSettings.intro")}</p><div id="sidebar-layout-list">${sidebarSettingsRows()}</div><button type="button" class="button small" data-sidebar-reset>${TagcastI18n.html("nav.sidebarSettings.restore")}</button></section>`;
}

// After a language change: rebuild only this immediate-preference section of Settings, in place,
// keeping its visibility and the focused control. The server settings form is never touched.
function renderSidebarSettings() {
  const section = document.querySelector("[data-sidebar-settings]");
  if (!section?.isConnected || typeof section.insertAdjacentHTML !== "function") return;
  const focused = section.contains?.(document.activeElement) ? document.activeElement : null;
  const target = focused?.dataset?.sidebarMove ? `[data-sidebar-move="${focused.dataset.sidebarMove}"][data-direction="${focused.dataset.direction}"]`
    : focused?.dataset?.sidebarItem ? `[data-sidebar-item="${focused.dataset.sidebarItem}"]` : focused?.matches?.("[data-sidebar-reset]") ? "[data-sidebar-reset]" : "";
  section.insertAdjacentHTML("afterend", sidebarSettingsPanel());
  const fresh = section.nextElementSibling;
  if (fresh) fresh.hidden = section.hidden;
  section.remove();
  if (target) fresh?.querySelector(target)?.focus();
}

document.addEventListener("change", event => {
  const input = event.target.matches?.("[data-sidebar-item]") ? event.target : null;
  if (!input) return;
  const item = SIDEBAR_ITEMS.find(([id]) => id === input.dataset.sidebarItem);
  if (!item || item[2]) return;
  sidebarLayout.hidden = sidebarLayout.hidden.filter(id => id !== item[0]);
  if (!input.checked) sidebarLayout.hidden.push(item[0]);
  saveSidebarLayout();
});
document.addEventListener("click", event => {
  const move = event.target.closest("[data-sidebar-move]");
  if (move) {
    // Items move within their own group: swap with the neighbour in that group.
    const id = move.dataset.sidebarMove, delta = Number(move.dataset.direction), ids = sidebarGroupItems(sidebarItemGroup(id));
    const neighbour = ids[ids.indexOf(id) + delta];
    if (!ids.includes(id) || ![-1, 1].includes(delta) || !neighbour) return;
    const index = sidebarLayout.order.indexOf(id), other = sidebarLayout.order.indexOf(neighbour);
    [sidebarLayout.order[index], sidebarLayout.order[other]] = [neighbour, id];
    saveSidebarLayout(); $("#sidebar-layout-list").innerHTML = sidebarSettingsRows();
    const focus = document.querySelector(`[data-sidebar-move="${move.dataset.sidebarMove}"][data-direction="${delta}"]`);
    if (focus && !focus.disabled) focus.focus();
    else document.querySelector(`[data-sidebar-move="${move.dataset.sidebarMove}"][data-direction="${-delta}"]`)?.focus();
  }
  if (event.target.closest("[data-sidebar-reset]")) {
    sidebarLayout.order = SIDEBAR_ITEMS.map(([id]) => id); sidebarLayout.hidden = defaultHiddenSidebarItems();
    saveSidebarLayout(); $("#sidebar-layout-list").innerHTML = sidebarSettingsRows();
    toast(TagcastI18n.text("nav.sidebarSettings.restored"));
  }
});
applySidebarLayout();
$("#workspace-nav").addEventListener("scroll", updateSidebarOverflow, {passive: true});
const sidebarScrollObserver = typeof ResizeObserver === "function" ? new ResizeObserver(updateSidebarOverflow) : null;
sidebarScrollObserver?.observe($("#workspace-nav"));

// The mobile menu is a disclosure, not a page or a dialog. Desktop navigation
// stays visible through CSS; opening the menu never adds a history entry.
function setSidebarMenu(open) {
  $("#sidebar").classList.toggle("menu-open", open);
  $("#menu-toggle").setAttribute("aria-expanded", String(open));
  $("#menu-toggle").setAttribute("aria-label", TagcastI18n.text(open ? "nav.menu.close" : "nav.menu.open"));
}

function closeSidebarMenu() {
  if (!$("#sidebar").classList.contains("menu-open")) return;
  setSidebarMenu(false);
  $("#menu-toggle").focus();
}

$("#menu-toggle").addEventListener("click", () => setSidebarMenu(!$("#sidebar").classList.contains("menu-open")));
$("#sidebar-menu").addEventListener("click", event => {
  if (event.target.closest("button")) closeSidebarMenu();
});
$("#home").addEventListener("click", closeSidebarMenu);
document.addEventListener("keydown", event => {
  if (!event.defaultPrevented && event.key === "Escape") closeSidebarMenu();
});

// Global search: ⌘K (Ctrl+K elsewhere) focuses the sidebar field from anywhere; Enter opens the results.
const macPlatform = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
$("#global-search-shortcut").textContent = macPlatform ? "⌘K" : "Ctrl K";
document.addEventListener("keydown", event => {
  if (event.key?.toLowerCase() !== "k" || !(macPlatform ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
  if (document.querySelector("dialog[open]")) return;
  event.preventDefault();
  if ($("#sidebar").hidden && typeof navigationCollapsed !== "undefined") { navigationCollapsed = false; syncNavigationToggle(); }
  if (globalThis.matchMedia?.("(max-width: 760px)").matches) setSidebarMenu(true);
  $("#global-search").focus(); $("#global-search").select?.();
});
$("#global-search-form").addEventListener("submit", event => {
  event.preventDefault();
  const query = $("#global-search").value.trim();
  if (!query) return;
  const fromMenu = $("#sidebar").classList.contains("menu-open") && globalThis.matchMedia?.("(max-width: 760px)").matches;
  if (fromMenu) setSidebarMenu(false);
  if (typeof showGlobalSearch === "function") {
    showGlobalSearch(query);
    if (fromMenu) $("#search-heading").focus();
  }
  else { $("#tracks-search").value = query; showTracks(); }
});

function currentRoute() {
  if (state.screen === "settings") return `settings/${settingsView.category}`;
  if (state.screen === "browse") return `${browseView.kind}${browseView.key === null ? "" : `/${encodeURIComponent(browseView.key)}`}`;
  if (state.screen === "playlists" && collectionsView.playlist) return `playlist/${encodeURIComponent(collectionsView.playlist)}`;
  if (state.screen === "album" && albumView.id) return `album/${encodeURIComponent(albumView.id)}`;
  if (state.screen === "search") return `search/${encodeURIComponent(globalSearch.query)}`;
  if (["now-playing", "uploads", "downloads", "overview", "artists", "tracks", "favourites", "playlists", "album-favourites", "artist-favourites", "recently-played", "album-guide", "health"].includes(state.screen)) return state.screen;
  return state.artist ? `artist/${encodeURIComponent(state.artist)}` : "albums";
}

function parseRoute(hash) {
  const [kind, ...rest] = String(hash || "").replace(/^#\/?/, "").split("/");
  let value = "";
  try { value = decodeURIComponent(rest.join("/")); } catch { return null; }
  if (kind === "settings") return {screen: "settings", category: Object.hasOwn(SETTINGS_CATEGORIES, value) ? value : "interface"};
  if (kind === "decades" && !value) return {screen: "browse", kind: "years", key: null};
  if (["latest-uploads", "compilations"].includes(kind) && rest.length) return null;
  if (Object.hasOwn(browseKinds, kind)) return {screen: "browse", kind, key: rest.length ? value : null};
  if (["now-playing", "uploads", "downloads", "artists", "albums", "tracks", "favourites", "playlists", "album-favourites", "artist-favourites", "recently-played", "overview", "album-guide", "health"].includes(kind)) return {screen: kind};
  if (kind === "playlist" && /^\d+$/.test(value)) return {screen: "playlists", playlist: value};
  if (kind === "search") return {screen: "search", query: value};
  if (kind === "artist" && value) return {screen: "albums", artist: value};
  if (kind === "album" && value) return {screen: "album", album: value};
  return null;
}

// Page names for breadcrumbs and Back buttons, in the current interface language. History entries
// keep a copy for pages named by library data (an artist, album, playlist or browse group); fixed
// page names are looked up again whenever they are shown, so they follow a language change.
const ROUTE_LABELS = {"now-playing": "player.nowPlaying.heading", artists: "nav.sidebar.albumArtists", albums: "nav.sidebar.albums", tracks: "nav.sidebar.tracks",
  favourites: "nav.route.favouriteTracks", playlists: "nav.sidebar.playlists", "album-favourites": "nav.route.albumFavourites",
  "artist-favourites": "nav.route.favouriteArtists", "recently-played": "nav.sidebar.recentlyPlayed", overview: "nav.sidebar.overview", health: "nav.sidebar.health", search: "search.global.label",
  downloads: "nav.sidebar.downloads", uploads: "nav.sidebar.uploads"};

function routeLabel(hash, saved = history.state) {
  const route = parseRoute(hash);
  if (!route) return "";
  if (route.screen === "settings") return TagcastI18n.text("nav.route.settings");
  if (route.screen === "album-guide") return "1001 Albums";
  if (route.screen === "browse") return route.key === null ? browseKinds[route.kind].label : saved?.browse?.label || browseKinds[route.kind].label;
  if (route.playlist) return saved?.label || (String(collectionsView.data?.id) === route.playlist ? collectionsView.data.name : TagcastI18n.text("nav.route.playlist"));
  if (route.album) return state.albums.find(a => String(a.id) === route.album)?.name || TagcastI18n.text("nav.route.theAlbum");
  return route.artist || (ROUTE_LABELS[route.screen] ? TagcastI18n.text(ROUTE_LABELS[route.screen]) : undefined);
}

// True for pages whose name is interface text rather than library data.
function fixedRoute(hash) {
  const route = parseRoute(hash);
  return Boolean(route) && !route.playlist && !route.album && !route.artist && !(route.screen === "browse" && route.key !== null);
}

function viewState(index, from, fromHash = "") {
  return {index, from, fromHash, scrollY: nav.scroll?.hash === `#/${currentRoute()}` ? nav.scroll.top : Math.max(0, window.scrollY || 0),
    label: state.screen === "browse" && browseView.key !== null ? browseView.label : state.screen === "playlists" && collectionsView.playlist ? collectionsView.data?.name || TagcastI18n.text("nav.route.playlist") : routeLabel(`#/${currentRoute()}`, {}),
    albumOrigin: state.screen === "album" ? history.state?.albumOrigin || [] : [], search: $("#search").value, filter: $("#filter").value, sort: $("#sort").value, page: state.page,
    searchView: state.screen === "search" ? {tab: globalSearch.tab, artistLimit: globalSearch.artistLimit, albumLimit: globalSearch.albumLimit,
      trackLimit: globalSearch.trackLimit, snapshot: globalSearch.snapshot, scope: nav.scope} : null,
    artistTab: state.artist && state.screen === "albums" ? artistPage.tab : null,
    artistAppearancesPage: state.artist && state.screen === "albums" ? artistPage.appearancesPage : 0,
    albumsContinuousCount: albumContinuous.count, artistsContinuousCount: artistContinuous.count,
    albumsRandomIds: $("#sort").value === "random" ? albumOrder.ids : [], albumsLibrary: albumOrder.library,
    artistsSearch: $("#artists-search").value, artistsSort: $("#artists-sort").value, artistsFilter: $("#artists-filter").value, artistsPage: artistBrowse.page,
    artistsRandomNames: $("#artists-sort").value === "random" ? artistBrowse.randomNames : [], artistsLibrary: artistBrowse.library,
    tracksSearch: $("#tracks-search").value, tracksPage: trackSearch.page, favouritesSearch: $("#favourites-search").value, favouritesPage: favourites.page,
    collections: {query: collectionsView.query, offset: collectionsView.offset, continuousCount: favouriteAlbumContinuous.count},
    favouriteArtists: {query: $("#favourite-artists-search").value, sort: $("#favourite-artists-sort").value, page: favouriteArtists.page},
    recentSearch: $("#recently-played-search").value, recentPage: recentlyPlayed.page,
    guide: {query: albumGuide.query, filter: albumGuide.filter, decade: albumGuide.decade, sort: albumGuide.sort, page: albumGuide.page},
    browse: {continuousCount: browseContinuous().count, query: $("#browse-search").value, page: browseView.page, sort: browseView.sort, label: browseView.label, randomIds: browseView.randomIds}};
}

// Remember browsing context only within this loaded library.
function navigationScope() {
  if (nav.details === state.details) return;
  nav.details = state.details; nav.scope += 1; nav.views.clear(); nav.scroll = null; nav.crumbs = [];
}

function navigationSnapshot(hash, saved) {
  const {albumOrigin, ...view} = saved;
  return {hash, label: saved.label || routeLabel(hash, saved), index: saved.index, scope: nav.scope, saved: view};
}

function rememberNavigationScroll() {
  if (!nav.ready || nav.restoring || nav.scroll || !history.state) return;
  const entry = {...history.state, scrollY: Math.max(0, window.scrollY || 0)};
  try { history.replaceState(entry, "", location.hash); } catch { return; }
  if (parseRoute(location.hash)?.screen !== "album") nav.views.set(location.hash, navigationSnapshot(location.hash, entry));
}

function albumOrigin(hash, entry) {
  const source = parseRoute(hash);
  if (!source) return [];
  if (source.screen === "album") return (entry.albumOrigin || []).filter(item => item.scope === nav.scope);
  const parent = source.screen === "browse" && source.key !== null ? `#/${source.kind}`
    : source.artist ? "#/artists" : source.playlist ? "#/playlists" : null;
  const trail = parent ? [nav.views.get(parent) || {hash: parent, label: routeLabel(parent, {}), scope: nav.scope, saved: {}}] : [];
  const snapshot = navigationSnapshot(hash, entry);
  // A suggestion belongs to this search context, not to the seed artist's discography.
  if (source.artist && source.artist === albumView.discoveryArtist) snapshot.discoveryArtist = source.artist;
  trail.push(snapshot);
  return trail;
}

function restoreNavigationScroll() {
  const pending = nav.scroll;
  if (!pending || pending.hash !== location.hash) { nav.scroll = null; return; }
  // Run after rendering and page-opening scroll resets, including lazy server results.
  setTimeout(() => {
    if (nav.scroll !== pending || pending.hash !== location.hash || pending.scope !== nav.scope) return;
    const loading = state.loading || (state.screen === "album" && albumView.loading)
      || (state.screen === "albums" && state.artist && artistPage.tab === "albums" && artistAppearances?.loading)
      || (state.screen === "browse" && (browseView.loading || !browseView.loaded && !browseView.error))
      || (state.screen === "search" && globalSearch.loading)
      || (state.screen === "tracks" && trackSearch.loading) || (state.screen === "favourites" && favourites.loading)
      || (state.screen === "recently-played" && recentlyPlayed.loading)
      || (state.screen === "album-guide" && albumGuide.loading) || (state.screen === "playlists" && collectionsView.loading);
    if (loading) return;
    window.scrollTo?.({top: pending.top}); nav.scroll = null;
  }, 0);
}

// Same-page renders update filters; only page changes add history entries.
function syncHistory() {
  syncSearchClearButtons();
  if (typeof syncWorkspacePanel === "function") syncWorkspacePanel();
  if (!nav.ready || nav.restoring) return;
  navigationScope();
  const hash = `#/${currentRoute()}`, entry = history.state || {};
  try {
    if (hash !== location.hash) {
      const origin = state.screen === "album" ? albumOrigin(location.hash, entry) : [];
      for (const [key, view] of nav.views) if (view.index > (entry.index || 0)) nav.views.delete(key);
      const view = viewState((entry.index || 0) + 1, routeLabel(location.hash, entry), location.hash);
      view.albumOrigin = origin; view.scrollY = nav.scroll?.hash === hash ? nav.scroll.top : 0;
      history.pushState(view, "", hash);
    } else {
      // Safari refuses more than ~100 history updates in a short time.
      const view = viewState(entry.index || 0, entry.from || "", entry.fromHash || "");
      if (JSON.stringify(view) !== JSON.stringify(entry)) history.replaceState(view, "", hash);
    }
    if (state.screen !== "album") {
      nav.views.set(hash, navigationSnapshot(hash, history.state));
      if (nav.views.size > 100) nav.views.delete(nav.views.keys().next().value);
    }
  } catch { /* the page works without history; Back then leaves Tagcast */ }
  showArtistBack(); renderAlbumBreadcrumb(); restoreNavigationScroll();
}

// The top bar trail always ends with the current page: "Artists / Weird Al", "Browse / Genres / Rock".
// Earlier items reopen their page with its remembered search, filter and scroll. A trail of one
// item stays for assistive technology only; the page heading names it.
function setBreadcrumb(trail) {
  const items = trail.filter(Boolean).map(item => typeof item === "string" ? {label: item} : item);
  $("#breadcrumb").innerHTML = items.map((item, index) => index === items.length - 1
    ? `<span aria-current="page">${escapeHtml(item.label)}</span>`
    : `${item.hash ? `<button type="button" class="breadcrumb-link" data-breadcrumb-hash="${escapeHtml(item.hash)}">${escapeHtml(item.label)}</button>` : `<span>${escapeHtml(item.label)}</span>`}<span class="slash" aria-hidden="true">/</span>`).join("");
  breadcrumbDepth(items.length);
}
// Top-level list pages show a one-row header: their eyebrow and explanatory sentence live in Help.
// Pages where that text is the content (Overview, 1001 Albums, details) keep it.
const PROSE_SCREENS = ["overview", "album-guide", "album", "settings", "now-playing"];
function breadcrumbDepth(count) {
  $(".page-breadcrumbs")?.classList.toggle("single", count < 2);
  document.body.classList.toggle("has-trail", count > 1);
  document.body.classList.toggle("list-page", count < 2 && !PROSE_SCREENS.includes(state.screen));
  document.body.classList.toggle("root-page", count < 2 && !["album", "album-guide", "now-playing"].includes(state.screen));
}

function renderAlbumBreadcrumb() {
  if (state.screen !== "album") return;
  navigationScope();
  const origin = (history.state?.albumOrigin || []).filter(item => item.scope === nav.scope && parseRoute(item.hash));
  nav.crumbs = origin.length ? origin : [{hash: "#/albums", label: TagcastI18n.text("nav.sidebar.albums"), scope: nav.scope, saved: {}}];
  const album = state.albums.find(a => String(a.id) === albumView.id);
  // Fixed page names are shown in the current language; library names come from the entry.
  const label = item => item.discoveryArtist && parseRoute(item.hash)?.artist === item.discoveryArtist
    ? TagcastI18n.text("discover.heading", {artist: item.discoveryArtist})
    : fixedRoute(item.hash) ? routeLabel(item.hash, item.saved || {}) || item.label : item.label;
  $("#breadcrumb").innerHTML = nav.crumbs.map((item, index) => `<button type="button" class="breadcrumb-link" data-album-crumb="${index}">${escapeHtml(label(item))}</button><span class="slash" aria-hidden="true">/</span>`).join("")
    + `<span aria-current="page">${album?.name ? escapeHtml(album.name) : TagcastI18n.html("nav.breadcrumb.album")}</span>`;
  breadcrumbDepth(nav.crumbs.length + 1);
}

function followBreadcrumb(target) {
  if (!target || DIALOGS_WITH_DRAFTS.some(id => $(id).open)) return;
  navigationScope();
  if (target.scope !== nav.scope) return;
  const route = parseRoute(target.hash);
  if (!route) return;
  const known = nav.views.get(target.hash), current = history.state?.index || 0;
  if (Number.isInteger(target.index) && target.index < current && known?.index === target.index) {
    history.go(target.index - current); return;
  }
  rememberNavigationScroll();
  nav.scroll = {hash: target.hash, top: target.saved?.scrollY || 0, scope: nav.scope};
  nav.restoring = true;
  try { showRoute(route, target.saved || {}); } finally { nav.restoring = false; }
  syncHistory();
}

document.addEventListener("click", event => {
  const crumb = event.target.closest("[data-album-crumb]");
  if (crumb && state.screen === "album") followBreadcrumb(nav.crumbs[Number(crumb.dataset.albumCrumb)]);
  const trail = event.target.closest("[data-breadcrumb-hash]");
  if (trail && parseRoute(trail.dataset.breadcrumbHash)) {
    navigationScope();
    const hash = trail.dataset.breadcrumbHash;
    followBreadcrumb(nav.views.get(hash) || {hash, scope: nav.scope, saved: {}});
  }
});

// On an artist's albums, a button back to where you came from (normally Album artists).
function showArtistBack() {
  const button = $("#artist-back");
  button.hidden = !(state.screen === "albums" && state.artist);
  // Never "Back to <this artist>" while you are on that artist; then it simply says Back.
  const label = backLabel(TagcastI18n.text("nav.sidebar.albumArtists"));
  button.textContent = label === state.artist ? TagcastI18n.text("nav.backPlain") : TagcastI18n.text("nav.back", {page: label});
}
$("#artist-back").addEventListener("click", () => goBack("artists"));

function canGoBack() {
  return (history.state?.index || 0) > 0;
}

// The label of a "← Back" button: the page you came from, or where Back falls back to.
function backLabel(fallback) {
  if (!canGoBack() || !history.state.from) return fallback;
  const hash = history.state.fromHash;
  return hash && fixedRoute(hash) ? routeLabel(hash, {}) || history.state.from : history.state.from;
}

function goBack(fallback) {
  if (canGoBack()) { history.back(); return; }
  if (fallback === "playlists") { showCollections("playlists"); return; }
  if (fallback === "artists") showArtistBrowse();
  else { showScreen("albums"); render(); }
}

function showRoute(route, saved = {}) {
  if (route.screen === "settings") {
    showSettings(route.category, false);
  } else if (route.screen === "album-guide") {
    showAlbumGuide(saved.guide || {});
  } else if (route.screen === "browse") {
    showBrowse(route.kind, route.key, saved.browse || {});
  } else if (route.screen === "artists") {
    if (saved.artistsSearch !== undefined) $("#artists-search").value = saved.artistsSearch;
    if (saved.artistsSort) $("#artists-sort").value = saved.artistsSort;
    if (saved.artistsFilter) $("#artists-filter").value = saved.artistsFilter;
    if (saved.artistsLibrary === artistBrowse.library && Array.isArray(saved.artistsRandomNames)) {
      artistBrowse.randomNames = [...new Set(saved.artistsRandomNames.filter(name => typeof name === "string"))];
    }
    artistContinuous.restore(saved.artistsContinuousCount);
    artistBrowse.page = saved.artistsPage || 0;
    showArtistBrowse();
  } else if (route.screen === "tracks") {
    if (saved.tracksSearch !== undefined) $("#tracks-search").value = saved.tracksSearch;
    showTracks(saved.tracksPage || 0);
  } else if (route.screen === "favourites") {
    if (saved.favouritesSearch !== undefined) $("#favourites-search").value = saved.favouritesSearch;
    showFavourites(saved.favouritesPage || 0);
  } else if (route.screen === "artist-favourites") {
    $("#favourite-artists-search").value = saved.favouriteArtists?.query || "";
    $("#favourite-artists-sort").value = ["za", "rating_high", "rating_low"].includes(saved.favouriteArtists?.sort) ? saved.favouriteArtists.sort : "az";
    showFavouriteArtists(saved.favouriteArtists?.page || 0);
  } else if (route.screen === "recently-played") {
    if (saved.recentSearch !== undefined) $("#recently-played-search").value = saved.recentSearch;
    showRecentlyPlayed(saved.recentPage || 0);
  } else if (["playlists", "album-favourites"].includes(route.screen)) {
    showCollections(route.screen, route.playlist || null, saved.collections || {});
  } else if (["downloads", "uploads"].includes(route.screen)) {
    showScreen(route.screen);
  } else if (route.screen === "now-playing") {
    showScreen("now-playing");
  } else if (route.screen === "overview") {
    showScreen("overview");
  } else if (route.screen === "health") {
    showHealth();
  } else if (route.screen === "search") {
    const view = saved.searchView?.scope === nav.scope ? saved.searchView : {};
    showGlobalSearch(route.query, view.tab, view);
  } else if (route.screen === "album" && state.albums.some(a => String(a.id) === route.album)) {
    openAlbum(route.album);
  } else {
    const artist = route.artist && state.albums.some(a => albumHasArtist(a, route.artist)) ? route.artist : null;
    if (artist !== state.artist) state.selected.clear();
    setAlbumArtistScope(artist);
    if (saved.search !== undefined) $("#search").value = saved.search;
    if (saved.filter) $("#filter").value = saved.filter;
    if (saved.sort) $("#sort").value = saved.sort;
    if (saved.albumsLibrary === albumOrder.library && Array.isArray(saved.albumsRandomIds)) {
      albumOrder.ids = [...new Set(saved.albumsRandomIds.filter(id => typeof id === "string"))];
    }
    albumContinuous.restore(saved.albumsContinuousCount);
    state.page = saved.page || 0;
    artistPage.appearancesPage = saved.artistAppearancesPage || 0;
    showScreen("albums"); render();
    if (artist && (saved.artistTab === "about" || saved.artistTab === "similar" && !$("#artist-discover-results").hidden)) {
      artistPage.tab = saved.artistTab;
      syncArtistTabs();
      renderArtistAppearances();
    }
  }
}

window.addEventListener("popstate", event => {
  closeSidebarMenu();
  const route = parseRoute(location.hash);
  if (!route) return;
  if (DIALOGS_WITH_DRAFTS.some(id => $(id).open)) {
    // Keep the page under an open editor; Back works again once it is closed.
    nav.restoring = true;
    try { showRoute(parseRoute(`#/${currentRoute()}`) || {screen: "artists"}); } finally { nav.restoring = false; }
    history.pushState(viewState((event.state?.index || 0) + 1, routeLabel(location.hash), location.hash), "", `#/${currentRoute()}`);
    toast(TagcastI18n.text("nav.history.closeEditorFirst"));
    return;
  }
  navigationScope();
  nav.scroll = {hash: location.hash, top: event.state?.scrollY || 0, scope: nav.scope};
  nav.restoring = true;
  try { showRoute(route, event.state || {}); } finally { nav.restoring = false; }
  // This entry's artist or album can be gone after an edit. Replace the entry by the page shown
  // instead; adding that page as a new entry would send every next Back here again.
  const shown = `#/${currentRoute()}`;
  if (shown !== location.hash) history.replaceState(viewState(event.state?.index || 0, event.state?.from || "", event.state?.fromHash || ""), "", shown);
  syncHistory();
});

// The start page is Album artists. An address with a page that needs the library (an artist
// or an album) is opened once the library has loaded, unless you have moved on by then.
function restorePendingRoute() {
  const route = nav.pending;
  nav.pending = null;
  if (!route || canGoBack() || state.screen !== "artists") return;
  if (route.album && !state.albums.some(a => String(a.id) === route.album)) return;
  nav.restoring = true;
  try { showRoute(route); } finally { nav.restoring = false; }
  history.replaceState(viewState(0, ""), "", `#/${currentRoute()}`);
}

// A background replacement can arrive after the listener has already opened an album.
function replaceStartupView(replace) {
  const route = parseRoute(location.hash), entry = history.state || {};
  const saved = viewState(entry.index || 0, entry.from || "", entry.fromHash || "");
  nav.restoring = true;
  try {
    replace();
    navigationScope();
    if (route && !["now-playing", "downloads", "uploads", "settings"].includes(route.screen)) showRoute(route, saved);
    const hash = `#/${currentRoute()}`;
    if (hash !== location.hash) history.replaceState(saved, "", hash);
    nav.scroll = {hash, top: saved.scrollY, scope: nav.scope};
  } finally { nav.restoring = false; }
}

// A language change rewrites the menu button, the Sidebar settings section and the Back and
// breadcrumb labels from memory. Each page's own script re-renders its visible content.
TagcastI18n.subscribe(() => {
  updateSidebarOverflow();
  if (!nav.ready) return;
  $("#menu-toggle").setAttribute("aria-label", TagcastI18n.text($("#sidebar").classList.contains("menu-open") ? "nav.menu.close" : "nav.menu.open"));
  renderSidebarSettings();
  showArtistBack();
  renderAlbumBreadcrumb();
});

(() => {
  const route = parseRoute(location.hash);
  if (route && !route.artist && !route.album) showRoute(route);
  else { nav.pending = route; showScreen("artists"); renderArtistBrowse(); }
  nav.ready = true; navigationScope();
  history.replaceState(viewState(0, ""), "", `#/${currentRoute()}`);
})();
