"use strict";

// Review: the changes of a draft, field by field, and applying them to the view.

function buildReview() {
  try {
    try { stashTrack(); }
    catch (error) { setEditorTab("tracks"); throw error; }
    const form = $("#metadata-form");
    if (form.checkValidity?.() === false) {
      const invalid = form.querySelector(":invalid");
      setEditorTab(invalid?.closest("#editor-tracks-panel") ? "tracks" : "album");
    }
    if (!form.reportValidity()) return;
    const {albumPatch, trackPatch} = sharedEditorPatches(form, true);
    const changes = [];
    function diff(kind, item, patch, album) {
      const fields = Object.fromEntries(Object.entries(patch).filter(([key, value]) => !sameValue(originalFieldValue(item, key), value)).map(([key, value]) => [key, {before: originalFieldValue(item, key), after: value}]));
      const disc = editing.set && kind === "album" ? ` · Disc ${item.disc || "?"}` : "";
      if (fields.artist_id) {
        fields.artist_id.before_name = item.artist === "Various Artists" ? "Various Artists (named artist)" : item.artist;
        fields.artist_id.after_name = "Various Artists";
      }
      if (Object.keys(fields).length) changes.push({kind, id: item.id, albumId: album.id, label: (item.name || item.title) + disc, fields,
        ...(live() ? {libraryView: {combine_sets: Boolean(editing.combineSets), album_combined_view: Boolean(album.combined_view)},
          ...(kind === "track" ? {sourceAlbumId: item.album_id,
            ...(albumMetadataBlocked(album, editing.combineSets) ? {sourceTrack: Object.hasOwn(item, "native_track") ? item.native_track : item.track} : {})} : {})} : {})});
    }
    for (const album of editing.originals) {
      if (!albumMetadataBlocked(album, editing.combineSets)) diff("album", album, albumPatch, album);
      for (const track of album.tracks) {
        const patch = mergedEditorTrackPatch(trackPatch, editing.trackPatches[String(track.id)]);
        diff("track", track, patch, album);
      }
    }
    if (!changes.length) { toast(TagcastI18n.text("review.toast.noChanges")); return; }
    pending = {scope: editing.bulk ? "artist" : "album", selection: editing.originals.map(a => ({id: a.id, name: a.name, artist: a.artist})), changes};
    showReview(changes);
  } catch (error) { toast(TagcastI18n.errorText(error)); }
}

// Review and Change history render stored English data; only these labels follow the
// interface language, at render time.
const shown = value => (Array.isArray(value) ? value.map(entry => typeof entry === "object" && entry !== null
  ? `${entry.name} (${creditRoleLabels[entry.type || "artist"] || entry.type}${entry.phrase ? ` · ${entry.phrase}` : ""})` : entry).join(" · ") : value) || TagcastI18n.text("history.value.empty");
const FIELD_LABELS = {credits: "history.field.credits", name: "history.field.name", title: "history.field.title", track: "history.field.track",
  artist_id: "history.field.artistId", artist: "history.field.artist", year: "history.field.year", disc: "history.field.disc",
  genres: "history.field.genres", composers: "history.field.composers", cover: "history.field.cover", image: "history.field.image",
  trash: "history.field.trash", album: "history.field.album"};
const fieldLabel = key => Object.hasOwn(FIELD_LABELS, key) ? TagcastI18n.text(FIELD_LABELS[key]) : key[0].toUpperCase() + key.slice(1);
const fieldShown = (key, values, side) => key === "artist_id" ? values[`${side}_name`] || (values[side] === 0 ? "Various Artists" : TagcastI18n.text("history.value.artistId", {id: values[side]})) : shown(values[side]);

