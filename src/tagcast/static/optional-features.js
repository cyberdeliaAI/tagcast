"use strict";

// One overview of everything optional, in Settings. It has no settings of its own: each switch
// passes the choice to the control that already exists in its category, so a setting keeps one
// draft, one way of saving and one explanation. `off` and `on` are for controls that are a list.
const OPTIONAL_FEATURES = [
  ["optionalFeatures.group.online", [
    {control: '[name="artist_biographies"]', title: "settings.biographies.heading", note: "optionalFeatures.note.biographies", category: "discovery"},
    {control: '[name="album_information"]', title: "settings.albumInfo.heading", note: "optionalFeatures.note.albumInfo", category: "discovery"},
    {control: "#playback-lyrics-mode", title: "optionalFeatures.title.lyrics", note: "optionalFeatures.note.lyrics", category: "playback", off: "native", on: "native-first"},
    {control: '[name="auto_lookup"]', title: "optionalFeatures.title.autoLookup", note: "optionalFeatures.note.autoLookup", category: "sources"},
    {control: '[name="auto_updates"]', title: "optionalFeatures.title.updates", note: "optionalFeatures.note.updates", category: "about"},
  ]],
  ["optionalFeatures.group.account", [
    {control: '[name="record_plays"]', title: "optionalFeatures.title.plays", note: "optionalFeatures.note.plays", category: "playback"},
    {control: '[name="queue_sync"]', title: "optionalFeatures.title.devices", note: "optionalFeatures.note.devices", category: "playback"},
    {control: '[name="music_uploads"]', title: "uploads.settings.heading", note: "optionalFeatures.note.uploads", category: "data"},
  ]],
  ["optionalFeatures.group.local", [
    {control: '[name="album_guide"]', title: "optionalFeatures.title.guide", note: "optionalFeatures.note.guide", category: "discovery"},
    {control: "#gapless-test-enabled", title: "gapless.settings.heading", note: "optionalFeatures.note.gapless", category: "playback"},
    {control: "#sound-settings-eq", title: "optionalFeatures.title.equalizer", note: "optionalFeatures.note.equalizer", category: "playback"},
    {control: "#sound-settings-gain", title: "optionalFeatures.title.levelling", note: "optionalFeatures.note.levelling", category: "playback"},
  ]],
];

const optionalControl = feature => document.querySelector(`#settings-content ${feature.control}`);
const optionalOn = (feature, control) => feature.off === undefined ? control.checked : control.value !== feature.off;

function optionalFeatureRow(feature, id) {
  const control = optionalControl(feature);
  if (!control) return ""; // the settings of the server are not loaded
  const category = TagcastI18n.text(SETTINGS_CATEGORIES[feature.category][0]);
  return `<li><label class="checkline" for="optional-feature-${id}"><input type="checkbox" id="optional-feature-${id}" data-optional-feature="${id}" aria-describedby="optional-feature-note-${id}" ${optionalOn(feature, control) ? "checked" : ""} ${control.disabled ? "disabled" : ""}> <strong id="optional-feature-title-${id}">${TagcastI18n.html(feature.title)}</strong></label>
    <p class="muted" id="optional-feature-note-${id}">${TagcastI18n.html(feature.note)}${control.disabled ? ` ${TagcastI18n.html("optionalFeatures.unavailable")}` : ""}</p>
    <a href="#/settings/${feature.category}" data-settings-category-link="${feature.category}" id="optional-feature-more-${id}" aria-labelledby="optional-feature-more-${id} optional-feature-title-${id}">${TagcastI18n.html("optionalFeatures.details", {category})}</a></li>`;
}

function optionalFeaturesPanel() {
  return `<div id="optional-features" data-settings-category="optional"></div>`;
}

function renderOptionalFeatures() {
  const host = $("#optional-features");
  if (settingsView.category !== "optional" || !host) return;
  host.innerHTML = OPTIONAL_FEATURES.map(([heading, features], group) => {
    const rows = features.map((feature, index) => optionalFeatureRow(feature, `${group}-${index}`)).join("");
    return rows && `<section><h3>${TagcastI18n.html(heading)}</h3><ul class="optional-features">${rows}</ul></section>`;
  }).join("");
}

document.addEventListener("change", event => {
  const id = event.target.dataset?.optionalFeature;
  if (id === undefined) return;
  const [group, index] = id.split("-").map(Number), feature = OPTIONAL_FEATURES[group][1][index], control = optionalControl(feature);
  if (!control || control.disabled) { renderOptionalFeatures(); return; }
  if (feature.off === undefined) control.checked = event.target.checked;
  else control.value = event.target.checked ? feature.on : feature.off;
  control.dispatchEvent(new Event("change", {bubbles: true}));
  // Turning something on can be refused, so show what the real control says now.
  keepFocusWhile($("#optional-features"), renderOptionalFeatures);
});

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {optionalFeaturesPanel, renderOptionalFeatures});
