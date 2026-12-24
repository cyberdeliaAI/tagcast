"use strict";

// The metadata editor: fields, name suggestions, per-track drafts and the question before leaving.

function common(items, key) {
  const values = [...new Set(items.map(i => i[key]))];
  return values.length === 1 ? values[0] : "";
}

function numberInputAttributes(key, value) {
  if (key !== "year") return 'min="0" max="9999" step="1"';
  // Allow an existing bad year to remain untouched while editing other metadata.
  const original = Number(value || 0);
  return `min="${Math.min(0, original)}" max="${Math.max(2050, original)}" step="1" data-original-year="${original}"`;
}

// "Change <field>" for a bulk checkbox; label is already escaped markup text.
const changeFieldLabel = label => TagcastI18n.html("editor.field.change", {field: TagcastI18n.trusted(label)});

// label and hint are escaped interface text (TagcastI18n.html); placeholder is plain text.
function field(name, label, value, options = {}) {
  const {type = "text", wide = false, hint = "", bulk = false, placeholder = ""} = options;
  return `<div class="field ${wide ? "wide" : ""}">${bulk ? `<label class="field-check"><input type="checkbox" aria-label="${changeFieldLabel(label)}" data-enable="${name}"> ${label}</label>` : `<span>${label}</span>`}<input aria-label="${label}" name="${name}" type="${type}" value="${escapeHtml(value || "")}" ${type === "number" ? numberInputAttributes(name, value) : 'maxlength="1000"'} placeholder="${escapeHtml(placeholder)}" ${bulk ? "disabled" : ""}>${hint ? `<small>${hint}</small>` : ""}</div>`;
}

function albumArtistField(albums, bulk) {
  const various = albums.every(a => a.artist_id === 0 && a.artist === "Various Artists");
  const value = various ? "" : common(albums, "artist");
  const label = TagcastI18n.html("editor.field.albumArtist");
  return `<div class="field wide">${bulk ? `<label class="field-check"><input type="checkbox" aria-label="${changeFieldLabel(label)}" data-enable="artist"> ${label}</label>` : `<span>${label}</span>`}${artistChoiceInput(`aria-label="${label}" name="artist" type="text" maxlength="1000" value="${escapeHtml(value)}" placeholder="${TagcastI18n.html("editor.field.albumArtistPlaceholder")}" ${bulk || various ? "disabled" : ""} ${various ? "hidden" : ""}`, bulk || various)}<label class="checkline"><input type="checkbox" id="album-various-artists" ${various ? "checked" : ""} ${bulk ? "disabled" : ""}> Various Artists</label><small>${TagcastI18n.html("editor.field.albumArtistHint")}</small><small id="album-various-artists-note" role="status" hidden>${TagcastI18n.html("editor.field.variousArtistsNote")}</small></div>`;
}

// Reuse already loaded names; only a small matching list enters the DOM.
const editorArtistChoices = {albums: null, names: null, labels: null, indexes: new Map(), values: [], input: null, results: [], active: -1, details: null, draft: null};

// Interface text keys of the name suggestions, per kind of name.
const editorChoiceTexts = {
  artist: {show: "editor.choices.showArtists", menu: "editor.choices.existingArtists", choose: "editor.choices.chooseArtist", none: "editor.choices.noArtist"},
  genre: {show: "editor.choices.showGenres", menu: "editor.choices.existingGenres", choose: "editor.choices.chooseGenre", none: "editor.choices.noGenre"},
  composer: {show: "editor.choices.showComposers", menu: "editor.choices.existingComposers", choose: "editor.choices.chooseComposer", none: "editor.choices.noComposer"}};
const editorChoiceText = kind => editorChoiceTexts[kind === "genre" || kind === "composer" ? kind : "artist"];

function artistChoiceInput(attributes, disabled = false, kind = "artist") {
  return `<span class="artist-choice"><input ${attributes} role="combobox" aria-autocomplete="list" aria-controls="editor-artist-names" aria-expanded="false" data-artist-suggestions data-editor-choice-kind="${kind}" autocomplete="off"><button type="button" class="artist-choice-toggle" data-artist-choices-toggle aria-label="${TagcastI18n.html(editorChoiceText(kind).show)}" aria-haspopup="listbox" aria-controls="editor-artist-names" ${disabled ? "disabled" : ""}>▾</button></span>`;
}

function applyEditorNames(names) {
  state.editorNames = {genres: Array.isArray(names?.genres) ? names.genres : [],
    composers: Array.isArray(names?.composers) ? names.composers : []};
  resetEditorArtistChoices();
}

function closeEditorArtistChoices() {
  editorArtistChoices.input?.setAttribute("aria-expanded", "false");
  editorArtistChoices.input?.removeAttribute("aria-activedescendant");
  Object.assign(editorArtistChoices, {input: null, results: [], active: -1, details: null, draft: null});
  $("#editor-artist-names").hidden = true;
}

function resetEditorArtistChoices() {
  closeEditorArtistChoices();
  Object.assign(editorArtistChoices, {albums: null, names: null, labels: null, indexes: new Map(), values: []});
  $("#editor-artist-names").innerHTML = "";
}

