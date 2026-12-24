"use strict";

// Saving a reviewed draft, following its read-back and showing the results.

function knownArtists() {
  const names = new Set(state.artistNames.map(n => n.toLocaleLowerCase()));
  for (const a of state.details.values()) { names.add(a.artist.toLocaleLowerCase()); for (const t of a.tracks) { names.add(t.artist.toLocaleLowerCase()); for (const c of t.composers || []) names.add(c.toLocaleLowerCase()); } }
  return names;
}

function renderReviewChrome(changes) {
  const apply = $("#apply-draft"), count = changes.length;
  $("#then-next-label").hidden = pending?.scope !== "album" || !$("#editor-worklist").hidden;
  apply.disabled = false; reloadOnApply = false;
  apply.textContent = live() ? TagcastI18n.text("review.apply.save", {count}) : TagcastI18n.text("review.apply.preview");
  $("#review-cancel").disabled = false;
  $("#review-status").innerHTML = "";
  $("#review-intro").textContent = TagcastI18n.text(live() ? "review.intro.live" : "review.intro.demo");
  const warnings = [];  // markup
  if (live()) {
    const known = knownArtists();
    const fresh = [...new Set(changes.flatMap(c => [...(c.fields.artist ? [c.fields.artist.after] : []), ...(c.fields.composers?.after || []),
      ...(c.fields.credits?.after || []).filter(e => !e.artist_id).map(e => e.name)]))].filter(n => !known.has(n.toLocaleLowerCase()));
    if (fresh.length) warnings.push(TagcastI18n.html("review.warning.newArtists", {count: fresh.length, names: TagcastI18n.trusted(fresh.map(n => `“${escapeHtml(n)}”`).join(", "))}));
    const albumChanges = changes.filter(c => c.kind === "album");
    if (albumChanges.length && state.connection.combine_sets) {
      warnings.push(TagcastI18n.html("review.warning.combineSets"));
    } else if (albumChanges.length && state.connection.combined_view) {
      const combinedIds = new Set(state.albums.filter(a => a.combined_view).map(a => String(a.id)));
      if (albumChanges.some(c => combinedIds.has(String(c.id)))) warnings.push(TagcastI18n.html("combined.noticeOff"));
    }
    if (changes.some(c => c.kind === "album" && c.fields.artist)) warnings.push(TagcastI18n.html("review.warning.albumArtist"));
  }
  $("#review-warnings").innerHTML = warnings.map(w => `<div class="warn-box">${w}</div>`).join("");
}

function thenNext() {
  const working = typeof nextHealthAlbum === "function" ? nextHealthAlbum() : undefined;
  if (working !== undefined) return working;
  return pending?.scope === "album" && $("#then-next").checked ? nextAlbumId(pending.selection[0].id) : null;
}

function overallStatus(statuses) {
  return statuses.some(s => s === "failed" || s === "not_sent" || s === "blocked") ? "failed" : statuses.some(s => s === "sent") ? "sent" : statuses.some(s => s === "unverified") ? "unverified" : "saved";
}

