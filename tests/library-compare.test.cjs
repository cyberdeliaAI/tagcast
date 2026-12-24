"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {livePage, settle, staticDir} = require("./page.cjs");
const {compareExports, overview, readExport, ROWS, serve} = require(`${staticDir}/worklets/library-compare.js`);

const track = (id, over = {}) => ({track_id: String(id), album_id: "1", album_title: "First", title: `Song ${id}`, primary_artist_name: "Ann", year: 1990, track: 1, rating: 0, artwork_id: 7, ...over});
const credit = (type, id, artist, over = {}) => ({entity_type: type, entity_id: String(id), position: 0, primary: true, artist_id: String(artist), artist_name: artist === 5 ? "Ann" : "Bob", role: null, phrase: null, ...over});
function library(over = {}, manifest = {}) {
  return {manifest: {format: "tagcast-library-metadata", schema_version: 2, exported_at: "2026-12-01T10:00:00+00:00", combine_sets: false,
    optional: Object.fromEntries(["tags", "playlists", "album_favourites", "artist_favourites"].map(k => [k, {status: "included"}])), ...manifest},
    artists: [{artist_id: "5", name: "Ann", rating: 0, artwork_id: null}, {artist_id: "6", name: "Bob", rating: 0, artwork_id: null}],
    albums: [{album_id: "1", title: "First", primary_artist_name: "Ann", year: 1990, disc: 1, rating: 0, artwork_id: 7}],
    album_tracks: [{album_id: "1", track_id: "10", position: 0}, {album_id: "1", track_id: "11", position: 1}],
    tracks: [track(10), track(11, {track: 2})], credits: [credit("album", 1, 5), credit("track", 10, 5), credit("track", 11, 5)],
    genres: [{track_id: "10", position: 0, main: true, label: "Rock"}], tags: [], tag_tracks: [], playlists: [{playlist_id: "3", name: "Mix", description: ""}],
    playlist_tracks: [{playlist_id: "3", position: 0, track_id: "10"}, {playlist_id: "3", position: 1, track_id: "11"}], playlist_folders: [], playlist_folder_items: [], favourites: [], ...over};
}
const read = data => readExport(JSON.stringify(data));
const later = {exported_at: "2026-12-20T10:00:00+00:00"};

test("two equal exports have no differences", () => {
  const {sections, notes} = compareExports(read(library()), read(library({}, later)));
  for (const kinds of Object.values(sections)) assert.deepEqual(kinds, {added: [], removed: [], changed: []});
  assert.deepEqual(notes, []);
});

test("records are matched by ID and every changed field is named, whichever file comes first", () => {
  const base = library();
  const now = library({
    albums: [{...base.albums[0], title: "First (Deluxe)", year: 1991, rating: 4, artwork_id: 8}],
    album_tracks: [{album_id: "1", track_id: "10", position: 0}, {album_id: "1", track_id: "12", position: 1}],
    tracks: [track(10, {title: "Song ten", year: 0, rating: 5}), track(12)],
    credits: [credit("album", 1, 5), credit("track", 10, 6), credit("track", 10, 5, {position: 1, primary: false, role: "composer", phrase: ""}), credit("track", 12, 5)],
    genres: [{track_id: "10", position: 1, main: false, label: "Pop"}, {track_id: "10", position: 0, main: true, label: "Rock"}],
    playlist_tracks: [{playlist_id: "3", position: 1, track_id: "10"}, {playlist_id: "3", position: 0, track_id: "11"}],
    favourites: [{entity_type: "album", entity_id: "1"}],
  }, later);
  const result = compareExports(read(now), read(base));
  assert.deepEqual(result, compareExports(read(base), read(now)));
  assert.equal(result.before, "2026-12-01T10:00:00+00:00");
  const {albums, tracks, playlists, favourites} = result.sections;
  assert.deepEqual(albums.changed[0].fields, [{field: "name", before: "First", after: "First (Deluxe)"}, {field: "year", before: 1990, after: 1991},
    {field: "rating", before: null, after: 4}, {field: "cover", change: "replaced"}, {field: "members", added: 1, removed: 1}]);
  assert.deepEqual([tracks.added.map(r => r.id), tracks.removed.map(r => r.id)], [["12"], ["11"]]);
  assert.deepEqual(tracks.changed[0].fields, [{field: "title", before: "Song 10", after: "Song ten"}, {field: "artist", before: "Ann", after: "Bob"},
    {field: "credits", before: "", after: "Ann (composer)"}, {field: "year", before: 1990, after: null}, {field: "genres", before: "Rock", after: "Rock · Pop"}, {field: "rating", before: null, after: 5}]);
  assert.deepEqual(playlists.changed[0].fields, [{field: "order"}]);
  assert.equal(favourites.added[0].title, "First (Deluxe)");
});

test("a renamed artist is one change and not one per album and track", () => {
  const base = library(), renamed = rows => rows.map(row => ({...row, artist_name: "Anna", primary_artist_name: "Anna"}));
  const now = library({artists: [{...base.artists[0], name: "Anna"}, base.artists[1]], credits: renamed(base.credits), tracks: renamed(base.tracks), albums: renamed(base.albums)}, later);
  const {sections} = compareExports(read(base), read(now));
  assert.deepEqual([sections.artists.changed.length, sections.albums.changed.length, sections.tracks.changed.length], [1, 0, 0]);
});