function fillEditorArtistChoices(input, all = false) {
  if (!editing || !$("#editor").open || state.loading || input.disabled || input.hidden
      || !input.matches?.("[data-artist-suggestions]") || !input.closest("#metadata-form")) return;
  if (editorArtistChoices.input !== input) closeEditorArtistChoices();
  const kind = input.dataset?.editorChoiceKind || "artist";
  if (editorArtistChoices.albums !== state.albums || editorArtistChoices.names !== state.artistNames
      || editorArtistChoices.labels !== state.editorNames) {
    editorArtistChoices.indexes.clear(); editorArtistChoices.albums = state.albums;
    editorArtistChoices.names = state.artistNames; editorArtistChoices.labels = state.editorNames;
  }
  if (!editorArtistChoices.indexes.has(kind)) {
    const names = new Set(kind === "genre" ? state.editorNames.genres
      : kind === "composer" ? state.editorNames.composers : state.artistNames);
    if (kind === "artist") for (const album of state.albums) for (const artist of albumArtistEntries(album)) names.add(artist.name);
    // Fully loaded details also support old local servers and the preview; never load more.
    if (kind !== "artist" || !live()) for (const album of state.details.values()) for (const track of album.tracks) {
      if (kind === "genre") for (const name of trackGenres(track)) names.add(name);
      else if (kind === "composer") for (const name of track.composers || []) names.add(name);
      else { names.add(track.artist); for (const credit of creditValues(track)) names.add(credit.name); }
    }
    const maximum = kind === "genre" ? 200 : 1000;
    editorArtistChoices.indexes.set(kind, [...names].filter(name => typeof name === "string" && name.trim() && [...name].length <= maximum)
      .sort((a, b) => a.localeCompare(b)).map(name => ({name, folded: name.toLocaleLowerCase()})));
  }
  editorArtistChoices.values = editorArtistChoices.indexes.get(kind);
  const query = all ? "" : input.value.trim().toLocaleLowerCase(), matches = [];
  for (const entry of editorArtistChoices.values) {
    if (entry.folded.includes(query)) matches.push(entry.name);
    if (matches.length === 40) break;
  }
  Object.assign(editorArtistChoices, {input, results: matches, active: -1, details: state.details, draft: editing});
  const menu = $("#editor-artist-names"), texts = editorChoiceText(kind);
  menu.setAttribute("aria-label", TagcastI18n.text(texts.menu));
  menu.innerHTML = matches.map((name, index) => `<button type="button" role="option" aria-selected="false" tabindex="-1" id="editor-artist-choice-${index}" data-artist-choice="${index}">${escapeHtml(name)}</button>`).join("")
    + `<p class="muted">${TagcastI18n.html(matches.length === 40 ? "editor.choices.limit" : matches.length ? texts.choose : texts.none)}</p>`;
  input.removeAttribute("aria-activedescendant"); input.setAttribute("aria-expanded", "true");
  menu.hidden = false; menu.scrollTop = 0;
  positionEditorArtistChoices(input, menu);
}

function positionEditorArtistChoices(input, menu) {
  const anchor = input.getBoundingClientRect(), width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
  const below = height - anchor.bottom - 8, above = anchor.top - 8, down = below >= Math.min(240, above);
  menu.style.width = `${Math.max(0, Math.min(anchor.width, width - 16))}px`;
  menu.style.maxHeight = `${Math.max(60, Math.min(240, down ? below : above))}px`;
  menu.style.left = `${Math.max(8, Math.min(anchor.left, width - anchor.width - 8))}px`;
  menu.style.top = `${Math.max(8, down ? anchor.bottom + 4 : anchor.top - menu.getBoundingClientRect().height - 4)}px`;
}

function chooseEditorArtist(index) {
  const choices = editorArtistChoices, input = choices.input, name = choices.results[index];
  if (!name || !input?.isConnected || input.disabled || input.hidden || state.loading || !$("#editor").open
      || choices.details !== state.details || choices.draft !== editing) { closeEditorArtistChoices(); return; }
  const labels = input.closest(".genre-input");
  if (labels) {
    try {
      const values = getGenres(labels);
      if (!values.some(value => value.toLocaleLowerCase() === name.toLocaleLowerCase())) setGenres(labels, [...values, name]);
      else genreValidation(labels, "");
      input.value = ""; showTrackGenres();
    } catch (error) { toast(TagcastI18n.errorText(error)); return; }
  } else {
    input.value = name;
    input.dispatchEvent(new Event("input", {bubbles: true}));
  }
  input.focus(); closeEditorArtistChoices();
}

