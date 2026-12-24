"use strict";

// Compares two metadata exports, in a worker: large files must not hold up the page or its audio.
// Records are matched by their iBroadcast ID. Only plain values leave this file; the page turns
// field names, null and kinds into text. Nothing is sent anywhere.

const SECTIONS = ["albums", "tracks", "artists", "playlists", "folders", "tags", "favourites"];
const ROWS = 100;
const REQUIRED = ["albums", "album_tracks", "tracks", "artists", "credits", "genres", "tags", "tag_tracks",
  "playlists", "playlist_tracks", "playlist_folders", "playlist_folder_items", "favourites"];

const fail = code => Object.assign(Error(code), {compare: code});

function grouped(rows, key, value) {
  const groups = new Map();
  for (const row of rows) {
    const id = String(row[key]);
    if (groups.has(id)) groups.get(id).push(value(row)); else groups.set(id, [value(row)]);
  }
  return groups;
}

// iBroadcast stores some numbers as text; 0 and empty both mean "not set".
const whole = value => Number.isFinite(Number(value)) && Number(value) !== 0 ? Number(value) : null;
const creditText = row => row.role && row.role !== "artist" ? `${row.artist_name} (${row.role})` : String(row.artist_name ?? "");

// One export, reduced to what is compared, so the parsed file can be released.
function readExport(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw fail("unreadable"); }
  const manifest = data?.manifest;
  if (manifest?.format !== "tagcast-library-metadata") throw fail("format");
  if (manifest.schema_version !== 2) throw fail("schema");
  if (REQUIRED.some(name => !Array.isArray(data[name]) || data[name].some(row => !row || typeof row !== "object"))) throw fail("format");
  // Compare credits by artist ID, role and phrase: a renamed artist is one change, not one per track.
  const credits = {album: new Map(), track: new Map()};
  for (const row of data.credits) {
    const entity = credits[row.entity_type];
    if (!entity) continue;
    const id = String(row.entity_id);
    if (!entity.has(id)) entity.set(id, {artist: "", artistName: "", extra: [], extraNames: []});
    const entry = entity.get(id);
    if (row.primary) { entry.artist = String(row.artist_id); entry.artistName = String(row.artist_name ?? ""); }
    else { entry.extra.push([String(row.artist_id), row.role || "artist", row.phrase || ""]); entry.extraNames.push(creditText(row)); }
  }
  const people = (kind, id) => {
    const entry = credits[kind].get(id) || {artist: "", artistName: "", extra: [], extraNames: []};
    return {artist: {key: entry.artist, show: entry.artistName}, credits: {key: JSON.stringify(entry.extra), show: entry.extraNames.join(" · ")}};
  };
  const genres = grouped([...data.genres].sort((a, b) => a.position - b.position), "track_id", row => String(row.label ?? ""));
  const members = grouped(data.album_tracks, "album_id", row => String(row.track_id));
  const listed = (rows, key, value) => grouped([...rows].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)), key, value);
  const playlistTracks = listed(data.playlist_tracks, "playlist_id", row => String(row.track_id));
  const folderItems = listed(data.playlist_folder_items, "folder_id", row => String(row.playlist_id));
  const tagTracks = grouped(data.tag_tracks, "tag_id", row => String(row.track_id));
  const table = (rows, key, make) => new Map(rows.map(row => [String(row[key]), make(row, String(row[key]))]));
  const artists = table(data.artists, "artist_id", row => ({title: row.name, detail: "", fields: {name: row.name, rating: whole(row.rating), image: {key: row.artwork_id || null}}}));
  const albums = table(data.albums, "album_id", (row, id) => ({title: row.title, detail: row.primary_artist_name,
    fields: {name: row.title, ...people("album", id), year: whole(row.year), disc: whole(row.disc), rating: whole(row.rating), cover: {key: row.artwork_id || null}}, set: members.get(id) || []}));
  const tracks = table(data.tracks, "track_id", (row, id) => ({title: row.title, detail: [row.primary_artist_name, row.album_title].filter(Boolean).join(" · "),
    fields: {title: row.title, ...people("track", id), album: {key: String(row.album_id), show: row.album_title}, track: whole(row.track), year: whole(row.year),
      genres: (genres.get(id) || []).join(" · ") || null, rating: whole(row.rating), cover: {key: row.artwork_id || null}}}));
  const favourites = new Map(data.favourites.map(row => {
    const id = String(row.entity_id), item = (row.entity_type === "album" ? albums : artists).get(id);
    return [`${row.entity_type}:${id}`, {title: item?.title ?? `#${id}`, detail: item?.detail ?? "", fields: {}}];
  }));
  const optional = manifest.optional || {}, included = name => optional[name]?.status === "included";
  const empty = new Map();
  return {
    exported: String(manifest.exported_at || ""), sets: Boolean(manifest.combine_sets), version: String(manifest.tagcast_version || ""),
    included: {albums: true, tracks: true, artists: true, playlists: included("playlists"), folders: included("playlists"), tags: included("tags"),
      favourites: included("album_favourites") && included("artist_favourites")},
    sections: {albums, tracks, artists,
      playlists: table(data.playlists, "playlist_id", (row, id) => ({title: row.name, detail: "", fields: {name: row.name, description: row.description || null}, list: playlistTracks.get(id) || []})),
      folders: table(data.playlist_folders, "folder_id", (row, id) => ({title: row.name, detail: "", fields: {name: row.name, description: row.description || null}, list: folderItems.get(id) || []})),
      tags: table(data.tags, "tag_id", (row, id) => ({title: row.name, detail: "", fields: {name: row.name, archived: Boolean(row.archived)}, set: tagTracks.get(id) || []})),
      favourites: included("album_favourites") && included("artist_favourites") ? favourites : empty},
  };
}

