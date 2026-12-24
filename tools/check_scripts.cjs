// Find names that no page script defines, and names a classic script cannot reach.
//
// The page scripts share one global scope without a bundler, so a renamed function or a variable
// left behind in one rarely used branch only fails when a user gets there. This reads every script
// of index.html, resolves each name through its scopes and reports what is left. Files loaded with
// type="module" keep their names to themselves: other files see only what they put on globalThis.
//
//   node tools/check_scripts.cjs
//
// Uses the parser that ships inside Node, so the project needs no extra dependency.
"use strict";
const {readFileSync, readdirSync} = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

if (!process.execArgv.includes("--expose-internals")) {
  const child = spawnSync(process.execPath, ["--expose-internals", __filename, ...process.argv.slice(2)], {stdio: "inherit"});
  process.exit(child.status ?? 1);
}
const acorn = require("internal/deps/acorn/acorn/dist/acorn");

const folder = process.argv[2] || path.join(__dirname, "../src/tagcast/static");
const BROWSER = new Set(`Object Array Map Set WeakMap WeakSet WeakRef Promise Symbol Number String Boolean Date Math JSON RegExp Error
TypeError RangeError SyntaxError DOMException Intl Infinity NaN undefined isNaN isFinite parseInt parseFloat encodeURIComponent
decodeURIComponent structuredClone queueMicrotask globalThis window document location history navigator screen localStorage sessionStorage
console performance crypto fetch setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame
requestIdleCallback matchMedia getComputedStyle confirm alert scrollTo URL URLSearchParams Blob File FileReader FormData Headers Response
Request AbortController Event CustomEvent EventTarget KeyboardEvent MouseEvent DragEvent DataTransfer Node Element HTMLElement
HTMLInputElement HTMLAudioElement HTMLMediaElement HTMLCanvasElement Image ImageData Audio Option CSS MutationObserver ResizeObserver
IntersectionObserver AudioContext AudioWorkletNode OfflineAudioContext MediaSource ManagedMediaSource SourceBuffer MediaMetadata
MediaStream TextEncoder TextDecoder Uint8Array Uint8ClampedArray Uint16Array Uint32Array Int16Array Int32Array Float32Array Float64Array
ArrayBuffer DataView BigInt Proxy Reflect eval arguments CSSStyleSheet DOMParser Worker WebSocket butterchurn NodeFilter
WebGL2RenderingContext PopStateEvent module`.split(/\s+/));

const html = readFileSync(path.join(folder, "index.html"), "utf8");
const pages = [...html.matchAll(/<script src="([^"]+)"([^>]*)>/g)]
  .map(([, file, rest]) => ({file, module: /type="module"/.test(rest)}));

function names(pattern, into) {
  if (!pattern) return into;
  if (pattern.type === "Identifier") into.push(pattern.name);
  else if (pattern.type === "ObjectPattern") for (const p of pattern.properties) names(p.type === "RestElement" ? p.argument : p.value, into);
  else if (pattern.type === "ArrayPattern") for (const p of pattern.elements) names(p, into);
  else if (pattern.type === "AssignmentPattern") names(pattern.left, into);
  else if (pattern.type === "RestElement") names(pattern.argument, into);
  return into;
}

// Names a block declares itself; `var` is treated as block scoped, which this code base allows.
function declared(body) {
  const found = [];
  for (const node of body) {
    const item = node.type === "ExportNamedDeclaration" && node.declaration ? node.declaration : node;
    if (item.type === "VariableDeclaration") for (const d of item.declarations) names(d.id, found);
    else if (["FunctionDeclaration", "ClassDeclaration"].includes(item.type) && item.id) found.push(item.id.name);
    else if (item.type === "ImportDeclaration") for (const s of item.specifiers) found.push(s.local.name);
  }
  return found;
}

