const assert = require("node:assert/strict");
const {test} = require("node:test");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function page() {
  const context = vm.createContext({state: {details: new Map(), mode: "live", loading: false, connection: {playback_session: "one"}}});
  vm.runInContext(readFileSync(path.join(__dirname, "../src/tagcast/static/still-current.js"), "utf8"), context);
  return source => vm.runInContext(source, context);
}

const replacements = {
  "a reload or read-back": "state.details = new Map()",
  "another account": 'state.connection = {playback_session: "two"}',
  "a disconnect": "state.connection = {}",
  "the demo": 'state.mode = "demo"',
  "a newer request": "view.request += 1",
};

test("a reply no longer counts after anything that can replace its owner", () => {
  for (const [reason, change] of Object.entries(replacements)) {
    const run = page();
    run("globalThis.view = {request: 4}; globalThis.current = stillCurrent(view)");
    assert.equal(run("current()"), true);
    run(change);
    assert.equal(run("current()"), false, reason);
  }
});

test("a running load and a feature's own condition count only when asked for", () => {
  const run = page();
  run("globalThis.open = true; globalThis.plain = stillCurrent(); globalThis.strict = stillCurrent(null, {idle: true, when: () => open})");
  run("state.loading = true");
  assert.deepEqual([run("plain()"), run("strict()")], [true, false]);
  run("state.loading = false; open = false");
  assert.deepEqual([run("plain()"), run("strict()")], [true, false]);
  run("open = {}");
  assert.equal(run("strict()"), true, "the answer is always a boolean");
});

test("a stored draft belongs to one library, session and mode, also when it never stored a mode", () => {
  const run = page();
  assert.equal(run("ownerCurrent(null)"), false);
  assert.equal(run("ownerCurrent({details: null, session: null})"), false, "an unused draft is not current");
  run("globalThis.draft = {request: 1, ...libraryOwner()}; globalThis.older = {details: state.details, session: 'one'}");
  assert.deepEqual([run("ownerCurrent(draft)"), run("ownerCurrent(older)")], [true, true]);
  run('state.mode = "demo"');
  assert.deepEqual([run("ownerCurrent(draft)"), run("ownerCurrent(older)")], [false, true]);
});
