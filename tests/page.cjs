"use strict";

// The page for tests: runs the actual page scripts, in the order of index.html, with a small
// DOM stand-in. No browser and no network; a test answers the requests itself.
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const staticDir = path.join(__dirname, "../src/tagcast/static");
const settle = () => new Promise(resolve => setImmediate(resolve));

function page({hash = "", storage = {}, server = true, browserNavigator = {}, metadataClass, setupAudio, deferReady = false, signInBridge, uploadBridge, openWindow, browserResizeObserver} = {}) {
  const nodes = new Map(), requests = [], downloads = [], blobs = new Map();
  const documentEvents = new Map();
  const timers = new Map(), windowEvents = new Map();
  // A small stand-in for the browser's history: entries with a state and a hash.
  const location = {search: "", hash, pathname: "/"};
  const entries = [{state: null, hash}];
  let current = 0;
  const history = {
    get state() { return entries[current].state; },
    get length() { return entries.length; },
    pushState(state, _, hash) { entries.splice(current + 1, Infinity, {state: structuredClone(state), hash}); current += 1; location.hash = hash; },
    replaceState(state, _, hash) { entries[current] = {state: structuredClone(state), hash: hash ?? entries[current].hash}; location.hash = entries[current].hash; },
    go(delta) {
      if (!entries[current + delta]) return;
      current += delta; location.hash = entries[current].hash;
      for (const handler of windowEvents.get("popstate") || []) handler({state: structuredClone(entries[current].state)});
    },
    back() { this.go(-1); }, forward() { this.go(1); }};
  let nextTimer = 1;
  let respond = null;
  let respondStatus = null;
  let respondUpdates = null;
  let respondNotes = null;
  let respondAlbumNotes = null;
  let respondLyricsCache = null;
  let respondCatalog = null;
  let playbackClock = 0;
  function element() {
    const classes = new Set();
    const events = new Map(), attributes = new Map();
    return {value: "", checked: false, disabled: false, readOnly: false, dataset: {}, options: [], children: [], innerHTML: "", textContent: "",
      appendChild(node) { this.children = this.children.filter(child => child !== node); this.children.push(node); return node; },
      isConnected: true, style: {setProperty(name,value){this[name]=value;},removeProperty(name){delete this[name];}}, clientWidth: 1265, clientHeight: 710,
      getBoundingClientRect() { return {left: 1000, right: 1042, top: 300, bottom: 336, width: 220, height: 130}; },
      paused: true,
      classList: {add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
        toggle: (c, on) => on ? classes.add(c) : classes.delete(c)},
      addEventListener(type, handler) { const handlers = events.get(type) || []; handlers.push(handler); events.set(type, handlers); },
      emit(type, event = {}) { return Promise.all((events.get(type) || []).map(handler => handler({preventDefault() {}, ...event}))); },
      dispatchEvent(event) {
        const delivered = {type: event.type, target: this, bubbles: event.bubbles};
        for (const handler of events.get(event.type) || []) handler(delivered);
        if (event.bubbles) for (const handler of documentEvents.get(event.type) || []) handler(delivered);
        return true;
      },
      closest() { return null; },
      querySelector() { return null; }, querySelectorAll() { return []; },
      elements: {namedItem() { return null; }}, reportValidity() { return true; },
      showModal() { this.open = true; }, close() { this.open = false; }, focus() { document.activeElement = this; },
      play() { this.paused = false; this.emit("play"); return Promise.resolve(); },
      pause() { this.paused = true; this.emit("pause"); }, load() {},
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return name === "src" ? this.src : attributes.get(name); },
      removeAttribute(name) { attributes.delete(name); if (name === "src") delete this.src; }};
  }
  let respondServiceStatus = null;
  const document = {body: element(), documentElement: element(),
    getElementById(id) { return this.querySelector(`#${id}`); },
    createElement(tag) { assert.equal(tag, "a"); return {click() { downloads.push({name: this.download, blob: blobs.get(this.href)}); }}; },
    addEventListener(type, handler) { const handlers = documentEvents.get(type) || []; handlers.push(handler); documentEvents.set(type, handlers); },
    querySelector(selector) {
      if (selector === "dialog[open]") return [...nodes.entries()].find(([name, node]) => ["#editor", "#review", "#artwork", "#history", "#connect", "#settings", "#updates", "#trash-review", "#cover-lightbox", "#help-dialog", "#tag-dialog", "#audio-output-dialog", "#playlist-import", "#playlist-order", "#track-comparison"].includes(name) && node.open)?.[1] || null;
      if (!nodes.has(selector)) nodes.set(selector, element());
      return nodes.get(selector);
    }, querySelectorAll() { return []; }};
  document.querySelector("#audio").hidden = true;
  document.querySelector("#gapless-transport").hidden = false;
  document.querySelector("#sort").value = "artist";
  document.querySelector("#now-playing-panel").hidden = true;
  const window = {scrollY: 0, scrollTo({top}) { this.scrollY = top; },
    addEventListener(type, handler) { const handlers = windowEvents.get(type) || []; handlers.push(handler); windowEvents.set(type, handlers); },
    removeEventListener(type, handler) { windowEvents.set(type, (windowEvents.get(type) || []).filter(fn => fn !== handler)); }};
  if (signInBridge) window.tagcastSignIn = signInBridge;
  if (uploadBridge) window.tagcastUploads = uploadBridge;
  if (openWindow) window.open = openWindow;
  if (setupAudio) setupAudio(document.querySelector("#audio"));
  const context = vm.createContext({document, window, location, history, navigator: browserNavigator, MediaMetadata: metadataClass, console, confirm: () => true,
    Event, AbortController, ResizeObserver: browserResizeObserver, performance: {now: () => playbackClock},
    localStorage: {getItem(key) { return storage[key] ?? null; }, setItem(key, value) { storage[key] = String(value); }, removeItem(key) { delete storage[key]; }}, structuredClone,
    URL: class extends URL {
      static createObjectURL(blob) { const url = `blob:test-${blobs.size}`; blobs.set(url, blob); return url; }
      static revokeObjectURL(url) { blobs.delete(url); }
    }, URLSearchParams, Blob, TextDecoder, TextEncoder,
    setTimeout(callback, delay) { const id = nextTimer++; timers.set(id, {callback, delay}); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval() { return 1; }, clearInterval() {},
    fetch: async (url, options) => {
      requests.push({url, options});
      if (url === "/1001-album-notes.json") return respondNotes ? respondNotes(url, options)
        : {ok: true, json: async () => ({schema: 1, entries: []})};
      if (url.startsWith("/api/album-guide/album?")) return respondAlbumNotes ? respondAlbumNotes(url, options)
        : {ok:true,json:async()=>({entries:[]})};
      if (url.startsWith("/api/lyrics/cache?")) return respondLyricsCache ? respondLyricsCache(url, options)
        : {ok:true,json:async()=>({tracks:[]})};
      // Interface text catalogs are static files next to the page.
      if (/^\/i18n\/[a-z-]+\.json$/i.test(url)) return respondCatalog ? respondCatalog(url, options)
        : {ok: true, json: async () => JSON.parse(readFileSync(path.join(staticDir, url), "utf8"))};
      if (url === "/api/status" && respondStatus) return respondStatus(url, options);
      if (url === "/api/updates" || url === "/api/updates/check") return respondUpdates ? respondUpdates(url, options)
        : {ok: true, json: async () => ({current: "0.10.1", latest: "0.10.1", available: false, state: "current", auto_updates: true})};
      if (url.startsWith("/api/service-status")) return respondServiceStatus ? respondServiceStatus(url, options) : {ok:true,json:async()=>({overall:"unknown",services:[],stale:true})};
      if (respond && url !== "/api/status") return respond(url, options);
      assert.equal(url, "/api/status", "Only the initial status read is allowed in preview tests");
      if (!server) throw Error("No local server");
      return {ok: true, json: async () => ({connected: false, configured: false})};
    }});
  const pageHTML = readFileSync(path.join(staticDir, "index.html"), "utf8");
  for (const [, source] of pageHTML.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(source, context);
  const scripts = [...pageHTML.matchAll(/<script src="([^"]+)"/g)];
  for (const [, file] of scripts) vm.runInContext(readFileSync(path.join(staticDir, file), "utf8"), context, {filename: file});
  if (!deferReady) for (const handler of documentEvents.get("DOMContentLoaded") || []) handler();
  return {run: source => vm.runInContext(source, context), nodes, requests, downloads, history, location,
    setPlaybackClock(value) { playbackClock = value; },
    setFetch(handler) { respond = handler; },
    setStatusFetch(handler) { respondStatus = handler; },
    setServiceStatusFetch(handler) { respondServiceStatus = handler; },
    setUpdateFetch(handler) { respondUpdates = handler; },
    setNotesFetch(handler) { respondNotes = handler; },
    setAlbumNotesFetch(handler) { respondAlbumNotes = handler; },
    setLyricsCacheFetch(handler) { respondLyricsCache = handler; },
    setCatalogFetch(handler) { respondCatalog = handler; },
    async emitWindow(type, event = {}) { for (const handler of windowEvents.get(type) || []) await handler(event); },
    flushTimers(delay) {
      for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.callback(); }
    },
    async emitDocument(type, event = {}) {
      const dispatched = {target: {closest: () => null}, ...event};
      await Promise.all((documentEvents.get(type) || []).map(handler => handler(dispatched)));
    },
    async click(matches) {
      const event = {target: {closest: selector => matches[selector] || selector.split(',').map(s => matches[s.trim()]).find(Boolean) || null}};
      for (const handler of documentEvents.get("click") || []) await handler(event);
      await new Promise(resolve => setImmediate(resolve));
    },
    async change(target) {
      for (const handler of documentEvents.get("change") || []) await handler({target});
    },
    async keydown(key) {
      for (const handler of documentEvents.get("keydown") || []) await handler({key, target: {closest: () => null}});
    },
    json: source => JSON.parse(vm.runInContext(`JSON.stringify(${source})`, context))};
}

// The demo library as a connected one.
function livePage(options) {
  const p = page(options);
  p.run(`const first = state.details.get(state.albums[0].id);
    Object.assign(first, {artist_id: 42, artist_image: "https://example.test/artist-150", artist_artwork_id: 8});
    const second = state.details.get(state.albums[2].id);
    Object.assign(second, {artist_id: 43, artist_image: "https://example.test/other-150", artist_artwork_id: 9});
    state.albums = [...state.details.values()].map(summarize); state.mode = "live"`);
  return p;
}

module.exports = {staticDir, settle, page, livePage};