function references(ast, report) {
  const visit = (node, scopes, parent, key) => {
    if (!node || typeof node.type !== "string") return;
    const inside = extra => [...scopes, new Set(extra)];
    const all = (list, where) => { for (const item of list) visit(item, where, node, null); };
    switch (node.type) {
      case "Identifier": report(node, scopes); return;
      case "Program": all(node.body, inside(declared(node.body))); return;
      case "BlockStatement": case "StaticBlock": all(node.body, inside(declared(node.body))); return;
      case "FunctionDeclaration": case "FunctionExpression": case "ArrowFunctionExpression": {
        const own = node.params.flatMap(p => names(p, []));
        if (node.id && node.type === "FunctionExpression") own.push(node.id.name);
        const where = inside(own);
        for (const p of node.params) pattern(p, where);
        visit(node.body, where, node, "body"); return;
      }
      case "ClassDeclaration": case "ClassExpression": visit(node.superClass, scopes, node); all(node.body.body, scopes); return;
      case "MethodDefinition": case "PropertyDefinition": case "Property":
        if (node.computed) visit(node.key, scopes, node);
        visit(node.value, scopes, node); return;
      case "MemberExpression": visit(node.object, scopes, node); if (node.computed) visit(node.property, scopes, node); return;
      case "VariableDeclarator": pattern(node.id, scopes); visit(node.init, scopes, node); return;
      case "CatchClause": { const where = inside(names(node.param, [])); visit(node.body, where, node); return; }
      case "ForStatement": case "ForInStatement": case "ForOfStatement": {
        const head = node.type === "ForStatement" ? node.init : node.left;
        const where = inside(head?.type === "VariableDeclaration" ? declared([head]) : []);
        for (const part of ["init", "left", "test", "update", "right", "body"]) visit(node[part], where, node);
        return;
      }
      case "SwitchStatement": {
        visit(node.discriminant, scopes, node);
        const where = inside(node.cases.flatMap(c => declared(c.consequent)));
        for (const c of node.cases) { visit(c.test, where, c); all(c.consequent, where); }
        return;
      }
      case "LabeledStatement": visit(node.body, scopes, node); return;
      case "BreakStatement": case "ContinueStatement": case "ImportDeclaration": return;
      case "ExportNamedDeclaration": visit(node.declaration, scopes, node); return;
      // typeof x never throws: it is how optional features ask for one another.
      case "UnaryExpression": if (node.operator === "typeof" && node.argument.type === "Identifier") return; visit(node.argument, scopes, node); return;
      default:
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) { for (const item of value) visit(item, scopes, node); } else visit(value, scopes, node);
        }
    }
  };
  // In a pattern only default values and computed keys read a name.
  const pattern = (node, scopes) => {
    if (!node) return;
    if (node.type === "AssignmentPattern") { pattern(node.left, scopes); visit(node.right, scopes, node); }
    else if (node.type === "ObjectPattern") for (const p of node.properties) { if (p.computed) visit(p.key, scopes, p); pattern(p.type === "RestElement" ? p.argument : p.value, scopes); }
    else if (node.type === "ArrayPattern") for (const p of node.elements) pattern(p, scopes);
    else if (node.type === "RestElement") pattern(node.argument, scopes);
  };
  visit(ast, [], null, null);
}

const parsed = pages.map(page => {
  const source = readFileSync(path.join(folder, page.file), "utf8");
  return {...page, source, ast: acorn.parse(source, {ecmaVersion: "latest", sourceType: page.module ? "module" : "script", locations: true})};
});
const shared = new Set(), owners = new Map();
const problems = [];
for (const page of parsed) {
  const visible = page.module
    ? [...page.source.matchAll(/^Object\.assign\(globalThis, \{([^}]*)\}\);/gm)].flatMap(m => m[1].match(/[\w$]+/g) || [])
    : declared(page.ast.body);
  for (const [, name] of page.source.matchAll(/(?:globalThis|window)\.([A-Z][\w$]*) = /g)) visible.push(name);
  for (const name of visible) {
    if (owners.has(name)) problems.push(`${page.file}: ${name} is also defined in ${owners.get(name)}`);
    owners.set(name, page.file); shared.add(name);
  }
}
for (const page of parsed) {
  references(page.ast, (node, scopes) => {
    if (shared.has(node.name) || BROWSER.has(node.name) || scopes.some(scope => scope.has(node.name))) return;
    const hidden = parsed.find(other => other.module && other !== page && declared(other.ast.body).includes(node.name));
    problems.push(`${page.file}:${node.loc.start.line}: ${node.name} is ${hidden ? `private to the module ${hidden.file}` : "not defined"}`);
  });
}
const files = readdirSync(folder).filter(file => file.endsWith(".js"));
for (const file of files) if (!pages.some(page => page.file === file)) problems.push(`${file} is not loaded by index.html`);
if (problems.length) { console.error([...new Set(problems)].join("\n")); process.exit(1); }
console.log(`${pages.length} page scripts, ${pages.filter(page => page.module).length} of them modules: every name is defined`);
