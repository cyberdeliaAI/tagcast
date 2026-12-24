"use strict";

// The iBroadcast connection: requests, loading the library and the connection dialog.

async function api(path, body) {
  const options = body === undefined ? {} : {method: "POST", headers: {"Content-Type": "application/json", "X-Tagcast": "1"}, body: JSON.stringify(body)};
  const response = await fetch(path, options);
  let data = {};
  try { data = await response.json(); } catch { /* empty or non-JSON body */ }
  if (!response.ok) {
    const error = Error(data.error || `Tagcast returned HTTP ${response.status}.`);
    error.status = response.status; error.data = data;
    // A stable code lets the interface translate known errors; the English message stays as is.
    if (typeof data.code === "string") { error.code = data.code; error.params = data.params && typeof data.params === "object" ? data.params : {}; }
    throw error;
  }
  return data;
}

function colorize(albums) {
  const known = new Map(state.albums.map(a => [String(a.id), a.color]));
  return albums.map((a, i) => ({...a, color: known.get(String(a.id)) || colors[i % colors.length]}));
}

// Stored statuses stay codes; the pill shows them in the interface language.
const STATUS_LABELS = {saved: "history.status.saved", sent: "history.status.sent", blocked: "history.status.blocked", unverified: "history.status.unverified",
  failed: "history.status.failed", not_sent: "history.status.notSent", preview_only: "history.status.previewOnly"};
function statusPill(status) {
  return `<span class="status ${escapeHtml(status)}">${Object.hasOwn(STATUS_LABELS, status) ? TagcastI18n.html(STATUS_LABELS[status]) : escapeHtml(status)}</span>`;
}

function updatePlaylistCount(value = state.playlistsCount) {
  state.playlistsCount = Number.isSafeInteger(value) && value >= 0 ? value : null;
  const node = $("#playlist-count");
  const known = live() && state.connection.connected && !state.loading && state.playlistsCount !== null;
  node.hidden = !known;
  node.textContent = known ? TagcastI18n.number(state.playlistsCount) : "";
}

function updateChrome() {
  resumeStartupCheck();
  if (typeof updateEmptyTrashControls === "function") updateEmptyTrashControls();
  updatePlaylistCount();
  if (typeof updateAlbumMergeControls === "function") updateAlbumMergeControls();
  if (typeof updateSelectedAlbumTagControls === "function") updateSelectedAlbumTagControls();
  if (typeof csvImportCurrent === "function" && $("#playlist-import").open && !csvImportCurrent()) resetPlaylistImport();
  if (typeof syncMetadataExport === "function") syncMetadataExport();
  if (typeof updateAlbumGuideControls === "function") updateAlbumGuideControls();
  if (typeof updateRecentlyPlayedControls === "function") updateRecentlyPlayedControls();
  if (typeof updateFavouriteControls === "function") updateFavouriteControls();
  updateHistoryControls();
  paintChrome();
}

