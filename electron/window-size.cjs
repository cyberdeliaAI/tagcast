"use strict";
const fs = require("node:fs"), path = require("node:path");

function windowSize(file, defaults, area, {withMode = false} = {}) {
  let saved = {};
  try { if (file && fs.statSync(file).size <= 4096) saved = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first use or invalid preference */ }
  const valid = value => Number.isInteger(value) && value > 0 && value <= 50000;
  if (!valid(saved?.width) || !valid(saved?.height)) saved = {};
  const minWidth = Math.min(defaults.minWidth, area.width), minHeight = Math.min(defaults.minHeight, area.height);
  return {width: Math.max(minWidth, Math.min(saved.width || defaults.width, area.width)),
    height: Math.max(minHeight, Math.min(saved.height || defaults.height, area.height)), minWidth, minHeight,
    ...(withMode && ["fullscreen", "maximized"].includes(saved.mode) ? {mode: saved.mode} : {})};
}

function rememberWindowSize(window, file, {withMode = false} = {}) {
  if (!file) return () => {};
  let timer, htmlFullscreen = false;
  const save = () => {
    clearTimeout(timer);
    if (window.isDestroyed() || (withMode && (!window.isVisible() || htmlFullscreen))) return;
    try {
      // Never save the temporary maximized/fullscreen dimensions as the normal size.
      const {width, height} = window.getNormalBounds();
      if (![width, height].every(value => Number.isInteger(value) && value > 0 && value <= 50000)) return;
      fs.mkdirSync(path.dirname(file), {recursive: true});
      const state = {width, height};
      if (withMode) {
        if (window.isFullScreen()) state.mode = "fullscreen";
        else if (window.isMaximized()) state.mode = "maximized";
      }
      fs.writeFileSync(file + ".tmp", JSON.stringify(state), {mode: 0o600});
      fs.renameSync(file + ".tmp", file);
    } catch { /* optional preference must not block opening or closing */ }
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(save, 250); };
  window.on("resize", schedule);
  if (withMode) {
    for (const event of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) window.on(event, schedule);
    window.on("enter-html-full-screen", () => { htmlFullscreen = true; });
    window.on("leave-html-full-screen", () => { htmlFullscreen = false; });
  }
  window.on("close", save);
  window.on("closed", () => clearTimeout(timer));
  return save;
}

module.exports = {windowSize, rememberWindowSize};
