const assert = require("node:assert/strict");
const {test} = require("node:test");
const {mkdtempSync, rmSync, writeFileSync} = require("node:fs");
const {tmpdir} = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const check = folder => spawnSync(process.execPath, [path.join(__dirname, "../tools/check_scripts.cjs"), ...folder ? [folder] : []], {encoding: "utf8"});

test("every name in the page scripts is defined and reachable", () => {
  const result = check();
  assert.equal(result.status, 0, result.stderr);
});

test("the script check finds a missing name, a module's private name and a file that is never loaded", t => {
  const folder = mkdtempSync(path.join(tmpdir(), "tagcast-scripts-"));
  t.after(() => rmSync(folder, {recursive: true}));
  writeFileSync(path.join(folder, "index.html"), '<script src="a.js" defer></script><script src="b.js" type="module"></script>');
  writeFileSync(path.join(folder, "a.js"), 'const view = {};\nfunction open({id, name: label = view}) { try { return shown(id, label); } catch { return hidden(late); } }\n');
  writeFileSync(path.join(folder, "b.js"), 'function shown() { return typeof optional === "function"; }\nfunction hidden() { return view; }\nObject.assign(globalThis, {shown});\n');
  writeFileSync(path.join(folder, "c.js"), "");
  const result = check(folder);
  assert.equal(result.status, 1);
  assert.deepEqual(result.stderr.trim().split("\n"), ["a.js:2: hidden is private to the module b.js", "a.js:2: late is not defined",
    "c.js is not loaded by index.html"]);
});
