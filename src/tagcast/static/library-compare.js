"use strict";

// Compare two metadata exports, or one export with the library that is loaded now. The files are
// read in this window by a worker; they are not uploaded, stored or used to change anything.
const compareView = {files: [null, null], current: true, state: "", error: null, result: null, open: new Set(), session: null, request: 0, worker: null};
const COMPARE_SECTIONS = ["albums", "tracks", "artists", "playlists", "folders", "tags", "favourites"];
const COMPARE_FIELDS = {name: "libraryCompare.field.name", title: "history.field.title", artist: "history.field.artist", credits: "history.field.credits",
  year: "history.field.year", disc: "history.field.disc", rating: "libraryCompare.field.rating", cover: "history.field.cover",
  image: "history.field.image", album: "history.field.album", track: "history.field.track", genres: "history.field.genres",
  description: "libraryCompare.field.description", archived: "libraryCompare.field.archived", members: "libraryCompare.field.members", order: "libraryCompare.field.order"};
const COMPARE_ERRORS = {unreadable: "libraryCompare.error.unreadable", format: "libraryCompare.error.format", schema: "libraryCompare.error.schema", failed: "libraryCompare.error.failed"};
const COMPARE_NOTES = {unrelated: "libraryCompare.note.unrelated", sets: "libraryCompare.note.sets"};

function resetLibraryCompare() {
  compareView.worker?.terminate();
  Object.assign(compareView, {worker: null, state: "", error: null, result: null, open: new Set(), session: null, request: compareView.request + 1});
}

function compareValue(field, value) {
  if (field === "archived") return TagcastI18n.text(value ? "libraryCompare.value.yes" : "libraryCompare.value.no");
  if (value === null || value === "") return TagcastI18n.text("libraryCompare.value.none");
  return field === "rating" ? `${value} ★` : String(value);
}

function compareField(change) {
  const label = TagcastI18n.html(COMPARE_FIELDS[change.field]);
  if (change.field === "order") return `<div class="diff-row"><span>${label}</span><span class="compare-wide">${TagcastI18n.html("libraryCompare.value.order")}</span></div>`;
  if (change.field === "members") return `<div class="diff-row"><span>${label}</span><span class="compare-wide">${TagcastI18n.html("libraryCompare.value.members", {added: change.added, removed: change.removed})}</span></div>`;
  if (change.change) return `<div class="diff-row"><span>${label}</span><span class="compare-wide">${TagcastI18n.html({added: "libraryCompare.value.pictureAdded", removed: "libraryCompare.value.pictureRemoved", replaced: "libraryCompare.value.pictureReplaced"}[change.change])}</span></div>`;
  return `<div class="diff-row"><span>${label}</span><del>${escapeHtml(compareValue(change.field, change.before))}</del><span aria-hidden="true">→</span><ins>${escapeHtml(compareValue(change.field, change.after))}</ins></div>`;
}

function compareList(section, kind, list) {
  if (!list.count) return "";
  const heading = {added: "libraryCompare.kind.added", removed: "libraryCompare.kind.removed", changed: "libraryCompare.kind.changed"}[kind];
  return `<h5>${TagcastI18n.html(heading, {count: list.count})}</h5><ul class="compare-list">${list.rows.map(row =>
    `<li><strong>${escapeHtml(row.title || "—")}</strong>${row.detail ? ` <span class="muted">${escapeHtml(row.detail)}</span>` : ""}${row.fields.map(compareField).join("")}</li>`).join("")}</ul>
    ${list.count > list.rows.length ? `<button type="button" class="button small" data-compare-more="${section}:${kind}">${TagcastI18n.html("fixLater.list.more")}</button>` : ""}`;
}