async function saveDraft() {
  if (saving || !pending) return;
  const draft = pending, owner = readBackOwner();
  saving = true;
  const yearReviewContext = typeof beginYearReviewSave === "function" ? beginYearReviewSave(editing) : null;
  const apply = $("#apply-draft");
  apply.disabled = true; $("#review-cancel").disabled = true; apply.textContent = TagcastI18n.text("review.saving");
  setActionStatus("#review-status", TagcastI18n.text("review.status.checkingAndSaving"), true);
  try {
    const result = await api("/api/save", {changes: draft.changes});
    const byId = new Map((result.results || []).map(r => [`${r.kind}:${r.id}`, r.status]));
    const statuses = [...byId.values()];
    const overall = statuses.length ? overallStatus(statuses) : "saved";
    const entry = {...structuredClone(draft), created: new Date().toISOString(), status: overall, source: "ibroadcast", error: result.error || "",
      write_effects: writeEffectsData(result.write_effects),
      created_artists: result.created_artists || [], changes: draft.changes.map(c => ({...c, status: byId.get(`${c.kind}:${c.id}`) || "saved"}))};
    state.history.unshift(entry);
    if (!readBackLibraryCurrent(owner) || pending !== draft) {
      if (!readBackSessionCurrent(owner)) {
        for (const change of entry.changes) if (change.status === "sent") change.status = "unverified";
        if (entry.status === "sent") entry.status = "unverified";
      }
      rememberHistory();
      if (result.job && readBackSessionCurrent(owner)) followJob(result.job, entry, null, undefined, owner);
      return;
    }
    const next = thenNext();
    const newArtist = draft.scope === "artist" ? draft.changes.find(c => c.kind === "album" && c.fields.artist)?.fields.artist.after : null;
    pendingAlbums = null; // an older read-back; this save's own read-back follows
    if (result.albums) { state.albums = colorize(result.albums); state.details = new Map(); applyEditorNames(result.editor_names); }
    else applyLocally(pending.changes.filter(c => byId.get(`${c.kind}:${c.id}`) === "sent"));
    pending = null; editing = null; state.selected.clear();
    if (newArtist) state.artist = newArtist;
    if (state.artist && !state.albums.some(a => albumHasArtist(a, state.artist))) setAlbumArtistScope(null);
    $("#review").close(); $("#editor").close(); render();
    if (overall === "failed" || !statuses.length || result.error) showResults(result, overall, entry);
    else toast(TagcastI18n.text("review.saved", {count: statuses.length}));
    if (yearReviewContext) acceptedYearReviewSave(yearReviewContext);
    if (result.job) {
      const verification = followJob(result.job, entry);
      if (yearReviewContext) verification.then(job => finishedYearReviewSave(yearReviewContext, job, entry));
    } else if (yearReviewContext) finishedYearReviewSave(yearReviewContext, null, entry);
    if (next && overall !== "failed") openEditor(shelfIds(next));
  } catch (error) {
    const attempt = rememberWriteAttempt(draft, error);
    if (yearReviewContext) yearReviewContext.saving = false;
    if (!readBackLibraryCurrent(owner) || pending !== draft) return;
    apply.disabled = false; $("#review-cancel").disabled = false;
    apply.textContent = TagcastI18n.text("common.tryAgain");
    if (error.status === 401) {
      state.connection.connected = false; updateChrome();
      $("#review-status").innerHTML = `<span class="error-text">${escapeHtml(TagcastI18n.errorText(error))}</span>`;
      apply.disabled = true;
    } else if (error.status === 409) {
      $("#review-status").innerHTML = `<span class="error-text">${escapeHtml(TagcastI18n.errorText(error))}</span>`;
      apply.textContent = TagcastI18n.text("common.reloadLibrary"); reloadOnApply = true;
      apply.disabled = false;
      return;
    } else {
      $("#review-status").innerHTML = `<span class="error-text">${TagcastI18n.html("review.error.notConfirmed", {error: TagcastI18n.errorText(error)})}</span>`;
    }
    if (attempt) $("#review-status").innerHTML += writeEffectsMarkup(attempt.write_effects);
  } finally {
    saving = false;
    if (pending === draft) {
      setActionStatus("#review-status", undefined);
      if (!readBackLibraryCurrent(owner)) {
        if (yearReviewContext) yearReviewContext.saving = false;
        pending = null; editing = null;
        $("#review").close(); $("#editor").close();
      }
    } else if (!$("#review").open) setActionStatus("#review-status", "");
  }
}

// Poll the background read-back of a save and update its history entry.
function readbackDelay() {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); window.removeEventListener("tagcast-shutdown-ready", done); resolve(); };
    const timer = setTimeout(done, 2000);
    // A desktop close may flush already-completed jobs without waiting for the
    // normal polling interval. This event never sends or retries a mutation.
    window.addEventListener("tagcast-shutdown-ready", done, {once: true});
  });
}

// A replaced library or session can hide the view of an accepted write before its check ends.
function settleUnfollowedEntry(entry) {
  if (entry.status !== "sent" || !state.history.includes(entry)) return;
  entry.status = "unverified";
  for (const change of entry.changes) if (change.status === "sent") change.status = "unverified";
  rememberHistory();
}

