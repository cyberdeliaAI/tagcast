"use strict";

// Local output selection and system controls share the player's one audio element.
const playbackOutput = {devices: [], names: new Map(), read: 0, opened: 0, busy: false, focus: null, airplay: null, volumeLimited: false};
const systemPlayback = {session: null, installed: false, metadata: "", positionAt: -Infinity};

function systemPlaybackTrack() {
  return playbackLibraryReady() && (typeof localPlaybackAllowed !== "function" || localPlaybackAllowed()) && (player.resumePending || audioRecoveryCurrent() || audio.getAttribute("src") && !audio.error)
    ? player.queue[player.index] : null;
}

function playbackOutputCapabilities() {
  // Once sound processing routes the element through Web Audio, the graph's context plays the
  // audio: outputs then need AudioContext.setSinkId, and AirPlay (which routes only the element) stops.
  const routed = typeof soundRouted === "function" && soundRouted();
  const sink = typeof audio.setSinkId === "function" && (!routed || typeof AudioContext.prototype.setSinkId === "function");
  return {sink, choose: sink && typeof navigator.mediaDevices?.selectAudioOutput === "function",
    list: sink && typeof navigator.mediaDevices?.enumerateDevices === "function",
    airplay: !routed && typeof audio.webkitShowPlaybackTargetPicker === "function"};
}

function playbackOutputName() {
  if (audio.webkitCurrentPlaybackTargetIsWireless) return "AirPlay";
  const id = audio.sinkId || "";
  return !id || id === "default" ? TagcastI18n.text("playback.output.systemDefault")
    : playbackOutput.names.get(id) || TagcastI18n.text("playback.output.selected");
}

function renderPlaybackVolume() {
  const percent = Math.round((Number.isFinite(audio.volume) ? audio.volume : 1) * 100);
  const value = TagcastI18n.text(audio.muted ? "playback.volume.valueMuted" : "playback.volume.value", {percent});
  const slider = $("#player-volume");
  slider.value = String(audio.muted ? 0 : percent);
  slider.style.setProperty("--filled", slider.value + "%");
  slider.setAttribute("aria-valuetext", value);
  $("#audio-volume").value = String(percent);
  $("#audio-volume").setAttribute("aria-valuetext", value);
  $("#audio-volume-value").textContent = TagcastI18n.text("playback.volume.value", {percent});
  $("#audio-mute").textContent = TagcastI18n.text(audio.muted ? "playback.volume.unmute" : "playback.volume.mute");
  $("#audio-mute").setAttribute("aria-pressed", String(Boolean(audio.muted)));
  $("#audio-volume-note").textContent = TagcastI18n.text(playbackOutput.volumeLimited ? "playback.volume.noteLimited" : "playback.volume.note");
}

// A language change only rewrites labels: volume, mute state and the output stay as they are.
TagcastI18n.subscribe(() => renderPlaybackOutput());

function changePlaybackVolume(value) {
  if (!systemPlaybackTrack()) return;
  const percent = Number(value);
  if (!Number.isFinite(percent)) return;
  const volume = Math.max(0, Math.min(100, percent)) / 100;
  try {
    audio.volume = volume;
    if (volume > 0) audio.muted = false;
    playbackOutput.volumeLimited = Math.abs(audio.volume - volume) > 0.001;
  } catch { playbackOutput.volumeLimited = true; }
  renderPlaybackVolume(); // Read the real value, including outputs that reject changes.
}

