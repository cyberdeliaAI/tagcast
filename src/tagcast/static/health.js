"use strict";

// Health: the library's smart checks in one place. Counts use the Albums filter predicates on the
// loaded library. Meters use the same snapshot and count tracks, displayed albums or album artists.
const HEALTH_CHECKS = ["genre", "year", "artist_image", "cover", "composer", "combined", "small", "incomplete", "duplicates"];

const mutedHealthChecks = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem("tagcast-muted-health-checks") || "[]");
    return new Set(HEALTH_CHECKS.filter(key => Array.isArray(saved) && saved.includes(key)));
  } catch { return new Set(); }
})();

function healthChecks() {
  if (libraryCountsPending()) return [];
  const shelf = albumShelf();
  return HEALTH_CHECKS.filter(key => !mutedHealthChecks.has(key)).map(key => ({key, label: TagcastI18n.text(FILTERS[key][0]), count: shelf.filter(FILTERS[key][1]).length}));
}

// The sidebar badge: how many checks currently report a problem.
function updateHealthBadge() {
  const badge = $("#health-count"), count = healthChecks().filter(check => check.count > 0).length;
  badge.hidden = !count;
  badge.textContent = count ? TagcastI18n.number(count) : "";
  badge.title = count ? TagcastI18n.text("health.badge", {count}) : "";
  if (count) badge.setAttribute("aria-label", badge.title); else badge.removeAttribute("aria-label");
}

function healthCheckRow(check, total) {
  const share = total ? Math.min(100, check.count / total * 100) : 0;
  const status = check.count ? TagcastI18n.html("health.check.albums", {count: check.count}) : TagcastI18n.html("health.check.passed");
  return `<li class="health-check${check.count ? " needs-work" : " passed"}">
    <span class="health-check-label">${escapeHtml(check.label)}</span>
    <span class="health-check-status">${status}</span>
    <span class="health-check-bar" aria-hidden="true"><span style="width:${share}%"></span></span>
    ${check.count ? `<button type="button" class="text-action" data-health="${check.key}" aria-label="${TagcastI18n.html("health.check.open", {label: check.label})}">${TagcastI18n.html("health.check.show")}</button>${typeof healthWorkControls === "function" ? healthWorkControls(check) : ""}` : "<span></span>"}</li>`;
}

function libraryHealthMeters(shelf) {
  const health = {genre: {missing: 0}, combined: {missing: 0}, cover: {missing: 0},
    year: {missing: 0, total: shelf.length}};
  let tracks = 0;
  for (const album of shelf) {
    tracks += album.track_count;
    health.genre.missing += album.no_genre;
    health.combined.missing += album.combined_genres;
    health.cover.missing += album.no_cover;
    if (FILTERS.year[1](album)) health.year.missing += 1;
  }
  for (const key of ["genre", "combined", "cover"]) health[key].total = tracks;
  const artists = artistGroups().filter(([name]) => name !== "Various Artists");
  health.artist_image = {missing: artists.filter(noArtistImage).length, total: artists.length};
  return health;
}

function renderHealth() {
  updateHealthBadge();
  if (state.screen !== "health") return;
  const checks = healthChecks(), total = albumShelf().length, open = checks.filter(check => check.count > 0).length;
  const head = `<header class="page-intro page-head"><h1>${TagcastI18n.html("health.heading")}<span>.</span></h1>
    <span class="page-head-count">${libraryCountsPending() ? "" : TagcastI18n.html(!checks.length ? "health.noneEnabled" : open ? "health.summary" : "health.summaryClear", {count: open})}</span></header>`;
  const choosing = $("#health-library .health-options")?.open;
  const options = `<details class="health-options"${choosing ? " open" : ""}><summary>${TagcastI18n.html("health.chooseChecks")}</summary>
    ${HEALTH_CHECKS.map(key => `<label><input type="checkbox" data-health-toggle="${key}" ${mutedHealthChecks.has(key) ? "" : "checked"}> ${TagcastI18n.html(FILTERS[key][0])}</label>`).join("")}</details>`;
  const list = libraryCountsPending() ? `<div class="empty" role="status"><span class="spinner"></span>${TagcastI18n.html("library.empty.loading")}</div>`
    : `<section class="card health-card"><h2>${TagcastI18n.html("health.checks.heading")}</h2>${options}<p class="muted">${TagcastI18n.html("health.checks.intro")}</p><ul class="health-checks">${checks.map(check => healthCheckRow(check, total)).join("")}</ul></section>`;
  const meters = live() && !libraryCountsPending() ? healthCard(libraryHealthMeters(albumShelf())) : "";
  $("#health-library").innerHTML = head + `<div class="health-layout">${list}${meters}</div>`;
  if (typeof renderFixLater === "function") renderFixLater();
}

$("#health-library").addEventListener("change", event => {
  const key = event.target.dataset.healthToggle;
  if (!HEALTH_CHECKS.includes(key)) return;
  if (event.target.checked) mutedHealthChecks.delete(key);
  else mutedHealthChecks.add(key);
  try { localStorage.setItem("tagcast-muted-health-checks", JSON.stringify([...mutedHealthChecks])); } catch {}
  renderHealth();
  $("#health-library .health-options").open = true;
  $(`[data-health-toggle="${key}"]`).focus({preventScroll: true});
});

function showHealth() {
  showScreen("health");
  renderHealth();
  window.scrollTo?.({top: 0});
}
$("#show-health").addEventListener("click", showHealth);
TagcastI18n.subscribe(() => { renderHealth(); renderServiceStatus(); });
