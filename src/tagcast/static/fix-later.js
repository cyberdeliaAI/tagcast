"use strict";

// Fix later: note a track while listening and work through the list later, in the normal editor.
// The list is local to this Tagcast installation and account; nothing here is sent to iBroadcast.

// The answer of the server's worklist: tracks to fix, and albums that a Health check may skip.
const localLists = {later: [], skipped: {}, error: ""};
const fixLater = {track: null, trigger: null, request: 0, busy: false, shown: 50};
const flagIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 21V4m0 1h12l-2.5 4 2.5 4H6"/></svg>';

function installWorklist(data) {
  localLists.later = Array.isArray(data?.later) ? data.later : [];
  localLists.skipped = data?.skipped && typeof data.skipped === "object" ? data.skipped : {};
  localLists.error = data?.error ? TagcastI18n.errorText(Object.assign(Error(data.error), {code: data.code, params: data.params || {}})) : "";
  updateFixLaterButton();
  if (state.screen === "health") renderHealth();
}

const laterItem = id => localLists.later.find(item => item.id === String(id));

function updateFixLaterButton() {
  const button = $("#player-fix-later"), track = player.queue[player.index], listed = Boolean(track && laterItem(track.id));
  button.innerHTML = flagIcon;
  button.disabled = !track || !live() || state.loading;
  button.setAttribute("aria-pressed", String(listed));
  button.title = TagcastI18n.text(listed ? "fixLater.player.listed" : "fixLater.player.add");
  button.setAttribute("aria-label", button.title);
}

function openFixLater({id, title, artist = ""}, trigger = null) {
  if (!live() || state.loading || document.querySelector("dialog[open]")) return;
  const item = laterItem(id);
  Object.assign(fixLater, {track: {id: String(id), title}, trigger, request: fixLater.request + 1});
  $("#fix-later-track").textContent = artist ? `${title} · ${artist}` : title;
  $("#fix-later-note").value = item?.note || "";
  $("#fix-later-remove").hidden = !item;
  $("#fix-later-save").textContent = TagcastI18n.text(item ? "fixLater.dialog.saveNote" : "fixLater.dialog.add");
  $("#fix-later-status").textContent = localLists.error;
  setFixLaterBusy(false);
  $("#fix-later").showModal();
  $("#fix-later-note").focus();
}

function setFixLaterBusy(busy) {
  fixLater.busy = busy;
  for (const id of ["save", "remove"]) $(`#fix-later-${id}`).disabled = busy || Boolean(localLists.error);
}

// One change at a time; the answer is the whole list, so other windows come back in step.
async function changeFixLater(body) {
  if (fixLater.busy || !live()) return false;
  const session = state.connection.playback_session;
  const current = () => live() && session === state.connection.playback_session;
  setFixLaterBusy(true);
  try {
    const data = await api("/api/worklist/later", {session, ...body});
    if (!current()) return false;
    installWorklist(data);
    return true;
  } catch (error) {
    if (!current()) return false;
    const text = TagcastI18n.errorText(error);
    if ($("#fix-later").open) $("#fix-later-status").textContent = text; else toast(text);
    return false;
  } finally { setFixLaterBusy(false); }
}

async function submitFixLater(remove) {
  const {track, request} = fixLater;
  if (!track || !await changeFixLater(remove ? {id: track.id, remove: true} : {id: track.id, note: $("#fix-later-note").value.trim()})) return;
  if (request === fixLater.request) $("#fix-later").close();
  toast(TagcastI18n.text(remove ? "fixLater.toast.removed" : "fixLater.toast.added"));
}

// Names follow what the page has loaded, so an edit shows here before the next reload.
function laterNames(item) {
  const album = state.albums.find(a => String(a.id) === item.album_id);
  const track = state.details.get(item.album_id)?.tracks.find(t => String(t.id) === item.id);
  return {title: track?.title || item.title, artist: track?.artist || item.artist, albumName: album?.name || item.album, album};
}