// Connection, mode and notice texts from the current state only; also repainted on a
// language change.
function paintChrome() {
  const c = state.connection, account = c.account || TagcastI18n.text("connection.title.connected");
  $("#status-dot").className = `status-dot ${live() && !state.loading ? "live" : state.loading ? "busy" : ""}`;
  $("#connection-title").textContent = live() ? `${account} · iBroadcast` : c.connected ? `${account} · ${TagcastI18n.text("connection.title.snapshot")}` : TagcastI18n.text("connection.title.preview");
  $("#connection-title").title = !c.connected ? TagcastI18n.text("connection.title.none")
    : c.account ? TagcastI18n.text("connection.title.as", {account: c.account}) : TagcastI18n.text("connection.title.asYourAccount");
  $("#connection-text").hidden = live();
  $("#connection-text").textContent = live() ? "" : TagcastI18n.text(c.connected ? "connection.text.reload" : "connection.text.none");
  $("#connect-button").hidden = c.connected;
  $("#reload-button").hidden = !c.connected;
  $("#logout-button").hidden = !c.connected;
  $("#settings-account-status").textContent = TagcastI18n.text(c.connected ? "connection.title.asYourAccount" : "connection.title.none");
  const badge = $("#mode-badge");
  badge.classList.add("operation-status");
  badge.setAttribute("data-working", String(checking > 0 && !state.loading && live() && c.connected));
  badge.classList.toggle("live", live());
  // The compact Live badge keeps the account name in its accessible label and tooltip.
  $("#mode-badge-label").textContent = TagcastI18n.text(state.loading ? "connection.badge.loading" : checking ? "connection.badge.checking" : live() ? "connection.badge.live" : "connection.badge.demo");
  badge.title = !c.connected ? TagcastI18n.text("connection.badge.connect")
    : c.account ? TagcastI18n.text("connection.badge.as", {account: c.account}) : TagcastI18n.text("connection.badge.asYourAccount");
  badge.setAttribute("aria-label", `${$("#mode-badge-label").textContent} · ${$("#connection-title").textContent}. ${badge.title}`);
  $("#data-notice").textContent = TagcastI18n.text(live() ? "connection.notice.live" : "connection.notice.demo");
  $("#library-notice").hidden = !libraryNotice.visible;
  updateCombinedNotice();
  updateSettingsMultiDiscAdvice();
  $("#library-loading").hidden = !state.loading;
  const sync = $("#library-sync");
  sync.hidden = !startupSync;
  sync.textContent = startupSync ? TagcastI18n.text(startupSync === "cached" ? "library.sync.cached" : "library.sync.checking") : "";
  sync.setAttribute("data-working", String(startupSync === "checking"));
  $("#history-note").textContent = TagcastI18n.text(live() ? "history.note.live" : "history.note.demo");
}

async function boot() {
  const params = new URLSearchParams(location.search);
  if (params.has("auth_error")) toast(TagcastI18n.text("connection.signIn.failed", {error: params.get("auth_error")}));
  if (params.has("connected")) toast(TagcastI18n.text("connection.signIn.connected"));
  if (params.size) history.replaceState(null, "", location.pathname);
  try {
    state.connection = await api("/api/status");
  } catch {
    if (typeof restorePendingRoute === "function") restorePendingRoute();
    if (typeof firstSetupBootReady === "function") firstSetupBootReady();
    return; // opened without the Python server: the demo still works
  }
  if (typeof firstSetupBootReady === "function") firstSetupBootReady();
  updateChrome();
  checkForUpdates();
  if (state.connection.connected) loadLive(false, state.connection.startup_cache);
  else if (typeof restorePendingRoute === "function") restorePendingRoute();
}

function resetLiveLibraryViews() {
  resetEditorArtistChoices();
  if (typeof resetTags === "function") resetTags();
  if (typeof resetAlbumMerge === "function") resetAlbumMerge();
  if (typeof resetAlbumSplit === "function") resetAlbumSplit();
  if (typeof resetTrackComparison === "function") resetTrackComparison();
  if (typeof closeHelp === "function") closeHelp(false);
  if (typeof resetGuideAlbumNotes === "function") resetGuideAlbumNotes();
  if (typeof resetAlbumGuide === "function") resetAlbumGuide(false);
  if (typeof resetCleanup === "function") resetCleanup();
  if (typeof resetArtistCleanup === "function") resetArtistCleanup(true);
  if (typeof resetDuplicateCleanup === "function") resetDuplicateCleanup(true);
  if (typeof resetSelectedAlbumTrash === "function") resetSelectedAlbumTrash();
  if (typeof resetEmptyTrashReview === "function") resetEmptyTrashReview();
  resetAlbumOrder();
  if (typeof resetArtistBrowse === "function") resetArtistBrowse();
  if (typeof resetAlbumInformation === "function") resetAlbumInformation();
  if (typeof resetTrackLyrics === "function") resetTrackLyrics();
  if (typeof resetBrowse === "function") resetBrowse();
  if (typeof resetFavourites === "function") resetFavourites();
  if (typeof resetPlaylistImport === "function") resetPlaylistImport();
  installWorklist(null);
  if (typeof resetRecentlyPlayed === "function") resetRecentlyPlayed();
  if (typeof resetAlbumView === "function") resetAlbumView();
  state.mode = "live"; state.playlistsCount = null; state.albums = []; state.details = new Map(); state.selected.clear(); state.editorNames = {genres: [], composers: []};
  state.albumFavourites = new Set(); state.albumFavouriteError = "";
  state.artistFavourites = new Set(); state.artistFavouriteError = "";
}

