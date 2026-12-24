"use strict";

// Optional equalizer and ReplayGain volume levelling for the player's one audio element.
// Both are off by default and remembered only in this browser profile (tagcast-sound).
//
// Nothing changes until the user turns one of them on. Then, at the next playback, the element is
// routed through a Web Audio graph: MediaElementSource -> AudioWorklet (worklets/sound-worklet.js) ->
// destination. createMediaElementSource cannot be undone, so after both are turned off again the
// worklet passes the samples through unchanged until the window reloads. Volume, mute and speed stay
// on the element (the browser applies them before the graph), the visualizer's captureStream tap
// keeps working, and the chosen output moves to AudioContext.setSinkId. No requests, no audio
// downloads and no changes to the queue, metadata or iBroadcast follow from any of this.

const SOUND_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const SOUND_BAND_Q = 1.41; // One octave per band.
const SOUND_LIMITS = {band: 12, gainPreamp: 12, presets: 12, filters: 20, name: 60, text: 65536,
  frequency: [10, 24000], gain: [-30, 30], q: [0.05, 20], preamp: [-30, 30]};
const SOUND_FILTER_TYPES = ["PK", "LSC", "HSC"];
const SOUND_DEFAULT_SHELF_Q = 0.71;
// Gain in dB, in SOUND_BANDS order. Keep the curves gentle enough for everyday listening.
const SOUND_BUILTIN_PRESETS = new Map([
  ["flat", {label: "sound.eq.builtin.flat", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}],
  ["bass-boost", {label: "sound.eq.builtin.bassBoost", bands: [3, 4, 3, 1, 0, 0, 0, 0, 0, 0]}],
  ["bass-reduction", {label: "sound.eq.builtin.bassReduction", bands: [-4, -4, -3, -1.5, 0, 0, 0, 0, 0, 0]}],
  ["warm", {label: "sound.eq.builtin.warm", bands: [0, 1, 2, 2, 1, 0, 0, -0.5, -1.5, -1.5]}],
  ["vocal", {label: "sound.eq.builtin.vocal", bands: [-2, -2, -1.5, -1, 0, 1, 2, 2, 0.5, 0]}],
  ["bright", {label: "sound.eq.builtin.bright", bands: [0, 0, 0, -0.5, -0.5, 0, 0.5, 1.5, 2.5, 2]}],
]);

const soundProcessing = {prefs: readSoundPrefs(), context: null, node: null, source: null, routing: null,
  failed: false, waiting: false, limitedAt: -Infinity, limitTimer: 0, importError: null, presetOptions: ""};

