"use strict";

// The optional equalizer and ReplayGain levelling (sound-processing.js) with a small DOM and Web
// Audio stand-in, and its AudioWorklet (worklets/sound-worklet.js) run directly in Node.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const staticDir = path.join(__dirname, "../src/tagcast/static");
const source = readFileSync(path.join(staticDir, "sound-processing.js"), "utf8");
const {SoundLimiter, TagcastSoundProcessor} = require(path.join(staticDir, "worklets/sound-worklet.js"));

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };

function page({storage = {}, webAudio = true, contextState = "running", resumes = true, sinkSupport = true, sinkId = "", confirmed = true} = {}) {
  const log = {sequence: [], contexts: [], messages: [], sinks: [], toasts: [], nodes: []};
  const nodes = new Map(), documentListeners = {}, audioListeners = {};
  function element(id) {
    if (!nodes.has(id)) {
      nodes.set(id, {id, value: "", checked: false, disabled: false, hidden: false, textContent: "", innerHTML: "", open: false,
        attributes: {}, listeners: {}, clicks: 0,
        addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
        emit(type, event = {}) { for (const handler of this.listeners[type] || []) handler({target: this, ...event}); },
        setAttribute(name, value) { this.attributes[name] = String(value); }, focus() { this.focused = true; }, click() { this.clicks += 1; }});
    }
    return nodes.get(id);
  }
  const audio = {paused: true, sinkId,
    addEventListener(type, handler) { (audioListeners[type] ||= []).push(handler); },
    emit(type) { for (const handler of audioListeners[type] || []) handler({}); }};
  const context = {
    $: selector => element(selector), audio, player: {queue: [], index: 0}, console,
    localStorage: {getItem: key => Object.hasOwn(storage, key) ? storage[key] : null, setItem: (key, value) => { storage[key] = String(value); }},
    document: {addEventListener(type, handler) { documentListeners[type] = handler; }, querySelector: id => nodes.get(id) || null},
    TagcastI18n: {text: (key, params) => params ? `${key} ${JSON.stringify(params)}` : key,
      html: key => key, number: value => String(value), subscribe() {}},
    escapeHtml: value => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`),
    toast: message => log.toasts.push(message), confirm: () => confirmed,
    performance: {now: () => 1000}, setTimeout: callback => { queueMicrotask(callback); return 1; }, clearTimeout() {}, queueMicrotask,
  };
  if (webAudio) {
    class AudioContext {
      constructor(options) {
        this.options = options; this.state = contextState; this.sampleRate = 48000; this.destination = {name: "destination"}; this.listeners = {};
        this.audioWorklet = {addModule: async url => { log.sequence.push(`module:${url}`); }};
        log.contexts.push(this);
      }
      resume() { if (resumes) this.state = "running"; return Promise.resolve(); }
      close() { this.state = "closed"; return Promise.resolve(); }
      createMediaElementSource(element) {
        log.sequence.push("source");
        assert.equal(element, audio);
        return {connections: [], connect(target) { this.connections.push(target); }};
      }
      addEventListener(type, handler) { this.listeners[type] = handler; }
    }
    if (sinkSupport) AudioContext.prototype.setSinkId = function (id) { log.sinks.push(id); log.sequence.push(`sink:${id}`); this.sinkId = id; return Promise.resolve(); };
    class AudioWorkletNode {
      constructor(audioContext, name, options) {
        Object.assign(this, {audioContext, name, options, connections: []});
        this.port = {postMessage: message => { log.messages.push(message); log.sequence.push("chain"); }, onmessage: null};
        log.nodes.push(this); log.sequence.push(`node:${name}`);
      }
      connect(target) { this.connections.push(target); }
    }
    Object.assign(context, {AudioContext, AudioWorkletNode});
  }
  vm.createContext(context);
  vm.runInContext(source, context, {filename: "sound-processing.js"});
  const run = code => vm.runInContext(code, context);
  return {run, json: code => JSON.parse(run(`JSON.stringify(${code})`)), element, audio, storage, log, documentListeners,
    play: async () => { audio.paused = false; audio.emit("play"); await settle(); }};
}

const AUTOEQ = `Preamp: -6.2 dB\r
Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70\r
Filter 2: ON PK Fc 180 Hz Gain -3.1 dB Q 0.83\r
Filter 3: OFF PK Fc 2000 Hz Gain 4 dB Q 1\r
# A comment line\r
Filter 4: ON HSC Fc 10000 Hz Gain -2.0 dB Q 0.70\r
Filter: ON HSC Fc 8000 Hz Gain 3 dB\r
`;

test("AutoEQ and Equalizer APO presets are parsed strictly and locally", () => {
  const p = page();
  const parsed = p.json(`parseSoundPreset(${JSON.stringify("﻿" + AUTOEQ)})`);
  assert.equal(parsed.preamp, -6.2);
  assert.deepEqual(parsed.filters, [
    {type: "LSC", freq: 105, gain: 5.5, q: 0.7}, {type: "PK", freq: 180, gain: -3.1, q: 0.83},
    {type: "HSC", freq: 10000, gain: -2, q: 0.7}, {type: "HSC", freq: 8000, gain: 3, q: 0.71}]);
  assert.equal(p.json(`parseSoundPreset("Filter 1: ON PK Fc 1000 Hz Gain 2 dB Q 1")`).preamp, 0, "a missing preamp is 0 dB");
  const error = text => p.json(`(() => { try { parseSoundPreset(${JSON.stringify(text)}); return null; } catch (e) { return {key: e.key, params: e.params}; } })()`);
  assert.equal(error("  \n ").key, "sound.eq.error.empty");
  assert.equal(error("x".repeat(65537)).key, "sound.eq.error.large");
  assert.deepEqual(error("Preamp: -3 dB\nHello there"), {key: "sound.eq.error.line", params: {line: 2, text: "Hello there"}});
  assert.deepEqual(error("Filter 1: ON LP Fc 100 Hz"), {key: "sound.eq.error.type", params: {line: 1, type: "LP"}});
  assert.equal(error("Filter 1: ON PK Fc 100 Hz Gain 3 dB").key, "sound.eq.error.line", "a peaking filter needs its Q");
  assert.equal(error("Filter 1: ON PK Fc 100 Hz Q 1").key, "sound.eq.error.line", "every filter needs a gain");
  assert.deepEqual(error("Filter 1: ON PK Fc 30000 Hz Gain 3 dB Q 1"), {key: "sound.eq.error.range", params: {line: 1}});
  assert.equal(error("Filter 1: ON PK Fc 100 Hz Gain 31 dB Q 1").key, "sound.eq.error.range");
  assert.equal(error("Preamp: -3 dB\nPreamp: -2 dB\nFilter 1: ON PK Fc 100 Hz Gain 3 dB Q 1").key, "sound.eq.error.line");
  assert.equal(error("Preamp: -40 dB\nFilter 1: ON PK Fc 100 Hz Gain 3 dB Q 1").key, "sound.eq.error.line");
  assert.equal(error("Filter 1: OFF PK Fc 100 Hz Gain 3 dB Q 1").key, "sound.eq.error.noFilters");
  const many = Array.from({length: 21}, (_, i) => `Filter ${i + 1}: ON PK Fc ${100 + i} Hz Gain 1 dB Q 1`).join("\n");
  assert.deepEqual(error(many), {key: "sound.eq.error.tooMany", params: {count: 20}});
  assert.equal(error(`Filter 1: ON PK Fc 100 Hz Gain 1 dB Q 1\n${"z".repeat(80)}`).params.text.length, 60, "error text is shortened");
});

test("cookbook filters reach their gains and the custom bands get an automatic preamp", () => {
  const p = page();
  const level = (filters, frequency) => p.run(`soundResponseDb(soundCoefficients(${JSON.stringify(filters)}, 48000), 48000, ${frequency})`);
  const peak = [{type: "PK", freq: 1000, gain: 6, q: 1.41}];
  assert.ok(Math.abs(level(peak, 1000) - 6) < 1e-9);
  assert.ok(Math.abs(level(peak, 0)) < 1e-9);
  assert.ok(Math.abs(level(peak, 20)) < 0.01);
  const low = [{type: "LSC", freq: 100, gain: 6, q: 0.71}], high = [{type: "HSC", freq: 8000, gain: -4, q: 0.71}];
  assert.ok(Math.abs(level(low, 0) - 6) < 1e-9);
  assert.ok(Math.abs(level(low, 24000)) < 1e-9);
  assert.ok(Math.abs(level(high, 0)) < 1e-9);
  assert.ok(Math.abs(level(high, 24000) + 4) < 1e-9);
  assert.equal(p.run(`soundCoefficients([{type: "PK", freq: 1000, gain: 0, q: 1}, {type: "PK", freq: 30000, gain: 3, q: 1}], 48000).length`), 0,
    "flat bands and bands above the output's range are left out");
  assert.equal(p.json("soundEqualizer()").preamp, 0);
  p.run("soundProcessing.prefs.bands[5] = 6");
  assert.equal(p.json("soundEqualizer()").preamp, -6);
  p.run("soundProcessing.prefs.bands[4] = 6");
  assert.ok(p.json("soundEqualizer()").preamp < -6, "overlapping boosts lower the level further");
  p.run("soundProcessing.prefs.bands = soundProcessing.prefs.bands.map(() => -6)");
  assert.equal(p.json("soundEqualizer()").preamp, 0, "cuts never raise the level");
});

test("stored choices are validated strictly and fall back to off", () => {
  for (const stored of ["{bad json", "[]", "null", JSON.stringify({eq: "yes", gain: 1})]) {
    const p = page({storage: {"tagcast-sound": stored}});
    assert.deepEqual(p.json("soundProcessing.prefs"), {eq: false, gain: false, preset: "custom", bands: Array(10).fill(0), gainPreamp: 0, presets: []});
  }
  const filters = [{type: "PK", freq: 1000, gain: 3, q: 1}];
  const p = page({storage: {"tagcast-sound": JSON.stringify({eq: true, gain: true, preset: "pmissing", gainPreamp: 2.3,
    bands: [20, 3.2, -4, "5", 0, 0, 0, 0, 0, -12],
    presets: [{id: "p1", name: " Headphones ", preamp: -3, filters}, {id: "p1", name: "Duplicate", preamp: 0, filters},
      {id: "bad id", name: "Bad", preamp: 0, filters}, {id: "p2", name: "", preamp: 0, filters},
      {id: "p3", name: "Low pass", preamp: 0, filters: [{type: "LP", freq: 100, gain: 0, q: 1}]},
      {id: "p4", name: "Extra", preamp: 99, filters, extra: "ignored"}]})}});
  const prefs = p.json("soundProcessing.prefs");
  assert.equal(prefs.eq, true); assert.equal(prefs.gain, true);
  assert.deepEqual(prefs.bands, [0, 3, -4, 0, 0, 0, 0, 0, 0, -12]);
  assert.equal(prefs.gainPreamp, 2.5);
  assert.equal(prefs.preset, "custom", "a preset that no longer exists falls back to the custom bands");
  assert.deepEqual(prefs.presets, [{id: "p1", name: "Headphones", preamp: -3, filters}, {id: "p4", name: "Extra", preamp: 0, filters}]);
});

test("nothing is routed while off, paused or unsupported", async () => {
  const p = page();
  await p.play();
  assert.equal(p.log.contexts.length, 0, "playback alone never creates an audio graph");
  assert.equal(p.element("#sound-status").textContent, "sound.status.off");
  const unsupported = page({webAudio: false});
  unsupported.element("#sound-eq-enabled").emit("change", {target: {checked: true}});
  await unsupported.play();
  assert.equal(unsupported.json("soundProcessing.prefs.eq"), false);
  assert.equal(unsupported.element("#sound-eq-enabled").disabled, true);
  assert.equal(unsupported.element("#sound-status").textContent, "sound.status.unsupported");
  assert.match(unsupported.run("soundSettings()"), /disabled/);
  const paused = page();
  paused.element("#sound-eq-enabled").emit("change", {target: {checked: true}});
  await settle();
  assert.equal(paused.log.contexts.length, 0, "turning it on while paused waits for playback");
  assert.equal(paused.element("#sound-status").textContent, "sound.status.waiting");
  assert.equal(JSON.parse(paused.storage["tagcast-sound"]).eq, true);
});

test("an explicit choice routes the same element once, into a running context, with the chain ready first", async () => {
  const p = page({sinkId: "speaker-2"});
  p.documentListeners.change({target: {id: "sound-settings-eq", checked: true}});
  await p.play();
  assert.equal(p.log.contexts.length, 1);
  assert.equal(p.log.contexts[0].options.latencyHint, "playback");
  assert.deepEqual(p.log.sequence, ["module:worklets/sound-worklet.js", "sink:speaker-2", "node:tagcast-sound", "chain", "source"]);
  const node = p.log.nodes[0];
  assert.deepEqual([...node.options.outputChannelCount], [2]);
  assert.deepEqual(node.connections, [p.log.contexts[0].destination]);
  assert.equal(p.run("soundRouted()"), true);
  assert.equal(p.element("#sound-status").textContent, "sound.status.active");
  assert.equal(p.log.messages[0].limit, true);
  p.audio.emit("play"); await settle();
  assert.equal(p.log.sequence.filter(step => step === "source").length, 1, "createMediaElementSource runs only once");
  p.audio.sinkId = "default";
  await p.run("syncSoundOutput()");
  assert.equal(p.log.sinks.at(-1), "", "System default follows the context's default output");
  // Turning both off leaves an exact passthrough: no gain, no filters, no limiter.
  p.element("#sound-eq-enabled").emit("change", {target: {checked: false}});
  assert.deepEqual({gain: p.log.messages.at(-1).gain, bands: p.log.messages.at(-1).coefs.length, limit: p.log.messages.at(-1).limit}, {gain: 1, bands: 0, limit: false});
  assert.equal(p.element("#sound-status").textContent, "sound.status.bypassed");
});

test("a held-back context, an output the graph cannot follow and AirPlay keep ordinary playback", async () => {
  const held = page({contextState: "suspended", resumes: false, storage: {"tagcast-sound": JSON.stringify({eq: true})}});
  await held.play();
  assert.equal(held.log.contexts[0].state, "closed");
  assert.equal(held.log.sequence.includes("source"), false, "a suspended context would silence the music");
  assert.equal(held.element("#sound-status").textContent, "sound.status.blocked");
  assert.equal(held.json("soundProcessing.failed"), false);
  const output = page({sinkSupport: false, sinkId: "speaker-2", storage: {"tagcast-sound": JSON.stringify({gain: true})}});
  await output.play();
  assert.equal(output.log.contexts.length, 0);
  assert.equal(output.element("#sound-status").textContent, "sound.status.output");
  const airplay = page({storage: {"tagcast-sound": JSON.stringify({eq: true})}});
  airplay.audio.webkitCurrentPlaybackTargetIsWireless = true;
  await airplay.play();
  assert.equal(airplay.log.contexts.length, 0);
  const defaultSink = page({sinkSupport: false, storage: {"tagcast-sound": JSON.stringify({eq: true})}});
  await defaultSink.play();
  assert.equal(defaultSink.run("soundRouted()"), true, "the default output needs no setSinkId");
});

test("ReplayGain uses the current track's stored value, extra gain and a bounded total", async () => {
  const p = page({storage: {"tagcast-sound": JSON.stringify({gain: true, gainPreamp: 3})}});
  p.run(`player.queue = [{id: "1", replayGain: -9}, {id: "2"}, {id: "3", replayGain: -80}]; player.index = 0`);
  const gain = () => p.run("soundChain(48000).gain");
  assert.ok(Math.abs(gain() - Math.pow(10, -6 / 20)) < 1e-12);
  p.run("player.index = 1");
  assert.ok(Math.abs(gain() - Math.pow(10, 3 / 20)) < 1e-12, "a missing value plays at 0 dB plus the extra gain");
  p.run("player.index = 2");
  assert.ok(Math.abs(gain() - Math.pow(10, -48 / 20)) < 1e-12);
  p.run("soundProcessing.prefs.gain = false; player.index = 0");
  assert.equal(gain(), 1);
  p.run("soundProcessing.prefs.gain = true; soundProcessing.prefs.gainPreamp = 0");
  await p.play();
  const sent = p.log.messages.length;
  p.run("player.index = 1; soundTrackChanged()");
  assert.equal(p.log.messages.length, sent + 1, "a new track (also at a gapless boundary) sends its own gain");
  assert.equal(p.log.messages.at(-1).gain, 1);
  assert.equal(p.log.messages.at(-1).coefs.length, 0, "levelling alone adds no filters");
  p.run("player.index = 0");
  p.element("#sound-gain-preamp").emit("input", {target: {value: "13"}});
  assert.equal(p.json("soundProcessing.prefs.gainPreamp"), 12);
  p.run("soundProcessing.prefs.eq = true; soundProcessing.prefs.bands[5] = 6; pushSoundChain()");
  assert.ok(Math.abs(p.log.messages.at(-1).gain - Math.pow(10, (-6 - 9 + 12) / 20)) < 1e-12, "equalizer preamp, ReplayGain and extra gain add up");
  assert.equal(p.log.messages.at(-1).coefs.length, 5);
});

test("built-in presets survive reload, apply their displayed curve and can be edited in Custom", () => {
  const p = page({storage: {"tagcast-sound": JSON.stringify({preset: "bass-boost", bands: Array(10).fill(-1)})}});
  const select = p.element("#sound-eq-preset");
  assert.equal(select.value, "bass-boost");
  assert.match(select.innerHTML, /<optgroup[^>]*>.*value="flat"/);
  assert.equal(p.element("#sound-eq-remove").hidden, true);
  assert.equal(p.element("#sound-eq-bands").hidden, false);
  assert.equal(p.element("#sound-band-1").value, "4");
  const {filters, preamp} = p.json("soundEqualizer()");
  assert.ok(filters.some(filter => filter.freq === 64 && filter.gain === 4));
  assert.ok(preamp <= -4);
  assert.equal(p.json("soundChain(48000)").gain, 1, "choosing a preset alone leaves EQ off");
  select.emit("change", {target: {value: "custom"}});
  assert.equal(p.element("#sound-band-1").value, "-1");
  select.emit("change", {target: {value: "bass-boost"}});
  p.element("#sound-band-1").emit("input", {target: {value: "3.5"}});
  assert.equal(select.value, "custom");
  assert.deepEqual(p.json("soundProcessing.prefs.bands"), [3, 3.5, 3, 1, 0, 0, 0, 0, 0, 0]);
  select.emit("change", {target: {value: "bass-boost"}});
  assert.equal(p.element("#sound-band-1").value, "4");
  select.emit("change", {target: {value: "flat"}});
  assert.deepEqual(p.json("soundEqualizer()"), {filters: [], preamp: 0});
  assert.deepEqual(p.json("soundProcessing.prefs.presets"), []);
});

test("presets are added, chosen and removed only in this browser", () => {
  const p = page({confirmed: false});
  p.element("#sound-eq-import-name").value = "  ";
  p.element("#sound-eq-import-text").value = AUTOEQ;
  p.element("#sound-eq-import-save").emit("click");
  assert.match(p.element("#sound-eq-import-error").textContent, /^sound\.eq\.error\.name /);
  p.element("#sound-eq-import-name").value = "My <headphones>";
  p.element("#sound-eq-import-text").value = "nonsense";
  p.element("#sound-eq-import-save").emit("click");
  assert.match(p.element("#sound-eq-import-error").textContent, /^sound\.eq\.error\.line /);
  assert.equal(p.json("soundProcessing.prefs.presets").length, 0);
  p.element("#sound-eq-import-text").value = AUTOEQ;
  p.element("#sound-eq-import-save").emit("click");
  const prefs = p.json("soundProcessing.prefs");
  assert.equal(prefs.presets.length, 1);
  assert.equal(prefs.preset, prefs.presets[0].id);
  assert.match(prefs.preset, /^p[0-9a-z]{1,20}$/);
  assert.equal(p.element("#sound-eq-import-error").textContent, "");
  assert.equal(p.element("#sound-eq-import-text").value, "");
  assert.deepEqual(p.log.toasts, ['sound.eq.added {"name":"My <headphones>"}']);
  assert.match(p.element("#sound-eq-preset").innerHTML, /My &#60;headphones&#62;/, "preset names are escaped");
  assert.equal(p.element("#sound-eq-bands").hidden, true);
  assert.equal(p.element("#sound-eq-remove").hidden, false);
  assert.equal(p.json("soundEqualizer()").preamp, -6.2, "an imported preset keeps its own preamp");
  assert.equal(p.json("JSON.parse(localStorage.getItem('tagcast-sound')).presets[0].filters.length"), 4);
  p.element("#sound-band-5").emit("input", {target: {value: "6"}});
  assert.equal(p.json("soundProcessing.prefs.bands[5]"), 0, "the custom bands are locked while a preset is chosen");
  p.element("#sound-eq-preset").emit("change", {target: {value: "pnotthere"}});
  assert.equal(p.json("soundProcessing.prefs.preset"), prefs.preset);
  p.element("#sound-eq-remove").emit("click");
  assert.equal(p.json("soundProcessing.prefs.presets").length, 1, "declining the confirmation keeps the preset");
  p.run("confirm = () => true");
  p.element("#sound-eq-remove").emit("click");
  assert.deepEqual([p.json("soundProcessing.prefs.presets").length, p.json("soundProcessing.prefs.preset")], [0, "custom"]);
  p.element("#sound-band-5").emit("input", {target: {value: "12.4"}});
  assert.equal(p.json("soundProcessing.prefs.bands[5]"), 12, "a band is rounded to half a decibel and kept within ±12 dB");
  p.element("#sound-eq-reset").emit("click");
  assert.deepEqual(p.json("soundProcessing.prefs.bands"), Array(10).fill(0));
});

test("a preset file is read in the browser only, within its size limit", async () => {
  const p = page();
  p.element("#sound-eq-import-open").emit("click");
  assert.equal(p.element("#sound-eq-file").clicks, 1);
  await p.run("readSoundPresetFile")({size: 70000, name: "big.txt", text: async () => "never read"});
  assert.match(p.element("#sound-eq-import-error").textContent, /^sound\.eq\.error\.large/);
  await p.run("readSoundPresetFile")({size: 400, name: "Sennheiser HD 600 ParametricEQ.txt", text: async () => AUTOEQ});
  assert.equal(p.element("#sound-eq-import-text").value, AUTOEQ);
  assert.equal(p.element("#sound-eq-import-name").value, "Sennheiser HD 600 ParametricEQ");
  assert.equal(p.element("#sound-eq-import-error").textContent, "");
  await p.run("readSoundPresetFile")({size: 10, name: "broken.txt", text: async () => { throw new Error("unreadable"); }});
  assert.match(p.element("#sound-eq-import-error").textContent, /^sound\.eq\.error\.file/);
});

function processBlocks(processor, blocks, channels = 2) {
  const out = [];
  for (const block of blocks) {
    const output = [new Float32Array(block[0].length), new Float32Array(block[0].length)];
    processor.process([block.slice(0, channels)], [output]);
    out.push(output);
  }
  return out;
}

function noise(seed, frames, scale = 0.9) {
  let state = seed;
  return Array.from({length: frames}, () => { state = (state * 1103515245 + 12345) % 2147483648; return (state / 1073741824 - 1) * scale; });
}

test("the worklet passes samples through exactly, only delayed, at unity", () => {
  const processor = new TagcastSoundProcessor(), delay = processor.limiter.length - 1;
  const left = Float32Array.from(noise(1, 1024)), right = Float32Array.from(noise(2, 1024));
  const blocks = Array.from({length: 8}, (_, i) => [left.subarray(i * 128, i * 128 + 128), right.subarray(i * 128, i * 128 + 128)]);
  const out = processBlocks(processor, blocks);
  const [first, second] = [0, 1].map(channel => out.flatMap(block => [...block[channel]]));
  for (let i = 0; i < 1024; i++) {
    assert.equal(first[i], i < delay ? 0 : left[i - delay]);
    assert.equal(second[i], i < delay ? 0 : right[i - delay]);
  }
  // The limiter on, quiet music below its threshold: still exact.
  const limited = new TagcastSoundProcessor();
  limited.message({type: "chain", gain: 1, coefs: new Float64Array(0), limit: true});
  const quiet = Float32Array.from(noise(3, 512, 0.5));
  const mono = processBlocks(limited, Array.from({length: 4}, (_, i) => [quiet.subarray(i * 128, i * 128 + 128)]), 1);
  const samples = mono.flatMap(block => [...block[0]]), copy = mono.flatMap(block => [...block[1]]);
  for (let i = delay; i < 512; i++) assert.equal(samples[i], quiet[i - delay]);
  assert.deepEqual(copy, samples, "a mono source plays on both channels");
});

test("the lookahead limiter never lets a peak past its threshold and recovers to unity", () => {
  const limiter = new SoundLimiter(48000);
  limiter.enabled = true;
  const input = noise(4, 48000, 0.2);
  for (let i = 0; i < 48000; i += 997) input[i] = i % 2 ? 3.5 : -2.5; // Isolated loud peaks.
  for (let i = 20000; i < 20400; i++) input[i] = 1.8 * Math.sin(i / 7); // A loud passage.
  let maximum = 0;
  for (const value of input) {
    const frame = [value, -value * 0.5];
    limiter.frame(frame);
    maximum = Math.max(maximum, Math.abs(frame[0]), Math.abs(frame[1]));
  }
  assert.ok(maximum <= limiter.threshold + 1e-12, `${maximum} exceeds ${limiter.threshold}`);
  for (let i = 0; i < 48000; i++) limiter.frame([0.1, 0.1]);
  assert.equal(limiter.gain, 1);
  for (let i = 0; i < limiter.length; i++) limiter.frame([0.25, -0.25]);
  const last = [0.3, 0.3]; limiter.frame(last);
  assert.deepEqual(last, [0.25, -0.25], "back at exact unity");
  const loud = new TagcastSoundProcessor();
  loud.message({type: "chain", gain: 4, coefs: new Float64Array(0), limit: true});
  const music = Float32Array.from(noise(5, 2048, 0.9));
  const out = processBlocks(loud, Array.from({length: 16}, (_, i) => [music.subarray(i * 128, i * 128 + 128)]), 1);
  assert.ok(out.every(block => block[0].every(v => Math.abs(v) <= loud.limiter.threshold + 1e-6)));
});

test("chain changes crossfade or ramp without clicks or invalid samples", () => {
  const coefs = rate => {
    const p = page();
    return p.run(`soundCoefficients([{type: "PK", freq: 1000, gain: 6, q: 1.41}, {type: "LSC", freq: 90, gain: 4, q: 0.71}], ${rate})`);
  };
  const processor = new TagcastSoundProcessor(), delay = processor.limiter.length - 1;
  const music = Float32Array.from(noise(6, 4096, 0.4));
  const blocks = Array.from({length: 32}, (_, i) => [music.subarray(i * 128, i * 128 + 128), music.subarray(i * 128, i * 128 + 128)]);
  let output = [];
  blocks.forEach((block, i) => {
    if (i === 4) processor.message({type: "chain", gain: 0.5, coefs: Float64Array.from(coefs(48000)), limit: true});
    if (i === 12) processor.message({type: "chain", gain: 0.5, coefs: new Float64Array(0), limit: false});
    if (i === 14) processor.message({type: "chain", gain: 0.25, coefs: new Float64Array(0), limit: false});
    output = output.concat([...processBlocks(processor, [block])[0][0]]);
  });
  assert.ok(output.every(Number.isFinite));
  let largestStep = 0;
  for (let i = 1; i < output.length; i++) largestStep = Math.max(largestStep, Math.abs(output[i] - output[i - 1]));
  assert.ok(largestStep < 1.2, `no discontinuity beyond the music's own steps (${largestStep})`);
  // After the ramp to 0.25 has finished, the output is exactly a quarter of the delayed input.
  for (let i = 20 * 128; i < 4096; i++) assert.equal(output[i], Math.fround(music[i - delay] * 0.25));
  processor.message({type: "chain", gain: -1, coefs: new Float64Array(7), limit: "yes"});
  assert.deepEqual([processor.chain.target, processor.chain.coefs.length, processor.limiter.enabled], [1, 0, false], "malformed messages fall back to unity");
});
