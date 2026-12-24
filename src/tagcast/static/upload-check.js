"use strict";

// Optional selection-local report. Never creates a review or calls the uploader.
const uploadCheck = (() => {
  const fields = {title: "editor.track.titleField", artist: "editor.track.artistField",
    album: "editor.field.albumTitle", albumartist: "editor.field.albumArtist", year: "library.list.year",
    genre: "library.list.genre", composer: "workspace.field.composer", disc: "editor.field.discNumber",
    track: "editor.track.numberField", disc_title: "uploads.check.discTitle", release: "uploads.check.release"};
  const flags = {album: "uploads.check.albums", albumartist: "uploads.check.artists",
    year: "uploads.check.years", release: "uploads.check.releases", front: "uploads.check.covers", discTotals: "uploads.check.discTotals",
    trackTotals: "uploads.check.trackTotals", discExceeds: "uploads.check.discExceeds",
    trackExceeds: "uploads.check.trackExceeds", repeated: "uploads.check.repeated", across: "uploads.check.across",
    mismatch: "uploads.check.mismatch", noCover: "uploads.check.noCover", manyCovers: "uploads.check.manyCovers",
    image: "uploads.check.image", unsupported: "uploads.check.unsupported", unreadable: "uploads.status.unreadable",
    large: "uploads.status.tooLarge"};
  const roles = {front_cover: "uploads.check.front", back_cover: "uploads.check.back",
    generic: "uploads.check.embedded", media: "uploads.check.embedded", leaflet: "uploads.check.embedded",
    separate: "uploads.check.separate"};
  let active = null, report = null, selected = 0, picture = 0, drawn = "";
  const number = value => TagcastI18n.number(value);
  const tracks = album => album.discs.flatMap(d => d.tracks);
  const flagged = item => Boolean(item.issues.length || item.gaps || item.missing?.length);
  const needsReview = album => flagged(album) || album.discs.some(flagged) || tracks(album).some(flagged);

  function cancel() {
    if (!active || active.cancelled) return;
    const task = active;
    task.cancelled = true;
    api("/api/uploads/cancel-check", {session: task.session, check: task.check}).catch(() => {
      // Ignore the outstanding result even if the cancellation could not be delivered.
    });
  }

  function reset() {
    if (active) {
      cancel();
      active = null;
      musicUploadsView.busy = false;
      musicUploadsView.request++;
      const busy = $("#upload-check-busy");
      if (busy) busy.hidden = true;
    }
    const node = $("#upload-check-report");
    if (node && report) { node.hidden = true; node.innerHTML = ""; }
    report = null;
    selected = picture = 0;
    drawn = "";
  }

  async function run() {
    const v = musicUploadsView;
    if (state.screen !== "uploads" || !musicUploadsReady() || v.busy || musicUploadsActive() || v.data?.review) return;
    const paths = musicUploadPaths();
    if (!paths.length) return focusMusicUploadPaths();
    reset();
    const session = state.connection.playback_session, request = ++v.request;
    const task = active = {session, check: `${Date.now()}-${request}`, cancelled: false};
    v.busy = true; v.error = "";
    renderMusicUploads();
    $("#upload-check-stop").focus({preventScroll: true});
    try {
      const result = await api("/api/uploads/check", {session, check: task.check, paths});
      if (active !== task || task.cancelled || v.request !== request || !musicUploadsReady()
          || session !== state.connection.playback_session || state.screen !== "uploads"
          || JSON.stringify(paths) !== JSON.stringify(musicUploadPaths())) return;
      report = result;
    } catch (error) {
      if (active === task && !task.cancelled && session === state.connection.playback_session) v.error = TagcastI18n.errorText(error);
    } finally {
      if (active === task) {
        active = null; v.busy = false;
        renderMusicUploads();
        if (state.screen === "uploads" && musicUploadsReady()) {
          $(report ? "#upload-check-heading" : "#music-upload-check")?.focus();
        }
      }
    }
  }

  function issues(item, gapKey) {
    const list = item.issues.map(key => TagcastI18n.html(flags[key]));
    if (item.missing?.length) list.unshift(TagcastI18n.html("uploads.check.missing", {
      fields: item.missing.map(key => TagcastI18n.text(fields[key])).join(", ")}));
    if (item.gaps) list.push(TagcastI18n.html(gapKey, {numbers: item.gaps}));
    return list.length ? `<span class="uc-issues">${list.join(" · ")}</span>` : "";
  }

  function pictures(album) {
    const embedded = new Map();
    for (const track of tracks(album)) {
      for (const image of track.pictures) {
        const id = image.kind + image.key;
        if (!embedded.has(id)) embedded.set(id, {...image, files: new Set()});
        embedded.get(id).files.add(track);
      }
    }
    return [...embedded.values()].sort((a, b) => Number(b.key === album.front) - Number(a.key === album.front)
      || b.files.size - a.files.size).concat(album.pictures);
  }

  function imageLabel(image) {
    const parts = [TagcastI18n.text(roles[image.kind])];
    if (image.file) parts.push(image.file);
    else {
      const discs = new Set([...image.files].map(t => t.group));
      const [disc] = discs;
      if (disc && discs.size === 1) parts.push(TagcastI18n.text("common.disc", {disc}));
      parts.push(TagcastI18n.text("common.count.tracks", {count: image.files.size}));
    }
    return parts.join(" · ");
  }

  function artwork(images) {
    if (!images.length) return `<div class="uc-empty">${TagcastI18n.html("uploads.check.noCover")}</div>`;
    const options = images.map((image, i) => `<option value="${i}" ${i === picture ? "selected" : ""}>${number(i + 1)} · ${escapeHtml(imageLabel(image))}</option>`);
    return `<div class="uc-art">
      <button type="button" class="uc-zoom" id="uc-zoom" aria-expanded="false" aria-label="${TagcastI18n.html("uploads.check.zoom")}"><img id="uc-image" alt=""></button>
      <select id="uc-picture" aria-label="${TagcastI18n.html("serviceStatus.service.artwork")}">${options.join("")}</select>
      <small id="uc-image-info" class="muted" role="status"></small>
    </div>`;
  }

  function showImage(images) {
    const image = images[picture], button = $("#uc-zoom"), info = $("#uc-image-info");
    if (!image || !button) return;
    const data = report.images[image.key];
    button.hidden = !data?.src;
    button.setAttribute("aria-expanded", "false");
    info.textContent = "";
    if (!data?.src) {
      info.textContent = TagcastI18n.text(data ? "uploads.check.limit" : "uploads.check.image");
      return;
    }
    const img = $("#uc-image");
    img.alt = imageLabel(image);
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      const stats = [`${number(w)} × ${number(h)}`, data.type.toUpperCase(), fileSize(data.size)];
      if (Math.min(w, h) < 400) stats.push(TagcastI18n.text("uploads.check.small"));
      if (Math.abs(w - h) > Math.max(w, h) * .05) stats.push(TagcastI18n.text("uploads.check.shape"));
      info.textContent = stats.join(" · ");
    };
    img.onerror = () => { button.hidden = true; info.textContent = TagcastI18n.text("uploads.check.image"); };
    img.src = data.src;
  }

  function trackMarkup(track, index, imageNumbers, expanded) {
    const tags = Object.entries(fields).map(([key, label]) => {
      const value = track[key], total = track[key + "_total"];
      if (!value && ["disc_title", "release"].includes(key)) return "";
      const text = total ? `${value || "–"} / ${total}` : value || "–";
      return `<div><dt>${TagcastI18n.html(label)}</dt><dd>${escapeHtml(text)}</dd></div>`;
    });
    const details = [fileSize(track.size), track.samplerate && `${number(track.samplerate)} Hz`,
      track.bitdepth && TagcastI18n.text("uploads.check.bits", {value: track.bitdepth}),
      track.bitrate && `${number(track.bitrate)} kbps`].filter(Boolean).join(" · ");
    const art = track.pictures.map(img => `${number(imageNumbers.get(img.kind + img.key))} · ${TagcastI18n.html(roles[img.kind])}`);
    return `<details class="uc-track" data-uc-track="${index}" ${expanded.has(String(index)) ? "open" : ""}>
      <summary id="uc-track-${index}"><span class="uc-number">${track.track ? number(track.track) : "–"}</span>
        <span><strong>${escapeHtml(track.title || track.file.split("/").at(-1))}</strong>
        <span class="muted">${escapeHtml(track.artist)}</span>${issues(track)}
        ${track.comparison ? `<span class="um-badge">${TagcastI18n.html("uploads.match.found")} · ${escapeHtml(track.comparison.candidates[0].format || "?")}</span>` : ""}</span>
        <span class="uc-spec">${escapeHtml(track.format)} · ${trackDuration(track.duration)}</span></summary>
      ${uploadComparison.detail(track.comparison)}
      <div class="uc-meta"><div>${escapeHtml(track.file)}</div><div class="muted">${escapeHtml(details)}</div>
        <dl>${tags.join("")}<div><dt>${TagcastI18n.html("serviceStatus.service.artwork")}</dt><dd>${art.join(" / ") || "–"}</dd></div></dl>
        ${track.hint ? `<small class="muted">${TagcastI18n.html("uploads.check.hint", {disc: track.hint})}</small>` : ""}
      </div></details>`;
  }

  function albumMarkup(album, images, expanded) {
    const imageNumbers = new Map(images.map((image, i) => [image.kind + image.key, i + 1]));
    const all = tracks(album), formats = [...new Set(all.map(r => r.format))].join(" / ");
    const meta = [album.albumartist, album.year, formats, fileSize(album.size)].filter(Boolean);
    let index = 0;
    const discs = album.discs.map(disc => `<section class="uc-disc"><h4>
        ${disc.number ? TagcastI18n.html("common.disc", {disc: disc.number}) : TagcastI18n.html("uploads.check.unassigned")}
        <span class="muted">${TagcastI18n.html("common.count.tracks", {count: disc.tracks.length})}</span></h4>
      ${issues(disc, "uploads.check.trackGaps")}
      ${disc.tracks.map(row => trackMarkup(row, index++, imageNumbers, expanded)).join("")}</section>`);
    return `<article class="uc-album" aria-live="polite">
      <div class="uc-hero">${artwork(images)}
        <div><h3>${escapeHtml(album.album || album.folder)}</h3>
          <div>${escapeHtml(meta.join(" · "))}</div>
          <p class="muted">${TagcastI18n.html("uploads.check.coverage", {covered: all.filter(t => t.front).length, total: all.length})}</p>
          ${issues(album, "uploads.check.discGaps")}
          ${!needsReview(album) ? `<strong class="uc-ok">${TagcastI18n.html("uploads.check.clean")}</strong>` : ""}
        </div></div>
      ${discs.join("")}</article>`;
  }

  function render() {
    $("#upload-check-busy").hidden = !active;
    $("#upload-check-stop").disabled = Boolean(active?.cancelled);
    setActionStatus("#upload-check-status", active ? TagcastI18n.text("uploads.check.reading") : "", Boolean(active));
    const node = $("#upload-check-report");
    node.hidden = !report;
    if (!report || drawn === TagcastI18n.language) return;
    const expanded = new Set([...node.querySelectorAll("details[open]")].map(d => d.dataset.ucTrack));
    const focus = document.activeElement?.closest?.("#upload-check-report") && document.activeElement.id;
    const albums = report.albums, images = albums.length ? pictures(albums[selected]) : [];
    const choices = albums.map((album, i) => `<button type="button" class="uc-choice" id="uc-album-${i}" data-uc-album="${i}" aria-pressed="${i === selected}">
      <strong>${escapeHtml(album.album || album.folder)}</strong><span>${escapeHtml(album.albumartist || (album.album ? album.folder : ""))}</span>
      <small class="${needsReview(album) ? "uc-issues" : "uc-ok"}">${TagcastI18n.html(needsReview(album) ? "uploads.check.review" : "uploads.check.clean")}</small></button>`);
    node.innerHTML = `<div class="downloads-heading"><h2 id="upload-check-heading" tabindex="-1">${TagcastI18n.html("uploads.check.heading")}</h2>
      <button type="button" class="button small" id="upload-check-close">${TagcastI18n.html("common.close")}</button></div>
      ${albums.length ? `<p class="muted">${TagcastI18n.html("common.count.albums", {count: albums.length})} · ${TagcastI18n.html("common.count.tracks", {count: report.files})} · ${TagcastI18n.html("uploads.check.guide")}</p>
      ${albums.some(a => tracks(a).some(t => t.comparison)) ? `<p class="um-intro">${TagcastI18n.html("uploads.match.guide")}</p>` : ""}
      <div class="uc-layout"><div class="uc-choices">${choices.join("")}</div>${albumMarkup(albums[selected], images, expanded)}</div>`
        : `<p class="muted">${TagcastI18n.html("uploads.check.empty")}</p>`}`;
    drawn = TagcastI18n.language;
    showImage(images);
    if (focus) document.getElementById(focus)?.focus({preventScroll: true});
  }

  $("#uploads-page").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.id === "music-upload-check") return run();
    if (button.id === "upload-check-stop") {
      cancel(); render(); return;
    }
    if (!report) return;
    if (button.id === "upload-check-close") {
      reset(); $("#music-upload-check").focus();
    } else if (button.dataset.ucAlbum !== undefined) {
      selected = Number(button.dataset.ucAlbum);
      picture = 0;
      drawn = "";
      $("#upload-check-report").querySelectorAll("details[open]").forEach(node => { node.open = false; });
      render();
      $(`#uc-album-${selected}`)?.scrollIntoView?.({block: "nearest", inline: "nearest"});
    } else if (button.id === "uc-zoom") {
      button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));
    }
  });
  $("#uploads-page").addEventListener("change", event => {
    if (event.target.id !== "uc-picture" || !report) return;
    picture = Number(event.target.value);
    showImage(pictures(report.albums[selected]));
  });
  return {render, reset, run};
})();

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {uploadCheck});