function soundNumber(value, min, max, fallback = 0) {
  const number = typeof value === "number" ? value : NaN;
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

function soundValidFilter(filter) {
  return Boolean(filter) && SOUND_FILTER_TYPES.includes(filter.type)
    && soundNumber(filter.freq, ...SOUND_LIMITS.frequency, NaN) === filter.freq
    && soundNumber(filter.gain, ...SOUND_LIMITS.gain, NaN) === filter.gain
    && soundNumber(filter.q, ...SOUND_LIMITS.q, NaN) === filter.q;
}

// Stored choices are checked strictly; anything unexpected falls back to the defaults.
function readSoundPrefs() {
  const prefs = {eq: false, gain: false, preset: "custom", bands: SOUND_BANDS.map(() => 0), gainPreamp: 0, presets: []};
  try {
    const stored = JSON.parse(localStorage.getItem("tagcast-sound") || "null");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return prefs;
    prefs.eq = stored.eq === true;
    prefs.gain = stored.gain === true;
    if (Array.isArray(stored.bands) && stored.bands.length === SOUND_BANDS.length) {
      prefs.bands = stored.bands.map(value => Math.round(soundNumber(value, -SOUND_LIMITS.band, SOUND_LIMITS.band) * 2) / 2);
    }
    prefs.gainPreamp = Math.round(soundNumber(stored.gainPreamp, -SOUND_LIMITS.gainPreamp, SOUND_LIMITS.gainPreamp) * 2) / 2;
    const seen = new Set();
    for (const preset of Array.isArray(stored.presets) ? stored.presets.slice(0, SOUND_LIMITS.presets) : []) {
      if (!preset || typeof preset.id !== "string" || !/^p[0-9a-z]{1,20}$/.test(preset.id) || seen.has(preset.id)) continue;
      const name = typeof preset.name === "string" ? preset.name.trim() : "";
      const filters = Array.isArray(preset.filters) ? preset.filters : [];
      if (!name || name.length > SOUND_LIMITS.name || !filters.length || filters.length > SOUND_LIMITS.filters) continue;
      if (!filters.every(soundValidFilter)) continue;
      seen.add(preset.id);
      prefs.presets.push({id: preset.id, name, preamp: soundNumber(preset.preamp, ...SOUND_LIMITS.preamp),
        filters: filters.map(({type, freq, gain, q}) => ({type, freq, gain, q}))});
    }
    if (SOUND_BUILTIN_PRESETS.has(stored.preset) || prefs.presets.some(preset => preset.id === stored.preset)) prefs.preset = stored.preset;
  } catch { /* Storage unavailable or malformed: the defaults keep playback unchanged. */ }
  return prefs;
}

function saveSoundPrefs() {
  try { localStorage.setItem("tagcast-sound", JSON.stringify(soundProcessing.prefs)); }
  catch { /* A private window keeps the choice for this page only. */ }
}

// Audio EQ Cookbook (Robert Bristow-Johnson) biquads, normalized: [b0, b1, b2, a1, a2].
// Shelves use the corner-frequency form with Q, as Equalizer APO's LSC and HSC filters do.
function soundBiquad(type, frequency, gain, q, rate) {
  const f = Math.min(frequency, rate * 0.49), w = 2 * Math.PI * f / rate;
  const cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), a = Math.pow(10, gain / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === "PK") {
    b0 = 1 + alpha * a; b1 = -2 * cos; b2 = 1 - alpha * a;
    a0 = 1 + alpha / a; a1 = -2 * cos; a2 = 1 - alpha / a;
  } else {
    const root = 2 * Math.sqrt(a) * alpha, sign = type === "LSC" ? 1 : -1;
    b0 = a * ((a + 1) - sign * (a - 1) * cos + root);
    b1 = sign * 2 * a * ((a - 1) - sign * (a + 1) * cos);
    b2 = a * ((a + 1) - sign * (a - 1) * cos - root);
    a0 = (a + 1) + sign * (a - 1) * cos + root;
    a1 = -sign * 2 * ((a - 1) + sign * (a + 1) * cos);
    a2 = (a + 1) + sign * (a - 1) * cos - root;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function soundCoefficients(filters, rate) {
  const usable = filters.filter(filter => filter.gain !== 0 && filter.freq < rate * 0.49);
  const coefs = new Float64Array(usable.length * 5);
  usable.forEach((filter, i) => coefs.set(soundBiquad(filter.type, filter.freq, filter.gain, filter.q, rate), i * 5));
  return coefs;
}

// The chain's level in dB at one frequency.
function soundResponseDb(coefs, rate, frequency) {
  const w = 2 * Math.PI * frequency / rate, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  let level = 0;
  for (let k = 0; k < coefs.length; k += 5) {
    const [b0, b1, b2, a1, a2] = coefs.subarray(k, k + 5);
    const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2);
    const dr = 1 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
    level += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
  }
  return level;
}

// The highest level of the custom bands between 20 Hz and 20 kHz, for the automatic preamp.
function soundPeakDb(filters) {
  const rate = 48000, coefs = soundCoefficients(filters, rate);
  let peak = 0;
  for (let i = 0; i <= 160; i++) peak = Math.max(peak, soundResponseDb(coefs, rate, 20 * Math.pow(1000, i / 160)));
  return peak;
}

function soundBandFilters(bands) {
  return bands.map((gain, i) => ({type: "PK", freq: SOUND_BANDS[i], gain, q: SOUND_BAND_Q})).filter(filter => filter.gain !== 0);
}

function soundSelectedImportedPreset() {
  const prefs = soundProcessing.prefs;
  return prefs.preset === "custom" ? null : prefs.presets.find(preset => preset.id === prefs.preset) || null;
}

function soundBandGains() {
  const {preset, bands} = soundProcessing.prefs;
  return SOUND_BUILTIN_PRESETS.get(preset)?.bands ?? bands;
}

// An imported preset keeps its own preamp. The ten-band curves use an automatic preamp.
function soundEqualizer() {
  const preset = soundSelectedImportedPreset();
  if (preset) return {filters: preset.filters, preamp: preset.preamp};
  const filters = soundBandFilters(soundBandGains());
  return {filters, preamp: -Math.round(soundPeakDb(filters) * 10) / 10};
}

function soundTrackReplayGain() {
  const track = player.queue[player.index];
  return Number.isFinite(track?.replayGain) ? track.replayGain : null;
}

function soundWanted() { return soundProcessing.prefs.eq || soundProcessing.prefs.gain; }

// The gain, filters and limiter state the worklet should use now.
function soundChain(rate) {
  const prefs = soundProcessing.prefs, eq = prefs.eq ? soundEqualizer() : null;
  let db = eq ? eq.preamp : 0;
  if (prefs.gain) db += (soundTrackReplayGain() ?? 0) + prefs.gainPreamp;
  db = Math.max(-48, Math.min(24, db));
  return {type: "chain", gain: db === 0 ? 1 : Math.pow(10, db / 20),
    coefs: eq ? soundCoefficients(eq.filters, rate) : new Float64Array(0), limit: soundWanted()};
}

function pushSoundChain() {
  const {node, context} = soundProcessing;
  if (!node || !context) return;
  try { node.port.postMessage(soundChain(context.sampleRate)); } catch { /* A closed context. */ }
}

// AutoEQ's ParametricEQ.txt and other Equalizer APO text with a preamp and PK, LSC or HSC filters.
function soundPresetError(key, params = {}) { return {soundPreset: true, key, params}; }
function soundSnippet(text) { return text.length > 60 ? text.slice(0, 59) + "…" : text; }
function parseSoundPreset(text) {
  if (typeof text !== "string" || !text.trim()) throw soundPresetError("sound.eq.error.empty");
  if (text.length > SOUND_LIMITS.text) throw soundPresetError("sound.eq.error.large");
  let preamp = null;
  const filters = [], decimal = "([+-]?\\d+(?:\\.\\d+)?)";
  const preampLine = new RegExp(`^preamp\\s*:\\s*${decimal}\\s*(?:db)?$`, "i");
  const filterLine = new RegExp(`^filter(?:\\s*\\d+)?\\s*:\\s*(on|off)\\s+([a-z]+)\\s+fc\\s+${decimal}\\s*hz`
    + `(?:\\s+gain\\s+${decimal}\\s*db)?(?:\\s+q\\s+${decimal})?$`, "i");
  const lines = text.replace(/^﻿/, "").split(/\r\n|\r|\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim(), number = index + 1;
    if (!line || line.startsWith("#")) return;
    const pre = preampLine.exec(line);
    if (pre) {
      const value = Number(pre[1]);
      if (preamp !== null || value < SOUND_LIMITS.preamp[0] || value > SOUND_LIMITS.preamp[1]) {
        throw soundPresetError("sound.eq.error.line", {line: number, text: soundSnippet(line)});
      }
      preamp = value; return;
    }
    const match = filterLine.exec(line);
    if (!match) throw soundPresetError("sound.eq.error.line", {line: number, text: soundSnippet(line)});
    if (match[1].toLowerCase() === "off") return;
    const type = match[2].toUpperCase();
    if (!SOUND_FILTER_TYPES.includes(type)) throw soundPresetError("sound.eq.error.type", {line: number, type: soundSnippet(match[2])});
    if (match[4] === undefined || (type === "PK" && match[5] === undefined)) {
      throw soundPresetError("sound.eq.error.line", {line: number, text: soundSnippet(line)});
    }
    const filter = {type, freq: Number(match[3]), gain: Number(match[4]), q: match[5] === undefined ? SOUND_DEFAULT_SHELF_Q : Number(match[5])};
    if (!soundValidFilter(filter)) throw soundPresetError("sound.eq.error.range", {line: number});
    filters.push(filter);
    if (filters.length > SOUND_LIMITS.filters) throw soundPresetError("sound.eq.error.tooMany", {count: SOUND_LIMITS.filters});
  });
  if (!filters.length) throw soundPresetError("sound.eq.error.noFilters");
  return {preamp: preamp ?? 0, filters};
}