function readBackOwner() {
  return {...libraryOwner(), request: libraryLoadRequest};
}

function readBackSessionCurrent(owner) {
  return owner.session === state.connection.playback_session && owner.mode === state.mode;
}

function readBackLibraryCurrent(owner) {
  return ownerCurrent(owner) && owner.request === libraryLoadRequest;
}

async function followJob(jobId, entry, onDone, wanted = () => true, owner = readBackOwner()) {
  const order = ++saveOrder;
  pendingAlbums = null;
  rememberHistory();
  checking += 1; updateChrome();
  let job, shownError = "";
  try {
    while (readBackSessionCurrent(owner)) {
      await readbackDelay();
      if (!readBackSessionCurrent(owner)) break;
      job = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
      if (job.state !== "checking") break;
    }
  } catch (error) {
    // The history entry keeps the English message; the toast shows a known code translated.
    job = {state: "error", error: error.message}; shownError = TagcastI18n.errorText(error);
  } finally { checking -= 1; updateChrome(); }
  if (!readBackSessionCurrent(owner)) {
    for (const change of entry.changes) if (change.status === "sent") change.status = "unverified";
    if (entry.status === "sent") entry.status = "unverified";
    rememberHistory();
    return null;
  }
  if (!wanted()) return null;
  if (job.state === "error") {
    entry.status = "unverified"; entry.error = [entry.error, job.error].filter(Boolean).join(" ");
    for (const c of entry.changes) if (c.status === "sent") c.status = "unverified";
    rememberHistory();
    if (!entry.albumSplit && Object.keys(writeEffectsData(entry.write_effects)).length) showResults({error: entry.error}, entry.status, entry);
    toast(shownError || job.error); return job;
  }
  const byId = new Map(job.results.map(r => [`${r.kind}:${r.id}`, r.status]));
  for (const c of entry.changes) {
    c.status = byId.get(`${c.kind}:${c.id}`) || c.status;
    const result = job.results.find(r => r.kind === c.kind && String(r.id) === String(c.id));
    if (c.status === "saved" && c.fields?.credits && result?.credits) c.fields.credits.after = structuredClone(result.credits);
  }
  entry.status = overallStatus(entry.changes.map(c => c.status));
  rememberHistory();
  if (order === saveOrder && readBackLibraryCurrent(owner) && Array.isArray(job.albums)) {
    pendingAlbums = {owner, order, albums: job.albums, editorNames: job.editor_names};
    flushPendingAlbums();
  }
  onDone?.(job);
  const done = job.results.filter(r => r.status === "saved").length;
  if (entry.status === "saved") toast(TagcastI18n.text("review.confirmed", {count: done}));
  else if (!entry.albumSplit && !entry.emptyTrash) showResults({results: job.results, error: entry.error}, entry.status, entry);
  return job;
}

// Field codes in save results, as short lowercase names; unknown codes stay as they are.
const RESULT_FIELDS = {name: "review.resultField.title", title: "review.resultField.title", track: "review.resultField.trackNumber",
  artist: "review.resultField.artist", year: "review.resultField.year", disc: "review.resultField.disc",
  genres: "review.resultField.genres", composers: "review.resultField.composers", credits: "review.resultField.credits"};
const resultFieldName = field => Object.hasOwn(RESULT_FIELDS, field) ? TagcastI18n.text(RESULT_FIELDS[field]) : field;

