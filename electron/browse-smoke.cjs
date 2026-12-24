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
    control.scrollIntoView({block: "center", inline: "nearest", behavior: "instant"});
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

// Check an actual Settings control underneath a visible notification.
function inspectToastTarget() {
  const control = document.querySelector('.theme-tiles-section .appearance-switch label:nth-child(2)');
  const toast = document.getElementById("toast");
  // Take an inline notification out of the flow before measuring the control beneath it.
  toast.style.position = "fixed";
  control.scrollIntoView({block: "center", inline: "nearest", behavior: "instant"});
  const rect = control.getBoundingClientRect();
  const point = {x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2)};
  toast.style.left = point.x + "px"; toast.style.top = point.y + "px";
  toast.style.bottom = "auto"; toast.style.transform = "translate(-50%, -50%)";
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
    await run(`document.documentElement.dataset.theme='${appearance}';showSettings('appearance');toast('Synthetic notification: upstream service unavailable')`);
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
    assert.equal(await run("localStorage.getItem('tagcast-theme') === 'light' && document.querySelector('[name=settings-appearance][value=light]').checked"), true, "Real pointer input reaches the switch");
    assert.equal(await run("document.querySelector('#toast').hidden"), false, "Clicking does not dismiss the notification");
    await run("document.getElementById('toast').removeAttribute('style')");
    samples.push({width, height, appearance, ...before});
  }
  assert.ok(samples.some(sample => sample.width === 420 && sample.overlap), "Exercise the reported physical toast/control overlap");
  return samples;
}

// Real hit testing catches menus painted behind other controls.
async function checkBrowseMenus(window) {
  const owner = window.webContents, bounds = window.getBounds();
  const run = code => owner.executeJavaScript(code);
  const before = await run("({screen:state.screen,appearance:document.documentElement.dataset.theme})");
  const samples = [];
  try {
    for (const width of [420, 761, 1280]) for (const appearance of ["light", "dark"]) {
      window.setContentSize(width, 800);
      await run(`document.documentElement.dataset.theme='${appearance}';showSettings('appearance')`);
      const result = await run(`(${inspectMenuTargets.toString()})('theme-tiles')`);
      assert.ok(result.ok, JSON.stringify(result));
      await run("showSettings('interface');document.querySelector('#interface-language').scrollIntoView({block:'center'})");
      assert.ok(await run(`(()=>{const control=document.querySelector('#interface-language'),r=control.getBoundingClientRect();
        return control.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()`));
      samples.push({width, appearance, ...result});
    }
    samples[0].toastPointer = await checkToastPointerInput(window);
    return samples;
  } finally {
    window.setBounds(bounds);
    await run(`showScreen(${JSON.stringify(before.screen)});
      ${before.appearance ? `document.documentElement.dataset.theme=${JSON.stringify(before.appearance)}` : "delete document.documentElement.dataset.theme"}`);
  }
}

module.exports = {checkBrowseMenus, inspectMenuTargets, inspectToastTarget};
