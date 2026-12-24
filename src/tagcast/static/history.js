"use strict";

// Change history: entries of this browser, their details, undo and export.

// What Change history shows besides the entries: a cleared note and a status key.
const historyView = {cleared: false, status: ""};

function showHistory() {
  $("#history-status").textContent = "";
  historyView.cleared = false; historyView.status = "";
  $("#history-clear-review").hidden = true;
  updateHistoryControls();
  renderHistory();
  $("#history").showModal();
}

// Entries are stored English data; labels, status pills, dates and counts are rendered in
// the interface language. A language change repaints this while the dialog is open.
function historyDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : TagcastI18n.dateTime(date);
}

// Creation receipts never establish that an object is unused. Keep only fixed,
// bounded diagnostics in History, including when a write failed before a job.
function writeEffectsData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const effects = {};
  if (Number.isInteger(value.artists_created) && value.artists_created > 0 && value.artists_created <= 1000000) effects.artists_created = value.artists_created;
  for (const key of ["artist_uncertain", "artwork_uncertain", "album_uncertain"]) if (value[key] === true) effects[key] = true;
  for (const key of ["artwork_created", "album_created"]) if (typeof value[key] === "string" && /^[0-9]{1,32}$/.test(value[key]) && /[1-9]/.test(value[key])) effects[key] = value[key];
  return effects;
}

function writeEffectsMarkup(value, status = "unverified", error = "") {
  if (status === "saved" || status === "sent" && !error) return "";
  const effects = writeEffectsData(value), notes = [];
  if (effects.artists_created) notes.push(TagcastI18n.html("writeEffects.artists", {count: effects.artists_created}));
  if (effects.artist_uncertain) notes.push(TagcastI18n.html("writeEffects.artistUncertain"));
  if (effects.artwork_created) notes.push(TagcastI18n.html("writeEffects.artwork", {id: effects.artwork_created}));
  if (effects.artwork_uncertain) notes.push(TagcastI18n.html("writeEffects.artworkUncertain"));
  if (effects.album_created) notes.push(TagcastI18n.html("writeEffects.album", {id: effects.album_created}));
  if (effects.album_uncertain) notes.push(TagcastI18n.html("writeEffects.albumUncertain"));
  return notes.length ? `<div class="warn-box"><strong>${TagcastI18n.html("writeEffects.heading")}</strong>${notes.map(note => `<p>${note}</p>`).join("")}<p>${TagcastI18n.html("writeEffects.noCleanup")}</p></div>` : "";
}

function rememberWriteAttempt(draft, error) {
  const effects = writeEffectsData(error.data?.write_effects);
  if (!Object.keys(effects).length) return;
  const entry = {...structuredClone(draft), writeAttempt: true, write_effects: effects,
    source: "ibroadcast", created: new Date().toISOString(),
    status: effects.artist_uncertain || effects.artwork_uncertain ? "unverified" : "failed", error: error.message,
    changes: draft.changes.map(c => ({...structuredClone(c), status: effects.artwork_created ? "failed" : "not_sent"}))};
  state.history.unshift(entry); rememberHistory();
  return entry;
}

