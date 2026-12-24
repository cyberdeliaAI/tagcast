"use strict";

// Last of the shared scripts: page-wide listeners, then the first paint and the live start.

// Image errors do not bubble. Capture them without weakening the desktop CSP.
document.addEventListener("error", event => {
  const image = event.target, action = image?.dataset?.imageError;
  if (image?.tagName !== "IMG" || !action) return;
  if (action === "current") image.outerHTML = `<div class="art-empty">${TagcastI18n.html("artwork.noImage")}</div>`;
  else if (action === "tile") image.closest(".art-tile")?.remove();
  else if (action === "suggestion") image.closest(".suggestion-art")?.remove();
  else {
    if (action === "album") image.parentNode?.classList.remove("has-art");
    image.remove();
  }
}, true);

// A language change repaints only read-only views, from memory: the album shelf with its
// header and pagination, the artist panel, connection and mode texts, the theme button, the
// loading note and Change history while it is open. The metadata editor, review, artwork,
// results and connection dialogs keep their content and drafts until they are opened again;
// no request, selection, page, save or read-back changes.
TagcastI18n.subscribe(() => {
  renderLibrary(true);
  if (browseChoices.kind === "artists") paintBrowseOptions();
  paintChrome();
  updateHistoryControls();
  showTheme();
  if (state.loading && libraryLoadingMessageIndex >= 0) {
    $("#library-loading-detail").textContent = libraryLoadingText(TagcastI18n.text(libraryLoadingMessages[libraryLoadingMessageIndex]), libraryLoadingRefresh);
  }
  if ($("#history").open) {
    const focused = document.activeElement, undo = focused?.dataset?.undo, rest = focused?.dataset?.reviewRest;
    renderHistory();
    if (historyView.status) $("#history-status").textContent = TagcastI18n.text(historyView.status);
    if (undo !== undefined || rest !== undefined) {
      [...document.querySelectorAll("#history-content [data-undo], #history-content [data-review-rest]")]
        .find(node => undo !== undefined ? node.dataset.undo === undo : node.dataset.reviewRest === rest)?.focus();
    }
  }
});

useLocal(demoLibrary(), "demo");
updateChrome();
render();
// Later deferred scripts define shared browsing/player state used by a live load.
document.addEventListener("DOMContentLoaded", boot, {once: true});
