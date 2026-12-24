"use strict";

// The album page side column: Details (from the right panel's facts) and Album checks, the same
// smart checks as Health for this one album. Read-only; Fix… opens the existing editor.
function albumDetailRows(album, discs, formats) {
  const tracks = album.tracks || [];
  const size = tracks.length && tracks.every(t => Number.isSafeInteger(t.size) && t.size > 0) ? fileSize(tracks.reduce((sum, t) => sum + t.size, 0)) : "";
  const plays = tracks.every(t => Number.isSafeInteger(t.plays) && t.plays >= 0) && tracks.length ? TagcastI18n.number(tracks.reduce((sum, t) => sum + t.plays, 0)) : "";
  const uploaded = tracks.map(t => t.uploaded_at || "").sort().at(-1) || album.uploaded_at;
  const discCount = discs.length;
  return [
    ["album.details.released", album.year ? String(album.year) : ""],
    ["album.details.disc", discCount > 1 ? TagcastI18n.text("album.details.discs", {count: discCount}) : album.disc > 1 ? TagcastI18n.number(album.disc) : ""],
    ["album.details.format", formats.label || ""],
    ["album.details.size", size],
    ["album.details.uploaded", uploaded && Number.isFinite(Date.parse(uploaded)) ? calendarDate(uploaded) : ""],
    ["album.details.plays", plays],
  ].filter(([, value]) => value);
}

function albumChecks(album) {
  const tracks = album.tracks || [];
  const summary = state.albums.find(a => String(a.id) === String(album.id)) || album;
  const genres = [...new Set(tracks.flatMap(trackGenres))];
  const missingComposers = tracks.filter(t => !(t.composers || []).length).length;
  const composers = [...new Set(tracks.flatMap(t => t.composers || []))];
  return [
    {key: "genre", ok: tracks.length > 0 && tracks.every(t => trackGenres(t).length), value: genres.slice(0, 3).join(", ")},
    {key: "year", ok: Number(album.year) > 0, value: album.year ? String(album.year) : ""},
    {key: "cover", ok: Boolean(album.artwork)},
    {key: "artistImage", ok: Boolean(summary.artist_image)},
    {key: "composer", ok: tracks.length > 0 && !missingComposers, missingComposers, value: composers.slice(0, 2).join(", ")},
  ];
}

function albumSideCards(album, discs, formats) {
  const rows = albumDetailRows(album, discs, formats);
  const details = rows.length ? `<section class="album-side-card"><h2>${TagcastI18n.html("album.details.heading")}</h2><dl class="album-facts">${rows.map(([key, value]) => `<div><dt>${TagcastI18n.html(key)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl></section>` : "";
  const checks = albumChecks(album), open = checks.filter(check => !check.ok).length;
  const ids = shelfIds(album.id).join(",");
  const row = check => `<li class="album-check ${check.ok ? "ok" : "needs-work"}"><span class="album-check-icon" aria-hidden="true">${check.ok ? "✓" : "!"}</span><span class="album-check-text"><strong>${TagcastI18n.html(`album.checks.${check.key}`)}</strong>${check.ok ? (check.value ? ` · <span class="muted">${escapeHtml(check.value)}</span>` : "") : ` · <span>${check.missingComposers ? TagcastI18n.html("album.checks.missingTracks", {missing: check.missingComposers, total: album.tracks.length}) : TagcastI18n.html("album.checks.missing")}</span>`}</span>${!check.ok && live() && check.key !== "artistImage" ? `<button type="button" class="text-action" data-edit-album="${escapeHtml(ids)}">${TagcastI18n.html("album.checks.fix")}</button>` : ""}</li>`;
  const summary = open ? TagcastI18n.html("album.checks.toFix", {count: open}) : TagcastI18n.html("album.checks.allGood");
  return `${details}<section class="album-side-card"><h2>${TagcastI18n.html("album.checks.heading")} <span class="muted album-checks-summary">${summary}</span></h2><ul class="album-checks">${checks.map(row).join("")}</ul></section>`;
}

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {albumSideCards});