// Albums one by one; track changes grouped by field and value, so twelve tracks that get
// the same genre read as one line instead of twelve.
function reviewList(changes) {
  const row = (key, v) => `<div class="diff-row"><span>${escapeHtml(fieldLabel(key))}</span><del>${escapeHtml(fieldShown(key, v, "before"))}</del><span>→</span><ins>${escapeHtml(fieldShown(key, v, "after"))}</ins></div>`;
  const albums = changes.filter(c => c.kind === "album");
  const tracks = changes.filter(c => c.kind === "track");
  const severalAlbums = new Set(tracks.map(c => String(c.albumId))).size > 1;
  const albumName = id => {
    const a = state.details.get(String(id)) || editing?.originals.find(o => String(o.id) === String(id));
    return a ? a.name + (discSet(a) ? ` · ${TagcastI18n.text("common.disc", {disc: a.disc || "?"})}` : "") : "";
  };
  const groups = new Map();
  for (const c of tracks) {
    for (const [key, v] of Object.entries(c.fields)) {
      const id = JSON.stringify([key, v.before, v.after]);
      if (!groups.has(id)) groups.set(id, {key, values: v, labels: []});
      groups.get(id).labels.push(severalAlbums && albumName(c.albumId) ? `${c.label} · ${albumName(c.albumId)}` : c.label);
    }
  }
  const trackRows = [...groups.values()].map(g => `${row(g.key, g.values)}${g.labels.length === 1
    ? `<p class="diff-tracks">${escapeHtml(g.labels[0])}</p>`
    : `<details class="diff-tracks"><summary>${TagcastI18n.html("review.diff.tracks", {count: g.labels.length})}</summary><ul>${g.labels.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul></details>`}`).join("");
  return albums.map(c => `<section class="diff-group"><h3>${TagcastI18n.html("review.group.album", {label: c.label})}</h3>${Object.entries(c.fields).map(([key, v]) => row(key, v)).join("")}</section>`).join("")
    + (tracks.length ? `<section class="diff-group"><h3>${TagcastI18n.html("review.group.tracks", {count: tracks.length})}</h3>${trackRows}</section>` : "");
}

function showReview(changes) {
  renderReviewChrome(changes);
  if (live() && changes.some(c => c.kind === "album")) {
    api("/api/account-settings").then(settings => {
      if (Boolean(settings.combine_sets) === Boolean(state.connection.combine_sets) || !$("#review").open) return;
      state.connection.combine_sets = settings.combine_sets; updateCombinedNotice(); renderReviewChrome(changes);
    }).catch(() => { /* the save checks again */ });
  }
    $("#review-changes").innerHTML = reviewList(changes);
  $("#review").showModal();
}

// Put the changes of a save that didn't (fully) go through back in review.
function reviewRest(entry) {
  if (entry.albumSplit || entry.writeAttempt || entry.emptyTrash) return;
  const changes = entry.changes.filter(c => ["failed", "not_sent", "blocked"].includes(c.status)).map(({status, ...change}) => change);
  if (!changes.length) return;
  pending = {scope: entry.scope || "album", selection: entry.selection, changes};
  if ($("#results").open) $("#results").close();
  if ($("#history").open) $("#history").close();
  showReview(changes);
}

function applyDraft() {
  if (!pending) return;
  if (reloadOnApply) {
    if ($("#editor").open && !confirmEditorLeave()) return;
    reloadOnApply = false; pending = null; $("#review").close(); $("#editor").close(); loadLive(); return;
  }
  if (live()) { saveDraft(); return; }
  for (const change of pending.changes) {
    const album = state.details.get(String(change.albumId));
    const target = change.kind === "album" ? album : album?.tracks.find(t => String(t.id) === String(change.id));
    if (!target) { toast(TagcastI18n.text("review.toast.selectionChanged")); return; }
    for (const [key, value] of Object.entries(change.fields)) if (!sameValue(key === "credits" ? creditValues(target) : target[key], value.before)) { toast(TagcastI18n.text("review.toast.valueChanged")); return; }
  }
  const next = thenNext();
  applyLocally(pending.changes);
  state.history.unshift({...structuredClone(pending), created: new Date().toISOString(), status: "preview_only", source: state.mode});
  pending = null; editing = null; state.selected.clear();
  if (next) setTimeout(() => openEditor(shelfIds(next)), 0);
  if (state.artist && !state.albums.some(a => albumHasArtist(a, state.artist))) setAlbumArtistScope(null);
  $("#review").close(); $("#editor").close(); render();
  toast(TagcastI18n.text("review.toast.previewApplied"));
}

// Show reviewed values right away; a live save replaces them with iBroadcast's read-back.
function applyLocally(changes) {
  for (const change of changes) {
    const album = state.details.get(String(change.albumId));
    const target = change.kind === "album" ? album : album?.tracks.find(t => String(t.id) === String(change.id));
    if (target) for (const [key, value] of Object.entries(change.fields)) {
      target[key] = value.after;
      if (key === "genres") target.genre = value.after[0] || "";
      if (key === "credits") {
        if (change.kind === "album") delete target.album_artists;
        else {
          target.composers = value.after.filter(e => e.type === "composer").map(e => e.name);
          target.performers = [{id: target.artist_id || 0, name: target.artist}, ...value.after.filter(e => !e.type || ["artist", "band"].includes(e.type)).map(e => ({id: e.artist_id, name: e.name}))];
        }
      }
      if (change.kind === "album" && key === "artist_id" && value.after === 0) {
        target.artist = "Various Artists";
        target.artist_image = "";
        target.artist_artwork_id = 0;
      }
      if (change.kind === "album" && key === "artist") {
        // Reuse a known artist; a newly created artist gets its ID from the read-back.
        const artist = state.albums.find(a => a.artist === value.after && a.artist_id);
        target.artist_id = artist?.artist_id || 0;
        target.artist_image = artist?.artist_image || "";
        target.artist_artwork_id = artist?.artist_artwork_id || 0;
      }
    }
  }
  const touched = new Set(changes.map(c => String(c.albumId)));
  state.albums = state.albums.map(a => touched.has(String(a.id)) && state.details.has(String(a.id)) ? {...summarize(state.details.get(String(a.id))), color: a.color} : a);
}

// Take tracks that went to the trash out of the view; the read-back follows.
function dropTracks(ids) {
  const gone = new Set(ids.map(String)), touched = new Set();
  for (const [id, album] of state.details) {
    const kept = album.tracks.filter(t => !gone.has(String(t.id)));
    if (kept.length !== album.tracks.length) { album.tracks = kept; touched.add(id); }
  }
  state.albums = state.albums.flatMap(a => !touched.has(String(a.id)) ? [a]
    : state.details.get(String(a.id)).tracks.length ? [{...summarize(state.details.get(String(a.id))), color: a.color}] : []);
  if (state.artist && !state.albums.some(a => albumHasArtist(a, state.artist))) setAlbumArtistScope(null);
}
