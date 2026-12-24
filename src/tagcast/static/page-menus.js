"use strict";

// Small action menus inside rendered pages ("New ▾" on Playlists, ••• on a playlist): a
// [data-menu-toggle] button followed by its .page-menu. Pages redraw their markup, so one
// delegated handler serves every menu. A click elsewhere or on an item closes it; Esc closes it
// and returns focus to its button.
function setPageMenu(toggle, open, restoreFocus = false) {
  const menu = toggle?.nextElementSibling;
  if (!menu?.classList?.contains("page-menu")) return;
  menu.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  if (open) menu.querySelector("button:not([disabled])")?.focus({preventScroll: true});
  else if (restoreFocus) toggle.focus({preventScroll: true});
}
function closePageMenus(except = null) {
  for (const toggle of document.querySelectorAll('[data-menu-toggle][aria-expanded="true"]')) if (toggle !== except) setPageMenu(toggle, false);
}
document.addEventListener("click", event => {
  const toggle = event.target.closest?.("[data-menu-toggle]");
  if (toggle) { closePageMenus(toggle); setPageMenu(toggle, toggle.getAttribute("aria-expanded") !== "true"); return; }
  closePageMenus();
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  const open = document.querySelector('[data-menu-toggle][aria-expanded="true"]');
  if (!open) return;
  event.preventDefault?.(); event.stopPropagation?.();
  setPageMenu(open, false, true);
}, true);

// What the classic page scripts use; every other name stays private to this module.
Object.assign(globalThis, {closePageMenus});