function renderHistory() {
  renderHistoryRecheck();
  $("#history-content").innerHTML = state.history.length ? state.history.map((entry, index) => entry.emptyTrash ? emptyTrashHistoryMarkup(entry) : `<section class="history-item">${statusPill(entry.status)}${entry.artwork && !entry.undone && ["saved", "sent", "unverified"].includes(entry.status) ? `<button class="button small history-undo" data-undo="${index}" ${artworkUndoNote(entry) ? `disabled title="${escapeHtml(artworkUndoNote(entry))}"` : ""}>${TagcastI18n.html("history.undo")}</button>` : ""}${entry.artwork ? `<div class="history-art">${entry.artwork.before ? `<img src="${escapeHtml(entry.artwork.before)}" alt="${TagcastI18n.html("history.art.before")}" referrerpolicy="no-referrer">` : ""}<span>→</span><img src="${escapeHtml(entry.artwork.after)}" alt="${TagcastI18n.html("history.art.after")}" referrerpolicy="no-referrer"></div>` : ""}${entry.artwork && !entry.undone && artworkUndoNote(entry) ? `<p class="muted">${escapeHtml(artworkUndoNote(entry))}</p>` : ""}<h3>${escapeHtml([...new Set(entry.selection.map(a => a.name))].join(", "))}</h3><p class="muted">${[escapeHtml(historyDate(entry.created)), TagcastI18n.html("history.records", {count: entry.changes.length})].filter(Boolean).join(" · ")}</p>${entry.error ? entry.checked && entry.status === "saved" ? `<p class="muted">${escapeHtml(entry.error)}</p>` : `<div class="error-box">${escapeHtml(entry.error)}</div>` : ""}${historyCheckNote(entry)}${writeEffectsMarkup(entry.write_effects, entry.status, entry.error)}${!entry.artwork && !entry.trash && !entry.albumMerge && !entry.albumSplit && !entry.writeAttempt && entry.source === "ibroadcast" && entry.changes.some(c => ["failed", "not_sent", "blocked"].includes(c.status)) ? `<p><button class="button small" data-review-rest="${index}">${TagcastI18n.html("history.reviewRest")}</button></p>` : ""}${entry.changes.map(c => `<p class="muted">${c.status ? statusPill(c.status) + " " : ""}${escapeHtml(c.label)}: ${Object.entries(c.fields).map(([key, v]) => `${escapeHtml(fieldLabel(key))}: ${escapeHtml(fieldShown(key, v, "before"))} → ${escapeHtml(fieldShown(key, v, "after"))}`).join(" · ")}${historyChangeNote(c)}</p>`).join("")}</section>`).join("")
    : `<p class="empty">${TagcastI18n.html(historyView.cleared ? "history.cleared" : "history.empty")}</p>`;
}