function soundSupported() {
  return typeof AudioContext === "function" && typeof AudioWorkletNode === "function"
    && typeof AudioContext.prototype.createMediaElementSource === "function";
}

function soundRouted() { return Boolean(soundProcessing.source); }

function soundSinkId() {
  const id = typeof audio.sinkId === "string" ? audio.sinkId : "";
  return id === "default" ? "" : id;
}

// The graph can only follow the chosen output where AudioContext.setSinkId exists, and AirPlay
// routes only the element itself.
function soundOutputCompatible() {
  if (audio.webkitCurrentPlaybackTargetIsWireless) return false;
  return !soundSinkId() || typeof AudioContext.prototype.setSinkId === "function";
}

// Called by playback.js after the element's output changed, so the graph plays there too.
async function syncSoundOutput() {
  const context = soundProcessing.context;
  if (!context || typeof context.setSinkId !== "function") return;
  await context.setSinkId(soundSinkId());
}

function soundContextState() {
  const context = soundProcessing.context;
  if (context && context.state !== "running" && context.state !== "closed" && !audio.paused) context.resume().catch(() => {});
  renderSoundProcessing();
}

// Route the element through the worklet once, during playback, and only into a running context:
// a suspended context would otherwise silence the music.
function ensureSoundGraph() {
  const state = soundProcessing;
  if (state.node || state.routing || state.failed || !soundWanted() || !soundSupported() || audio.paused) return state.routing;
  if (!soundOutputCompatible()) { renderSoundProcessing(); return null; }
  state.routing = (async () => {
    let context = null;
    try {
      context = new AudioContext({latencyHint: "playback"});
      await context.audioWorklet.addModule("worklets/sound-worklet.js");
      if (context.state !== "running") await Promise.race([context.resume(), new Promise(resolve => setTimeout(resolve, 1500))]);
      if (context.state !== "running") { state.waiting = true; throw null; }
      if (soundSinkId()) await context.setSinkId(soundSinkId());
      if (!soundWanted() || !soundOutputCompatible()) throw null;
      const node = new AudioWorkletNode(context, "tagcast-sound", {numberOfInputs: 1, numberOfOutputs: 1,
        outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers"});
      node.port.onmessage = event => { if (event.data?.type === "limited") soundLimited(); };
      node.connect(context.destination);
      state.context = context; state.node = node; state.waiting = false;
      pushSoundChain(); // The first routed sample already uses the current chain.
      state.source = context.createMediaElementSource(audio); // Cannot be undone.
      state.source.connect(node);
      context.addEventListener("statechange", soundContextState);
    } catch (error) {
      if (!state.source) {
        state.context = null; state.node = null;
        try { context?.close()?.catch?.(() => {}); } catch { /* already closed */ }
        if (error) state.failed = true;
      }
    } finally {
      state.routing = null;
      renderSoundProcessing();
    }
  })();
  return state.routing;
}

function soundLimited() {
  const state = soundProcessing;
  const shown = performance.now() - state.limitedAt < 2500;
  state.limitedAt = performance.now();
  clearTimeout(state.limitTimer);
  state.limitTimer = setTimeout(renderSoundLimiter, 2600);
  if (!shown) renderSoundLimiter();
}

function soundDb(value) {
  const rounded = Math.round(value * 10) / 10;
  return TagcastI18n.text("sound.db", {value: TagcastI18n.number(rounded === 0 ? 0 : rounded, {signDisplay: "exceptZero", maximumFractionDigits: 1})});
}

function soundFrequency(frequency) {
  return frequency >= 1000 ? TagcastI18n.text("sound.eq.khz", {value: frequency / 1000}) : TagcastI18n.text("sound.eq.hz", {value: frequency});
}

function soundStatusKey() {
  const state = soundProcessing;
  if (!soundSupported()) return "sound.status.unsupported";
  if (state.failed) return "sound.status.failed";
  if (!soundWanted()) return state.source ? "sound.status.bypassed" : "sound.status.off";
  if (!state.source && !soundOutputCompatible()) return "sound.status.output";
  if (!state.source) return state.waiting ? "sound.status.blocked" : "sound.status.waiting";
  return state.context?.state === "running" ? "sound.status.active" : "sound.status.blocked";
}

function renderSoundLimiter() {
  const node = $("#sound-limiter");
  const active = soundProcessing.source && soundWanted() && performance.now() - soundProcessing.limitedAt < 2500;
  node.hidden = !active;
  node.textContent = active ? TagcastI18n.text("sound.limiter") : "";
}

function renderSoundBands(imported) {
  soundBandGains().forEach((gain, i) => {
    const input = $(`#sound-band-${i}`), value = soundDb(gain), label = soundFrequency(SOUND_BANDS[i]);
    $(`#sound-band-label-${i}`).textContent = label;
    if (Number(input.value) !== gain) input.value = String(gain);
    input.disabled = Boolean(imported);
    input.setAttribute("aria-valuetext", value);
    $(`#sound-band-value-${i}`).textContent = value;
  });
}

function renderSoundPresetOptions() {
  const prefs = soundProcessing.prefs, select = $("#sound-eq-preset");
  const builtIn = [...SOUND_BUILTIN_PRESETS].map(([id, preset]) =>
    `<option value="${id}">${TagcastI18n.html(preset.label)}</option>`).join("");
  // Preset names are the user's own text, shown exactly as entered.
  const imported = prefs.presets.map(preset => `<option value="${escapeHtml(preset.id)}">${escapeHtml(preset.name)}</option>`).join("");
  const options = `<option value="custom">${TagcastI18n.html("sound.eq.custom")}</option>`
    + `<optgroup label="${TagcastI18n.html("sound.eq.groupBuiltIn")}">${builtIn}</optgroup>`
    + (imported ? `<optgroup label="${TagcastI18n.html("sound.eq.groupImported")}">${imported}</optgroup>` : "");
  if (options !== soundProcessing.presetOptions) { select.innerHTML = options; soundProcessing.presetOptions = options; }
  select.value = prefs.preset;
}

// The dialog's sound controls, from memory. The import form's typed text is never rewritten here.
function renderSoundProcessing() {
  const prefs = soundProcessing.prefs, supported = soundSupported(), preset = soundSelectedImportedPreset();
  for (const [id, on] of [["#sound-eq-enabled", prefs.eq], ["#sound-gain-enabled", prefs.gain]]) {
    const box = $(id); box.checked = on; box.disabled = !supported;
  }
  renderSoundPresetOptions();
  renderSoundBands(preset);
  $("#sound-eq-bands").hidden = Boolean(preset);
  $("#sound-eq-reset").hidden = prefs.preset !== "custom";
  $("#sound-eq-remove").hidden = !preset;
  const eq = soundEqualizer();
  $("#sound-eq-summary").textContent = preset
    ? TagcastI18n.text("sound.eq.presetSummary", {count: preset.filters.length, preamp: soundDb(preset.preamp)})
    : TagcastI18n.text("sound.eq.autoPreamp", {preamp: soundDb(eq.preamp)});
  const preamp = $("#sound-gain-preamp"), preampText = soundDb(prefs.gainPreamp);
  if (Number(preamp.value) !== prefs.gainPreamp) preamp.value = String(prefs.gainPreamp);
  preamp.setAttribute("aria-valuetext", preampText);
  $("#sound-gain-preamp-value").textContent = preampText;
  const track = player.queue[player.index], replayGain = soundTrackReplayGain();
  $("#sound-gain-track").textContent = !prefs.gain || !track ? ""
    : replayGain === null ? TagcastI18n.text("sound.gain.missing") : TagcastI18n.text("sound.gain.current", {gain: soundDb(replayGain)});
  $("#sound-status").textContent = TagcastI18n.text(soundStatusKey());
  const note = $("#sound-output-note");
  const airplayHidden = soundRouted() && typeof audio.webkitShowPlaybackTargetPicker === "function";
  const sinkHidden = soundRouted() && typeof audio.setSinkId === "function" && typeof AudioContext.prototype.setSinkId !== "function";
  note.hidden = !airplayHidden && !sinkHidden;
  note.textContent = note.hidden ? "" : TagcastI18n.text("sound.output.routed");
  const error = soundProcessing.importError;
  $("#sound-eq-import-error").textContent = error ? TagcastI18n.text(error.key, error.params) : "";
  renderSoundLimiter();
}

function renderSoundSettings() {
  for (const [id, on] of [["#sound-settings-eq", soundProcessing.prefs.eq], ["#sound-settings-gain", soundProcessing.prefs.gain]]) {
    const box = document.querySelector(id);
    if (box) box.checked = on;
  }
}

function soundSettings() {
  const prefs = soundProcessing.prefs, disabled = soundSupported() ? "" : "disabled";
  return `<section class="sound-settings" data-settings-category="playback"><h3>${TagcastI18n.html("sound.settings.heading")} <span class="settings-mode">${TagcastI18n.html("settings.mode.immediate")}</span></h3>
    <label class="checkline"><input type="checkbox" id="sound-settings-eq" ${prefs.eq ? "checked" : ""} ${disabled}> ${TagcastI18n.html("sound.settings.eq")}</label>
    <label class="checkline"><input type="checkbox" id="sound-settings-gain" ${prefs.gain ? "checked" : ""} ${disabled}> ${TagcastI18n.html("sound.settings.gain")}</label>
    <p class="muted">${TagcastI18n.html("sound.settings.note")}</p>
    <p class="muted">${TagcastI18n.html("sound.settings.output")}</p>
    ${disabled ? `<p class="muted">${TagcastI18n.html("sound.status.unsupported")}</p>` : ""}</section>`;
}

function soundChanged() {
  saveSoundPrefs();
  pushSoundChain();
  renderSoundProcessing();
  renderSoundSettings();
}

function setSoundEnabled(kind, on) {
  if (!soundSupported() || (kind !== "eq" && kind !== "gain")) return;
  soundProcessing.prefs[kind] = on === true;
  soundProcessing.failed = false; // An explicit choice may try again after an earlier failure.
  soundChanged();
  ensureSoundGraph();
}

// A new current track (including a gapless boundary) gets its own ReplayGain.
function soundTrackChanged() {
  if (soundProcessing.prefs.gain) pushSoundChain();
  if ($("#audio-output-dialog").open) renderSoundProcessing();
}

function addSoundPreset() {
  const name = $("#sound-eq-import-name").value.trim(), text = $("#sound-eq-import-text").value;
  const prefs = soundProcessing.prefs;
  try {
    if (prefs.presets.length >= SOUND_LIMITS.presets) throw soundPresetError("sound.eq.error.full", {count: SOUND_LIMITS.presets});
    const parsed = parseSoundPreset(text);
    if (!name || name.length > SOUND_LIMITS.name) throw soundPresetError("sound.eq.error.name", {count: SOUND_LIMITS.name});
    const id = "p" + Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36);
    prefs.presets.push({id, name, preamp: parsed.preamp, filters: parsed.filters});
    prefs.preset = id;
    soundProcessing.importError = null;
    $("#sound-eq-import-name").value = ""; $("#sound-eq-import-text").value = "";
    soundChanged();
    toast(TagcastI18n.text("sound.eq.added", {name}));
  } catch (error) {
    if (!error?.soundPreset) throw error;
    soundProcessing.importError = {key: error.key, params: error.params};
    renderSoundProcessing();
  }
}

async function readSoundPresetFile(file) {
  if (!file) return;
  if (file.size > SOUND_LIMITS.text) {
    soundProcessing.importError = {key: "sound.eq.error.large", params: {}};
    renderSoundProcessing(); return;
  }
  try {
    const text = await file.text();
    $("#sound-eq-import-text").value = text;
    if (!$("#sound-eq-import-name").value.trim()) $("#sound-eq-import-name").value = String(file.name || "").replace(/\.[^.]*$/, "").slice(0, SOUND_LIMITS.name);
    soundProcessing.importError = null;
  } catch {
    soundProcessing.importError = {key: "sound.eq.error.file", params: {}};
  }
  renderSoundProcessing();
}

function removeSoundPreset() {
  const preset = soundSelectedImportedPreset();
  if (!preset || !confirm(TagcastI18n.text("sound.eq.removeConfirm", {name: preset.name}))) return;
  const prefs = soundProcessing.prefs;
  prefs.presets = prefs.presets.filter(entry => entry !== preset);
  prefs.preset = "custom";
  soundChanged();
  $("#sound-eq-preset").focus();
}

$("#sound-eq-bands").innerHTML = SOUND_BANDS.map((_, i) => `<div class="sound-band"><label id="sound-band-label-${i}" for="sound-band-${i}"></label>`
  + `<input type="range" id="sound-band-${i}" data-sound-band="${i}" min="-${SOUND_LIMITS.band}" max="${SOUND_LIMITS.band}" step="0.5" value="0">`
  + `<output id="sound-band-value-${i}" for="sound-band-${i}"></output></div>`).join("");
for (let i = 0; i < SOUND_BANDS.length; i++) {
  $(`#sound-band-${i}`).addEventListener("input", event => {
    const value = Number(event.target.value);
    if (soundSelectedImportedPreset() || !Number.isFinite(value)) return;
    const prefs = soundProcessing.prefs;
    if (prefs.preset !== "custom") {
      prefs.bands = [...soundBandGains()];
      prefs.preset = "custom";
    }
    prefs.bands[i] = Math.max(-SOUND_LIMITS.band, Math.min(SOUND_LIMITS.band, Math.round(value * 2) / 2));
    soundChanged();
  });
}
$("#sound-eq-enabled").addEventListener("change", event => setSoundEnabled("eq", event.target.checked));
$("#sound-gain-enabled").addEventListener("change", event => setSoundEnabled("gain", event.target.checked));
$("#sound-eq-preset").addEventListener("change", event => {
  const prefs = soundProcessing.prefs, id = event.target.value;
  if (id !== "custom" && !SOUND_BUILTIN_PRESETS.has(id) && !prefs.presets.some(preset => preset.id === id)) return;
  prefs.preset = id;
  soundChanged();
});
$("#sound-eq-reset").addEventListener("click", () => {
  soundProcessing.prefs.bands = SOUND_BANDS.map(() => 0);
  soundChanged();
});
$("#sound-eq-remove").addEventListener("click", removeSoundPreset);
$("#sound-gain-preamp").addEventListener("input", event => {
  const value = Number(event.target.value);
  if (!Number.isFinite(value)) return;
  soundProcessing.prefs.gainPreamp = Math.max(-SOUND_LIMITS.gainPreamp, Math.min(SOUND_LIMITS.gainPreamp, Math.round(value * 2) / 2));
  soundChanged();
});
$("#sound-eq-import-save").addEventListener("click", addSoundPreset);
$("#sound-eq-import-open").addEventListener("click", () => $("#sound-eq-file").click());
$("#sound-eq-file").addEventListener("change", event => {
  readSoundPresetFile(event.target.files?.[0]);
  event.target.value = "";
});
document.addEventListener("change", event => {
  if (event.target?.id === "sound-settings-eq") setSoundEnabled("eq", event.target.checked);
  if (event.target?.id === "sound-settings-gain") setSoundEnabled("gain", event.target.checked);
});
audio.addEventListener("play", () => {
  const context = soundProcessing.context;
  if (context && context.state !== "running" && context.state !== "closed") context.resume().catch(() => {});
  ensureSoundGraph();
});
// A language change rewrites labels and values only; sliders, drafts and audio stay as they are.
TagcastI18n.subscribe(() => renderSoundProcessing());
renderSoundProcessing();
