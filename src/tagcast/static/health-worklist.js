"use strict";

// Work through one Health check: its albums open one by one in the normal editor. Every change
// still goes through review. Albums to leave as they are are remembered; closing the editor
// pauses the run, and Health offers to continue it.
const healthRun = {key: "", ids: [], position: 0, session: null, mode: "", open: false, opening: "", busy: false};

const healthRunCurrent = () => Boolean(healthRun.key) && healthRun.session === state.connection.playback_session && healthRun.mode === state.mode;
const healthRunPaused = key => healthRunCurrent() && healthRun.key === key && healthRun.position < healthRun.ids.length;
const failsCheck = (key, id) => albumShelf().some(album => itemIds(album).includes(id) && FILTERS[key][1](album));

function skippedAlbums(key) {
  const skipped = new Set(localLists.skipped[key] || []);
  return skipped.size ? albumShelf().filter(album => FILTERS[key][1](album) && itemIds(album).every(id => skipped.has(id))) : [];
}

// The controls of one check on the Health page.
function healthWorkControls(check) {
  if (!check.count) return "";
  const skipped = skippedAlbums(check.key).length, left = check.count - skipped, label = {label: check.label};
  const work = healthRunPaused(check.key)
    ? `<button type="button" class="text-action" data-health-work="${check.key}">${TagcastI18n.html("healthWork.continue", {position: healthRun.position + 1, total: healthRun.ids.length})}</button>`
    : left ? `<button type="button" class="text-action" data-health-work="${check.key}" aria-label="${TagcastI18n.html("healthWork.startLabel", label)}">${TagcastI18n.html("healthWork.start")}</button>` : "";
  return `<span class="health-check-work">${work}${skipped ? `<button type="button" class="text-action" data-health-restore="${check.key}" title="${TagcastI18n.html("healthWork.restoreTitle")}">${TagcastI18n.html("healthWork.skipped", {count: skipped})}</button>` : ""}</span>`;
}

function startHealthRun(key) {
  if (!HEALTH_CHECKS.includes(key) || state.loading || libraryCountsPending()) return;
  if (!healthRunPaused(key)) {
    const skipped = new Set(skippedAlbums(key).map(album => String(album.id)));
    const ids = albumShelf().filter(album => FILTERS[key][1](album) && !skipped.has(String(album.id)))
      .sort(SORTS.artist).map(album => String(album.id));
    Object.assign(healthRun, {key, ids, position: 0, session: state.connection.playback_session, mode: state.mode, open: false, opening: "", busy: false});
  }
  openHealthAlbum();
}

// The next album that still needs work; albums solved or removed meanwhile are passed over.
function healthAlbumAt() {
  while (healthRun.position < healthRun.ids.length && !failsCheck(healthRun.key, healthRun.ids[healthRun.position])) healthRun.position += 1;
  return healthRun.ids[healthRun.position] ?? null;
}

const solvedCount = () => healthRun.ids.slice(0, healthRun.position).filter(id => !failsCheck(healthRun.key, id)).length;

function finishHealthRun() {
  const solved = solvedCount(), left = healthRun.ids.length - solved;
  healthRun.key = ""; healthRun.open = false; healthRun.opening = "";
  toast(TagcastI18n.text("healthWork.finished", {solved: TagcastI18n.number(solved), left: TagcastI18n.number(left)}));
  renderHealth();
}

async function openHealthAlbum() {
  const id = healthAlbumAt();
  if (id === null) { finishHealthRun(); return; }
  healthRun.opening = id;
  await openEditor(shelfIds(id));
}

// Saving asks which album follows. undefined leaves the normal choice alone.
function nextHealthAlbum() {
  if (!healthRunCurrent() || !healthRun.open) return undefined;
  healthRun.position += 1;
  healthRun.open = false;
  const id = healthAlbumAt();
  healthRun.opening = id || "";
  if (id === null) Promise.resolve().then(finishHealthRun);
  return id;
}

// Runs at the end of every openEditor(): only the album this run asked for shows the bar.
function renderHealthRun() {
  const bar = $("#editor-worklist");
  if (healthRunCurrent() && healthRun.opening && editing?.ids.includes(healthRun.opening)) { healthRun.open = true; healthRun.opening = ""; }
  const active = healthRunCurrent() && healthRun.open;
  bar.hidden = !active;
  const next = $("#next-album");
  if (next) next.hidden = active;
  bar.innerHTML = active ? `<p role="status"><strong>${TagcastI18n.html(FILTERS[healthRun.key][0])}</strong> <span>${TagcastI18n.html("healthWork.progress", {position: healthRun.position + 1, total: healthRun.ids.length, solved: solvedCount()})}</span></p>
    <button type="button" class="button small" data-health-run="skip" title="${TagcastI18n.html("healthWork.skipTitle")}">${TagcastI18n.html("healthWork.skip")}</button>
    <button type="button" class="button small" data-health-run="next">${TagcastI18n.html("healthWork.next")}</button>
    <button type="button" class="text-action" data-health-run="stop">${TagcastI18n.html("healthWork.stop")}</button>` : "";
}

async function changeSkipped(body) {
  if (!live()) { installWorklist({...localLists, skipped: {...localLists.skipped, [body.check]: body.skipped ? [...localLists.skipped[body.check] || [], ...body.albums] : []}}); return true; }
  const session = state.connection.playback_session;
  try {
    const data = await api("/api/worklist/skip", {session, ...body});
    if (session !== state.connection.playback_session || !live()) return false;
    installWorklist(data); return true;
  } catch (error) { toast(TagcastI18n.errorText(error)); return false; }
}

$("#editor-worklist").addEventListener("click", async event => {
  const action = event.target.closest("[data-health-run]")?.dataset.healthRun;
  if (!action || !healthRunCurrent() || !healthRun.open || healthRun.busy) return;
  if (action === "stop") { healthRun.key = ""; healthRun.open = false; renderHealthRun(); renderHealth(); $("#editor .close")?.focus(); return; }
  if (!confirmEditorLeave()) return;
  const id = healthRun.ids[healthRun.position];
  if (action === "skip") {
    healthRun.busy = true;
    const saved = await changeSkipped({check: healthRun.key, albums: shelfIds(id), skipped: true});
    healthRun.busy = false;
    if (!saved || !healthRunCurrent() || !healthRun.open || healthRun.ids[healthRun.position] !== id) return;
  }
  healthRun.position += 1; healthRun.open = false;
  $("#editor").close();
  openHealthAlbum();
});
$("#editor").addEventListener("close", () => {
  if ($("#editor").open || !healthRun.open) return;
  healthRun.open = false; renderHealth();
});
$("#health-library").addEventListener("click", async event => {
  const work = event.target.closest("[data-health-work]"), restore = event.target.closest("[data-health-restore]");
  if (work) startHealthRun(work.dataset.healthWork);
  else if (restore && await changeSkipped({check: restore.dataset.healthRestore, skipped: false})) $(`[data-health-work="${restore.dataset.healthRestore}"]`)?.focus();
});

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {healthWorkControls, nextHealthAlbum, renderHealthRun});
