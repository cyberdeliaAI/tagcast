"use strict";

// One explicitly connected browser owns the bridge. Other tabs cannot play its queue.
// `error` is "" or a function that returns the message in the current interface language.
const queueSync = {enabled: false, active: false, browser: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`,
  view: null, timer: null, publishing: false, applying: false, allowed: false, choicePending: false, restoreIntent: null, sourceLoad: null, restored: null, request: 0, revision: -1, error: ""};
// Display keys for the bridge's status, role and repeat codes; unknown codes are shown as sent.
const QUEUE_SYNC_STATUS = {connected: "queueSync.status.connected", connecting: "queueSync.status.connecting", reconnecting: "queueSync.status.reconnecting", disconnected: "queueSync.status.disconnected"};
const QUEUE_SYNC_ROLES = {player: "queueSync.role.player", controller: "queueSync.role.controller"};
const QUEUE_SYNC_REPEAT = {none: "queueSync.repeat.none", queue: "queueSync.repeat.queue", track: "queueSync.repeat.track"};
const queueSyncCode = (keys, code) => Object.hasOwn(keys, code) ? TagcastI18n.html(keys[code]) : escapeHtml(code);
const queueSyncFailure = error => () => TagcastI18n.errorText(error);

function applyQueueSettings(data) {
  lookup.queueSync = data.queue_sync === true; queueSync.enabled = lookup.queueSync;
  $("#devices-button").hidden = !queueSync.enabled;
  if (!queueSync.enabled) {
    clearTimeout(queueSync.timer); clearQueueSyncSource(); queueSync.restoreIntent = null; queueSync.restored = null; queueSync.active = false; queueSync.view = null; queueSync.allowed = false; queueSync.choicePending = false;
    $("#player").hidden = !player.queue.length;
    document.body.classList.toggle("has-player", Boolean(player.queue.length));
  }
}

function localPlaybackAllowed() {
  if (!queueSync.active) return true;
  const v = queueSync.view;
  return v?.owner === queueSync.browser && v.own && v.state?.role === "player" && queueSync.allowed;
}

function bridgeBody(action) {
  return {action, browser: queueSync.browser, session: state.connection.playback_session};
}

function encodedLocalQueue() {
  const track = player.queue[player.index];
  if (queueSync.handover && queueSync.handover.entry !== track) queueSync.handover = null;
  const normal = player.queue.filter(t => !t.upNext), next = player.queue.slice(Math.max(0, player.index)).filter(t => t.upNext);
  return {tracks: normal.map(t => Number(t.id)), play_next: next.map(t => Number(t.id)),
    current_song: Number(track?.id) || 0, name: track?.title || "", pause: audioRecoveryPaused() || !track,
    shuffle: Boolean(player.shuffle), start_position: queueSync.handover?.position ?? playerTrackPosition(), start_time: Date.now() / 1000,
    volume: Number.isFinite(audio.volume) ? audio.volume : 1,
    data: {play_from: track?.upNext ? "play_next" : "tracks", repeat_mode: player.repeat, crossfade: false,
      play_index: player.index < 0 ? 0 : player.queue.slice(0, player.index).filter(t => !t.upNext).length}};
}

async function publishQueueState() {
  if (!queueSync.active || queueSync.applying || queueSync.sourceLoad || !localPlaybackAllowed() || queueSync.publishing || queueSync.view?.status !== "connected") return;
  queueSync.publishing = true;
  const session = state.connection.playback_session;
  try {
    const view = await api("/api/queue-sync", {...bridgeBody("state"), revision: queueSync.view.revision, state: encodedLocalQueue()});
    if (session !== state.connection.playback_session || !queueSync.active) return;
    queueSync.view = view; queueSync.revision = view.revision; queueSync.error = ""; return true;
  } catch (error) { queueSync.error = queueSyncFailure(error); }
  finally { queueSync.publishing = false; }
}

function scheduleQueuePublish() {
  clearTimeout(queueSync.publishTimer);
  if (queueSync.sourceLoad && queueSync.sourceLoad.source !== audio.getAttribute("src")) clearQueueSyncSource();
  if (queueSync.active && !queueSync.applying && !queueSync.sourceLoad) queueSync.publishTimer = setTimeout(publishQueueState, 250);
}

function clearQueueSyncSource() {
  const load = queueSync.sourceLoad;
  if (!load) return;
  queueSync.sourceLoad = null;
  if (load.preload == null) audio.removeAttribute("preload");
  else audio.setAttribute("preload", load.preload);
}

function rememberQueueSyncPlaybackIntent(playing) {
  const intent = queueSync.restoreIntent;
  if (intent?.current() && localPlaybackAllowed()) intent.playing = playing;
}

function setQueueSyncPlaybackIntent(playing) {
  // An in-flight row lookup still leaves the previous audio in the player's
  // hands. Record the user's choice and let the ordinary control act on it.
  rememberQueueSyncPlaybackIntent(playing);
  const load = queueSync.sourceLoad;
  if (!load || load.source !== audio.getAttribute("src") || !load.current() || !localPlaybackAllowed()) return false;
  load.wantsPlay = playing;
  load.localIntent = true;
  return true;
}

function playQueueSyncSource(explicit) {
  audio.play().catch(() => toast(TagcastI18n.text(explicit ? "queueSync.toast.pressPlay" : "queueSync.toast.allowAudio")));
}

function finishQueueSyncSource() {
  const load = queueSync.sourceLoad;
  if (!load || load.source !== audio.getAttribute("src")
      || (audio.currentSrc && audio.currentSrc !== audio.src)
      || !load.current() || player.queue[player.index] !== load.entry) return;
  clearQueueSyncSource();
  audio.currentTime = Math.min(load.position, Number.isFinite(audio.duration) ? audio.duration : load.position);
  if (load.wantsPlay && localPlaybackAllowed()) playQueueSyncSource(load.explicit);
  else if (load.localIntent) scheduleQueuePublish();
}
audio.addEventListener("play", () => rememberQueueSyncPlaybackIntent(true));
audio.addEventListener("pause", () => rememberQueueSyncPlaybackIntent(false));
audio.addEventListener("loadedmetadata", finishQueueSyncSource);
audio.addEventListener("error", clearQueueSyncSource);

function queueSyncRowsMatch(rows, ids, insert, nextCount) {
  return rows.length === ids.length && rows.every((row, i) =>
    row.id === String(ids[i]) && Boolean(row.upNext) === (i >= insert && i < insert + nextCount));
}

function queueSyncMetadataCurrent(view) {
  const restored = queueSync.restored;
  return restored?.details === state.details && restored.session === state.connection.playback_session
    && restored.snapshot === view.library_snapshot;
}

async function restoreQueue(view, resume = false, metadataOnly = false) {
  const q = view.state, data = q?.data;
  if (!data || !view.own || q.role !== "player" || view.owner !== queueSync.browser) return;
  // Finish seeking the selected audio before starting a metadata-only refresh.
  if (metadataOnly && (queueSync.sourceLoad || audioRecoveryCurrent())) return;
  const request = ++queueSync.request, details = state.details, session = state.connection.playback_session;
  const revision = view.revision, snapshot = view.library_snapshot;
  const ownsRevision = () => request === queueSync.request
    && session === state.connection.playback_session && queueSync.active
    && queueSync.view?.revision === revision && queueSync.view?.owner === queueSync.browser
    && queueSync.view?.own && queueSync.view.state?.role === "player";
  const current = () => ownsRevision() && details === state.details && queueSync.view?.library_snapshot === snapshot;
  let publishIntent = false;
  queueSync.applying = true;
  try {
    const index = Math.min(data.play_index, q.tracks.length), insert = data.play_from === "play_next" ? index : Math.min(index + 1, q.tracks.length), ids = [...q.tracks.slice(0, insert), ...q.play_next, ...q.tracks.slice(insert)];
    const nextCount = q.play_next.length;
    const restored = queueSync.restored, previous = player.queue;
    const reusableRows = restored?.rows === previous && queueSyncRowsMatch(previous, ids, insert, nextCount);
    if (metadataOnly && !reusableRows) return;

    // Carry a local choice across a read-only snapshot retry of this revision.
    const earlier = queueSync.restoreIntent;
    const intent = !metadataOnly ? {current: ownsRevision, session, revision,
      playing: earlier && earlier.session === session && earlier.revision === revision ? earlier.playing : null} : null;
    if (intent) queueSync.restoreIntent = intent;

    let rows = previous;
    if (!reusableRows || !queueSyncMetadataCurrent(view)) {
      const context = snapshot ? {session, library_snapshot: snapshot} : {};
      rows = await selectedQueueTracks(ids, current, context);
      for (let i = insert; i < insert + nextCount; i += 1) rows[i].upNext = true;
    }
    if (!current()) return;
    if (metadataOnly) {
      if (player.queue !== previous || queueSync.sourceLoad || audioRecoveryCurrent()
          || !queueSyncRowsMatch(previous, ids, insert, nextCount)) return;
      // Keep the currently playing occurrence and transport. Only labels and
      // artwork changed when the bridge's revision and layout stayed the same.
      previous.forEach((entry, i) => Object.assign(entry, rows[i]));
      nowPlayingRows.entries = [];
      queueSync.restored = {rows: previous, details, session, snapshot};
      if (previous[player.index]) renderCurrentPlayerTrack();
      return true;
    }
    queueSync.restored = {rows, details, session, snapshot};
    const currentIndex = data.play_from === "play_next" ? insert : index;
    const entry = rows[currentIndex];
    const newSource = entry && (player.queue[player.index]?.id !== entry.id || !audio.getAttribute("src"));
    const newPosition = player.index !== currentIndex;
    player.queue = rows; player.index = rows.length ? currentIndex : -1; player.repeat = data.repeat_mode; player.shuffle = q.shuffle;
    const desired = Number(q.start_position) + (q.pause ? 0 : Math.max(0, Date.now() / 1000 - Number(q.start_time)));
    if (resume) queueSync.allowed = true; // Explicit "Restore and play here".
    const localIntent = intent.playing !== null;
    const wantsPlay = (intent.playing ?? (resume || !q.pause)) && queueSync.allowed;
    queueSync.restoreIntent = null; // Later controls belong to the selected source.
    publishIntent = localIntent;
    audio.volume = q.volume;
    if (newSource) {
      clearQueueSyncSource();
      const wasAllowed = queueSync.allowed;
      queueSync.allowed = true;
      try { playCurrent(false); } finally { queueSync.allowed = wasAllowed; }
      audio.pause();
      queueSync.sourceLoad = {source: audio.getAttribute("src"), preload: audio.getAttribute("preload")};
      // The ordinary player uses preload=none. A remote seek needs metadata
      // before starting audio at the requested position.
      audio.setAttribute("preload", "metadata");
    }
    if (entry && queueSync.sourceLoad && queueSync.sourceLoad.source === audio.getAttribute("src")) {
      // Once selected, the audio belongs to the target occurrence/session.
      // A new library snapshot may refresh its labels without interrupting it.
      Object.assign(queueSync.sourceLoad, {entry, current: ownsRevision, position: desired,
        wantsPlay, explicit: resume, localIntent});
      if (newSource) audio.load();
      else if (audio.readyState >= 1) finishQueueSyncSource();
    } else if (entry) {
      if (audioRecoveryCurrent()) {
        if (newPosition || Math.abs(playerTrackPosition() - desired) > 3) audioRecoverySeek(desired);
        audioRecoveryIntent(wantsPlay);
        if (!wantsPlay) audio.pause();
      } else {
        if (newPosition || Math.abs((audio.currentTime || 0) - desired) > 3) audio.currentTime = desired;
        if (!wantsPlay) audio.pause(); else if (audio.paused) playQueueSyncSource(resume);
      }
    } else { clearQueueSyncSource(); audio.pause(); }
    markPlaying(); renderStreamQuality();
    return true;
  } catch (error) {
    if (current()) {
      queueSync.error = () => TagcastI18n.text("errors.queueSync.restoreFailed", {error: TagcastI18n.errorText(error)});
      // A snapshot conflict can be retried by the next read-only poll. Other
      // failures settle this revision until the remote queue changes again.
      if (error.status !== 409) {
        if (!metadataOnly) queueSync.restoreIntent = null;
        if (queueSync.sourceLoad && !queueSync.sourceLoad.current()) clearQueueSyncSource();
        return false;
      }
    }
  } finally {
    if (request === queueSync.request) {
      queueSync.applying = false;
      if (publishIntent && ownsRevision()) scheduleQueuePublish();
    }
  }
}

async function pollQueue() {
  clearTimeout(queueSync.timer);
  if (!queueSync.enabled || (!queueSync.active && !$("#devices-dialog").open) || !live()) return;
  const session = state.connection.playback_session;
  try {
    const view = await api("/api/queue-sync");
    if (session !== state.connection.playback_session || !queueSync.enabled) return;
    queueSync.view = view;
    if (view.authenticated === false) {
      queueSync.active = false; queueSync.allowed = false; clearQueueSyncSource(); queueSync.restoreIntent = null; queueSync.restored = null;
      state.connection.connected = false; state.connection.playback_session = "";
      queueSync.error = () => TagcastI18n.text("errors.queueSync.sessionEnded");
      useLocal(demoLibrary(), "demo"); updateChrome(); render(); renderDevices(); return;
    }
    if (queueSync.active && view.session !== session) { queueSync.active = false; queueSync.allowed = false; clearQueueSyncSource(); queueSync.restoreIntent = null; queueSync.restored = null; }
    if (queueSync.active && !localPlaybackAllowed()) { player.radio = null; audio.pause(); playReporting.watch = null; }
    if (queueSync.active && !queueSync.choicePending && !queueSync.publishing
        && view.own && view.state?.role === "player") {
      if (view.revision !== queueSync.revision) {
        const settled = await restoreQueue(view);
        if (session !== state.connection.playback_session || queueSync.view !== view) return;
        if (settled !== undefined) queueSync.revision = view.revision;
      } else if (queueSync.restored?.rows === player.queue && !queueSyncMetadataCurrent(view)) {
        await restoreQueue(view, false, true);
        if (session !== state.connection.playback_session || queueSync.view !== view) return;
      }
    }
    if (view.state?.role === "controller") { queueSync.allowed = false; clearQueueSyncSource(); queueSync.restoreIntent = null; queueSync.restored = null; audio.pause(); playReporting.watch = null; closeVisualPlayer(); }
    const controlling = queueSync.active && (!view.own || view.state?.role === "controller");
    $("#player").hidden = controlling || !player.queue.length;
    document.body.classList.toggle("has-player", !controlling && Boolean(player.queue.length));
    if (typeof syncSystemPlayback === "function") syncSystemPlayback();
    renderDevices(false);
  } catch (error) { queueSync.error = queueSyncFailure(error); renderDevices(false); }
  if (queueSync.active || $("#devices-dialog").open) queueSync.timer = setTimeout(pollQueue, 1000);
}

function renderDevices(force = true) {
  if (!$("#devices-dialog").open) return;
  const problem = queueSync.error ? queueSync.error() : "";
  const signature = JSON.stringify([queueSync.view, problem, TagcastI18n.language]);
  if (!force && (signature === queueSync.devicesSignature || document.activeElement?.closest?.("#remote-controls"))) return;
  queueSync.devicesSignature = signature;
  const v = queueSync.view, q = v?.state || {}, owner = !v?.owner || v.owner === queueSync.browser;
  const status = v?.status || "disconnected", connected = status === "connected";
  // Device names, the track name and server errors are shown as reported.
  const counts = [TagcastI18n.html("queueSync.devices.queued", {count: q.tracks?.length || 0}), TagcastI18n.html("queueSync.devices.upNext", {count: q.play_next?.length || 0}),
    ...q.shuffle ? [TagcastI18n.html("queueSync.devices.shuffle")] : []].join(" · ");
  $("#devices-content").innerHTML = `<p class="muted">${TagcastI18n.html("queueSync.devices.intro")}</p><p role="status">${queueSyncCode(QUEUE_SYNC_STATUS, status)}${q.role ? ` · ${queueSyncCode(QUEUE_SYNC_ROLES, q.role)} · ${TagcastI18n.html(v.own ? "queueSync.devices.ownQueue" : "queueSync.devices.remote")}` : ""}</p>${problem || v?.error ? `<p class="error-box">${escapeHtml(problem || TagcastI18n.errorText({message: v.error, code: v.error_code}))}</p>` : ""}${!owner ? `<p>${TagcastI18n.html("queueSync.devices.otherTab")}</p><button class="button small" data-device-force>${TagcastI18n.html("queueSync.devices.forceDisconnect")}</button>` : `<div class="device-list"><button class="button" data-device-connect="">${TagcastI18n.html("queueSync.devices.connectOwn")}</button>${(v?.devices || []).filter(d => d.joinable).map(d => `<button class="button" data-device-connect="${escapeHtml(d.id)}">${TagcastI18n.html("queueSync.devices.control", {device: d.name || d.id})}</button>`).join("")}</div>${connected ? `<h3>${q.name ? escapeHtml(q.name) : TagcastI18n.html("queueSync.devices.noTrack")}</h3><p>${counts}</p><div class="album-detail-actions">${v.own && q.role === "player" ? `<button class="button" data-device-local>${TagcastI18n.html("queueSync.devices.useLocal")}</button><button class="button" data-device-resume>${TagcastI18n.html("queueSync.devices.restore")}</button>` : `<button class="button" data-device-command="previous">${TagcastI18n.html("queueSync.devices.previous")}</button><button class="button primary" data-device-command="pause">${TagcastI18n.html("queueSync.devices.playPause")}</button><button class="button" data-device-command="next">${TagcastI18n.html("queueSync.devices.next")}</button>`}</div>${!v.own || q.role === "controller" ? `<form id="remote-controls"><label>${TagcastI18n.html("queueSync.controls.position")} <input name="position" type="number" min="0" max="86400" value="${Math.floor(q.start_position || 0)}"></label><label>${TagcastI18n.html("queueSync.controls.volume")} <input name="volume" type="range" min="0" max="1" step="0.05" value="${q.volume ?? 0.8}"></label><label>${TagcastI18n.html("queueSync.controls.repeat")} <select name="repeat">${["none", "queue", "track"].map(r => `<option value="${r}" ${q.data?.repeat_mode === r ? "selected" : ""}>${queueSyncCode(QUEUE_SYNC_REPEAT, r)}</option>`).join("")}</select></label><button class="button small">${TagcastI18n.html("queueSync.controls.apply")}</button></form>` : ""}` : ""}<button class="button small" data-device-disconnect ${status === "disconnected" ? "disabled" : ""}>${TagcastI18n.html("queueSync.devices.disconnect")}</button>`}${v?.library_changed ? `<p class="muted">${TagcastI18n.html("queueSync.devices.libraryChanged")}</p>` : ""}`;
}

async function connectQueue(target = "") {
  if (!queueSync.enabled || !live()) return;
  try {
    queueSync.view = await api("/api/queue-sync", {...bridgeBody("connect"), target});
    clearQueueSyncSource(); queueSync.restoreIntent = null; queueSync.active = true; queueSync.allowed = false; queueSync.choicePending = !target; queueSync.request += 1; queueSync.revision = -1; queueSync.restored = null;
    queueSync.error = ""; audio.pause(); playReporting.watch = null; pollQueue();
  } catch (error) { queueSync.error = queueSyncFailure(error); renderDevices(); }
}

async function remoteCommand(command, form = null) {
  const v = queueSync.view;
  if (!v?.state?.data || v.status !== "connected") return;
  const q = JSON.parse(JSON.stringify(v.state)), d = q.data;
  // Snapshot the remote playhead before pausing or moving to another track.
  q.start_position += q.pause ? 0 : Math.max(0, Date.now() / 1000 - q.start_time);
  q.start_time = Date.now() / 1000;
  if (command === "pause") q.pause = !q.pause;
  if (command === "next") {
    if (d.play_from === "play_next") { q.play_next.shift(); d.play_from = q.play_next.length ? "play_next" : "tracks"; }
    else { d.play_index += 1; if (q.play_next.length) d.play_from = "play_next"; }
    if (d.play_from === "tracks" && d.play_index >= q.tracks.length) {
      if (d.repeat_mode === "queue") d.play_index = 0; else { d.play_index = Math.max(0, q.tracks.length - 1); q.pause = true; }
    }
    q.current_song = d.play_from === "play_next" ? q.play_next[0] || 0 : q.tracks[d.play_index] || 0;
    q.start_position = 0;
  }
  if (command === "previous") { d.play_from = "tracks"; d.play_index = Math.max(0, d.play_index - 1); q.current_song = q.tracks[d.play_index] || 0; q.start_position = 0; }
  if (form) { q.start_position = Number(form.elements.position.value); q.volume = Number(form.elements.volume.value); d.repeat_mode = form.elements.repeat.value; }
  try { queueSync.view = await api("/api/queue-sync", {...bridgeBody("state"), revision: v.revision, state: q}); queueSync.revision = queueSync.view.revision; queueSync.error = ""; }
  catch (error) { queueSync.error = queueSyncFailure(error); }
  renderDevices();
}

$("#devices-button").addEventListener("click", () => { $("#devices-dialog").showModal(); renderDevices(); pollQueue(); });
// A language change redraws an open Devices dialog from the last view, without a request.
// Remote control values being edited stay; focus returns to the same button.
TagcastI18n.subscribe(() => {
  const content = $("#devices-content"), active = document.activeElement;
  if (!$("#devices-dialog").open || active?.closest?.("#remote-controls")) return;
  const inside = active && content.contains?.(active) && typeof active.getAttributeNames === "function";
  const data = inside ? active.getAttributeNames().filter(name => name.startsWith("data-device-")) : [];
  renderDevices(false);
  if (!data.length || (document.activeElement && document.activeElement !== document.body)) return;
  const match = [...content.querySelectorAll("button")].find(node => data.every(name => node.getAttribute(name) === active.getAttribute(name)));
  match?.focus({preventScroll: true});
});
for (const event of ["play", "pause", "seeked", "volumechange", "ended"]) audio.addEventListener(event, scheduleQueuePublish);
document.addEventListener("click", async event => {
  const target = event.target, device = target.closest("[data-device-connect]");
  if (device) return connectQueue(device.dataset.deviceConnect);
  if (target.closest("[data-queue-reconnect]")) {
    if (!lookup.queueSync) { toast(TagcastI18n.text("queueSync.toast.enableFirst")); return; }
    if (state.connection.using_default_client !== false) {
      connectView("ready"); $("#connect").showModal(); return;
    }
    try { const result = await api("/api/auth/browser", {}); window.open(result.url, "_blank", "noopener"); }
    catch (error) { toast(TagcastI18n.errorText(error)); }
  }
  if (target.closest("[data-device-disconnect], [data-device-force]")) {
    if (target.closest("[data-device-force]") && !confirm(TagcastI18n.text("queueSync.confirm.force"))) return;
    try { await api("/api/queue-sync", {...bridgeBody("disconnect"), force: Boolean(target.closest("[data-device-force]"))}); queueSync.active = false; queueSync.allowed = false; queueSync.choicePending = false; queueSync.request += 1; queueSync.view = null; clearQueueSyncSource(); queueSync.restoreIntent = null; queueSync.restored = null; clearTimeout(queueSync.timer); $("#player").hidden = !player.queue.length; document.body.classList.toggle("has-player", Boolean(player.queue.length)); renderDevices(); }
    catch (error) { toast(TagcastI18n.errorText(error)); }
  }
  if (target.closest("[data-device-local]")) { queueSync.allowed = true; if (await publishQueueState()) queueSync.choicePending = false; else queueSync.allowed = false; renderDevices(); }
  if (target.closest("[data-device-resume]")) {
    if (await restoreQueue(queueSync.view, true)) {
      queueSync.choicePending = false; $("#devices-dialog").close(); scheduleQueuePublish();
    }
  }
  const command = target.closest("[data-device-command]");
  if (command) remoteCommand(command.dataset.deviceCommand);
});
document.addEventListener("submit", event => {
  if (event.target.id === "remote-controls") { event.preventDefault(); remoteCommand("controls", event.target); }
});

window.addEventListener("pagehide", () => {
  if (!queueSync.active || queueSync.view?.owner !== queueSync.browser) return;
  fetch("/api/queue-sync", {method: "POST", headers: {"X-Tagcast": "1", "Content-Type": "application/json"}, body: JSON.stringify(bridgeBody("disconnect")), keepalive: true}).catch(() => {});
});