function compareSection(section) {
  const kinds = compareView.result.sections[section], title = TagcastI18n.html({albums: "libraryCompare.section.albums", tracks: "libraryCompare.section.tracks", artists: "libraryCompare.section.artists",
    playlists: "libraryCompare.section.playlists", folders: "libraryCompare.section.folders", tags: "libraryCompare.section.tags", favourites: "libraryCompare.section.favourites"}[section]);
  if (!kinds) return `<p class="compare-same"><strong>${title}</strong> <span class="muted">${TagcastI18n.html("libraryCompare.result.missing")}</span></p>`;
  const {added, removed, changed} = kinds;
  if (!added.count && !removed.count && !changed.count) return `<p class="compare-same"><strong>${title}</strong> <span class="muted">${TagcastI18n.html("libraryCompare.result.same")}</span></p>`;
  const counts = TagcastI18n.html("libraryCompare.result.counts", {added: TagcastI18n.number(added.count), removed: TagcastI18n.number(removed.count), changed: TagcastI18n.number(changed.count)});
  return `<details class="compare-section" data-compare-section="${section}" ${compareView.open.has(section) ? "open" : ""}><summary><strong>${title}</strong> <span class="muted">${counts}</span></summary>
    ${compareView.open.has(section) ? ["changed", "added", "removed"].map(kind => compareList(section, kind, kinds[kind])).join("") : ""}</details>`;
}

const compareDate = value => Number.isNaN(Date.parse(value)) ? "?" : TagcastI18n.dateTime(value, {dateStyle: "medium", timeStyle: "short"});

function compareResult() {
  const {state: phase, error, result} = compareView;
  if (phase) return `<p class="muted">${TagcastI18n.html(phase === "export" ? "libraryCompare.status.exporting" : "libraryCompare.status.comparing")}</p>`;
  if (error) return `<p class="error-text">${escapeHtml(typeof error === "string" ? TagcastI18n.text(COMPARE_ERRORS[error]) : error.file ? TagcastI18n.text("libraryCompare.error.inFile", {file: error.file, message: TagcastI18n.text(COMPARE_ERRORS[error.compare])}) : TagcastI18n.errorText(error))}</p>`;
  if (!result) return "";
  return `<h4 id="library-compare-heading" tabindex="-1">${TagcastI18n.html("libraryCompare.result.heading", {before: compareDate(result.before), after: compareDate(result.after)})}</h4>
    ${result.notes.map(note => `<p class="error-text">${TagcastI18n.html(COMPARE_NOTES[note])}</p>`).join("")}${COMPARE_SECTIONS.map(compareSection).join("")}`;
}

function compareReady() {
  return !compareView.state && Boolean(compareView.files[0]) && (compareView.current ? live() && !state.loading : Boolean(compareView.files[1]));
}

function compareForm() {
  const file = (index, label) => `<label class="field"><span>${TagcastI18n.html(label)}</span><input type="file" accept=".json,application/json" data-compare-file="${index}" ${compareView.state ? "disabled" : ""}>
    ${compareView.files[index] ? `<small>${escapeHtml(compareView.files[index].name)}</small>` : ""}</label>`;
  return `${file(0, "libraryCompare.form.first")}
    <label class="checkline"><input type="checkbox" data-compare-current ${compareView.current ? "checked" : ""} ${compareView.state ? "disabled" : ""}> ${TagcastI18n.html("libraryCompare.form.current")}</label>
    ${compareView.current ? (live() ? "" : `<p class="muted">${TagcastI18n.html("libraryCompare.form.connect")}</p>`) : file(1, "libraryCompare.form.second")}
    <p><button type="button" class="button small" data-compare-start ${compareReady() ? "" : "disabled"}>${TagcastI18n.html("libraryCompare.form.start")}</button>
    ${compareView.state ? `<button type="button" class="button small" data-compare-stop>${TagcastI18n.html("common.cancel")}</button>` : ""}</p>`;
}

// The Settings page redraws this panel as a whole, so everything it shows comes from compareView.
function libraryComparePanel() {
  if (compareView.session && compareView.session !== state.connection.playback_session) resetLibraryCompare();
  return `<section class="history-settings library-compare" data-settings-category="data"><h3>${TagcastI18n.html("libraryCompare.heading")}</h3>
    <p class="muted">${TagcastI18n.html("libraryCompare.intro")}</p>
    <div id="library-compare-form">${compareForm()}</div><div id="library-compare-result" role="status">${compareResult()}</div></section>`;
}

function renderLibraryCompare({form = true} = {}) {
  if (state.screen !== "settings" || !document.querySelector("#library-compare-result")) return;
  if (form) $("#library-compare-form").innerHTML = compareForm();
  $("#library-compare-result").innerHTML = compareResult();
}