function renderPlaybackOutput() {
  const name = playbackOutputName(), capabilities = playbackOutputCapabilities();
  $("#player-output").title = TagcastI18n.text("playback.output.current", {output: name});
  renderPlaybackVolume();
  const dialog = $("#audio-output-dialog");
  if (!dialog.open) return;
  $("#audio-output-title").textContent = TagcastI18n.text(dialog.classList.contains("outputs-only") ? "playback.output.heading" : "playback.dialog.heading");
  $("#audio-output-current").textContent = TagcastI18n.text("playback.output.current", {output: name});
  const choices = playbackOutput.devices.filter(device => device.deviceId !== "default");
  const selected = audio.sinkId || "";
  const extra = selected && selected !== "default" && !choices.some(device => device.deviceId === selected)
    ? [{deviceId: selected, label: playbackOutput.names.get(selected) || TagcastI18n.text("playback.output.selected")}] : [];
  // Device labels come from the operating system and are shown exactly as reported.
  $("#audio-output-select").innerHTML = `<option value="">${TagcastI18n.html("playback.output.systemDefault")}</option>` + [...choices, ...extra]
    .map((device, i) => `<option value="${escapeHtml(device.deviceId)}">${device.label ? escapeHtml(device.label) : TagcastI18n.html("playback.output.numbered", {number: i + 1})}</option>`).join("");
  $("#audio-output-select").value = selected === "default" ? "" : selected;
  $("#audio-output-devices").hidden = !capabilities.sink || (!choices.length && !selected);
  $("#audio-output-select").disabled = playbackOutput.busy;
  $("#audio-output-choose").hidden = !capabilities.choose;
  $("#audio-output-choose").disabled = playbackOutput.busy;
  $("#audio-output-airplay").hidden = !capabilities.airplay || playbackOutput.airplay === false;
  $("#audio-output-airplay").disabled = playbackOutput.busy;
  $("#audio-output-note").textContent = TagcastI18n.text(playbackOutput.busy ? "playback.output.waiting"
    : capabilities.choose ? "playback.output.notePicker" : choices.length ? "playback.output.noteList" : "playback.output.noteSystem");
  if (typeof renderSoundProcessing === "function") renderSoundProcessing();
}

async function refreshPlaybackOutputs() {
  const read = ++playbackOutput.read;
  if (!playbackOutputCapabilities().list) { renderPlaybackOutput(); return; }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (read !== playbackOutput.read || !$("#audio-output-dialog").open) return;
    const seen = new Set();
    playbackOutput.devices = devices.filter(device => device.kind === "audiooutput" && device.deviceId
      && !seen.has(device.deviceId) && seen.add(device.deviceId));
    for (const device of playbackOutput.devices) if (device.label) playbackOutput.names.set(device.deviceId, device.label);
  } catch {
    if (read !== playbackOutput.read || !$("#audio-output-dialog").open) return;
    playbackOutput.devices = [];
  }
  renderPlaybackOutput();
}

function openPlaybackOutput(outputsOnly = false) {
  if (!systemPlaybackTrack() || document.querySelector("dialog[open]")) return;
  closeQueueActions();
  playbackOutput.focus = document.activeElement;
  playbackOutput.opened += 1;
  $("#audio-output-error").textContent = "";
  const dialog = $("#audio-output-dialog");
  dialog.classList.toggle("outputs-only", outputsOnly);
  $("#audio-output-dialog").showModal();
  $("#gapless-options").setAttribute("aria-expanded", String(!outputsOnly));
  $("#player-output").setAttribute("aria-expanded", String(outputsOnly));
  renderPlaybackOutput();
  if (outputsOnly) {
    const target = ["#audio-output-choose", "#audio-output-airplay", "#audio-output-close"].find(id => !$(id).hidden);
    $(target).focus();
  } else $("#sound-eq-preset").focus();
  refreshPlaybackOutputs(); // No microphone permission or automatic device selection.
}

function closePlaybackOutput(restoreFocus = true) {
  playbackOutput.read += 1;
  playbackOutput.opened += 1;
  if (!$("#audio-output-dialog").open) return;
  if (typeof closeHelp === "function") closeHelp(false);
  $("#audio-output-dialog").close();
  $("#player-output").setAttribute("aria-expanded", "false");
  $("#gapless-options").setAttribute("aria-expanded", "false");
  if (restoreFocus) ($("#player").hidden ? $("#home") : playbackOutput.focus || $("#player-output")).focus();
}

function playbackOutputError(error) {
  if (error?.name === "NotAllowedError") return TagcastI18n.text("playback.output.errorCancelled");
  if (error?.name === "NotFoundError") return TagcastI18n.text("playback.output.errorMissing");
  return TagcastI18n.text("playback.output.errorGeneric");
}

