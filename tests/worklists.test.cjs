"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {livePage, page, settle} = require("./page.cjs");

const ok = data => ({ok: true, json: async () => data});
const row = (p, album = "1", note = "") => {
  const track = p.json(`state.details.get("${album}").tracks[0]`);
  return {id: String(track.id), album_id: album, title: track.title, artist: track.artist, album: "Stored name", note, added: "2026-12-01T10:00:00+00:00", available: true};
};

async function live() {
  const p = livePage(); await settle();
  p.run('state.connection.playback_session = "one"; playTracks(state.details.get("1"))');
  return p;
}

test("Fix later stores a note for the playing track without touching playback", async () => {
  const p = await live(), bodies = [], before = p.run("JSON.stringify({queue: player.queue, src: audio.src, index: player.index})");
  p.setFetch((url, options) => {
    assert.equal(url, "/api/worklist/later");
    bodies.push(JSON.parse(options.body));
    return ok({later: bodies.at(-1).remove ? [] : [row(p, "1", bodies.at(-1).note)], skipped: {}});
  });
  assert.equal(p.nodes.get("#player-fix-later").disabled, false);
  await p.nodes.get("#player-fix-later").emit("click");
  assert.equal(p.nodes.get("#fix-later").open, true);
  assert.equal(p.nodes.get("#fix-later-remove").hidden, true);
  p.nodes.get("#fix-later-note").value = "  wrong year ";
  await p.nodes.get("#fix-later-form").emit("submit"); await settle();
  const id = p.run("String(player.queue[player.index].id)");
  assert.deepEqual(bodies, [{session: "one", id, note: "wrong year"}]);
  assert.equal(p.nodes.get("#fix-later").open, false);
  assert.equal(p.nodes.get("#player-fix-later").getAttribute("aria-pressed"), "true");
  await p.nodes.get("#player-fix-later").emit("click");
  assert.equal(p.nodes.get("#fix-later-note").value, "wrong year", "the note opens again for editing");
  await p.nodes.get("#fix-later-remove").emit("click"); await settle();
  assert.deepEqual(bodies.at(-1), {session: "one", id, remove: true});
  assert.equal(p.nodes.get("#player-fix-later").getAttribute("aria-pressed"), "false");
  assert.equal(p.run("JSON.stringify({queue: player.queue, src: audio.src, index: player.index})"), before);
});

test("a failed or late answer keeps the note in the dialog and the list as it was", async () => {
  const p = await live(); let answer;
  p.setFetch(() => new Promise(resolve => answer = resolve));
  await p.nodes.get("#player-fix-later").emit("click");
  p.nodes.get("#fix-later-note").value = "keep me";
  p.nodes.get("#fix-later-form").emit("submit"); await settle();
  answer({ok: false, status: 400, json: async () => ({error: "Disk full", code: "local_file.not_saved", params: {file: "worklist.json"}})}); await settle(); await settle();
  assert.equal(p.nodes.get("#fix-later").open, true);
  assert.match(p.nodes.get("#fix-later-status").textContent, /could not save worklist\.json/);
  assert.equal(p.nodes.get("#fix-later-note").value, "keep me");
  p.nodes.get("#fix-later-form").emit("submit"); await settle();
  p.run('state.connection.playback_session = "two"');
  answer(ok({later: [row(p)], skipped: {}})); await settle(); await settle();
  assert.equal(p.run("localLists.later.length"), 0, "another account's list is not shown");
});

test("Health lists the marked tracks with escaped notes, current names and an entry for a missing track", async () => {
  const p = await live();
  const items = [row(p, "1", "<img src=x>"), {...row(p, "2"), id: "999", album_id: "", title: "Gone & lost", available: false}];
  p.run(`installWorklist(${JSON.stringify({later: items, skipped: {}})}); showHealth()`);
  const html = p.nodes.get("#health-later").innerHTML;
  assert.match(html, /&lt;img src=x&gt;/); assert.doesNotMatch(html, /<img src=x>/);
  assert.doesNotMatch(html, /Stored name[\s\S]*data-later-edit/, "the loaded album name wins over the stored one");
  assert.match(html, /Gone &amp; lost[\s\S]*No longer in your library/);
  assert.equal(html.match(/data-later-edit/g).length, 1);
  assert.equal(html.match(/data-later-done/g).length, 2);
  p.run('installWorklist({error: "Cannot read", code: "local_file.unreadable", params: {file: "worklist.json"}})');
  assert.match(p.nodes.get("#health-later").innerHTML, /left as it is/);
  p.run('useLocal(demoLibrary(), "demo"); showHealth()');
  assert.equal(p.nodes.get("#health-later").hidden, true);
});

