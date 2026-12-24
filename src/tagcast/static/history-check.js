"use strict";

// Check again: a second, read-only look at changes that Change history calls unverified.
// One fresh library download settles them; nothing is sent to iBroadcast.

const historyCheck = {request: 0, busy: false, error: ""};
// A result that still leaves room for doubt never changes the status.
const HISTORY_CHECK_STATUS = {saved: "saved", old: "failed", other: "unverified", unclear: "unverified", gone: "unverified"};
const HISTORY_CHECK_TEXTS = {saved: "historyCheck.result.saved", old: "historyCheck.result.old", other: "historyCheck.result.other",
  unclear: "historyCheck.result.unclear", gone: "historyCheck.result.gone"};

// Emptying the trash leaves no records to compare, so only its own read-back can confirm it.
function uncheckedHistory() {
  return state.history.filter(entry => entry.source === "ibroadcast" && !entry.emptyTrash && !entry.writeAttempt)
    .flatMap(entry => entry.changes.filter(change => change.status === "unverified").map(change => ({entry, change})));
}

function renderHistoryRecheck() {
  const host = $("#history-recheck"), rows = uncheckedHistory();
  if (!live() || !rows.length) { host.innerHTML = ""; return; }
  const blocked = historyCheck.busy || saving || checking > 0;
  host.innerHTML = `<div class="notice"><p>${TagcastI18n.html("historyCheck.intro", {count: rows.length})}</p>
    <button type="button" class="button small" id="history-check-again" ${blocked ? "disabled" : ""}>${TagcastI18n.html("historyCheck.button")}</button>
    <p id="history-check-status" class="${historyCheck.error ? "error-text" : "muted"}" role="status">${historyCheck.busy ? TagcastI18n.html("historyCheck.reading") : escapeHtml(historyCheck.error)}</p></div>`;
}

function historyCheckNote(entry) {
  if (!entry.checked) return "";
  const parts = Object.keys(HISTORY_CHECK_TEXTS).filter(result => entry.checked[result] > 0)
    .map(result => TagcastI18n.html(HISTORY_CHECK_TEXTS[result], {count: entry.checked[result]}));
  return `<p class="muted">${[TagcastI18n.html("historyCheck.checked", {date: historyDate(entry.checked.at)}), ...parts].join(" · ")}</p>`;
}

function historyChangeNote(change) {
  const now = Object.entries(change.now || {});
  return now.length ? ` · ${TagcastI18n.html("historyCheck.now", {values: now.map(([key, value]) => `${fieldLabel(key)}: ${shown(value)}`).join(" · ")})}` : "";
}

// What the server compares; labels and earlier results stay in the browser.
function historyCheckBody({entry, change}) {
  const {kind, id, albumId, libraryView, fields} = change;
  return {kind, id, fields, ...(albumId === undefined ? {} : {albumId}), ...(libraryView === undefined ? {} : {libraryView}),
    ...(entry.artwork ? {artwork: {artwork_id: entry.artwork.artwork_id, previous: entry.artwork.previous}} : {})};
}

function settleHistoryCheck(rows, results) {
  const at = new Date().toISOString(), entries = new Set(rows.map(row => row.entry));
  for (const entry of entries) entry.checked = {at};
  rows.forEach(({entry, change}, index) => {
    const {result, now} = results[index];
    change.status = HISTORY_CHECK_STATUS[result];
    delete change.now;
    if (result === "other" && now && Object.keys(now).length) change.now = now;
    entry.checked[result] = (entry.checked[result] || 0) + 1;
  });
  for (const entry of entries) entry.status = overallStatus(entry.changes.map(change => change.status));
  rememberHistory();
}

async function checkHistoryAgain() {
  const rows = uncheckedHistory();
  if (!rows.length || historyCheck.busy || saving || checking || !live()) return;
  historyCheck.request += 1; historyCheck.busy = true; historyCheck.error = "";
  const owner = libraryOwner(), current = () => ownerCurrent(owner);
  renderHistoryRecheck();
  try {
    const {results} = await api("/api/history/check", {session: owner.session, changes: rows.map(historyCheckBody)});
    if (!current()) return;
    if (!Array.isArray(results) || results.length !== rows.length || results.some(row => !Object.hasOwn(HISTORY_CHECK_STATUS, row?.result)))
      throw TagcastI18n.failure("history_check.shape");
    // Clearing the history or a new save during the download leaves those entries alone.
    const kept = rows.map((row, index) => ({row, result: results[index]}))
      .filter(({row}) => state.history.includes(row.entry) && row.change.status === "unverified");
    settleHistoryCheck(kept.map(item => item.row), kept.map(item => item.result));
  } catch (error) {
    if (current()) historyCheck.error = TagcastI18n.errorText(error);
  } finally {
    historyCheck.busy = false;
    if ($("#history").open) keepFocusWhile($("#history"), renderHistory);
  }
}

$("#history").addEventListener("click", event => { if (event.target.closest("#history-check-again")) checkHistoryAgain(); });

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {renderHistoryRecheck, historyCheckNote, historyChangeNote});