async function changePlaybackOutput(choose, id = "") {
  if (playbackOutput.busy || !systemPlaybackTrack() || !$("#audio-output-dialog").open) return;
  const capabilities = playbackOutputCapabilities();
  if (!capabilities.sink || (choose && !capabilities.choose)) return;
  if (!choose && id && !playbackOutput.devices.some(device => device.deviceId === id)) return;
  const opened = playbackOutput.opened, details = state.details, epoch = player.epoch;
  const current = () => opened === playbackOutput.opened && details === state.details
    && epoch === player.epoch && $("#audio-output-dialog").open && systemPlaybackTrack();
  playbackOutput.busy = true;
  $("#audio-output-error").textContent = "";
  renderPlaybackOutput();
  try {
    // Invoke the native picker directly in this click's user activation.
    const device = choose ? await navigator.mediaDevices.selectAudioOutput() : {deviceId: id};
    if (!current() || !device || typeof device.deviceId !== "string") return;
    const previous = audio.sinkId || "";
    await audio.setSinkId(device.deviceId);
    if (typeof syncSoundOutput === "function") {
      // Processed audio plays from the sound graph: it follows the element, or both stay put.
      try { await syncSoundOutput(); }
      catch (error) { await audio.setSinkId(previous).catch(() => {}); throw error; }
    }
    if (!current()) return;
    if (device.label) playbackOutput.names.set(device.deviceId, device.label);
    refreshPlaybackOutputs();
  } catch (error) {
    if (current()) $("#audio-output-error").textContent = playbackOutputError(error);
  } finally {
    playbackOutput.busy = false;
    renderPlaybackOutput(); // Read the actual sink; never restart, reload or resume audio.
  }
}

$("#player-output").addEventListener("click", () => openPlaybackOutput(true));
$("#player-volume").addEventListener("input", event => changePlaybackVolume(event.target.value));
$("#audio-volume").addEventListener("input", event => changePlaybackVolume(event.target.value));
$("#audio-mute").addEventListener("click", () => {
  if (!$("#audio-output-dialog").open || !systemPlaybackTrack()) return;
  audio.muted = !audio.muted;
  renderPlaybackVolume();
});
audio.addEventListener("volumechange", renderPlaybackVolume);
$("#audio-output-close").addEventListener("click", () => closePlaybackOutput());
$("#audio-output-dialog").addEventListener("cancel", event => { event.preventDefault(); closePlaybackOutput(); });
$("#audio-output-dialog").addEventListener("click", event => { if (event.target === $("#audio-output-dialog")) {
  const box = $("#audio-output-dialog").getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) closePlaybackOutput();
} });
$("#audio-output-choose").addEventListener("click", () => changePlaybackOutput(true));
$("#audio-output-select").addEventListener("change", event => changePlaybackOutput(false, event.target.value));
$("#audio-output-airplay").addEventListener("click", () => {
  if (playbackOutput.busy || !systemPlaybackTrack() || !playbackOutputCapabilities().airplay) return;
  try { audio.webkitShowPlaybackTargetPicker(); }
  catch (error) { $("#audio-output-error").textContent = playbackOutputError(error); }
});
audio.addEventListener("webkitplaybacktargetavailabilitychanged", event => {
  playbackOutput.airplay = event.availability === "available";
  renderPlaybackOutput();
});
audio.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", renderPlaybackOutput);
navigator.mediaDevices?.addEventListener?.("devicechange", () => {
  if ($("#audio-output-dialog").open) refreshPlaybackOutputs();
});

function seekSystemPlayback(position, fast = false) {
  if (!systemPlaybackTrack() || !Number.isFinite(position) || !Number.isFinite(playerTrackDuration()) || playerTrackDuration() <= 0) return;
  const target = Math.max(0, Math.min(playerTrackDuration(), position));
  if (audioRecoverySeek(target) || seekBufferedMp3(target)) { syncSystemPlayback(); return; }
  if (typeof gaplessSeek === "function") gaplessSeek(target, fast);
  else if (fast && typeof audio.fastSeek === "function") audio.fastSeek(target);
  else audio.currentTime = target;
  syncSystemPlayback();
}

function playSystemPlayback() {
  const track = systemPlaybackTrack(), details = state.details;
  if (!track) return;
  if (typeof setQueueSyncPlaybackIntent === "function" && setQueueSyncPlaybackIntent(true)) return;
  if (audioRecoveryCurrent()) {
    if (audioRecovery.failed && !audio.error && audio.getAttribute("src") && audio.readyState >= 2) {
      // A prepared source may only need a fresh user gesture after autoplay rejection.
      audioRecovery.failed = null; audioRecovery.intent = true;
      audio.play().catch(() => toast(TagcastI18n.text("playback.resume")));
      renderAudioRecovery();
    } else if (audioRecovery.failed) recoverAudio(audioRecovery.failed.code, true);
    else audioRecoveryIntent(true);
    return;
  }
  if (player.resumePending) { playCurrent(); gaplessRenderTransport(); return; }
  if (typeof gaplessTrial !== "undefined" && gaplessTrial.active?.ready === false) { gaplessTrial.active.autoPlay = true; return; }
  if (audio.ended) audio.currentTime = 0;
  audio.play().catch(() => {
    if (details === state.details && track === systemPlaybackTrack()) toast(TagcastI18n.text("playback.resume"));
  });
}