for (const type of ["focusin", "input"]) document.addEventListener(type, event => {
  if (event.target.matches?.("[data-artist-suggestions]")) fillEditorArtistChoices(event.target);
  else if (type === "focusin" && !event.target.closest?.("#editor-artist-names")) closeEditorArtistChoices();
});
document.addEventListener("pointerdown", event => {
  if (event.target.closest?.("[data-artist-choice], [data-artist-choices-toggle]")) event.preventDefault();
});
document.addEventListener("click", event => {
  const toggle = event.target.closest("[data-artist-choices-toggle]"), choice = event.target.closest("[data-artist-choice]");
  if (toggle) { const input = toggle.closest(".artist-choice").querySelector("input"); input.focus(); fillEditorArtistChoices(input, true); }
  else if (choice) chooseEditorArtist(Number(choice.dataset.artistChoice));
  else if (!event.target.closest("[data-artist-suggestions], #editor-artist-names")) closeEditorArtistChoices();
});
function editorArtistChoiceKey(event) {
  if (event.defaultPrevented) return true;
  const input = event.target;
  if (!input.matches?.("[data-artist-suggestions]")) return;
  const choices = editorArtistChoices, opened = choices.input === input && !$("#editor-artist-names").hidden;
  if (["Escape", "Tab"].includes(event.key)) {
    if (opened && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
    closeEditorArtistChoices(); return opened && event.key === "Escape";
  }
  if (event.key === "Enter" && opened && choices.active >= 0) {
    event.preventDefault(); chooseEditorArtist(choices.active); return true;
  }
  if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
  event.preventDefault();
  if (!opened) fillEditorArtistChoices(input);
  if (!choices.results.length) return true;
  choices.active = event.key === "ArrowDown" ? (choices.active + 1) % choices.results.length
    : (choices.active < 0 ? choices.results.length - 1 : (choices.active - 1 + choices.results.length) % choices.results.length);
  const id = `editor-artist-choice-${choices.active}`;
  input.setAttribute("aria-activedescendant", id);
  for (const [index, option] of [...$("#editor-artist-names").querySelectorAll("[data-artist-choice]")].entries()) option.setAttribute("aria-selected", String(index === choices.active));
  $(`#${id}`)?.scrollIntoView({block: "nearest"});
  return true;
}
document.addEventListener("keydown", editorArtistChoiceKey);
window.addEventListener("scroll", event => { if (!event.target.closest?.("#editor-artist-names, .artist-choice")) closeEditorArtistChoices(); }, true);
window.addEventListener("resize", closeEditorArtistChoices);

function syncAlbumArtistControls() {
  if (!editing || editing.albumFieldsLocked) return;
  const form = $("#metadata-form"), box = $("#album-various-artists");
  if (!form || !box) return;
  const enabled = !editing.bulk || Boolean(form.querySelector('[data-enable="artist"]')?.checked);
  box.disabled = !enabled;
  // Match the native clearing rule in buildReview; keep hidden credit drafts intact.
  const clearsCredits = live() && enabled && box.checked && (editing.bulk || editing.dirty.has("artist"));
  const credits = form.querySelector('[data-credit-editor="album-credits"]');
  if (credits) credits.hidden = clearsCredits;
  $("#album-various-artists-note").hidden = !clearsCredits;
  const input = form.elements.namedItem("artist");
  if (input) {
    input.hidden = box.checked; input.disabled = !enabled || box.checked;
    const wrapper = input.closest?.(".artist-choice"), toggle = wrapper?.querySelector("[data-artist-choices-toggle]");
    if (wrapper) wrapper.hidden = box.checked;
    if (toggle) toggle.disabled = input.disabled;
    closeEditorArtistChoices();
  }
}

async function openEditor(ids, {onlineSuggestions = true, canOpen} = {}) {
  if (opening) return;
  const chosen = ids.map(id => state.albums.find(a => String(a.id) === String(id))).filter(Boolean);
  if (!chosen.length) return;
  // All discs of one set are edited as one album; each disc is still saved as its own album.
  const set = chosen.length > 1 ? discSet(chosen[0]) : null;
  const whole = Boolean(set && set.length === chosen.length && set.every(d => chosen.includes(d)));
  if (chosen.length > 1 && !whole && (!state.artist || chosen.some(a => !albumHasArtist(a, state.artist)))) {
    toast(TagcastI18n.text("editor.open.oneArtist")); return;
  }
  let albums;
  const loadRequest = libraryLoadRequest;
  const current = stillCurrent(null, {when: () => loadRequest === libraryLoadRequest});
  opening = true; document.body.classList.add("busy");
  try {
    albums = await albumDetails(chosen.map(a => String(a.id)));
  } catch (error) {
    if (error.status === 401) { state.connection.connected = false; updateChrome(); }
    toast(TagcastI18n.text("editor.open.failed", {error: TagcastI18n.errorText(error)})); return;
  } finally { opening = false; document.body.classList.remove("busy"); }
  if (!current()) {
    toast(TagcastI18n.text("editor.open.libraryChanged")); return;
  }
  if (canOpen && !canOpen()) return;
  if (albums.length !== chosen.length) { toast(TagcastI18n.text("editor.open.albumMissing")); return; }
  if (whole) albums.sort((a, b) => (a.disc || 0) - (b.disc || 0));
  const album = albums[0], bulk = albums.length > 1 && !whole, single = !bulk;
  const combineSets = live() && Boolean(state.connection.combine_sets);
  const editableAlbums = albums.filter(a => !albumMetadataBlocked(a, combineSets));
  const albumFieldsLocked = !editableAlbums.length;
  const albumTargets = albumFieldsLocked ? albums : editableAlbums;
  const combinedNote = combineSets ? "combined.editorNote" : albumFieldsLocked ? "combined.editorOff"
    : editableAlbums.length < albums.length ? "combined.editorMixed" : "";
  editing = {ids: albums.map(a => String(a.id)), originals: structuredClone(albums), trackPatches: {}, bulk, set: whole,
    combineSets, albumFieldsLocked, tab: "album", dirty: new Set()};
  resetEditorArtistChoices();
  const allTracks = albums.flatMap(a => a.tracks);
  // Two discs of one set with one disc number would no longer be a set.
  const sameSet = bulk && editableAlbums.some(a => (discSet(a) || []).filter(d => editing.ids.includes(String(d.id))).length > 1);
  const mixed = key => whole && !common(albums, key) && albums.some(a => a[key]) ? {placeholder: TagcastI18n.text("editor.field.mixedDiscs")} : {};
  const noGenre = TagcastI18n.html("editor.track.noGenre");
  const trackRow = t => `<tr data-row="${escapeHtml(t.id)}"><td>${live() ? `<button type="button" class="play" data-play="${escapeHtml(t.id)}" aria-label="${TagcastI18n.html("editor.track.play", {title: t.title})}">▶</button>` : ""}${escapeHtml(displayedTrackNumber(t) || "–")}</td><td>${escapeHtml(t.title)}${t.composers?.length ? `<small class="track-composer">${escapeHtml(t.composers.join(", "))}</small>` : ""}</td><td>${t.year || "–"} / <span data-genre-cell="${escapeHtml(t.id)}" class="${hasCombined(t.genres) ? "combined" : ""}">${genresText(t.genres) ? escapeHtml(genresText(t.genres)) : noGenre}</span></td><td><button type="button" class="track-edit" data-track="${escapeHtml(t.id)}">${TagcastI18n.html("editor.track.edit")}</button></td></tr>`;
  const displayDiscs = albumDisplayDiscs(albums);
  const trackRows = whole || displayDiscs.length > 1 ? displayDiscs.map(a => `<tr class="disc-row"><td colspan="4">${sourceDiscLabel(a)}</td></tr>${a.tracks.map(trackRow).join("")}`).join("") : album.tracks.map(trackRow).join("");
  const editorTabs = bulk ? "" : `<div id="editor-tabs" class="favourites-tabs editor-tabs" role="tablist" aria-label="${TagcastI18n.html("editor.tabs.label")}"><button type="button" id="editor-tab-album" role="tab" data-editor-tab="album" aria-selected="true" aria-controls="editor-album-panel" tabindex="0">${TagcastI18n.html("editor.editAlbum")}</button><button type="button" id="editor-tab-tracks" role="tab" data-editor-tab="tracks" aria-selected="false" aria-controls="editor-tracks-panel" tabindex="-1">${TagcastI18n.html("editor.tabs.tracks")} <span>${allTracks.length}</span></button></div>`;
  const trackPanel = bulk ? '<div id="track-inline"></div>' : `<section id="editor-tracks-panel" role="tabpanel" aria-labelledby="editor-tab-tracks" hidden><div class="tracks-heading"><h3>${TagcastI18n.html("editor.tracks.heading")} <span class="muted">(${allTracks.length})</span></h3><span class="muted">${TagcastI18n.html("editor.tracks.choose")}</span></div><div class="editor-track-workspace"><div class="editor-track-list"><table class="track-table"><thead><tr><th>#</th><th>${TagcastI18n.html("editor.tracks.columnTitle")}</th><th>${TagcastI18n.html("editor.tracks.columnYearGenre")}</th><td></td></tr></thead><tbody>${trackRows}</tbody></table></div><div id="track-inline"><p class="empty">${TagcastI18n.html("editor.tracks.empty")}</p></div></div></section>`;
  const eyebrow = whole ? TagcastI18n.html("editor.eyebrow.set", {count: albums.length}) : TagcastI18n.html(bulk ? "editor.eyebrow.bulk" : "editor.eyebrow.album");
  const help = TagcastI18n.html("editor.help.album"), dot = ' <span aria-hidden="true">·</span> ';
  const discText = whole ? TagcastI18n.html("library.disc.count", {count: albums.length})
    : discLabel(album) ? escapeHtml(discLabel(album)) : album.disc ? TagcastI18n.html("common.disc", {disc: album.disc}) : TagcastI18n.html("editor.header.discUnknown");
  const combined = allTracks.filter(t => hasCombined(t.genres));
  const scope = whole ? TagcastI18n.html("editor.scope.set", {count: albums.length}) : bulk ? TagcastI18n.html("editor.scope.bulk", {count: albums.length}) : TagcastI18n.html("editor.scope.album");
  const sources = bulk ? `<aside class="sources"><div class="eyebrow">${TagcastI18n.html("editor.selection.eyebrow")}</div><h3>${TagcastI18n.html("editor.selection.heading")}</h3>` + albums.map(a => `<p class="muted">${escapeHtml(a.name)}${discLabel(a) ? ` · ${escapeHtml(discLabel(a))}` : ""}</p>`).join("") + `<div class="year-note"><strong>${TagcastI18n.html("editor.selection.lookupHeading")}</strong>${TagcastI18n.html("editor.selection.lookupNote")}</div></aside>` : lookupPanel(album);
  $("#editor-content").innerHTML = `<div class="editor-scroll"><div class="editor-fields"><div class="dialog-heading"><div><div class="eyebrow">${eyebrow}</div><h2 id="editor-title">${TagcastI18n.html(bulk ? "editor.heading.bulk" : "editor.editAlbum")}</h2></div><div class="dialog-heading-actions"><button type="button" class="button small help-trigger" data-help-context="editing" aria-label="${help}" title="${help}">?</button><button class="close" data-close="editor" aria-label="${TagcastI18n.html("editor.close")}">×</button></div></div><div class="album-header">${bulk || !live() ? cover(album, true) : `<button class="cover-button" id="change-cover" title="${TagcastI18n.html("editor.cover.changeTitle")}">${cover(album, true)}<span>${TagcastI18n.html("editor.cover.change")}</span></button>`}<div><h3>${bulk ? TagcastI18n.html("editor.bulk.heading", {count: albums.length, artist: state.artist || album.artist}) : escapeHtml(album.name)}</h3><div class="muted">${escapeHtml(album.artist)}${dot}${TagcastI18n.html("editor.header.tracks", {count: allTracks.length})}${whole || !bulk ? `${dot}${discText}` : ""}${!bulk && !whole && discSet(album) ? ` <button class="text-action" data-edit-set="${escapeHtml(album.id)}">${TagcastI18n.html("editor.header.editSet", {count: discSet(album).length})}</button>` : ""}</div><div class="header-actions"><span class="pill">${TagcastI18n.html(live() ? "editor.header.live" : "editor.header.sample")}</span>${live() && single ? `<button class="text-action" data-play-album>${TagcastI18n.html("editor.header.playAlbum")}</button>${album.artist_id ? `<button class="text-action" id="change-artist-image">${avatar(album.artist, album.artist_image)}${TagcastI18n.html("editor.header.artistImage")}</button>` : ""}` : ""}</div></div></div>${editorTabs}<div class="edit-layout" id="editor-layout"><form id="metadata-form"><section id="editor-album-panel" ${bulk ? "" : 'role="tabpanel" aria-labelledby="editor-tab-album"'}>${combinedNote ? `<p class="warn-box">${TagcastI18n.html(combinedNote)}</p>` : ""}<div class="fields">${bulk ? "" : field("name", TagcastI18n.html("editor.field.albumTitle"), whole ? common(albums, "name") : album.name, {wide: true, ...mixed("name")})}${albumArtistField(albumTargets, bulk)}${creditsField(albumTargets[0], {album: true, bulk: bulk || !albumTargets.every(a => sameValue(a.credits || [], albumTargets[0].credits || [])), mixed: !albumTargets.every(a => sameValue(a.credits || [], albumTargets[0].credits || []))})}${field("year", TagcastI18n.html("editor.field.releaseYear"), common(albumTargets, "year"), {type: "number", bulk, hint: TagcastI18n.html("editor.field.releaseYearHint"), ...mixed("year")})}${whole || sameSet ? "" : field("disc", TagcastI18n.html("editor.field.discNumber"), common(albumTargets, "disc"), {type: "number", bulk})}${genreField("genres", TagcastI18n.html("editor.field.genres"), allTracks.every(t => sameValue(t.genres, allTracks[0].genres)) ? allTracks[0].genres : [], {bulk, mixed: !allTracks.every(t => sameValue(t.genres, allTracks[0].genres)), hint: TagcastI18n.html("editor.field.genresHint")})}${combined.length ? `<p class="genre-note wide">${TagcastI18n.html("editor.genres.combinedNote", {count: combined.length, example: combined[0].genres.find(g => g.includes(";"))})} <button type="button" class="text-action" data-split-album-genres>${TagcastI18n.html("editor.genres.split")}</button></p>` : ""}${genreField("composers", TagcastI18n.html("editor.field.composers"), allTracks.every(t => sameValue(t.composers, allTracks[0].composers)) ? allTracks[0].composers : [], {bulk, ordered: false, noun: "composer", mixed: !allTracks.every(t => sameValue(t.composers, allTracks[0].composers)), hint: TagcastI18n.html("editor.field.composersHint")})}</div><label class="checkline"><input type="checkbox" id="track-years"> ${TagcastI18n.html("editor.field.trackYears")}</label><div class="scope-note">${scope}</div></section>${trackPanel}</form>${sources}</div></div>
    <div class="editor-secondary-actions"><span class="muted">${TagcastI18n.html(live() ? "editor.footer.live" : "editor.footer.demo")}</span><button class="button" data-close="editor">${TagcastI18n.html("common.cancel")}</button>${bulk ? "" : `<button class="button" id="next-album" ${nextAlbumId(album.id) ? "" : "disabled"}>${TagcastI18n.html("editor.footer.nextAlbum")}</button>`}</div></div>
    <div class="editor-review-action"><button class="button primary" id="review-button">${TagcastI18n.html("editor.footer.review")}</button></div>`;
  if (albumFieldsLocked) {
    for (const key of ["name", "artist", "year", "disc"]) {
      const input = $("#metadata-form").elements.namedItem(key); if (input) input.disabled = true;
    }
    const artistToggle = $("#metadata-form").elements.namedItem("artist")?.closest?.(".artist-choice")
      ?.querySelector("[data-artist-choices-toggle]");
    if (artistToggle) artistToggle.disabled = true;
    $("#album-various-artists").disabled = true;
    $("#track-years").disabled = true;
    const credits = $("#metadata-form").querySelector('[data-credit-editor="album-credits"]');
    if (credits) { credits.classList.add("disabled"); for (const input of credits.querySelectorAll("input,button,select")) input.disabled = true; }
    for (const input of $("#editor-album-panel").querySelectorAll("[data-enable]")) {
      if (["name", "artist", "year", "disc", "credits"].includes(input.dataset.enable)) input.disabled = true;
    }
  }
  $("#metadata-form").addEventListener("submit", e => e.preventDefault());
  // A mixed disc-set year is a blank placeholder, not an instruction to clear tracks.
  $("#track-years").checked = metadataEditingDefaults.applyYearToTracks && !bulk
    && albums.every(a => a.year === album.year) && !albumFieldsLocked;
  const various = albumTargets.map(a => a.artist_id === 0 && a.artist === "Various Artists");
  $("#album-various-artists").checked = various.every(Boolean);
  $("#album-various-artists").indeterminate = various.some(Boolean) && !various.every(Boolean);
  syncAlbumArtistControls();
  $("#editor").classList.remove("has-review-changes");
  $("#editor").showModal();
  sizeMetadataEditor();
  scheduleEditorReviewState();
  if (!bulk) setEditorTab("album");
  if (typeof renderHealthRun === "function") renderHealthRun();
  if (!bulk && onlineSuggestions) startLookups(album);
}

function setEditorTab(tab, focus = false, {loadLyrics = true} = {}) {
  if (!editing || editing.bulk || !["album", "tracks"].includes(tab) || !$("#editor").open) return;
  closeEditorArtistChoices();
  editing.tab = tab;
  if (tab === "tracks") editing.deferTrackLyrics = !loadLyrics;
  for (const kind of ["album", "tracks"]) {
    const selected = kind === tab, button = $(`#editor-tab-${kind}`);
    button.setAttribute("aria-selected", String(selected));
    button.setAttribute("tabindex", selected ? "0" : "-1");
    $(`#editor-${kind}-panel`).hidden = !selected;
  }
  $("#editor-layout").classList.toggle("editing-tracks", tab === "tracks");
  const sources = $("#editor .sources");
  if (sources) sources.hidden = tab === "tracks";
  const help = $("#editor .help-trigger");
  if (help) {
    help.dataset.helpContext = tab === "tracks" ? "editing-tracks" : "editing";
    help.setAttribute("aria-label", TagcastI18n.text(tab === "tracks" ? "editor.help.tracks" : "editor.help.album"));
    help.title = TagcastI18n.text(tab === "tracks" ? "editor.help.tracks" : "editor.help.album");
  }
  if (tab === "tracks" && loadLyrics && typeof renderLyrics === "function") renderLyrics();
  if (focus) $(`#editor-tab-${tab}`).focus({preventScroll: true});
}

function readNumber(value) {
  if (value === "") return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw editorFailure("errors.editor.number_range");
  return n;
}

// The error message stays English; show it with TagcastI18n.errorText(error).
function readYear(value) {
  const n = Number(value || 0);
  if (!Number.isInteger(n) || (n !== 0 && (n < 1800 || n > 2050))) {
    throw editorFailure("errors.editor.year_range");
  }
  return n;
}

function readMetadataNumber(key, value, before) {
  if (key !== "year") return readNumber(value);
  return Number(value || 0) === before ? before : readYear(value);
}

function validateYearInput(input) {
  let message = "";
  try { readMetadataNumber("year", input.value, Number(input.dataset.originalYear)); }
  catch (error) { message = TagcastI18n.errorText(error); }
  input.setCustomValidity?.(message);
}

function stashTrack() {
  const pane = $("#track-inline");
  if (pane?.dataset.track) editing.trackPatches[pane.dataset.track] = readTrackDraft(pane, true);
}

function readTrackDraft(pane, commit) {
  const original = editing.activeTrack || editing.originals.flatMap(a => a.tracks).find(t => String(t.id) === pane.dataset.track);
  const data = {};
  for (const input of pane.querySelectorAll("input[data-key]")) {
    if (input.disabled) continue;
    if (input.dataset.key === "year" && input.validity?.badInput) {
      throw editorFailure("errors.editor.year_range");
    }
    data[input.dataset.key] = input.type === "number" ? readMetadataNumber(input.dataset.key, input.value, original[input.dataset.key]) : input.value.trim();
  }
  const genres = pane.querySelector('[data-genres="track-genres"]');
  if (genres) data.genres = draftGenres(genres, commit);
  const composers = pane.querySelector('[data-genres="track-composers"]');
  if (composers) data.composers = draftGenres(composers, commit);
  const credits = pane.querySelector('[data-credit-editor="track-credits"]');
  if (credits && (credits.dataset.dirty === "true" || editing.trackPatches[pane.dataset.track]?.credits)) data.credits = readCredits(credits, commit);
  if (!data.title) throw editorFailure("errors.editor.track_title_empty");
  return Object.fromEntries(Object.entries(data).filter(([key, value]) => !sameValue(originalFieldValue(original, key), value)));
}

function editTrack(id, {loadLyrics = true, scrollBehavior = "smooth", focusTitle = false} = {}) {
  try { stashTrack(); } catch (error) { toast(TagcastI18n.errorText(error)); return; }
  showTrackGenres();
  const album = editing.originals.find(a => a.tracks.some(t => String(t.id) === id));
  const original = album?.tracks.find(t => String(t.id) === id);
  if (!original) return;
  const numberLocked = albumMetadataBlocked(album, editing.combineSets);
  setEditorTab("tracks", false, {loadLyrics});
  editing.activeTrack = original;
  const track = {...original, ...(editing.trackPatches[id] || {})};
  const pane = $("#track-inline"); pane.dataset.track = id;
  const fields = [["title", "editor.track.titleField", "text"], ["artist", "editor.track.artistField", "text"], ["year", "editor.track.yearField", "number"], ["track", "editor.track.numberField", "number"]];
  pane.innerHTML = `<div class="track-inline"><h3>${TagcastI18n.html("editor.track.heading", {number: displayedTrackNumber(original), title: original.title})}</h3>${numberLocked && !editing.combineSets ? `<p class="warn-box">${TagcastI18n.html("combined.editorOff")}</p>` : ""}<div class="fields">${fields.map(([key, labelKey, type]) => {
    const label = TagcastI18n.html(labelKey);
    return `<label class="field ${key === "title" ? "wide" : ""}"><span>${label}</span>${key === "artist" ? artistChoiceInput(`data-key="artist" aria-label="${label}" type="text" maxlength="1000" value="${escapeHtml(track.artist || "")}" placeholder="${TagcastI18n.html("editor.choices.findArtist")}"`) : `<input data-key="${key}" ${key === "track" && numberLocked ? "disabled" : ""} aria-label="${label}" type="${type}" ${type === "number" ? numberInputAttributes(key, original[key]) : 'maxlength="1000"'} value="${escapeHtml((key === "track" && numberLocked ? displayedTrackNumber(track) : track[key]) || "")}">`}</label>`;
  }).join("")}${genreField("track-genres", TagcastI18n.html("editor.track.genresField"), track.genres || [])}${creditsField(track)}</div><section id="track-lyrics" class="track-lyrics" hidden></section><p class="muted">${TagcastI18n.html("editor.track.note")}</p></div>`;
  if (loadLyrics) renderLyrics(lyricsSelection(original));
  for (const button of document.querySelectorAll("#editor-tracks-panel button[data-track]")) {
    button.setAttribute("aria-pressed", String(button.dataset.track === id));
    button.closest("tr")?.classList.toggle("editing-track", button.dataset.track === id);
  }
  if (focusTitle) pane.querySelector('[data-key="title"]').focus();
  else pane.scrollIntoView({block: "start", behavior: scrollBehavior});
}

function sharedEditorPatches(form, commit) {
  const albumPatch = {}, trackPatch = {};
  const editableAlbums = editing.originals.filter(a => !albumMetadataBlocked(a, editing.combineSets));
  const various = $("#album-various-artists");
  if (various?.checked && !various.disabled && (editing.bulk || editing.dirty.has("artist"))) {
    // Native ID 0 is unambiguous even if a regular artist is named Various Artists.
    // The demo's album artist IDs are placeholders; preview the name there instead.
    if (live()) albumPatch.artist_id = 0; else albumPatch.artist = "Various Artists";
  }
  for (const key of ["name", "artist", "year", "disc"]) {
    const input = form.elements.namedItem(key);
    if (!input || input.disabled || (!editing.bulk && !editing.dirty.has(key))) continue;
    const value = input.type === "number" ? readMetadataNumber(key, input.value, common(editableAlbums, key)) : input.value.trim();
    if (["name", "artist"].includes(key) && !value) throw editorFailure("errors.editor.album_fields_empty");
    if (editableAlbums.every(item => item[key] === value)) continue;
    albumPatch[key] = value;
  }
  const credits = form.querySelector('[data-credit-editor="album-credits"]');
  if (albumPatch.artist_id === 0) albumPatch.credits = [];
  else if (credits && !credits.classList.contains("disabled") && credits.dataset.dirty === "true") albumPatch.credits = readCredits(credits, commit);
  for (const key of ["genres", "composers"]) {
    const field = form.querySelector(`[data-genres="${key}"]`);
    if (field && !field.classList.contains("disabled") && (editing.bulk || editing.dirty.has(key) || field.querySelector("input")?.value?.trim())) {
      trackPatch[key] = draftGenres(field, commit);
    }
  }
  if ($("#track-years").checked) {
    if (form.elements.year.disabled) throw editorFailure("errors.editor.year_disabled");
    trackPatch.year = readYear(form.elements.year.value);
  }
  return {albumPatch, trackPatch};
}

function originalFieldValue(item, key) {
  return key === "credits" ? creditValues(item) : item[key];
}

function patchChangesRecord(item, patch) {
  return Object.entries(patch).some(([key, value]) => !sameValue(originalFieldValue(item, key), value));
}

// Inspect the same enabled fields and per-track overrides as Review, without
// committing typed labels, displaying validation errors or preparing a save.
function editorHasReviewChanges() {
  const {albumPatch, trackPatch} = sharedEditorPatches($("#metadata-form"), false);
  if (editing.originals.some(album => !albumMetadataBlocked(album, editing.combineSets)
      && patchChangesRecord(album, albumPatch))) return true;
  const pane = $("#track-inline"), current = pane?.dataset.track;
  const active = current ? readTrackDraft(pane, false) : {};
  if (!Object.keys(trackPatch).length) {
    return Object.keys(active).length > 0 || Object.entries(editing.trackPatches)
      .some(([id, patch]) => id !== current && Object.keys(patch).length > 0);
  }
  return editing.originals.some(album => album.tracks.some(track => {
    const patch = mergedEditorTrackPatch(trackPatch, String(track.id) === current ? active : editing.trackPatches[String(track.id)]);
    return patchChangesRecord(track, patch);
  }));
}

// Whether closing would lose edits. A default such as the preselected track-year option is no
// edit by itself, and a value typed back to what is stored needs no question.
function editorHasDraft() {
  if (!editing) return false;
  const track = $("#track-inline")?.dataset.track;
  const lyrics = track && [...trackLyrics.entries.values()].find(entry => entry.selection.track_id === track);
  if (lyrics && lyrics.draft !== null && lyrics.draft !== (lyrics.data?.native_text ?? "")) return true;
  if (!editing.touched && !editing.dirty.size && !Object.keys(editing.trackPatches).length
      && !$("#metadata-form").querySelector('[data-credit-editor][data-dirty="true"]')) return false;
  try { return Boolean($("#metadata-form").querySelector("input:invalid")) || editorHasReviewChanges(); }
  catch { return true; } // Incomplete input is still the user's work.
}

function confirmEditorLeave() {
  return !editorHasDraft() || confirm(TagcastI18n.text("editor.leaveConfirm"));
}

function requestCloseEditor() {
  if (confirmEditorLeave()) $("#editor").close();
}

function mergedEditorTrackPatch(shared, individual) {
  const patch = {...shared, ...individual};
  if (Object.hasOwn(patch, "credits")) delete patch.composers;
  return patch;
}

let editorReviewFrame = 0;
function scheduleEditorReviewState() {
  if (editorReviewFrame || !$("#editor").open || !globalThis.matchMedia?.("(max-width: 760px)").matches) return;
  editorReviewFrame = requestAnimationFrame(() => {
    editorReviewFrame = 0;
    if (!editing || !$("#editor").open) return;
    let changed;
    try { changed = Boolean($("#metadata-form").querySelector("input:invalid")) || editorHasReviewChanges(); }
    catch { changed = true; } // Incomplete edits still need the normal Review validation.
    const justPinned = changed && !$("#editor").classList.contains("has-review-changes");
    $("#editor").classList.toggle("has-review-changes", changed);
    if (justPinned) revealFocusedEditorControl();
  });
}

function sizeMetadataEditor() {
  const dialog = $("#editor"), viewport = window.visualViewport;
  if (!dialog.open || !viewport) return;
  dialog.style.setProperty("--editor-viewport-height", `${viewport.height}px`);
  dialog.style.setProperty("--editor-viewport-top", `${viewport.offsetTop}px`);
}
function revealFocusedEditorControl() {
  const control = document.activeElement;
  if (!control?.closest("#editor-layout")) return;
  const mobile = window.matchMedia("(max-width: 760px)").matches;
  const scroll = control.closest(mobile ? ".editor-scroll" : ".editor-fields");
  const visible = scroll.getBoundingClientRect(), field = control.getBoundingClientRect();
  const tabs = $("#editor-tabs")?.getBoundingClientRect();
  // The sticky tabs can cover a focused control that the browser considers visible.
  const underTabs = tabs && field.left < tabs.right && field.right > tabs.left;
  const top = (underTabs ? Math.max(visible.top, tabs.bottom) : visible.top) + 6;
  const bottom = visible.bottom - 6;
  if (field.top < top) scroll.scrollTop += field.top - top;
  else if (field.bottom > bottom) scroll.scrollTop += Math.min(field.bottom - bottom, field.top - top);
  if (editorArtistChoices.input === control) positionEditorArtistChoices(control, $("#editor-artist-names"));
}

$("#editor").addEventListener("focusin", event => {
  if (event.target.matches(":focus-visible")) requestAnimationFrame(revealFocusedEditorControl);
});
window.visualViewport?.addEventListener("resize", () => {
  sizeMetadataEditor();
  if ($("#editor").open) revealFocusedEditorControl();
});
window.visualViewport?.addEventListener("scroll", sizeMetadataEditor);
window.addEventListener("resize", scheduleEditorReviewState);
for (const event of ["input", "change", "click", "keydown", "focusout"]) {
  $("#editor").addEventListener(event, scheduleEditorReviewState);
}
for (const event of ["input", "change"]) {
  $("#editor").addEventListener(event, () => { if (editing) editing.touched = true; });
}
$("#editor").addEventListener("cancel", event => {
  if (event.target !== $("#editor")) return; // a file picker inside the editor reports its own cancel
  event.preventDefault(); requestCloseEditor();
});
// Browsers let a repeated Escape close a dialog even when its cancel event is refused, so a
// second "keep editing" would still lose the draft. Handle the key before it becomes a cancel.
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !$("#editor").open) return;
  const inside = event.target.closest?.("#editor");
  if (!inside && (event.target !== document.body || document.querySelectorAll("dialog[open]").length !== 1)) return;
  event.preventDefault(); requestCloseEditor();
});