function installLibraryData(data, albums) {
  state.albums = albums; state.artistNames = data.artists || [];
  combinedNoticeProfile = typeof data.playback_profile === "string" ? data.playback_profile : "";
  if (typeof bindQueueMemory === "function") bindQueueMemory(data.playback_profile);
  applyEditorNames(data.editor_names);
  updatePlaylistCount(data.playlists_count);
  state.albumFavourites = new Set(data.album_favourites?.albums || []);
  state.albumFavouriteError = data.album_favourites?.error || "";
  state.artistFavourites = new Set(data.artist_favourites?.artists || []);
  state.artistFavouriteError = data.artist_favourites?.error || "";
  installWorklist(data.worklist);
  state.connection.combine_sets = Boolean(data.combine_sets);
  state.connection.combined_view = Boolean(data.combined_view);
  if (Object.hasOwn(data, "premium")) state.connection.premium = data.premium;
  if (typeof favourites !== "undefined") favourites.count = data.favourites_count ?? null;
  if (typeof data.account === "string") state.connection.account = data.account;
}

async function loadLive(refresh = false, tryStartup = false) {
  const usingSavedCopy = Boolean(startupSync);
  startupSync = ""; deferredStartupCheck = null;
  let startup = "";
  pendingAlbums = null;
  saveOrder += 1;
  const request = ++libraryLoadRequest, session = state.connection.playback_session;
  const current = () => request === libraryLoadRequest && session === state.connection.playback_session;
  const retained = loadedLibrarySession !== null && loadedLibrarySession === session;
  if (!retained) {
    preparingAlbumOverview = false;
    if (loadedLibrarySession !== null) {
      if (typeof detachQueueMemory === "function") detachQueueMemory();
      if (typeof stopPlayer === "function") stopPlayer();
      loadedLibrarySession = null;
    }
    resetLiveLibraryViews();
  }
  state.loading = true;
  libraryLoadingRefresh = refresh;
  $("#library-loading-detail").textContent = libraryLoadingText(nextLibraryLoadingMessage(), refresh);
  updateChrome(); render();
  let replaced = false, switchedToDemo = false;
  try {
    const query = tryStartup ? `?startup=1&session=${encodeURIComponent(session)}` : refresh ? "?refresh=1" : "";
    let data = await api(`/api/library${query}${tryStartup ? "&playback=1" : ""}`);
    if (!current()) return;
    if (data.source === "playback") {
      loadedLibrarySession = session;
      preparingAlbumOverview = true;
      state.connection.combined_view = data.combined_view;
      $("#library-loading-detail").textContent = TagcastI18n.text("library.loading.overview");
      bindQueueMemory(data.playback_profile);
      restoreQueueMemory();
      data = await api(`/api/library${query}`);
    }
    if (!current()) return;
    const albums = colorize(data.albums);
    if (retained) resetLiveLibraryViews();
    replaced = true;
    loadedLibrarySession = session;
    installLibraryData(data, albums);
    preparingAlbumOverview = false;
    if (data.source === "startup") {
      startup = data.snapshot;
      startupSync = "checking";
    } else {
      toast(TagcastI18n.text(data.source === "download" ? "library.load.downloaded" : "library.load.unchanged", {count: albumShelf().length}));
    }
  } catch (error) {
    if (!current()) return;
    if (error.status === 401) {
      Object.assign(state.connection, {connected: false, account: "", playback_session: ""});
    }
    if (error.status === 401 || (!retained && !preparingAlbumOverview)) {
      useLocal(demoLibrary(), "demo");
      switchedToDemo = true;
    } else if (usingSavedCopy) {
      startupSync = "cached";
    }
    toast(TagcastI18n.text("library.load.failed", {error: TagcastI18n.errorText(error)}));
  } finally {
    if (!switchedToDemo && !current()) {
      if (request === libraryLoadRequest) { state.loading = false; updateChrome(); }
      return;
    }
    state.loading = false;
    if (state.artist && !state.albums.some(a => albumHasArtist(a, state.artist))) setAlbumArtistScope(null);
    if (replaced || switchedToDemo) state.page = 0;
    updateChrome(); render();
    if (!replaced && !switchedToDemo) return;
    if (typeof refreshPlayerRatings === "function") refreshPlayerRatings();
    if (typeof restorePendingRoute === "function") restorePendingRoute();
    if (typeof syncMusicUploadsPage === "function") syncMusicUploadsPage();
    if (typeof restoreQueueMemory === "function" && live()) restoreQueueMemory();
    if (startup && current()) checkStartupLibrary({request, session, snapshot: startup});
  }
}

