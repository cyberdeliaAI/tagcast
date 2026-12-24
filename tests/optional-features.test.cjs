"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {livePage, settle} = require("./page.cjs");

const CONTROLS = ["[name=\"artist_biographies\"]", "[name=\"album_information\"]", "#playback-lyrics-mode", "[name=\"auto_lookup\"]", "[name=\"auto_updates\"]",
  "[name=\"record_plays\"]", "[name=\"queue_sync\"]", "[name=\"music_uploads\"]", "[name=\"album_guide\"]", "#gapless-test-enabled", "#sound-settings-eq", "#sound-settings-gain"];

async function overview() {
  const p = livePage(); await settle();
  p.run('showSettings("optional")');
  const control = selector => p.run(`document.querySelector(${JSON.stringify(`#settings-content ${selector}`)})`);
  for (const selector of CONTROLS) Object.assign(control(selector), {checked: false, disabled: false, value: "native", events: [], dispatchEvent(event) { this.events.push([event.type, event.bubbles, this.checked, this.value]); }});
  p.run("renderOptionalFeatures()");
  return {p, control, html: () => p.nodes.get("#optional-features").innerHTML};
}
const toggle = (p, id, checked) => p.emitDocument("change", {target: {dataset: {optionalFeature: id}, checked, closest: () => null, matches: () => false}});

test("every optional feature has one switch, a description and a link to its own settings", async () => {
  const {p, html} = await overview();
  assert.equal(html().match(/data-optional-feature=/g).length, CONTROLS.length);
  assert.equal(html().match(/data-settings-category-link=/g).length, CONTROLS.length);
  assert.doesNotMatch(html(), / checked/);
  assert.match(html(), /Sends the artist name to TheAudioDB/);
  assert.match(p.nodes.get("#settings-nav").innerHTML, /href="#\/settings\/optional"[^>]*aria-current="page"[^>]*>Optional features/);
});

test("a switch passes the choice to the existing control, which keeps its own way of saving", async () => {
  const {p, control, html} = await overview(), requests = p.requests.length;
  await toggle(p, "1-0", true);
  assert.deepEqual(control('[name="record_plays"]').events, [["change", true, true, "native"]]);
  assert.match(html(), /data-optional-feature="1-0"[^>]* checked/);
  await toggle(p, "0-2", true);
  assert.deepEqual(control("#playback-lyrics-mode").events.map(e => e[3]), ["native-first"]);
  control("#playback-lyrics-mode").value = "unison-first";
  p.run("renderOptionalFeatures()");
  assert.match(html(), /data-optional-feature="0-2"[^>]* checked/, "another online order is also on");
  await toggle(p, "0-2", false);
  assert.equal(control("#playback-lyrics-mode").value, "native");
  assert.equal(p.requests.length, requests, "nothing is saved by the overview itself");
});

test("an unavailable feature stays off and says why it cannot be switched", async () => {
  const {p, control, html} = await overview(), gapless = control("#gapless-test-enabled");
  gapless.disabled = true;
  p.run("renderOptionalFeatures()");
  assert.match(html(), /data-optional-feature="2-1"[^>]* disabled>[\s\S]*Not available with your current browser, quality or account/);
  await toggle(p, "2-1", true);
  assert.deepEqual([gapless.checked, gapless.events.length], [false, 0]);
  assert.doesNotMatch(html(), /data-optional-feature="2-1"[^>]* checked/);
});
