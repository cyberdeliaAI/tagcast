"use strict";
const assert = require("node:assert/strict");

// This dependency-free function also runs in the real renderer. Viewport visibility
// alone is insufficient: theme choices can be clipped by the menu's own scrollport.
function inspectMenuTargets(menuId) {
  const menu = document.getElementById(menuId), toolbar = document.querySelector("#browse-toolbar");
  let overlaps = 0, checked = 0;
  for (const control of menu.querySelectorAll("label,button")) {
    if (!control.getClientRects().length) continue;
    // Exercise every rendered choice, including those initially clipped inside
    // the scrollable menu. Do not skip an occluded point or retry a failed hit.
    control.scrollIntoView({block: "nearest", inline: "nearest"});
    const r = control.getBoundingClientRect(), t = toolbar.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    checked++;
    if (y >= t.top && y < t.bottom && x >= t.left && x < t.right) overlaps++;
    if (!control.contains(hit)) return {ok: false, checked, overlaps,
      blocked: control.id || control.querySelector("input")?.id || control.tagName,
      hit: hit ? {tag: hit.tagName, id: hit.id, className: hit.className} : null,
      point: {x, y}, rect: r.toJSON(), menuRect: menu.getBoundingClientRect().toJSON(),
      menuScroll: {top: menu.scrollTop, height: menu.clientHeight, total: menu.scrollHeight},
      viewport: {width: innerWidth, height: innerHeight, scrollY}};
  }
  return {ok: checked > 0, checked, overlaps};
}

// Keep the notification painted over a connection menu control (the Light choice of the
// appearance switch). Test the actual pointer target rather than waiting for a toast to expire.
function inspectToastTarget() {
  const control = document.querySelector('#theme-menu label:nth-child(2)');
  control.scrollIntoView({block: "nearest", inline: "nearest"});
  const rect = control.getBoundingClientRect(), toast = document.getElementById("toast");
  const point = {x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2)};
  const notification = toast.getBoundingClientRect(), hit = document.elementFromPoint(point.x, point.y);
  return {point, hit: hit?.id || hit?.tagName, receivesPointer: control.contains(hit),
    visible: !toast.hidden && getComputedStyle(toast).display !== "none" && notification.height > 0,
    role: toast.getAttribute("role"), text: toast.textContent, children: toast.children.length,
    overlap: point.x >= notification.left && point.x < notification.right && point.y >= notification.top && point.y < notification.bottom};
}

async function checkToastPointerInput(window) {
  const owner = window.webContents, samples = [];
  const run = code => owner.executeJavaScript(code);
  for (const width of [420, 760, 768, 1280]) for (const height of [656, 800]) for (const appearance of ["light", "dark"]) {
    window.setContentSize(width, height);
    await run(`document.documentElement.dataset.theme='${appearance}';showBrowse('years');window.scrollTo(0,0);
      ${OPEN_CONNECTION_MENU};toast('Synthetic notification: upstream service unavailable')`);
    await run("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    const before = await run(`(${inspectToastTarget.toString()})()`);
    assert.equal(before.visible, true, "Notification remains visible during pointer testing");
    assert.equal(before.role, "status");
    assert.equal(before.children, 0, "The click-through notification contains no interactive controls");
    assert.equal(before.receivesPointer, true, `${width}x${height}/${appearance}: visible toast cannot block the appearance switch ${JSON.stringify(before)}`);
    // Clear the choice so the click is a real change, without repainting the sample.
    await run("localStorage.setItem('tagcast-theme','auto');for(const input of document.querySelectorAll('[data-appearance-choice]'))input.checked=false");
    owner.sendInputEvent({type:"mouseDown", ...before.point, button:"left", clickCount:1});
    owner.sendInputEvent({type:"mouseUp", ...before.point, button:"left", clickCount:1});
    await run("new Promise(resolve=>requestAnimationFrame(resolve))");
    assert.equal(await run("localStorage.getItem('tagcast-theme') === 'light' && document.querySelector('#appearance-light').checked"), true, "Real pointer input reaches the switch");
    assert.equal(await run("document.querySelector('#toast').hidden"), false, "Clicking does not dismiss the notification");
    await run(CLOSE_CONNECTION_MENU);
    samples.push({width, height, appearance, ...before});
  }
  assert.ok(samples.some(sample => sample.width === 420 && sample.overlap), "Exercise the reported physical toast/control overlap");
  return samples;
}

// The appearance switch and the language menu live in the sidebar's connection menu; on narrow
// windows that sits inside the mobile navigation menu.
const OPEN_CONNECTION_MENU = "if(!matchMedia('(min-width: 761px)').matches)setSidebarMenu(true);setConnectionMenu(true)";
const CLOSE_CONNECTION_MENU = "setHeaderLanguageMenu(false);setConnectionMenu(false);setSidebarMenu(false)";

// Real hit testing catches menus painted behind other controls.
async function checkBrowseMenus(window) {
  const owner = window.webContents, bounds = window.getBounds();
  const run = code => owner.executeJavaScript(code);
  const before = await run("({screen:state.screen,appearance:document.documentElement.dataset.theme})");
  const samples = [];
  try {
    for (const width of [420, 761, 1280]) for (const appearance of ["light", "dark"]) {
      window.setContentSize(width, 800);
      await run(`document.documentElement.dataset.theme='${appearance}';showBrowse('years');window.scrollTo(0,0)`);
      for (const menu of ["theme", "language"]) {
        await run(`${OPEN_CONNECTION_MENU};${menu === "language" ? "setHeaderLanguageMenu(true)" : ""}`);
        await run("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
        const result = await run(`(${inspectMenuTargets.toString()})('${menu}-menu')`);
        assert.equal(result.ok, true, `${width}/${appearance}/${menu}: menu choices receive pointer input ${JSON.stringify(result)}`);
        owner.sendInputEvent({type:"keyDown", keyCode:"Escape"});
        owner.sendInputEvent({type:"keyUp", keyCode:"Escape"});
        await run("new Promise(resolve=>requestAnimationFrame(resolve))");
        // Escape closes the innermost open list first: the language list, else the connection menu.
        assert.equal(await run(menu === "theme" ? "document.querySelector('#connection-menu').hidden" : "document.querySelector('#language-menu').hidden"), true);
        assert.equal(await run("document.activeElement.id"), menu === "theme" ? "mode-badge" : "language-button");
        await run(CLOSE_CONNECTION_MENU);
        samples.push({width, appearance, menu, ...result});
      }
    }
    samples[0].toastPointer = await checkToastPointerInput(window);
    return samples;
  } finally {
    window.setBounds(bounds);
    await run(`${CLOSE_CONNECTION_MENU};showScreen(${JSON.stringify(before.screen)});
      ${before.appearance ? `document.documentElement.dataset.theme=${JSON.stringify(before.appearance)}` : "delete document.documentElement.dataset.theme"}`);
  }
}

module.exports = {checkBrowseMenus, inspectMenuTargets, inspectToastTarget};