const press = (p, host, name, value) => p.nodes.get(host).emit("click", {target: {closest: selector =>
  selector === `[data-${name}]` ? {dataset: {[name.replace(/-(.)/g, (_, c) => c.toUpperCase())]: value}} : null}});

async function yearRun({mode = "demo"} = {}) {
  const p = mode === "live" ? await live() : page();
  await settle();
  p.run('for (const album of state.details.values()) album.year = 0; state.albums = [...state.details.values()].map(summarize); render(); showHealth()');
  return p;
}
const current = p => p.run("editing?.ids[0]");
const bar = p => p.nodes.get("#editor-worklist");

test("a Health check opens its albums one by one and passes over what is solved meanwhile", async () => {
  const p = await yearRun();
  const order = p.json("albumShelf().filter(FILTERS.year[1]).sort(SORTS.artist).map(a => String(a.id))");
  assert.ok(order.length >= 3);
  await press(p, "#health-library", "health-work", "year"); await settle();
  assert.equal(current(p), order[0]);
  assert.match(bar(p).innerHTML, new RegExp(`Album 1 of ${order.length} · 0 solved`));
  assert.equal(p.nodes.get("#next-album").hidden, true);
  p.run(`state.albums.find(a => String(a.id) === "${order[0]}").year = 1975; state.albums.find(a => String(a.id) === "${order[1]}").year = 1976`);
  await press(p, "#editor-worklist", "health-run", "next"); await settle();
  assert.equal(current(p), order[2]);
  assert.match(bar(p).innerHTML, new RegExp(`Album 3 of ${order.length} · 2 solved`));
  p.nodes.get("#editor").close(); await p.nodes.get("#editor").emit("close");
  assert.match(p.nodes.get("#health-library").innerHTML, /Continue with album 3 of/);
  await p.run(`openEditor(["${order[0]}"])`);
  assert.equal(bar(p).hidden, true, "opening another album does not join the run");
  p.nodes.get("#editor").close();
  await press(p, "#health-library", "health-work", "year"); await settle();
  assert.equal(current(p), order[2]);
  await press(p, "#editor-worklist", "health-run", "stop");
  assert.equal(p.nodes.get("#editor").open, true, "Stop ends the run, not the open draft");
  assert.equal(bar(p).hidden, true);
});

test("saving a reviewed album opens the next one of the run, whatever the normal choice says", async () => {
  const p = await yearRun();
  p.nodes.get("#then-next").checked = false;
  await press(p, "#health-library", "health-work", "year"); await settle();
  const first = current(p);
  p.run("editing.trackPatches[String(editing.originals[0].tracks[0].id)] = {title: 'New title'}; buildReview()");
  assert.equal(p.nodes.get("#then-next-label").hidden, true);
  p.run("applyDraft()"); await p.nodes.get("#editor").emit("close"); p.flushTimers(0); await settle();
  assert.notEqual(current(p), first);
  assert.equal(bar(p).hidden, false);
  assert.match(bar(p).innerHTML, /Album 2 of/);
});

test("Leave as is asks about a draft, is remembered per check and can be undone", async () => {
  const p = await yearRun({mode: "live"}), bodies = [];
  p.setFetch((url, options) => {
    if (url !== "/api/worklist/skip") return ok({albums: [], results: [], sources: []});
    bodies.push(JSON.parse(options.body));
    return ok({later: [], skipped: bodies.at(-1).skipped ? {year: bodies.at(-1).albums} : {}});
  });
  await press(p, "#health-library", "health-work", "year"); await settle();
  const first = p.json("editing.ids");
  p.run('editing.trackPatches[String(editing.originals[0].tracks[0].id)] = {title: "Draft"}; globalThis.confirm = () => false');
  await press(p, "#editor-worklist", "health-run", "skip"); await settle();
  assert.deepEqual([bodies.length, p.json("editing.ids")], [0, first], "the draft stays when the question is declined");
  p.run("globalThis.confirm = () => true");
  await press(p, "#editor-worklist", "health-run", "skip"); await settle(); await settle();
  assert.deepEqual(bodies, [{session: "one", check: "year", albums: first, skipped: true}]);
  assert.notDeepEqual(p.json("editing.ids"), first);
  await press(p, "#editor-worklist", "health-run", "stop"); p.nodes.get("#editor").close();
  assert.match(p.nodes.get("#health-library").innerHTML, /Ask again about 1 album left as is/);
  await press(p, "#health-library", "health-work", "year"); await settle();
  assert.notDeepEqual(p.json("editing.ids"), first, "a new run leaves it out");
  p.nodes.get("#editor").close(); await p.nodes.get("#editor").emit("close");
  await press(p, "#health-library", "health-restore", "year"); await settle();
  assert.deepEqual(bodies.at(-1), {session: "one", check: "year", skipped: false});
  assert.doesNotMatch(p.nodes.get("#health-library").innerHTML, /Ask again about/);
});
