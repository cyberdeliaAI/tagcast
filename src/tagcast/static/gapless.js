"use strict";

// Optional experimental album playback. The ordinary URL player remains the fallback.
// The status note is kept as a key with its values, so it follows the interface language;
// `message` is the note's current text (gapless-controls.js shows it as a tooltip).
const gaplessTrial = {enabled: false, origins: new WeakMap(), active: null, bypass: false, offset: 0,
  note: {key: "gapless.status.ready", params: {}}, failures: new WeakMap(), get message() { return gaplessNoteText(this.note); }};
try { gaplessTrial.enabled = localStorage.getItem("tagcast-gapless-test") === "on"; } catch { /* Local preference is optional. */ }
// Only explicitly started, ordered album queues qualify; playlist/server rows never acquire this provenance.
function gaplessAlbumQueue(entries, ordered) {
  if (!ordered) return;
  const run = {length: entries.length};
  entries.forEach((entry, index) => gaplessTrial.origins.set(entry, {run, index}));
}
function gaplessAlbumEntry(entry) {
  return !player.shuffle && !entry?.upNext ? gaplessTrial.origins.get(entry) : null;
}
function gaplessFailed(entry, quality = player.quality) {
  const failure = gaplessTrial.failures.get(entry);
  return failure?.quality === quality && failure.session === state.connection.playback_session;
}
function gaplessFail(entry, g) { gaplessTrial.failures.set(entry, {quality: g.quality, session: g.session}); }
function gaplessSupported() {
  return typeof MediaSource !== "undefined" && MediaSource.isTypeSupported('audio/mp4; codecs="flac"');
}
function gaplessQualityAvailable(quality = lookup.streamQuality) {
  return state.connection.premium === true && quality === "orig";
}
function gaplessSettings() {
  return `<section class="settings-section" data-settings-category="playback"><h3>${TagcastI18n.html("gapless.settings.heading")} <span class="settings-mode">${TagcastI18n.html("gapless.settings.mode")}</span></h3><label class="checkline"><input type="checkbox" id="gapless-test-enabled" ${gaplessTrial.enabled ? "checked" : ""} ${gaplessSupported() && gaplessQualityAvailable() ? "" : "disabled"}> ${TagcastI18n.html("gapless.settings.enable")}</label><p class="muted">${TagcastI18n.html("gapless.settings.intro")}</p><p class="muted">${TagcastI18n.html("gapless.settings.startup")}</p><details class="settings-details"><summary>${TagcastI18n.html("gapless.settings.details")}</summary><p class="muted">${TagcastI18n.html("gapless.settings.formats")}</p><p class="muted">${TagcastI18n.html("gapless.settings.limits")}</p></details><p id="gapless-test-status" role="status">${escapeHtml(gaplessStatusText())}</p></section>`;
}
function gaplessStatusText() {
  if (!gaplessQualityAvailable()) return TagcastI18n.text("gapless.status.originalRequired");
  return gaplessSupported() ? gaplessTrial.message : TagcastI18n.text("gapless.status.unsupported");
}
function gaplessNoteText(note) {
  return TagcastI18n.text(note.key, note.error == null ? note.params : {...note.params, reason: TagcastI18n.errorText(note.error)});
}
// Notes that end with a reason pass the error itself, so its text is translated when shown.
function gaplessNote(key, params = {}, error = null) {
  const note = gaplessTrial.note = {key, params, error};
  const status = document.querySelector("#gapless-test-status"); if (status) status.textContent = gaplessStatusText();
  renderStreamQuality();
  if (typeof gaplessRenderTransport === "function") gaplessRenderTransport();
  if (visualPlayer.open && gaplessTrial.active) setVisualPlayerStatus(() => gaplessNoteText(note));
}
function gaplessActiveNote(g) {
  if (g.nextProblem) gaplessNote("gapless.status.currentOnly", {}, g.nextError ?? g.nextProblem);
  else gaplessNote("gapless.status.active");
}
function gaplessPosition() {
  const g = gaplessTrial.active, s = g?.current;
  return s ? Math.max(0, Math.min(s.end - s.start, (audio.currentTime || 0) - s.start)) : Number(audio.currentTime) || 0;
}
function gaplessDuration() {
  const s = gaplessTrial.active?.current;
  return s ? s.end - s.start : audio.duration;
}
function gaplessBuffered(g, time, extent = 0) {
  const ranges = g.buffer?.buffered;
  for (let i = 0; ranges && i < ranges.length; i++) {
    if (ranges.start(i) <= time + 1e-5 && ranges.end(i) >= time + extent - 1e-5) return true;
  }
  return false;
}
function gaplessBoundaryReady(g) {
  if (!g.wanted || gaplessFailed(g.wanted, g.quality)) return true;
  return Boolean(g.next?.entry === g.wanted && gaplessBuffered(g, g.next.start, Math.min(.05, (g.next.media.parts?.[0]?.end || g.next.media.duration) / 2)));
}
function gaplessApplySeek(g, position, fast) {
  const target = (g?.current?.start || 0) + Math.max(0, Math.min(gaplessDuration(), position));
  if (fast && typeof audio.fastSeek === "function") audio.fastSeek(target); else audio.currentTime = target;
}
function gaplessCanApplySeek(g, position) {
  const media = g.current.media;
  if (media?.incomplete && position >= media.parts.at(-1).end) return false;
  return gaplessBoundaryReady(g) || gaplessSeekReady(g, position);
}
function gaplessSeek(position, fast = false) {
  const g = gaplessTrial.active;
  if (g) g.seekIntent = null;
  if (g?.current && position > gaplessPosition() + .05 && !gaplessCanApplySeek(g, position)) {
    g.seekIntent = {engine: g, segment: g.current, position, fast, at: performance.now()};
    gaplessNote("gapless.status.seekPreparing");
    gaplessPrefetch(g); gaplessPump(g); return;
  }
  gaplessApplySeek(g, position, fast);
}
function gaplessSeekReady(g, position) {
  const target = g.current.start + position;
  return g.current.end - target >= 10 && gaplessBuffered(g, target, 1);
}
function gaplessStartupReady(g) {
  if (g.current.end - (g.current.start + (g.offset || 0)) >= 10) return true;
  if (!gaplessBoundaryReady(g)) return false;
  // Very short A+B need C prepared too; keep only one extra file beyond next.
  const entry = g.next && gaplessCandidate(g, g.next.entry)?.entry;
  return !entry || entry === g.current.entry || entry === g.next.entry
    || g.next.end - g.current.start >= 10 || gaplessFailed(entry, g.quality)
    || Boolean(g.prepared?.get(entry)?.media);
}
function gaplessReadiness(g) {
  if (!gaplessValid(g) || !g.started || g.buffer?.updating) return;
  if (g.ready === false && gaplessStartupReady(g)) {
    g.ready = true;
    if (g.autoPlay) { beginPlaybackWatch(); audio.play().catch(() => { if (gaplessValid(g)) toast(TagcastI18n.text("gapless.startPrepared")); }); }
    gaplessActiveNote(g);
  }
  const intent = g.seekIntent;
  if (intent && intent.segment !== g.current) { g.seekIntent = null; return; }
  if (intent && gaplessCanApplySeek(g, intent.position)) {
    g.seekIntent = null; gaplessApplySeek(g, intent.position, intent.fast);
    gaplessActiveNote(g);
  }
}
function gaplessCancel() {
  const g = gaplessTrial.active; gaplessTrial.active = null;
  if (!g) return;
  clearTimeout(g.timer); for (const controller of g.controllers) controller.abort();
  if (g.url) URL.revokeObjectURL(g.url);
  if (typeof gaplessRenderTransport === "function") gaplessRenderTransport();
}
function gaplessValid(g) {
  return gaplessTrial.active === g && live() && g.session === state.connection.playback_session
    && !(typeof queueSync !== "undefined" && queueSync.active);
}
function gaplessRetire(g) {
  if (gaplessTrial.active !== g) return;
  const position = gaplessPosition(), resume = g.started && !audio.paused;
  const sameSession = live() && g.session === state.connection.playback_session;
  gaplessCancel(); audio.pause(); audio.removeAttribute("src"); audio.load();
  if (sameSession && typeof queueSync !== "undefined" && queueSync.active) {
    const allowed = queueSync.allowed;
    queueSync.allowed = true;
    try {
      if (localPlaybackAllowed()) {
        const entry = player.queue[player.index];
        queueSync.handover = {entry, position};
        gaplessTrial.bypass = true; gaplessTrial.offset = position;
        playCurrent(resume && allowed);
        audio.addEventListener("loadedmetadata", () => {
          if (queueSync.handover?.entry === entry) queueSync.handover = null;
        }, {once: true});
      }
    } finally { gaplessTrial.bypass = false; queueSync.allowed = allowed; }
  }
}
function gaplessCandidate(g, entry = g.current.entry) {
  const origin = gaplessAlbumEntry(entry), index = player.queue.indexOf(entry);
  if (index < 0 || !origin) return null;
  const next = player.queue[index + 1], following = gaplessAlbumEntry(next);
  const albumTimer = typeof sleepTimer !== "undefined" && sleepTimer.mode === "album";
  if (albumTimer && (!next || !sleepTimer.albums.has(String(next.album.id)))) return null;
  if (!albumTimer && player.repeat === "track") return {entry, wrap: false};
  if (following?.run === origin.run && following.index === origin.index + 1) return {entry: next, wrap: false};
  if (index + 1 < player.queue.length) return null;
  const first = player.repeat === "queue" ? player.queue.find(t => !t.upNext) : null, start = gaplessAlbumEntry(first);
  return start?.run === origin.run && start.index === 0 && origin.index === origin.run.length - 1 ? {entry: first, wrap: true} : null;
}
async function gaplessRead(g, entry, controller, onParts) {
  const record = g.prepared?.get(entry);
  const response = await fetch(`/api/stream/${encodeURIComponent(entry.id)}?quality=${g.quality}`, {signal: controller.signal, cache: "no-store"});
  if (!response.ok) throw playbackFailure("errors.gapless.http", {status: response.status});
  const max = 96 * 1024 ** 2, length = Number(response.headers.get("Content-Length"));
  if (length > max) { await response.body?.cancel(); throw playbackFailure("errors.gapless.file_limit"); }
  const reader = response.body.getReader(), chunks = [];
  let count = 0, sniff = Boolean(onParts && g.quality === "orig"), stream;
  const checkBudget = () => {
    if (count > max || gaplessHeldBytes(g) > max || !gaplessValid(g) || controller.signal.aborted) {
      throw playbackFailure("errors.gapless.cancelled_or_limit");
    }
  };
  try {
    while (true) {
      const {done, value} = await reader.read(); if (done) break;
      count += value.length;
      if (record) record.received = stream ? stream.pendingBytes + value.length : count;
      checkBudget();
      if (!value.length) continue;
      record?.progress?.();
      if (!stream) chunks.push(value);
      if (sniff && count >= 4) {
        const magic = new Uint8Array(4);
        let copied = 0;
        for (const chunk of chunks) {
          const prefix = chunk.subarray(0, 4 - copied);
          magic.set(prefix, copied); copied += prefix.length;
          if (copied === 4) break;
        }
        sniff = false;
        if (String.fromCharCode(...magic) === "fLaC") {
          stream = gaplessMedia.progressiveFlac();
          for (const chunk of chunks) stream.push(chunk);
          chunks.length = 0;
        }
      } else if (stream) stream.push(value);
      if (stream) {
        record.partial = stream.media; record.received = stream.pendingBytes;
        checkBudget();
        if (stream.media?.parts.length) onParts(stream.media);
      }
    }
    checkBudget();
    if (stream) {
      const media = stream.finish();
      record.received = 0; checkBudget();
      return media;
    }
  } catch (error) {
    try { await reader.cancel?.(); } catch { /* Preserve the original failure. */ }
    throw error;
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(count); let n = 0; for (const chunk of chunks) { bytes.set(chunk, n); n += chunk.length; }
  if (!gaplessValid(g) || controller.signal.aborted) throw playbackFailure("errors.gapless.cancelled");
  let info;
  if (String.fromCharCode(...bytes.subarray(0, 4)) === "fLaC") info = gaplessMedia.parseFlac(bytes);
  else {
    const mp3 = gaplessMedia.mp3Info(bytes);
    const Decoder = typeof OfflineAudioContext !== "undefined" ? OfflineAudioContext : null;
    if (!Decoder) throw playbackFailure("errors.gapless.mp3_unavailable");
    const context = new Decoder(mp3.channels, 1, mp3.rate), decoded = await context.decodeAudioData(bytes.buffer);
    if (!gaplessValid(g) || controller.signal.aborted) throw playbackFailure("errors.gapless.cancelled");
    if (decoded.sampleRate !== mp3.rate || decoded.numberOfChannels !== mp3.channels || Math.abs(decoded.length - mp3.total) > 1) throw playbackFailure("errors.gapless.mp3_padding");
    info = gaplessMedia.pcmFlac(decoded);
  }
  if (!gaplessValid(g) || controller.signal.aborted) throw playbackFailure("errors.gapless.cancelled");
  return gaplessMedia.pack(info);
}
function gaplessHeldBytes(g) {
  const media = new Set([g.current?.media, g.next?.media]); let pending = 0;
  for (const record of g.prepared?.values() || []) { media.add(record.media); media.add(record.partial); pending += record.received || 0; }
  return pending + [...media].reduce((n, item) => n + (item?.bytes || 0), 0);
}
function gaplessPrune(g, keep) {
  for (const [entry, record] of g.prepared || []) if (!keep.has(entry) && !(entry === g.current?.entry && record.partial?.incomplete)) {
    record.retired = true; record.controller.abort(); g.prepared.delete(entry);
  }
}
async function gaplessPrepare(g, entry, onParts) {
  if (g.current?.entry === entry && g.current.media && !g.current.media.incomplete) return g.current.media;
  g.prepared ||= new Map();
  if (g.prepared.has(entry)) return g.prepared.get(entry).promise;
  const controller = new AbortController(), record = {controller, received: 0, media: null};
  g.controllers.add(controller); g.prepared.set(entry, record);
  // Large Original files may arrive steadily for longer than twenty seconds.
  // Bound both inactivity and total preparation; never retry an uncertain read.
  const expire = () => controller.abort(playbackFailure("errors.gapless.timed_out"));
  let idleTimeout;
  record.progress = () => {
    g.preparationProgressAt = performance.now();
    clearTimeout(idleTimeout); idleTimeout = setTimeout(expire, 20000);
  };
  record.progress();
  const timeout = setTimeout(expire, 60000);
  record.promise = gaplessRead(g, entry, controller, onParts).then(media => {
    if (!gaplessValid(g) || g.prepared.get(entry) !== record || controller.signal.aborted) throw playbackFailure("errors.gapless.cancelled");
    record.received = 0; delete record.partial; record.media = media; g.preparationProgressAt = performance.now();
    if (gaplessHeldBytes(g) > 96 * 1024 ** 2) throw playbackFailure("errors.gapless.memory_budget");
    return media;
  }).catch(error => {
    if (g.prepared.get(entry) === record) g.prepared.delete(entry);
    throw error;
  }).finally(() => { clearTimeout(timeout); clearTimeout(idleTimeout); delete record.progress; g.controllers.delete(controller); });
  return record.promise;
}
function gaplessPrefetchAhead(g) {
  if (!gaplessValid(g) || !g.next || g.next.media.duration >= 10) return;
  const entry = gaplessCandidate(g, g.next.entry)?.entry;
  if (!entry || entry === g.current.entry || entry === g.next.entry || gaplessFailed(entry, g.quality) || g.prepared?.has(entry)) return;
  const pending = gaplessPrepare(g, entry), record = g.prepared.get(entry);
  pending.catch(error => {
    // A queue edit may cancel this slot; never mark a replacement's preparation failed.
    if (!record.retired && (!g.prepared.has(entry) || g.prepared.get(entry) === record) && gaplessValid(g) && g.next && gaplessCandidate(g, g.next.entry)?.entry === entry) {
      gaplessFail(entry, g); gaplessNote("gapless.status.followingStandard", {}, error);
    }
  }).finally(() => { if (gaplessValid(g)) gaplessReadiness(g); });
}
// `reason` is an Error (coded where Tagcast wrote it) or an English message; diagnostics
// classify the same English text either way.
function gaplessFallback(g, reason) {
  if (!gaplessValid(g)) return;
  samplePlayback();
  const position = g.seekIntent?.segment === g.current ? g.seekIntent.position : g.current ? gaplessPosition() : g.offset || 0, entry = g.current?.entry || g.first;
  const playing = g.ready ? !audio.paused : g.autoPlay;
  gaplessFail(entry, g); gaplessCancel();
  gaplessNote("gapless.status.standard", {}, reason ?? "");
  gaplessTrial.bypass = true; gaplessTrial.offset = position;
  playCurrent(playing, true); gaplessTrial.bypass = false;
}
function gaplessQueueChanged() {
  const g = gaplessTrial.active;
  if (!g || !g.current || g.switching) return;
  if (!gaplessValid(g)) { gaplessRetire(g); return; }
  const quality = state.connection.premium ? lookup.streamQuality || "128" : "128";
  const wanted = gaplessTrial.enabled && quality === g.quality ? gaplessCandidate(g) : null, entry = wanted?.entry || null;
  if (entry === g.wanted && Boolean(wanted?.wrap) === g.wrap) return;
  g.wanted = entry; g.wrap = Boolean(wanted?.wrap); g.ticket += 1;
  const following = entry && g.prepared?.get(entry)?.media?.duration < 10 ? gaplessCandidate(g, entry)?.entry : null;
  gaplessPrune(g, new Set([entry, following]));
  if (g.next?.part > 0) g.trim = g.current.end;
  g.next = null; g.pending = false; g.finished = false; g.nextProblem = ""; g.nextError = null;
  gaplessPrefetch(g); gaplessPump(g);
}
async function gaplessPrefetch(g) {
  if (!gaplessValid(g) || !g.current || g.current.media?.incomplete || !g.buffer || !g.wanted || g.next || g.pending || !playbackLibraryReady() || gaplessFailed(g.wanted, g.quality)) return;
  const entry = g.wanted, ticket = g.ticket; g.pending = true;
  try {
    const media = await gaplessPrepare(g, entry);
    if (!gaplessValid(g) || ticket !== g.ticket || entry !== g.wanted) return;
    if (media.maxBlock > g.maxBlock) throw playbackFailure("errors.gapless.decoder_blocks");
    if (media.key !== g.current.media.key) throw playbackFailure("errors.gapless.formats_differ");
    g.byteRate = Math.max(g.byteRate || 0, media.byteRate || 0);
    g.next = {entry, media, start: g.current.end, end: g.current.end + media.duration, part: 0, wrap: g.wrap};
    if (g.media.readyState === "open" && !g.buffer.updating) g.media.duration = g.next.end;
    gaplessNote(g.ready === false ? "gapless.status.preparingNext" : "gapless.status.active"); gaplessPrefetchAhead(g); gaplessPump(g);
  } catch (error) {
    if (gaplessValid(g) && ticket === g.ticket) {
      gaplessFail(entry, g); g.nextProblem = error.message; g.nextError = error;
      gaplessNote("gapless.status.nextTransitionStandard", {}, error);
    }
  } finally { if (gaplessValid(g) && ticket === g.ticket) { g.pending = false; gaplessPump(g); gaplessReadiness(g); } }
}
// Conservative coded-byte estimate, not decoded PCM/RSS or a Chromium quota override.
// Peak fragment density bounds retained ranges even after a higher-rate fragment is evicted.
function gaplessBufferPolicy(g) {
  const bytes = 6 * 1024 ** 2, rate = Math.max(1, g.byteRate || 65536);
  const reserve = Math.min(bytes / 2, Math.max(512 * 1024, g.current?.media.maxPartBytes || 0, g.next?.media.maxPartBytes || 0));
  return {bytes, rate, ahead: Math.max(.05, Math.min(16, (bytes - reserve) * .6 / rate)), behind: Math.min(6, (bytes - reserve) * .2 / rate)};
}
function gaplessBufferedBytes(g, policy) {
  const ranges = g.buffer.buffered; let seconds = 0;
  for (let i = 0; i < ranges.length; i++) seconds += ranges.end(i) - ranges.start(i);
  return seconds * policy.rate;
}
function gaplessPump(g) {
  if (!gaplessValid(g)) { if (gaplessTrial.active === g) gaplessRetire(g); return; }
  const sb = g.buffer;
  if (!sb || sb.updating || g.media.readyState === "closed" || !g.current) return;
  try {
    const end = g.next?.end || g.current.end, policy = gaplessBufferPolicy(g);
    if (g.media.readyState === "open" && g.media.duration < end) g.media.duration = end;
    if (g.trim !== null) { const from = g.trim; g.trim = null; g.finished = false; sb.remove(from, Math.max(from + .001, Number.isFinite(g.media.duration) ? g.media.duration + 1 : from + 10000)); return; }
    // Bound coded retention by both time and peak encoded fragment density.
    const before = Math.max(0, audio.currentTime - policy.behind);
    if (sb.buffered.length && sb.buffered.start(0) < before - Math.min(4, policy.behind / 2)) { g.finished = false; sb.remove(0, before); return; }
    // The next track's first fragment stays primed even after a seek far ahead or back.
    const primeNext = g.started && g.next && !gaplessBuffered(g, g.next.start, Math.min(.05, (g.next.media.parts?.[0]?.end || g.next.media.duration) / 2));
    if (primeNext && g.next.part > 0) g.next.part = 0;
    const segment = primeNext ? g.next : g.current.part < g.current.media.parts.length ? g.current : g.next;
    if (segment && segment.part < segment.media.parts.length) {
      const part = segment.media.parts[segment.part];
      if (!primeNext && segment.start + part.start > (audio.currentTime || 0) + policy.ahead && g.started) return;
      if (part.data.byteLength > policy.bytes) { gaplessFallback(g, playbackFailure("errors.gapless.fragment_budget")); return; }
      if (gaplessBufferedBytes(g, policy) + part.data.byteLength > policy.bytes) {
        if (primeNext && !g.ready) gaplessFallback(g, playbackFailure("errors.gapless.fragment_fit"));
        return; // Resume pumping as playback frees old data; never spin on append failures.
      }
      sb.timestampOffset = segment.start; sb.appendWindowStart = 0; sb.appendWindowEnd = segment.end; sb.appendWindowStart = segment.start;
      sb.appendBuffer(part.data); segment.part += 1; g.finished = false; return;
    }
    if (!g.current.media.incomplete && (!g.wanted || gaplessFailed(g.wanted, g.quality)) && !g.pending && !g.finished && g.media.readyState === "open") {
      g.finished = true; g.media.endOfStream();
    }
  } catch (error) { gaplessFallback(g, playbackFailure("errors.gapless.buffer_failed", {reason: error.message})); }
}
function gaplessAdvance() {
  const g = gaplessTrial.active;
  if (!g || !g.current || !gaplessValid(g) || g.switching) return;
  if (audio.seeking) { gaplessPump(g); return; }
  if (g.next && audio.currentTime >= g.next.start - 1e-7) {
    g.switching = true;
    samplePlayback(); if (playReporting.watch) { playReporting.watch.active = false; playReporting.watch.completed = true; }
    const old = g.current;
    if (old.entry.upNext) { const i = player.queue.indexOf(old.entry); if (i >= 0) player.queue.splice(i, 1); }
    if (g.next.wrap) player.queue = player.queue.filter(t => !t.upNext);
    g.current = g.next; g.prepared?.delete(g.current.entry); g.next = null; g.wanted = null; g.ticket += 1; g.pending = false;
    g.seekIntent = null;
    player.index = player.queue.indexOf(g.current.entry); player.album = g.current.entry.album;
    beginPlaybackWatch(!audio.paused);
    g.switching = false; renderCurrentPlayerTrack(); gaplessQueueChanged();
  }
  gaplessPump(g);
}
// A decoder can wait forever without firing error; recover once through the normal player.
// Pauses, seeks and startup holds are not evidence of a stalled playing timeline.
function gaplessWatch(g, now = performance.now()) {
  if (!gaplessValid(g)) return;
  const preparationIdle = now - Math.max(g.createdAt, g.preparationProgressAt ?? g.createdAt);
  if ((!g.ready && (preparationIdle >= 20000 || now - g.createdAt >= 120000))
      || (g.seekIntent && now - g.seekIntent.at >= 10000)) {
    gaplessFallback(g, playbackFailure("errors.gapless.too_slow")); return;
  }
  const time = audio.currentTime || 0, progress = g.progress;
  if (!progress || !g.ready || audio.paused || audio.seeking || audio.ended
      || time < progress.time || time > progress.time + .01) {
    g.progress = {time, at: now}; return;
  }
  if (now - progress.at >= 8000) gaplessFallback(g, playbackFailure("errors.gapless.no_progress"));
}
function gaplessBegin(entry, autoPlay) {
  const previous = gaplessTrial.active, reusable = new Map();
  if (previous && gaplessValid(previous) && previous.quality === player.quality) {
    for (const [key, record] of previous.prepared || []) if (record.media) reusable.set(key, record.media);
    if (previous.current?.media && !previous.current.media.incomplete) reusable.set(previous.current.entry, previous.current.media);
  }
  gaplessCancel();
  if (gaplessTrial.bypass || !gaplessTrial.enabled || !gaplessQualityAvailable(player.quality) || !gaplessAlbumEntry(entry) || !gaplessSupported() || gaplessFailed(entry)
      || (typeof queueSync !== "undefined" && queueSync.active)) return false;
  audio.pause(); audio.removeAttribute("src"); audio.load(); playReporting.watch = null;
  const g = {session: state.connection.playback_session, quality: player.quality, first: entry, autoPlay, offset: gaplessTrial.offset,
    controllers: new Set(), prepared: new Map(), createdAt: performance.now(), current: null, next: null, wanted: null, wrap: false, ticket: 0, pending: false, trim: null, started: false, finished: false, switching: false, ready: false, seekIntent: null};
  const next = gaplessCandidate(g, entry)?.entry, keep = new Set([entry, next, next && gaplessCandidate(g, next)?.entry]);
  for (const [key, media] of reusable) if (keep.has(key)) g.prepared.set(key, {media, received: 0, controller: new AbortController(), promise: Promise.resolve(media)});
  gaplessTrial.offset = 0; gaplessTrial.active = g; gaplessNote("gapless.status.preparing");
  function acceptParts(media) {
    if (!gaplessValid(g)) return;
    if (!g.current) {
      gaplessOpen(g, entry, media).catch(error => gaplessFallback(g, error));
    } else if (g.current.media === media) {
      if (!media.incomplete && g.prepared.get(entry)?.media === media) g.prepared.delete(entry);
      g.byteRate = Math.max(g.byteRate, media.byteRate);
      gaplessPump(g);
    }
  }
  gaplessPrepare(g, entry, acceptParts).then(acceptParts).catch(error => gaplessFallback(g, error));
  return true;
}
async function gaplessOpen(g, entry, media) {
  g.current = {entry, media, start: 0, end: media.duration, part: 0}; g.maxBlock = media.maxBlock; g.byteRate = media.byteRate;
  g.media = new MediaSource(); g.url = URL.createObjectURL(g.media); audio.src = g.url;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(playbackFailure("errors.gapless.not_opened")), 10000);
    g.media.addEventListener("sourceopen", () => { clearTimeout(timeout); resolve(); }, {once: true});
  });
  if (!gaplessValid(g)) return;
  g.buffer = g.media.addSourceBuffer('audio/mp4; codecs="flac"'); g.media.duration = media.duration;
  g.buffer.addEventListener("error", () => gaplessFallback(g, playbackFailure("errors.gapless.decoder_rejected")));
  g.buffer.addEventListener("updateend", () => {
    if (!gaplessValid(g)) return;
    if (!g.started && g.current.part > 0) {
      g.started = true; if (g.offset) audio.currentTime = Math.min(g.offset, g.current.end);
      gaplessNote(g.wanted && !gaplessBoundaryReady(g) ? "gapless.status.preparingNext" : "gapless.status.active");
    }
    gaplessReadiness(g); gaplessPump(g);
  });
  g.buffer.appendBuffer(media.init);
  gaplessQueueChanged();
  const tick = () => { if (!gaplessValid(g)) { if (gaplessTrial.active === g) gaplessRetire(g); return; } gaplessAdvance(); gaplessQueueChanged(); gaplessPrefetch(g); gaplessPrefetchAhead(g); gaplessReadiness(g); gaplessWatch(g); if (typeof gaplessRenderTransport === "function") gaplessRenderTransport(); if (gaplessValid(g)) g.timer = setTimeout(tick, 100); }; tick();
}
function gaplessNativeSeek() {
  const g = gaplessTrial.active;
  if (!g?.current) return;
  const time = audio.currentTime;
  if (time < g.current.start) { audio.currentTime = g.current.start; return; }
  const buffered = g.buffer?.buffered;
  const present = buffered && Array.from({length: buffered.length}, (_, i) => i)
    .some(i => time >= buffered.start(i) && time < buffered.end(i));
  if (!present && time < g.current.end) {
    // Reuse the current file's encoded fragments for evicted/backward or unbuffered/forward seeks.
    // No refetch, source replacement or queue change is needed.
    const part = g.current.media.parts.findIndex(p => p.end > time - g.current.start);
    if (part >= 0) { g.current.part = part; g.finished = false; }
    // A backward seek must not retain arbitrarily distant decoded regions from earlier seeks.
    if (buffered?.length && buffered.end(buffered.length - 1) > time + 20) {
      g.trim = Math.min(g.trim ?? Infinity, time + 20);
      if (g.next) g.next.part = 0;
    }
  }
  gaplessPump(g);
}
function gaplessAudioError() {
  const g = gaplessTrial.active; if (!g) return false;
  gaplessFallback(g, playbackFailure("errors.gapless.stream_failed")); return true;
}
audio.addEventListener("seeking", gaplessNativeSeek);
audio.addEventListener("seeked", gaplessAdvance);
function setGaplessEnabled(enabled) {
  gaplessTrial.enabled = enabled === true;
  try { localStorage.setItem("tagcast-gapless-test", gaplessTrial.enabled ? "on" : "off"); } catch { /* Optional preference. */ }
  gaplessQueueChanged();
  gaplessNote(gaplessTrial.enabled ? "gapless.status.enabled" : "gapless.status.disabled");
}
document.addEventListener("change", event => {
  if (event.target.id === "gapless-test-enabled" && gaplessQualityAvailable()) setGaplessEnabled(event.target.checked);
});
// A language change rewrites the settings status line from the stored note. Player and
// Now playing labels repaint in player.js; nothing is prepared, fetched or restarted here.
TagcastI18n.subscribe(() => {
  const status = document.querySelector("#gapless-test-status"); if (status) status.textContent = gaplessStatusText();
});