function pauseSystemPlayback() {
  if (!systemPlaybackTrack()) return;
  if (typeof setQueueSyncPlaybackIntent === "function" && setQueueSyncPlaybackIntent(false)) return;
  audioRecoveryIntent(false);
  if (typeof gaplessTrial !== "undefined" && gaplessTrial.active?.ready === false) gaplessTrial.active.autoPlay = false;
  audio.pause();
}

const systemPlaybackActions = {
  play: playSystemPlayback,
  pause: pauseSystemPlayback,
  stop: () => { if (systemPlaybackTrack()) stopPlayer(); },
  // The same limits as the on-screen buttons; Repeat queue may still wrap from its last track.
  previoustrack: () => { if (systemPlaybackTrack() && player.index > 0) step(-1); },
  nexttrack: () => { if (systemPlaybackTrack() && (canPlayNext() || player.repeat === "queue")) step(1); },
  seekto: details => seekSystemPlayback(details.seekTime, details.fastSeek === true),
  seekbackward: details => seekSystemPlayback(playerTrackPosition() - (Number.isFinite(details.seekOffset) && details.seekOffset > 0 ? details.seekOffset : 10)),
  seekforward: details => seekSystemPlayback(playerTrackPosition() + (Number.isFinite(details.seekOffset) && details.seekOffset > 0 ? details.seekOffset : 10)),
};

function updateSystemPlaybackPosition(force = true) {
  const session = navigator.mediaSession;
  if (typeof session?.setPositionState !== "function") return;
  if (!force && performance.now() - systemPlayback.positionAt < 1000) return;
  systemPlayback.positionAt = performance.now();
  try {
    if (!systemPlaybackTrack() || !Number.isFinite(playerTrackDuration()) || playerTrackDuration() <= 0) session.setPositionState();
    else session.setPositionState({duration: playerTrackDuration(), playbackRate: Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1,
      position: Math.max(0, Math.min(playerTrackDuration(), playerTrackPosition()))});
  } catch { /* Position controls are optional and vary by browser. */ }
}

function syncSystemPlayback() {
  const session = navigator.mediaSession, track = systemPlaybackTrack();
  if (!track) closePlaybackOutput(false);
  if (!session) return;
  if (systemPlayback.session !== session) {
    systemPlayback.session = session; systemPlayback.installed = false; systemPlayback.metadata = "";
  }
  const active = Boolean(track);
  if (systemPlayback.installed !== active && typeof session.setActionHandler === "function") {
    for (const [action, handler] of Object.entries(systemPlaybackActions)) {
      try { session.setActionHandler(action, active ? handler : null); }
      catch { /* An unsupported action must not disable the remaining controls. */ }
    }
    systemPlayback.installed = active;
  }
  try { session.playbackState = !track ? "none" : audioRecoveryPaused() || audio.ended ? "paused" : "playing"; }
  catch { /* Browsers may expose a partial Media Session implementation. */ }
  const key = track ? JSON.stringify([track.id, track.title, track.artist, track.album?.name, track.album?.artwork]) : "";
  if (!track || key !== systemPlayback.metadata) {
    systemPlayback.metadata = key;
    try {
      session.metadata = track && typeof MediaMetadata === "function" ? new MediaMetadata({
        title: track.title, artist: track.artist, album: track.album?.name || "",
        artwork: track.album?.artwork ? [{src: track.album.artwork, sizes: "300x300"}] : [],
      }) : null;
    } catch { try { session.metadata = null; } catch { /* Optional system metadata. */ } }
  }
  updateSystemPlaybackPosition();
}

for (const event of ["playing", "pause", "ended", "emptied", "error", "loadedmetadata", "durationchange", "seeked", "ratechange"]) {
  audio.addEventListener(event, syncSystemPlayback);
}
audio.addEventListener("timeupdate", () => updateSystemPlaybackPosition(false));
renderPlaybackOutput();