function laterRow(item) {
  const {title, artist, albumName, album} = laterNames(item), label = {title};
  return `<li class="fix-later-row"><span class="fix-later-cover" aria-hidden="true">${album ? cover(album, true) : flagIcon}</span>
    <div class="fix-later-text"><strong>${escapeHtml(title)}</strong><span class="muted">${escapeHtml([artist, albumName].filter(Boolean).join(" · "))}</span>
      ${item.note ? `<p>${escapeHtml(item.note)}</p>` : ""}${item.available ? "" : `<p class="muted">${TagcastI18n.html("fixLater.list.gone")}</p>`}</div>
    <div class="fix-later-actions">${item.available ? `<button type="button" class="button small" data-later-edit="${escapeHtml(item.id)}" aria-label="${TagcastI18n.html("fixLater.list.editLabel", label)}">${TagcastI18n.html("fixLater.list.edit")}</button>
      <button type="button" class="button small" data-later-note="${escapeHtml(item.id)}" aria-label="${TagcastI18n.html("fixLater.list.noteLabel", label)}">${TagcastI18n.html("fixLater.list.note")}</button>` : ""}
      <button type="button" class="button small" data-later-done="${escapeHtml(item.id)}" aria-label="${TagcastI18n.html("fixLater.list.doneLabel", label)}">${TagcastI18n.html("fixLater.list.done")}</button></div></li>`;
}

function renderFixLater() {
  const host = $("#health-later");
  host.hidden = !live() || libraryCountsPending();
  if (host.hidden) { host.innerHTML = ""; return; }
  const items = localLists.later, rows = items.slice(0, fixLater.shown);
  host.innerHTML = `<section class="card fix-later-card" aria-labelledby="fix-later-heading"><h2 id="fix-later-heading" tabindex="-1">${TagcastI18n.html("fixLater.heading")}</h2>
    ${localLists.error ? `<p class="error-text">${escapeHtml(localLists.error)}</p>` : `<p class="muted">${TagcastI18n.html(items.length ? "fixLater.list.intro" : "fixLater.list.empty", items.length ? {count: items.length} : {})}</p>`}
    ${rows.length ? `<ul class="fix-later-list">${rows.map(laterRow).join("")}</ul>` : ""}
    ${items.length > rows.length ? `<button type="button" class="button small" data-later-more>${TagcastI18n.html("fixLater.list.more")}</button>` : ""}</section>`;
}

const repaintFixLater = () => keepFocusWhile($("#health-later"), renderFixLater);

$("#health-later").addEventListener("click", async event => {
  const button = event.target.closest("button"), data = button?.dataset || {};
  if ("laterMore" in data) { fixLater.shown += 50; repaintFixLater(); return; }
  const item = laterItem(data.laterEdit ?? data.laterNote ?? data.laterDone);
  if (!item) return;
  if (data.laterEdit !== undefined) return editListeningTrack(item.id, item.album_id);
  if (data.laterNote !== undefined) return openFixLater({...item, ...laterNames(item)}, button);
  if (await changeFixLater({id: item.id, remove: true})) {
    toast(TagcastI18n.text("fixLater.toast.removed"));
    $("#fix-later-heading")?.focus({preventScroll: true});
  }
});
$("#player-fix-later").addEventListener("click", () => {
  const track = player.queue[player.index];
  if (track) openFixLater(track, $("#player-fix-later"));
});
$("#fix-later-form").addEventListener("submit", event => { event.preventDefault(); submitFixLater(false); });
$("#fix-later-remove").addEventListener("click", () => submitFixLater(true));
$("#fix-later").addEventListener("close", () => {
  if (fixLater.trigger?.isConnected) fixLater.trigger.focus();
  fixLater.track = fixLater.trigger = null;
});

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {localLists, installWorklist, updateFixLaterButton, openFixLater, renderFixLater});