function startupViewBusy() {
  return saving || checking || $("dialog[open]") || settingsView.editor;
}

function resumeStartupCheck() {
  if (!deferredStartupCheck || startupViewBusy()) return;
  const check = deferredStartupCheck;
  deferredStartupCheck = null;
  checkStartupLibrary(check);
}
document.addEventListener("close", () => Promise.resolve().then(resumeStartupCheck), true);

async function checkStartupLibrary(check) {
  const {request, session, snapshot} = check, order = saveOrder;
  const current = () => request === libraryLoadRequest && session === state.connection.playback_session;
  if (!current()) return;
  try {
    const data = await api(`/api/library?known=${encodeURIComponent(snapshot)}&session=${encodeURIComponent(session)}`);
    if (!current()) return;
    if (data.source === "current") {
      const premiumChanged = state.connection.premium !== data.premium;
      state.connection.premium = data.premium; state.connection.account = data.account;
      startupSync = ""; updateChrome();
      if (premiumChanged) render();
      return;
    }
    // Do not retire a review or publish a reply that preceded a more recent save.
    // Once the user finishes, read the current snapshot again without retaining the old payload.
    if (startupViewBusy() || order !== saveOrder) {
      deferredStartupCheck = check; resumeStartupCheck(); return;
    }
    const albums = colorize(data.albums);
    replaceStartupView(() => {
      resetLiveLibraryViews();
      installLibraryData(data, albums);
    });
    startupSync = ""; updateChrome(); render();
    refreshPlayerRatings();
    restoreQueueMemory();
  } catch (error) {
    if (!current()) return;
    if (error.status === 401) {
      Object.assign(state.connection, {connected: false, account: "", playback_session: ""});
      useLocal(demoLibrary(), "demo"); render();
    } else {
      startupSync = "cached";
    }
    updateChrome();
    toast(TagcastI18n.text("library.load.failed", {error: TagcastI18n.errorText(error)}));
  }
}

function connectView(view, extra = {}) {
  const c = state.connection, box = $("#connect-content");
  const error = extra.error ? `<div class="error-box">${escapeHtml(extra.error)}</div>` : "";
  if (view === "connected") {
    const connected = c.account ? TagcastI18n.html("connection.connected.as", {account: TagcastI18n.trusted(`<strong>${escapeHtml(c.account)}</strong>`)}) : TagcastI18n.html("connection.connected.plain");
    box.innerHTML = `<div class="connect-step"><p class="muted">${connected} ${TagcastI18n.html("connection.connected.note")}</p>${error}</div><div class="dialog-footer"><button class="button" id="connect-logout">${TagcastI18n.html("connection.disconnect")}</button><button class="button" id="connect-redownload" title="${TagcastI18n.html("connection.redownload.title")}">${TagcastI18n.html("connection.redownload.label")}</button><button class="button primary" id="connect-reload">${TagcastI18n.html("common.reloadLibrary")}</button></div>`;
  } else if (view === "ready") {
    const previous = c.using_default_client === false;
    const permission = TagcastI18n.html("connection.ready.permission", {permission: TagcastI18n.trusted(`<strong>${TagcastI18n.html("connection.ready.permissionScope")}</strong>`)});
    const intro = [TagcastI18n.html("connection.ready.intro"), permission, TagcastI18n.html("connection.ready.password"),
      typeof musicUploadsView !== "undefined" && musicUploadsView.enabled ? TagcastI18n.html("connection.ready.uploads") : ""].filter(Boolean).join(" ");
    const redirect = TagcastI18n.html("connection.ready.redirect", {url: TagcastI18n.trusted(`<code>http://127.0.0.1:${escapeHtml(location.port || 80)}/callback</code>`)});
    box.innerHTML = `<div class="connect-step"><p class="muted">${intro}</p><p class="muted">${TagcastI18n.html(previous ? "connection.ready.previous" : "connection.ready.registered")}</p>${error}</div><div class="dialog-footer">${previous && !c.client_id_from_env && !c.connected ? `<button class="text-button" id="client-default" style="color:var(--green);margin-right:auto">${TagcastI18n.html("connection.ready.useDefault")}</button>` : ""}${previous ? `<button class="button" id="browser-start">${TagcastI18n.html("connection.ready.useBrowser")}</button>` : ""}<button class="button primary" id="device-start">${TagcastI18n.html("connection.ready.signIn")}</button></div>${previous ? `<p class="muted">${redirect}</p>` : ""}`;
  } else if (view === "device") {
    box.innerHTML = signInDeviceMarkup(extra.device, {error, fallback: extra.fallback});
  }
}

