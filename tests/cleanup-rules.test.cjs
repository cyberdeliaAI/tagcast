"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {livePage, settle} = require("./page.cjs");

const PREVIEW = {id: "draft", category: "featured", state: "preview", error: "", excluded: [], tracks: 2, albums: 1, offset: 0, counts: {pending: 2}, batch_tracks: 200, batch_albums: 20,
  selection: [{id: "10", tracks: 2}], left_total: 1, left: [{id: "9", title: "Duet (feat. <A> & B)", album: "Live"}],
  groups: [{id: "10", album: "Album", artist: "Main", tracks: 2, examples: [
    {title: "One (feat. Guest)", before: ["One (feat. Guest)"], after: ["One"], guest: "Guest", guest_state: "known"},
    {title: "Two (feat. <New>)", before: ["Two (feat. <New>)"], after: ["Two"], guest: "<New>", guest_state: "new"}]}]};
const RULE = {id: "r1", category: "genre-labels", label: "Pop/Rock", replacements: ["Pop", "Rock"], count: 12};

async function opened(rules = [RULE]) {
  const p = livePage(), calls = []; await settle();
  p.run('state.connection.playback_session = "one"');
  p.setFetch((url, options) => {
    const body = options?.body ? JSON.parse(options.body) : null;
    calls.push([url, body]);
    const answer = url.startsWith("/api/cleanup/rules/save") ? {rules: [...rules, {id: "r2", count: 3, ...body, session: undefined}]}
      : url.startsWith("/api/cleanup/rules/remove") ? {rules: []} : url === "/api/cleanup/rules" ? {rules}
      : url === "/api/cleanup/preview" ? PREVIEW : url.startsWith("/api/cleanup/labels") ? {labels: [], total: 0, offset: 0, limit: 50} : {state: "empty"};
    return {ok: true, json: async () => answer};
  });
  await p.run("openCleanup()"); await settle();
  return {p, calls, html: () => p.nodes.get("#cleanup-content").innerHTML};
}
const press = (p, selector, dataset = {}) => p.nodes.get("#cleanup").emit("click", {target: {closest: s => s === selector ? {dataset} : null}});

test("saved rules show their matches and prepare the normal preview, without starting it", async () => {
  const {p, calls, html} = await opened([RULE, {...RULE, id: "r0", label: "<b>", count: 0}]);
  assert.match(html(), /Genre Pop\/Rock → Pop · Rock<\/strong> <span class="muted">12 tracks to change/);
  assert.match(html(), /Genre &lt;b&gt;/); assert.match(html(), /Nothing to change now/);
  await press(p, "[data-cleanup-rule]", {cleanupRule: "r1"}); await settle();
  const writes = calls.filter(([, body]) => body);
  assert.deepEqual(writes, [["/api/cleanup/preview", {category: "genre-labels", label: "Pop/Rock", replacements: ["Pop", "Rock"]}]]);
});

test("the current choice can be saved once, and removing a rule leaves the draft alone", async () => {
  const {p, calls, html} = await opened([]);
  assert.doesNotMatch(html(), /Saved rules/);
  await p.nodes.get("#cleanup").emit("change", {target: {id: "cleanup-category", value: "featured", dataset: {}}});
  assert.match(html(), /id="cleanup-rule-save" >Save as rule/);
  await press(p, "#cleanup-rule-save"); await settle();
  assert.deepEqual(calls.at(-1), ["/api/cleanup/rules/save", {session: "one", category: "featured"}]);
  assert.match(html(), /id="cleanup-rule-save" disabled>Saved as rule/);
  assert.match(html(), /Featured artists in track titles<\/strong> <span class="muted">3 tracks to change/);
  await press(p, "[data-cleanup-rule-remove]", {cleanupRuleRemove: "r2"}); await settle();
  assert.deepEqual(calls.at(-1), ["/api/cleanup/rules/remove", {session: "one", id: "r2"}]);
  assert.equal(p.run("cleanupView.category"), "featured");
  p.run('cleanupView.category = "genre-labels"; cleanupView.ruleLabel = "Pop"; cleanupView.ruleText = "  "; renderCleanup()');
  assert.match(html(), /id="cleanup-rule-save" disabled>Save as rule/, "an incomplete choice is not a rule");
});

test("a preview of featured artists names every guest, new artists and the titles left alone", async () => {
  const {p, html} = await opened([]);
  await p.nodes.get("#cleanup").emit("change", {target: {id: "cleanup-category", value: "featured", dataset: {}}});
  await p.run('cleanupAction("preview")');
  assert.match(html(), /<span>One<\/span><\/div><div><span>Guest<\/span><span>Guest<\/span>/);
  assert.match(html(), /&lt;New&gt; <em class="muted">new artist in your library<\/em>/);
  assert.match(html(), /1 title left alone[\s\S]*Duet \(feat\. &lt;A&gt; &amp; B\)/);
  assert.doesNotMatch(html(), /<New>|<A>/);
});

test("rules of a replaced library are not shown, and an unreadable file is explained", async () => {
  const {p, html} = await opened();
  p.run("resetCleanup(); renderCleanup()");
  assert.doesNotMatch(html(), /Pop\/Rock/);
  p.setFetch(url => url === "/api/cleanup/rules" ? {ok: false, status: 400, json: async () => ({error: "x", code: "local_file.unreadable", params: {file: "cleanup-rules.json"}})} : {ok: true, json: async () => ({state: "empty"})});
  await p.run("openCleanup()"); await settle();
  assert.match(html(), /cannot read cleanup-rules\.json, so it was left as it is/);
  assert.doesNotMatch(html(), /cleanup-rule-save/);
});