// The loaded library as an export, through the normal export job. The temporary file is released at once.
async function currentLibraryExport(session, current) {
  const job = await api("/api/metadata-export", {format: "json", session, include_tags: true, include_playlists: true, include_favourites: true});
  const query = `id=${encodeURIComponent(job.id)}&session=${encodeURIComponent(session)}`;
  try {
    for (;;) {
      if (!current()) return null;
      const status = await api(`/api/metadata-export/status?${query}`);
      if (status.state === "error") throw Error(status.error);
      if (status.state === "ready") break;
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    const response = await fetch(`/api/metadata-export/download?${query}`);
    if (!response.ok) throw Object.assign(Error("failed"), {compare: "failed", file: null});
    return await response.blob();
  } finally { api("/api/metadata-export/cancel", {id: job.id, session}).catch(() => {}); }
}

async function startLibraryCompare() {
  if (!compareReady()) return;
  resetLibraryCompare();
  const request = compareView.request, session = compareView.current ? state.connection.playback_session : null;
  const current = () => request === compareView.request && (!session || session === state.connection.playback_session);
  Object.assign(compareView, {state: session ? "export" : "compare", session});
  renderLibraryCompare();
  try {
    const second = session ? await currentLibraryExport(session, current) : compareView.files[1];
    if (!current()) return;
    compareView.state = "compare"; renderLibraryCompare();
    const worker = compareView.worker = new Worker("worklets/library-compare.js");
    worker.onmessage = ({data}) => { if (current()) receiveCompare(data); };
    worker.onerror = () => { if (current()) finishCompare("failed"); };
    worker.postMessage({type: "compare", files: [compareView.files[0], second]});
  } catch (error) { if (current()) finishCompare(error.compare ? "failed" : error); }
}

function finishCompare(error, result = null) {
  if (error) { compareView.worker?.terminate(); compareView.worker = null; }
  Object.assign(compareView, {state: "", error, result});
  renderLibraryCompare();
  $("#library-compare-heading")?.focus({preventScroll: true});
}

function receiveCompare(data) {
  if (data.type === "result") finishCompare(null, data.result);
  else if (data.type === "error") {
    const file = compareView.files[data.file]?.name;
    finishCompare(file && COMPARE_ERRORS[data.code] ? {compare: data.code, file} : COMPARE_ERRORS[data.code] ? data.code : "failed");
  } else if (data.type === "rows") {
    const list = compareView.result?.sections[data.section]?.[data.kind];
    if (list && list.rows.length === data.offset) { list.rows.push(...data.rows); renderLibraryCompare({form: false}); }
  }
}

document.addEventListener("change", event => {
  const input = event.target, index = input.dataset?.compareFile;
  if (index !== undefined) compareView.files[Number(index)] = input.files?.[0] || null;
  else if (input.dataset?.compareCurrent !== undefined) compareView.current = input.checked;
  else return;
  // Keep the chosen file inputs in place; only what depends on them changes.
  if (index === undefined) { renderLibraryCompare(); document.querySelector("[data-compare-current]")?.focus(); }
  else { const start = document.querySelector("[data-compare-start]"); if (start) start.disabled = !compareReady(); }
});
document.addEventListener("click", event => {
  if (event.target.closest("[data-compare-start]")) { startLibraryCompare(); return; }
  if (event.target.closest("[data-compare-stop]")) { resetLibraryCompare(); renderLibraryCompare(); return; }
  const more = event.target.closest("[data-compare-more]");
  if (more) {
    const [section, kind] = more.dataset.compareMore.split(":");
    more.disabled = true;
    compareView.worker?.postMessage({type: "rows", section, kind, offset: compareView.result.sections[section][kind].rows.length});
  }
});
// Rows are drawn when a section opens; "toggle" does not bubble, so listen while it is captured.
document.addEventListener("toggle", event => {
  const section = event.target.dataset?.compareSection;
  if (!section || !compareView.result || event.target.open === compareView.open.has(section)) return;
  if (event.target.open) compareView.open.add(section); else compareView.open.delete(section);
  renderLibraryCompare({form: false});
  document.querySelector(`[data-compare-section="${section}"] summary`)?.focus({preventScroll: true});
}, true);

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {libraryComparePanel, renderLibraryCompare});