document.addEventListener("click", event => {
  const close = event.target.closest("[data-close]");
  if (close) {
    if (close.dataset.close === "lyrics-review" && trackLyrics.busy) return;
    if (close.dataset.close === "playlist-import") {
      if (typeof requestClosePlaylistImport === "function") requestClosePlaylistImport();
      else toast(TagcastI18n.text("app.update.reloadImport"));
    }
    else if (close.dataset.close === "track-comparison") requestCloseTrackComparison();
    else if (close.dataset.close === "editor") requestCloseEditor();
    else $(`#${close.dataset.close}`).close();
    return;
  }
  const editorTab = event.target.closest("[data-editor-tab]");
  if (editorTab) { setEditorTab(editorTab.dataset.editorTab); return; }
  const artist = event.target.closest("[data-artist]");
  if (artist) { setArtist(artist.dataset.artist); return; }
  const album = event.target.closest("[data-album]");
  if (album) {
    const discoveryArtist = event.target.closest("#artist-discover-cards") ? state.artist : null;
    coverClick(event, () => {
      if (discoveryArtist && (state.screen !== "albums" || state.artist !== discoveryArtist)) return;
      openAlbum(album.dataset.album, "", discoveryArtist);
    }, coverPreviewFor(event.target)); return;
  }
  const track = event.target.closest("button[data-track]");
  if (track) { editTrack(track.dataset.track, {focusTitle: event.detail === 0}); return; }
  const page = event.target.closest("[data-page]");
  if (page) { state.page += Number(page.dataset.page); render(); scrollListingStart("#albums-page"); return; }
  if (event.target.closest("#review-button")) buildReview();
});
document.addEventListener("keydown", event => {
  const tab = event.target.closest?.("#editor-tabs [data-editor-tab]");
  if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === "Home" ? "album" : event.key === "End" ? "tracks"
    : tab.dataset.editorTab === "album" ? "tracks" : "album";
  setEditorTab(next, true);
});
document.addEventListener("change", event => {
  if (event.target.id === "apply-track-year-default") setTrackYearDefault(event.target.checked);
  if (event.target.id === "select-page") {
    const items = filteredAlbums();
    const page = albumContinuous.enabled ? albumContinuous.selection(items) : items.slice(state.page * pageSize(), (state.page + 1) * pageSize());
    for (const album of page) for (const id of itemIds(album)) {
      if (event.target.checked) state.selected.add(id); else state.selected.delete(id);
    }
    render();
  }
  if (event.target.matches("[data-select]")) {
    if (typeof selectAlbumRange === "function" && selectAlbumRange(event.target.dataset.select, event.target.checked)) { keepFocusWhile($("#albums"), render); return; }
    for (const id of shelfIds(event.target.dataset.select)) {
      if (event.target.checked) state.selected.add(id); else state.selected.delete(id);
    }
    keepFocusWhile($("#albums"), render);
  }
  if (event.target.matches("[data-enable]")) {
    const name = event.target.dataset.enable, labels = document.querySelector(`#metadata-form [data-genres="${name}"]`);
    if (labels) { labels.classList.toggle("disabled", !event.target.checked); for (const control of labels.querySelectorAll("input, [data-artist-choices-toggle]")) control.disabled = !event.target.checked; }
    else $("#metadata-form").elements.namedItem(name).disabled = !event.target.checked;
    if (name === "year") {
      if (!event.target.checked) $("#track-years").checked = false;
      else if (metadataEditingDefaults.applyYearToTracks) $("#track-years").checked = true;
    }
    if (name === "artist") syncAlbumArtistControls();
  }
});
document.addEventListener("input", event => {
  if (event.target.name === "year" || event.target.dataset?.key === "year") validateYearInput(event.target);
  if (editing && event.target.id === "album-various-artists") {
    editing.dirty.add("artist");
    syncAlbumArtistControls();
    return;
  }
  if (editing && event.target.closest("#metadata-form") && event.target.name) editing.dirty.add(event.target.name);
});
$("#home").addEventListener("click", event => { event.preventDefault(); showArtistBrowse(); });
$("#all-albums").addEventListener("click", () => setArtist(null));
for (const id of ["#filter", "#sort"]) $(id).addEventListener("change", () => {
  if (id === "#sort") albumOrder.ids = [];
  state.page = 0; render();
  if (id === "#sort" && state.screen === "albums") scrollListingStart("#albums-page");
});
// A different page size keeps the first album you were looking at in view.
$("#per-page").addEventListener("change", event => {
  if (event.target.value === "continuous") { albumContinuous.setEnabled(true); state.page = 0; render(); scrollListingStart("#albums-page"); return; }
  const size = Number(event.target.value);
  if (![24, 50, 100, 200].includes(size)) return;
  const wasContinuous = albumContinuous.enabled;
  albumContinuous.setEnabled(false);
  state.page = Math.floor(state.page * pageSize() / size); state.perPage = size;
  rememberPageSize("tagcast-per-page", size); render();
  if (wasContinuous) scrollListingStart("#albums-page");
});
$("#search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.page = 0; render(); }, 150); });
$("#clear-selection").addEventListener("click", () => { state.selected.clear(); render(); });
$("#edit-selection").addEventListener("click", () => openEditor([...state.selected]));
$("#apply-draft").addEventListener("click", applyDraft);
$("#show-history").addEventListener("click", showHistory);
function exportHistory() {
  if (!state.history.length) { toast(TagcastI18n.text("history.export.empty")); return; }
  const blob = new Blob([JSON.stringify({format: "tagcast-history", version: 2, exported: new Date().toISOString(), entries: state.history}, null, 2)], {type: "application/json"});
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = `tagcast-history-${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("#history-export").addEventListener("click", exportHistory);
document.addEventListener("click", event => {
  if (event.target.closest("#export-button")) exportHistory();
});

function updateHistoryControls() {
  const busy = saving || checking > 0;
  $("#history-export").disabled = !state.history.length;
  const settingsExport = $("#export-button");
  if (settingsExport) settingsExport.disabled = !state.history.length;
  for (const id of ["#history-clear", "#history-clear-confirm"]) {
    $(id).disabled = !state.history.length || busy;
    $(id).title = busy ? TagcastI18n.text("history.clear.busy") : "";
  }
}

$("#history-clear").addEventListener("click", () => {
  if (!state.history.length || saving || checking) return;
  $("#history-status").textContent = ""; historyView.status = "";
  $("#history-clear-review").hidden = false;
  $("#history-clear-cancel").focus();
});
$("#history-clear-cancel").addEventListener("click", () => {
  $("#history-clear-review").hidden = true;
  $("#history-clear").focus();
});
$("#history-clear-confirm").addEventListener("click", () => {
  if ($("#history-clear-review").hidden || !state.history.length || saving || checking) return;
  try {
    // Keep an empty current key so the earlier library-studio history cannot return.
    localStorage.setItem("tagcast-history", "[]");
  } catch {
    historyView.status = "history.clear.storageFailed";
    $("#history-status").textContent = TagcastI18n.text("history.clear.storageFailed");
    return;
  }
  state.history = [];
  render(); showHistory();
  historyView.cleared = true; renderHistory();
  $("#history .close").focus();
});
window.addEventListener("beforeunload", event => { if (saving || state.history.some(h => h.status === "preview_only")) { event.preventDefault(); event.returnValue = ""; } });
