"use strict";

// Up next: drag a queued track to a new place, or move the focused row with Alt+Arrow keys.
// The current track stays where it is; only the order of the other entries changes, and playback
// continues untouched. "Clear queue & stop" lives in the footer's ••• menu.
function moveQueueEntry(from, to, revision = nowPlayingRows.revision) {
  if (!live() || revision !== nowPlayingRows.revision) return false;
  if (![from, to].every(index => Number.isInteger(index) && index >= 0 && index < player.queue.length) || from === to) return false;
  if (from === player.index || player.queue[from] !== nowPlayingRows.entries[from]) return false;
  if (typeof localPlaybackAllowed === "function" && !localPlaybackAllowed()) return false;
  const current = player.queue[player.index];
  const [entry] = player.queue.splice(from, 1);
  player.queue.splice(to, 0, entry);
  player.index = Math.max(0, player.queue.indexOf(current));
  markPlaying();
  return true;
}

const upNextDrag = {from: -1, revision: -1};
document.addEventListener("pointerdown", event => {
  const row = event.target.closest?.("#now-playing-list [data-queue-position]");
  if (row && Number(row.dataset.queuePosition) !== player.index) row.draggable = true;
});
document.addEventListener("dragstart", event => {
  const row = event.target.closest?.("#now-playing-list [data-queue-position]");
  if (!row) return;
  upNextDrag.from = Number(row.dataset.queuePosition); upNextDrag.revision = nowPlayingRows.revision;
  row.classList.add("dragging");
  try { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(upNextDrag.from)); } catch { /* older engines */ }
});
document.addEventListener("dragover", event => {
  const row = event.target.closest?.("#now-playing-list [data-queue-position]");
  if (!row || upNextDrag.from < 0) return;
  event.preventDefault();
  for (const node of document.querySelectorAll("#now-playing-list .drop-target")) if (node !== row) node.classList.remove("drop-target");
  row.classList.add("drop-target");
});
document.addEventListener("drop", event => {
  const row = event.target.closest?.("#now-playing-list [data-queue-position]");
  if (!row || upNextDrag.from < 0) return;
  event.preventDefault();
  // Positions from before a queue change no longer name the dragged track.
  const from = upNextDrag.from; upNextDrag.from = -1;
  moveQueueEntry(from, Number(row.dataset.queuePosition), upNextDrag.revision);
});
document.addEventListener("dragend", () => {
  upNextDrag.from = -1;
  for (const node of document.querySelectorAll("#now-playing-list .dragging, #now-playing-list .drop-target")) node.classList.remove("dragging", "drop-target");
});
document.addEventListener("keydown", event => {
  if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
  const row = event.target.closest?.("#now-playing-list [data-queue-position]");
  if (!row) return;
  const from = Number(row.dataset.queuePosition), to = from + (event.key === "ArrowUp" ? -1 : 1);
  if (to === player.index) return;
  if (moveQueueEntry(from, to)) {
    event.preventDefault?.();
    $("#now-playing-list").querySelector(`[data-queue-position="${to}"] button`)?.focus({preventScroll: true});
  }
});

// The ••• menu that holds Clear queue & stop.
function setQueueMoreMenu(open, restoreFocus = false) {
  const menu = $("#queue-more-menu"), trigger = $("#queue-more");
  menu.hidden = !open; trigger.setAttribute("aria-expanded", String(open));
  if (open) $("#queue-clear").focus();
  else if (restoreFocus) trigger.focus();
}
$("#queue-more").addEventListener("click", () => setQueueMoreMenu($("#queue-more-menu").hidden));
document.addEventListener("click", event => {
  if (!$("#queue-more-menu").hidden && !event.target.closest?.(".queue-more")) setQueueMoreMenu(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && $("#queue-more-menu").hidden === false) { event.preventDefault?.(); setQueueMoreMenu(false, true); }
});
$("#queue-clear").addEventListener("click", () => setQueueMoreMenu(false));