const keyOf = value => value !== null && typeof value === "object" ? value.key : value ?? null;
const shown = value => value !== null && typeof value === "object" ? value.show ?? null : value ?? null;

// How often each member occurs more or less often than before; repeated playlist entries count.
function membership(before, after) {
  const counts = new Map();
  for (const id of before) counts.set(id, (counts.get(id) || 0) - 1);
  for (const id of after) counts.set(id, (counts.get(id) || 0) + 1);
  let added = 0, removed = 0;
  for (const n of counts.values()) if (n > 0) added += n; else removed -= n;
  return {added, removed};
}

function changedFields(before, after) {
  const fields = [];
  for (const [field, value] of Object.entries(after.fields)) {
    const old = before.fields[field];
    if (keyOf(old) === keyOf(value)) continue;
    const pictures = field === "cover" || field === "image";
    fields.push(pictures ? {field, change: !keyOf(old) ? "added" : !keyOf(value) ? "removed" : "replaced"} : {field, before: shown(old), after: shown(value)});
  }
  const old = before.list || before.set, now = after.list || after.set;
  if (now) {
    const {added, removed} = membership(old, now);
    if (added || removed) fields.push({field: "members", added, removed});
    else if (after.list && old.some((id, i) => id !== now[i])) fields.push({field: "order"});
  }
  return fields;
}

const byTitle = (a, b) => String(a.title).localeCompare(String(b.title), undefined, {numeric: true, sensitivity: "base"}) || Number(a.id) - Number(b.id);

function compareExports(first, second) {
  // The older export is always "before", whatever order the files were chosen in.
  const swapped = Date.parse(first.exported) > Date.parse(second.exported);
  const [before, after] = swapped ? [second, first] : [first, second];
  const sections = {};
  for (const name of SECTIONS) {
    if (!before.included[name] || !after.included[name]) { sections[name] = null; continue; }
    const old = before.sections[name], now = after.sections[name], result = {added: [], removed: [], changed: []};
    const row = (id, item, fields) => ({id: id.split(":").pop(), title: String(item.title ?? ""), detail: String(item.detail ?? ""), fields});
    for (const [id, item] of now) {
      if (!old.has(id)) { result.added.push(row(id, item, [])); continue; }
      const fields = changedFields(old.get(id), item);
      if (fields.length) result.changed.push(row(id, item, fields));
    }
    for (const [id, item] of old) if (!now.has(id)) result.removed.push(row(id, item, []));
    for (const rows of Object.values(result)) rows.sort(byTitle);
    sections[name] = result;
  }
  const shared = [...after.sections.tracks.keys()].some(id => before.sections.tracks.has(id));
  return {before: before.exported, after: after.exported, sections,
    notes: [...(before.sections.tracks.size && after.sections.tracks.size && !shared ? ["unrelated"] : []), ...(before.sets !== after.sets ? ["sets"] : [])]};
}

// Counts and the first rows of every list; the page asks for the rest.
function overview(result) {
  return {...result, sections: Object.fromEntries(Object.entries(result.sections).map(([name, kinds]) => [name, kinds
    && Object.fromEntries(Object.entries(kinds).map(([kind, rows]) => [kind, {count: rows.length, rows: rows.slice(0, ROWS)}]))]))};
}

function serve(scope) {
  let result = null;
  scope.onmessage = async ({data}) => {
    try {
      if (data.type === "rows") {
        const rows = result.sections[data.section][data.kind].slice(data.offset, data.offset + ROWS);
        scope.postMessage({type: "rows", section: data.section, kind: data.kind, offset: data.offset, rows});
        return;
      }
      // One file at a time, so both parsed files are never in memory together.
      const read = [];
      for (const file of data.files) {
        let text;
        try { text = await file.text(); } catch { throw fail("unreadable"); }
        try { read.push(readExport(text)); } catch (error) { throw Object.assign(error, {file: read.length}); }
      }
      result = compareExports(...read);
      scope.postMessage({type: "result", result: overview(result)});
    } catch (error) {
      scope.postMessage({type: "error", code: error.compare || "failed", file: error.file ?? null});
    }
  };
}

if (typeof module === "object" && module.exports) module.exports = {readExport, compareExports, overview, serve, ROWS};
else serve(self);
