"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {livePage, settle} = require("./page.cjs");

const change = (id, extra = {}) => ({kind: "track", id, albumId: "1", label: `Track ${id}`, status: "unverified",
  fields: {year: {before: 1974, after: 1975}}, ...extra});
const entry = (changes, extra = {}) => ({created: "2026-12-01T10:00:00Z", source: "ibroadcast", status: "unverified",
  error: "The reply was lost.", selection: [{id: "1", name: "Test album"}], changes, ...extra});

async function history(entries) {
  const storage = {}, p = livePage({storage});
  await settle();
  p.run(`state.connection.playback_session = "one"; state.history = ${JSON.stringify(entries)}; showHistory()`);
  const answers = [];
  p.setFetch((url, options) => {
    assert.equal(url, "/api/history/check", "Only the read-only check may be requested");
    return new Promise(resolve => answers.push({body: JSON.parse(options.body),
      reply: results => resolve({ok: true, json: async () => ({results})}),
      fail: error => resolve({ok: false, status: 502, json: async () => ({error})})}));
  });
  const button = {target: {closest: selector => selector === "#history-check-again" ? {} : null}};
  return {p, storage, answers, press: () => p.nodes.get("#history").emit("click", button)};
}

test("Check again settles only what the library proves and keeps the doubt about the rest", async () => {
  const {p, storage, answers, press} = await history([
    entry([change("1"), change("2"), change("3"), change("4"), change("5", {status: "saved"})]),
    entry([change("6")]), entry([change("7", {status: "failed"})], {status: "failed"})]);
  assert.match(p.nodes.get("#history-recheck").innerHTML, /5 changes are still unverified/);
  press(); await settle();
  assert.deepEqual(answers[0].body.changes.map(c => c.id), ["1", "2", "3", "4", "6"], "settled changes are not read again");
  assert.equal(answers[0].body.session, "one");
  assert.match(p.nodes.get("#history-recheck").innerHTML, /disabled/);
  answers[0].reply([{result: "saved", now: {year: 1975}}, {result: "old", now: {year: 1974}},
    {result: "other", now: {year: 1999}}, {result: "gone", now: {}}, {result: "saved", now: {}}]);
  await settle(); await settle();
  assert.deepEqual(p.json("state.history.map(h => [h.status, h.changes.map(c => c.status)])"), [
    ["failed", ["saved", "failed", "unverified", "unverified", "saved"]], ["saved", ["saved"]], ["failed", ["failed"]]]);
  const shown = p.nodes.get("#history-content").innerHTML;
  assert.match(shown, /1 confirmed.*1 still has the old value.*1 has a different value.*1 is no longer in this library/s);
  assert.match(shown, /now in iBroadcast: .*1999/);
  assert.match(p.nodes.get("#history-recheck").innerHTML, /2 changes are still unverified/);
  assert.equal(JSON.parse(storage["tagcast-history"])[1].status, "saved", "the result survives a restart");
});

test("a late, failed or damaged answer changes no history", async () => {
  for (const [name, act] of Object.entries({
    "another account": async (p, answer) => { p.run('state.connection.playback_session = "two"'); answer.reply([{result: "saved", now: {}}]); },
    "an error": async (p, answer) => answer.fail("iBroadcast is unavailable."),
    "a missing row": async (p, answer) => answer.reply([]),
    "an unknown result": async (p, answer) => answer.reply([{result: "constructor"}]),
    "a cleared history": async (p, answer) => { p.run("globalThis.kept = state.history; state.history = []"); answer.reply([{result: "saved", now: {}}]); },
  })) {
    const {p, answers, press} = await history([entry([change("1")])]);
    press(); await settle();
    await act(p, answers[0]); await settle(); await settle();
    assert.equal(p.run("(globalThis.kept || state.history)[0].changes[0].status"), "unverified", name);
    assert.equal(p.run("(globalThis.kept || state.history)[0].checked === undefined"), true, name);
  }
});

test("Check again is absent for the demo, an emptied trash and settled entries, and waits for a running save", async () => {
  const trash = entry([{kind: "trash", id: "empty", label: "iBroadcast trash", fields: {}, status: "unverified"}], {emptyTrash: {count: 3, digest: "x"}});
  const quiet = await history([trash, entry([change("1", {status: "saved"})], {status: "saved"})]);
  assert.equal(quiet.p.nodes.get("#history-recheck").innerHTML, "");
  const {p, answers, press} = await history([entry([change("1")])]);
  p.run("saving = true"); press(); await settle();
  assert.equal(answers.length, 0);
  p.run('saving = false; state.mode = "demo"; showHistory()');
  assert.equal(p.nodes.get("#history-recheck").innerHTML, "");
});

test("a cover is checked by its artwork, never by the words that Change history shows", async () => {
  const {answers, press} = await history([entry([{kind: "album", id: "1", albumId: "1", label: "Cover", status: "unverified",
    fields: {cover: {before: "previous image", after: "image from Your file"}}}],
  {artwork: {target: "album", id: "1", artwork_id: 9, previous: {tracks: {11: 4}}, after: "https://example.test/9"}})]);
  press(); await settle();
  assert.deepEqual(answers[0].body.changes[0].artwork, {artwork_id: 9, previous: {tracks: {11: 4}}});
});