function openConnect() {
  const c = state.connection;
  connectView(c.device?.state === "pending" ? "device" : c.connected ? "connected" : "ready", {device: c.device});
  if (c.device?.state === "pending") pollDevice();
  $("#connect").showModal();
}

function stopPoll() { clearTimeout(devicePoll); devicePoll = null; signInPollGeneration += 1; }

function pollDevice(delay = 2000) {
  stopPoll();
  const generation = signInPollGeneration;
  devicePoll = setTimeout(async () => {
    if (generation !== signInPollGeneration) return;
    if (!signInDesktop() && signInFlow.popup?.closed) { await cancelSignIn(); return; }
    try {
      const status = await api("/api/status");
      if (generation !== signInPollGeneration) return;
      state.connection = status;
      if (status.connected && !["pending", "error"].includes(status.device?.state)) { finishSignIn(status); return; }
      if (!status.device) {
        stopPoll(); closeSignInChild(); signInFlow.requestId = "";
        if ($("#connect").open) connectView("ready");
        return;
      }
      if (status.device.state === "error" || (status.device.expires_at && status.device.expires_at * 1000 < Date.now())) {
        stopPoll(); closeSignInChild(); signInFlow.requestId = "";
        connectView("ready", {error: status.device.error || TagcastI18n.text("connection.signIn.expired")}); return;
      }
    } catch { /* keep the existing single poller through brief hiccups */ }
    if (generation === signInPollGeneration) pollDevice();
  }, delay);
}

async function connectAction(target) {
  try {
    if (target.id === "client-default") {
      state.connection = await api("/api/config/default", {});
      updateChrome(); connectView("ready");
    } else if (target.id === "device-start") {
      await beginSignIn(target);
    } else if (target.id === "device-open") {
      await reopenSignIn();
    } else if (target.id === "device-cancel") {
      await cancelSignIn();
    } else if (target.id === "browser-start") {
      const {url} = await api("/api/auth/browser", {});
      location.href = url;
    } else if (target.id === "connect-reload" || target.id === "reload-button") {
      if (!releaseHeldEditor()) return;
      $("#connect").close(); loadLive();
    } else if (target.id === "connect-redownload") {
      if (!releaseHeldEditor()) return;
      $("#connect").close(); loadLive(true);
    } else if (target.id === "connect-logout" || target.id === "logout-button") {
      if (!confirm(TagcastI18n.text("connection.disconnectConfirm"))) return;
      await api("/api/auth/logout", {});
      state.connection = {...state.connection, connected: false, account: "", device: null, playback_session: ""};
      if ($("#connect").open) $("#connect").close();
      useLocal(demoLibrary(), "demo"); setAlbumArtistScope(null); state.selected.clear();
      updateChrome(); render(); toast(TagcastI18n.text("connection.disconnected"));
    }
  } catch (error) {
    target.disabled = false;
    const view = ["device-start", "browser-start", "client-default"].includes(target.id) ? "ready" : state.connection.connected ? "connected" : "ready";
    if ($("#connect").open) connectView(view, {error: TagcastI18n.errorText(error)}); else toast(TagcastI18n.errorText(error));
  }
}