test("missing optional data is not shown as removed, and doubtful pairs carry a note", () => {
  const without = library({playlists: [], playlist_tracks: [], tracks: [track(90)]}, {...later, combine_sets: true, optional: {playlists: {status: "not_loaded"}}});
  const {sections, notes} = compareExports(read(library()), read(without));
  assert.deepEqual([sections.playlists, sections.folders, sections.tags, sections.favourites], [null, null, null, null]);
  assert.deepEqual(notes, ["unrelated", "sets"]);
});

test("files that are not a complete export are refused with a reason and the file number", async () => {
  const errors = [["{", "unreadable"], ["null", "format"], ["[]", "format"], [JSON.stringify(library({}, {schema_version: 1})), "schema"], [JSON.stringify({...library(), genres: undefined}), "format"], [JSON.stringify(library({tracks: [null]})), "format"]];
  for (const [text, code] of errors) {
    const sent = [], scope = {postMessage: m => sent.push(m)}; serve(scope);
    const good = {text: async () => JSON.stringify(library())};
    await scope.onmessage({data: {type: "compare", files: [good, {text: async () => text}]}});
    assert.deepEqual(sent, [{type: "error", code, file: 1}], text.slice(0, 20));
  }
});

test("long lists arrive in parts", async () => {
  const many = Array.from({length: ROWS + 30}, (_, i) => track(1000 + i, {title: `Song ${i}`}));
  const sent = [], scope = {postMessage: m => sent.push(m)}; serve(scope);
  await scope.onmessage({data: {type: "compare", files: [library(), library({tracks: many}, later)].map(data => ({text: async () => JSON.stringify(data)}))}});
  const added = sent[0].result.sections.tracks.added;
  assert.deepEqual([added.count, added.rows.length, added.rows[2].title], [ROWS + 30, ROWS, "Song 2"]);
  await scope.onmessage({data: {type: "rows", section: "tracks", kind: "added", offset: ROWS}});
  assert.equal(sent[1].rows.length, 30);
});

const file = name => ({name});
async function settings(options) {
  const p = livePage(options); await settle();
  p.run(`state.connection.playback_session = "one"; globalThis.workers = []; globalThis.Worker = class { constructor(url) { this.url = url; this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() { this.ended = true; } }; showSettings("data")`);
  return p;
}
const change = (p, dataset, over) => p.emitDocument("change", {target: {dataset, closest: () => null, matches: () => false, ...over}});
const press = (p, name, dataset = {}) => p.click({[`[data-${name}]`]: {dataset, disabled: false}});

test("the panel compares two chosen files in a worker, escapes names and never sends them", async () => {
  const p = await settings(), requests = [];
  p.setFetch(url => { requests.push(url); return {ok: true, json: async () => ({})}; });
  await change(p, {compareCurrent: ""}, {checked: false});
  await change(p, {compareFile: "0"}, {files: [file("a.json")]});
  await press(p, "compare-start"); assert.equal(p.run("workers.length"), 0, "one file is not enough");
  await change(p, {compareFile: "1"}, {files: [file("b.json")]});
  await press(p, "compare-start"); await settle();
  assert.deepEqual(p.json("workers[0].sent"), [{type: "compare", files: [{name: "a.json"}, {name: "b.json"}]}]);
  const now = library({tracks: [track(10, {title: "<img src=x>"}), track(11, {track: 2})]}, later);
  p.run(`workers[0].onmessage({data: ${JSON.stringify({type: "result", result: overview(compareExports(read(library()), read(now)))})}})`);
  const result = p.nodes.get("#library-compare-result");
  assert.match(result.innerHTML, /Tracks<\/strong> <span class="muted">0 added · 0 removed · 1 changed/);
  await p.emitDocument("toggle", {target: {dataset: {compareSection: "tracks"}, open: true}});
  assert.match(result.innerHTML, /<del>Song 10<\/del>[\s\S]*<ins>&lt;img src=x&gt;<\/ins>/);
  assert.deepEqual(requests, []);
  await press(p, "compare-start"); await settle();
  assert.equal(p.run("workers[0].ended"), true);
  p.run('workers[0].onmessage({data: {type: "error", code: "failed"}})');
  assert.match(result.innerHTML, /Comparing…/, "an answer of the previous comparison is ignored");
  p.run('workers[1].onmessage({data: {type: "error", code: "schema", file: 1}})');
  assert.match(result.innerHTML, /b\.json: This export was made by/);
});

test("the loaded library is read through one export job, which is released again", async () => {
  const p = await settings(), calls = [];
  p.setFetch((url, options) => {
    calls.push([url.split("?")[0], options?.body ? JSON.parse(options.body) : null]);
    if (url.startsWith("/api/metadata-export/download")) return {ok: true, blob: async () => ({name: "current"})};
    return {ok: true, json: async () => ({id: "a".repeat(32), state: "ready", format: "json"})};
  });
  await change(p, {compareFile: "0"}, {files: [file("old.json")]});
  await press(p, "compare-start"); await settle(); await settle(); await settle();
  assert.deepEqual(calls.map(c => c[0]), ["/api/metadata-export", "/api/metadata-export/status", "/api/metadata-export/download", "/api/metadata-export/cancel"]);
  assert.deepEqual(calls[3][1], {id: "a".repeat(32), session: "one"});
  assert.deepEqual(p.json("workers[0].sent[0].files"), [{name: "old.json"}, {name: "current"}]);
  p.run('state.connection.playback_session = "two"');
  p.run(`workers[0].onmessage({data: ${JSON.stringify({type: "result", result: overview(compareExports(read(library()), read(library({}, later))))})}})`);
  assert.doesNotMatch(p.run("libraryComparePanel()"), /No differences/, "another account's library is not shown");
});