function showResults(result, overall, entry) {
  const rows = result.results || [];
  const saved = rows.filter(r => r.status === "saved").length;
  $("#results-title").textContent = !rows.length ? TagcastI18n.text("review.results.upToDate") : overall === "saved" ? TagcastI18n.text("review.results.saved", {count: saved})
    : TagcastI18n.text(overall === "unverified" ? "review.results.partlyUnconfirmed" : "review.results.incomplete");
  const notes = [];
  if (result.message) notes.push(`<p class="muted">${escapeHtml(result.message)}</p>`);
  if (result.error) notes.push(`<div class="error-box">${escapeHtml(result.error)}</div>`);
  notes.push(writeEffectsMarkup(result.write_effects || entry?.write_effects, overall, result.error));
  if (result.created_artists?.length) notes.push(`<p class="muted">${TagcastI18n.html("review.results.createdArtists", {count: result.created_artists.length, names: TagcastI18n.trusted(result.created_artists.map(n => `“${escapeHtml(n)}”`).join(", "))})}</p>`);
  if (overall === "unverified") notes.push(`<div class="warn-box">${TagcastI18n.html("review.results.unverified")}</div>`);
  if (result.readBackFailed) notes.push(`<div class="warn-box">${TagcastI18n.html("review.results.readBackFailed")}</div>`);
  const index = entry ? state.history.indexOf(entry) : -1;
  if (index >= 0 && !entry.artwork && !entry.trash && !entry.albumMerge && !entry.albumSplit && !entry.writeAttempt && entry.changes.some(c => ["failed", "not_sent", "blocked"].includes(c.status))) {
    notes.push(`<p><button class="button small" data-review-rest="${index}">${TagcastI18n.html("history.reviewRest")}</button> <span class="muted">${TagcastI18n.html("review.results.restNote")}</span></p>`);
  }
  $("#results-content").innerHTML = notes.join("") + rows.map(r => `<div class="result-row"><div>${TagcastI18n.html(r.kind === "album" ? "review.results.album" : "review.results.track")} · ${escapeHtml(r.label)}<small>${escapeHtml(r.fields.map(resultFieldName).join(", "))}</small></div>${statusPill(r.status)}</div>`).join("");
  if (!$("#results").open) $("#results").showModal();
}

document.addEventListener("click", event => {
  const target = event.target.closest("#client-default, #device-start, #device-open, #device-cancel, #browser-start, #connect-reload, #connect-redownload, #connect-logout, #reload-button, #logout-button");
  if (target) connectAction(target);
});
$("#connect-button").addEventListener("click", openConnect);
$("#mode-badge").addEventListener("click", openConnect);

function flushPendingAlbums() {
  if (!pendingAlbums || $("#editor").open || $("#review").open || (typeof settingsView !== "undefined" && settingsView.editor)) return;
  const {owner, order, albums, editorNames} = pendingAlbums;
  pendingAlbums = null;
  if (order !== saveOrder || !readBackLibraryCurrent(owner)) return;
  applyEditorNames(editorNames);
  state.albums = colorize(albums); state.details = new Map();
  if (state.artist && !state.albums.some(a => albumHasArtist(a, state.artist))) setAlbumArtistScope(null);
  render();
}
$("#editor").addEventListener("close", flushPendingAlbums);
$("#editor").addEventListener("close", resetEditorArtistChoices);
$("#review").addEventListener("close", flushPendingAlbums);

document.addEventListener("click", event => {
  const view = event.target.closest("[data-view]");
  if (view) {
    state.view = view.dataset.view; state.page = 0;
    try { localStorage.setItem("tagcast-view", state.view); } catch { /* private window */ }
    render(); return;
  }
  if (event.target.closest("#next-album")) {
    const next = editing && nextAlbumId(editing.ids[0]);
    if (!next || !confirmEditorLeave()) return;
    $("#editor").close(); openEditor(shelfIds(next));
  }
});
try { $("#then-next").checked = localStorage.getItem("tagcast-then-next") === "1"; } catch { /* private window */ }
$("#then-next").addEventListener("change", event => {
  try { localStorage.setItem("tagcast-then-next", event.target.checked ? "1" : "0"); } catch { /* private window */ }
});

document.addEventListener("click", event => {
  const rest = event.target.closest("[data-review-rest]");
  if (rest && live()) reviewRest(state.history[Number(rest.dataset.reviewRest)]);
  else if (rest) toast(TagcastI18n.text("history.reviewRestConnect"));
});

document.addEventListener("click", event => {
  const button = event.target.closest("[data-edit-set]");
  if (!button) return;
  const album = state.albums.find(a => String(a.id) === button.dataset.editSet), set = album && discSet(album);
  if (!set) return;
  if (!confirmEditorLeave()) return;
  $("#editor").close();
  openEditor(set.map(a => String(a.id)));
});
