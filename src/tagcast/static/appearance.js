"use strict";

// Theme and palette choices.

// Appearance and palette are independent, local preferences in Settings > Appearance.
const THEME_PALETTE_LABELS = {forest: "app.theme.forest", ocean: "app.theme.ocean", warm: "app.theme.warm", ibroadcast: "app.theme.ibroadcast", apple: "app.theme.apple", amber: "app.theme.amber"};
function showTheme() {
  TagcastThemes.apply();
  renderThemeTiles();
}

function themeTile(value, name, theme, checked, custom = false) {
  const colours = TagcastThemes.colours(theme, TagcastThemes.mode());
  const style = `--tile-sidebar:${colours.sidebar};--tile-paper:${colours.paper};--tile-surface:${colours.surface};--tile-primary:${colours.primary};--tile-accent:${colours.accent};--tile-ink:${colours.ink}`;
  return `<label class="theme-tile"><input type="radio" name="palette" value="${escapeHtml(value)}" ${custom ? "data-custom-theme-choice" : `id="palette-${escapeHtml(value)}" data-palette-choice`} ${checked ? "checked" : ""}><span class="theme-tile-preview" aria-hidden="true" style="${style}"><i></i><b></b><b></b></span><span class="theme-tile-name">${escapeHtml(name)}</span></label>`;
}
function themeTilesHtml() {
  const active = TagcastThemes.active(), palette = document.documentElement.dataset.palette || "forest", themes = TagcastThemes.snapshot().themes;
  return `<div class="theme-tiles">${TagcastThemes.builtins.map(base => themeTile(base, TagcastI18n.text(THEME_PALETTE_LABELS[base]), {base, light: {}, dark: {}}, !active && palette === base)).join("")}</div>`
    + (themes.length ? `<h4>${TagcastI18n.html("app.theme.mine")}</h4><div class="theme-tiles" id="theme-custom-list">${themes.map(item => themeTile(item.id, item.name, item, item.id === active?.id, true)).join("")}</div>` : "");
}
function themeTilesPanel() {
  return `<section class="theme-tiles-section" data-settings-category="appearance"><h3>${TagcastI18n.html("page.theme.appearance")}</h3><div class="appearance-switch" role="radiogroup" aria-label="${TagcastI18n.html("page.theme.appearance")}">${["auto", "light", "dark"].map(value => `<label><input type="radio" name="settings-appearance" value="${value}" data-appearance-choice ${(document.documentElement.dataset.theme || "auto") === value ? "checked" : ""}> <span>${TagcastI18n.html(`app.theme.${value}`)}</span></label>`).join("")}</div><h3>${TagcastI18n.html("page.theme.colour")}</h3><div id="theme-tiles" role="radiogroup" aria-label="${TagcastI18n.html("page.theme.colour")}">${themeTilesHtml()}</div></section>`;
}
function renderThemeTiles() {
  const host = document.querySelector("#theme-tiles");
  if (!host) return;
  const focused = document.activeElement?.closest?.("#theme-tiles") ? document.activeElement.value : null;
  host.innerHTML = themeTilesHtml();
  if (focused) host.querySelector(`input[value="${CSS.escape(focused)}"]`)?.focus({preventScroll: true});
  const theme = document.documentElement.dataset.theme || "auto";
  for (const input of document.querySelectorAll("[data-appearance-choice]")) input.checked = input.value === theme;
}

document.addEventListener("change", event => {
  const target = event.target;
  if (!target?.dataset) return;
  if (target.dataset.customThemeChoice !== undefined) {
    try { TagcastThemes.activate(target.value); showTheme(); } catch { showTheme(); toast(TagcastI18n.text("app.theme.applyFailed")); }
  } else if (target.dataset.appearanceChoice !== undefined) {
    setColourAppearance(target.value);
  } else if (target.dataset.paletteChoice !== undefined) {
    const palette = setColourPalette(target.value);
    try { localStorage.setItem("tagcast-palette", palette); } catch { /* private window */ }
  }
});

function setColourAppearance(value) {
  if (!["auto", "light", "dark"].includes(value)) return;
  if (value === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = value;
  try { localStorage.setItem("tagcast-theme", value); } catch { /* private window */ }
  showTheme();
}

function setColourPalette(value) {
  const palette = TagcastThemes.builtin(value);
  showTheme();
  return palette;
}
TagcastThemes.apply(); showTheme();
