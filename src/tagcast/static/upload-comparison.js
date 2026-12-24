"use strict";

// The server owns every reviewed choice, including the ones on other pages.
const uploadComparison = (() => {
  const advice = {upgrade: "uploads.match.upgrade", downgrade: "uploads.match.downgrade", same: "uploads.match.same",
    multiple: "uploads.match.multiple", duration: "uploads.match.duration", different: "uploads.match.different",
    incomplete: "uploads.match.incomplete", format: "uploads.match.format", disc: "uploads.match.disc"};
  const outcomes = {both: "uploads.match.both", replaced: "uploads.match.replaced",
    waiting: "uploads.match.waiting", unconfirmed: "uploads.match.unconfirmed"};

  function caption(row) {
    const position = [row.disc && TagcastI18n.text("common.disc", {disc: row.disc}),
      row.track && `#${TagcastI18n.number(row.track)}`].filter(Boolean).join(" ");
    return escapeHtml([row.format || "?", trackDuration(row.duration), row.artist, row.title,
      row.album, row.albumartist && row.albumartist !== row.artist && row.albumartist,
      position, row.year, row.uploaded].filter(Boolean).join(" · "));
  }

  function detail(match, editable = false) {
    if (!match) return "";
    const {index, local, candidates, outcome} = match;
    const manual = match.advice === "manual";
    const remote = candidates.map(row => `<div><b>iBroadcast</b> ${caption(row)}</div>`).join("");
    const extra = match.count > candidates.length
      ? `<small>${TagcastI18n.html("uploads.match.more", {total: match.count})}</small>` : "";
    const choice = editable ? `<label class="um-choice">${TagcastI18n.html("uploads.match.action")}
        <select id="um-choice-${index}" data-upload-choice="${index}" aria-label="${TagcastI18n.html("uploads.match.actionFor", {title: local.title || local.album})}">
          <option value="keep" ${match.choice === "keep" ? "selected" : ""}>${TagcastI18n.html("uploads.match.keep")}</option>
          <option value="${manual ? "send" : "replace"}" ${match.choice !== "keep" ? "selected" : ""}>${TagcastI18n.html(manual ? "uploads.match.send" : "uploads.match.replace", {format: local.format})}</option>
        </select></label>` : "";
    const status = outcome ? `<p>${TagcastI18n.html(outcomes[outcome])}</p>` : "";
    const review = outcome === "both" ? `<button type="button" class="button small" data-review-copies="${index}">${TagcastI18n.html("uploads.match.reviewOld")}</button>` : "";
    return `<div class="um-match"><div><b>${TagcastI18n.html("uploads.match.local")}</b> ${caption(local)}</div>
      ${remote}${extra}<strong class="um-advice">${TagcastI18n.html(advice[match.reason || match.advice])}</strong>
      ${choice}${status}${review}</div>`;
  }

  function pageMatches(data) {
    return data.items.map(item => item.comparison).filter(Boolean);
  }

  function controls(data, locked) {
    const panel = $("#upload-match-summary");
    panel.hidden = !data.comparisons;
    if (!data.comparisons) return;
    const matches = pageMatches(data);
    $("#upload-match-note").textContent = TagcastI18n.text(data.job ? "uploads.match.after" : "uploads.match.notice");
    $("#upload-match-count").textContent = TagcastI18n.text("uploads.match.totals", {
      total: data.comparisons, replacements: data.replacements, kept: data.summary.counts.kept || 0});
    const upgrades = $("#upload-match-upgrade"), keep = $("#upload-match-keep");
    upgrades.hidden = !data.review || !matches.some(m => m.advice === "upgrade");
    upgrades.disabled = locked || !matches.some(m => m.advice === "upgrade" && m.choice === "keep");
    keep.hidden = !data.review || !matches.length;
    keep.disabled = locked || matches.every(m => m.choice === "keep");
    for (const element of $("#music-upload-files").querySelectorAll("[data-upload-choice], [data-review-copies]")) {
      element.disabled = locked;
    }
  }

  async function choose(indices, choice, focus) {
    const v = musicUploadsView;
    if (!v.data?.review || !indices.length || v.busy || !musicUploadsReady()) return;
    const session = v.session;
    await musicUploadAction("choose", {review: v.data.review, page: v.data.page, indices, choice});
    if (session !== v.session || state.screen !== "uploads" || !musicUploadsReady()) return;
    // A failed or rejected choice must never look as though it was accepted.
    if (v.error) {
      $("#music-upload-files").dataset.items = "";
      renderMusicUploads();
    }
    const button = $(focus);
    if (button && !button.disabled && !button.hidden) button.focus({preventScroll: true});
    else $("#music-upload-heading").focus({preventScroll: true});
  }

  async function reviewOld(index) {
    const v = musicUploadsView, session = v.session;
    if (!musicUploadsReady() || v.busy || !v.data?.job || musicUploadsActive() || saving || checking) return;
    const match = pageMatches(v.data).find(m => m.index === index);
    if (match?.outcome !== "both") return;
    const old = match.candidates[0], request = ++v.request;
    v.busy = true; v.error = ""; renderMusicUploads();
    const current = stillCurrent(v, {when: () => musicUploadsReady() && !saving && !checking});
    try {
      const review = await api("/api/uploads/review-copies", {session, album: old.album_id, track: old.id});
      if (!current() || state.screen !== "uploads") return;
      await openAlbum(review.album);
      if (!current() || state.screen !== "album" || albumView.loading || albumView.failure) return;
      const rows = albumDiscs().find(d => String(d.id) === review.album)?.tracks || [];
      if (review.old.every(id => rows.some(t => String(t.id) === id))) showTrashReview({...review, session});
    } catch (error) {
      if (current()) v.error = TagcastI18n.errorText(error);
    } finally {
      if (v.request === request) { v.busy = false; renderMusicUploads(); }
    }
  }

  $("#uploads-page").addEventListener("change", event => {
    const index = event.target.dataset.uploadChoice;
    if (index !== undefined) return choose([Number(index)], event.target.value, `#um-choice-${index}`);
  });
  $("#uploads-page").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset?.reviewCopies !== undefined) return reviewOld(Number(button.dataset.reviewCopies));
    if (!["upload-match-upgrade", "upload-match-keep"].includes(button.id)) return;
    const keep = button.id === "upload-match-keep";
    const matches = pageMatches(musicUploadsView.data).filter(m => keep || m.advice === "upgrade");
    return choose(matches.map(m => m.index), keep ? "keep" : "replace", "#" + button.id);
  });
  return {detail, controls};
})();

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {uploadComparison});
