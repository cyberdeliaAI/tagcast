"use strict";

// Real UI, disposable settings, and a synthetic iBroadcast library.
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const path = require("node:path");
const readline = require("node:readline");
const {chromium} = require("playwright");

async function localContext(browser, origin, locale) {
  const context = await browser.newContext({locale, viewport: {width: 1280, height: 900}});
  await context.route("**/*", route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  return context;
}

async function firstStart(browser, origin, locale, explicit) {
  const context = await localContext(browser, origin, locale);
  if (explicit) await context.addInitScript(choice => localStorage.setItem("tagcast-language", choice), explicit);
  const page = await context.newPage();
  const tag = explicit || locale.split("-")[0];
  const catalog = require(`../src/tagcast/static/i18n/${tag}.json`);
  await page.goto(origin);
  const title = page.locator("#first-setup[open] #first-setup-title");
  await title.waitFor();
  await page.waitForFunction(([lang, welcome]) => document.documentElement.lang === lang
    && document.querySelector("#first-setup-title")?.textContent === welcome, [tag, catalog["setup.welcome"]]);
  assert.ok((await page.locator("#first-setup-fields").innerText()).includes(catalog["setup.welcomeNote"]));
  assert.equal(await page.evaluate(() => localStorage.getItem("tagcast-language")), explicit || null);
  await context.close();
}

async function libraryViews(browser, origin, fixture, lines) {
  const context = await localContext(browser, origin, "en-GB");
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => !state.loading && albumShelf().length === 250);
  const yearMeter = page.getByRole("meter", {name: "Albums with a year"});
  await page.click("#show-health");
  assert.equal(await yearMeter.getAttribute("aria-valuenow"), "100.0");

  let releaseOverview, receivedOverview;
  const released = new Promise(resolve => { releaseOverview = resolve; });
  const received = new Promise(resolve => { receivedOverview = resolve; });
  await page.route("**/api/overview", async route => {
    const response = await route.fetch();
    receivedOverview();
    await released;
    await route.fulfill({response});
  }, {times: 1});
  await page.click("#show-overview");
  await received;
  await page.click("#show-health");
  const updated = once(lines, "line");
  fixture.stdin.write("remove-years\n");
  assert.equal((await updated)[0], "updated");
  await page.click("#reload-button");
  await page.locator('[role="meter"][aria-label="Albums with a year"][aria-valuenow="90.0"]').waitFor();
  assert.match(await page.locator(".health-check").filter({hasText: "Missing year"}).innerText(), /25 albums/);
  const finished = page.waitForResponse("**/api/overview");
  releaseOverview();
  await (await finished).finished();
  assert.equal(await yearMeter.getAttribute("aria-valuenow"), "90.0");
  assert.equal(await page.evaluate(() => overview.data), null);

  await page.click("#show-artists");
  await page.fill("#artists-search", "bjork");
  await page.locator('#artists-grid [data-browse-artist="Björk"]').first().waitFor();
  await page.click("#all-albums");
  await page.fill("#search", "bjork");
  await page.waitForFunction(() => filteredAlbums().length === 250 && document.querySelector("#search").value === "bjork");
  await page.locator("#albums-page .album-artist").filter({hasText: "Björk"}).first().waitFor();
  await page.fill("#global-search", "Synthetic");
  await page.press("#global-search", "Enter");
  await page.locator("[data-search-tab='songs']").first().waitFor();
  await page.click(".search-tabs [data-search-tab='artists']");
  await page.getByText("Synthetic Composer", {exact: true}).first().waitFor();
  assert.match(await page.locator(".search-artist").filter({hasText: "Synthetic Guest"}).innerText(), /Track artist/i);
  await page.click(".search-tabs [data-search-tab='albums']");
  assert.equal(await page.locator(".search-albums .album-card").count(), 200);
  await page.click('[data-search-more="albums"]');
  assert.equal(await page.locator(".search-albums .album-card").count(), 250);
  await page.click(".search-tabs [data-search-tab='songs']");
  for (const count of [200, 400, 600, 800, 1000, 1200, 1250]) {
    if (count > 200) await page.click('[data-search-more="songs"]');
    await page.waitForFunction(n => document.querySelectorAll(".search-song").length === n, count);
    assert.ok((await page.locator("#search-page").innerText()).includes(`Showing ${count.toLocaleString("en-GB")} of 1,250`));
  }
  const ids = await page.locator(".search-song-open").evaluateAll(nodes => nodes.map(n => n.dataset.trackOpen));
  assert.equal(new Set(ids).size, 1250);
  assert.equal(await page.locator("[data-search-more='songs']").count(), 0);

  const last = page.locator(".search-song-open").last();
  await last.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => scrollY);
  await last.click();
  await page.waitForURL("**/#/album/*");
  await page.goBack();
  await page.waitForFunction(top => document.querySelectorAll(".search-song").length === 1250
    && document.querySelector('[data-search-tab="songs"][aria-current="page"]') && Math.abs(scrollY - top) < 4, scroll);
  await page.click("#reload-button");
  await page.waitForFunction(() => !state.loading && document.querySelectorAll(".search-song").length === 200);
  assert.deepEqual(errors, []);
  await context.close();
}

async function mobileSearchAndEditor(browser, origin) {
  const context = await localContext(browser, origin, "nl-NL");
  await context.route("**/api/lookup/**", route => route.fulfill({json: {candidates: []}}));
  const page = await context.newPage();
  const errors = [], writes = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/save") writes.push(request.method());
  });
  const button = page.locator("#review-button"), title = page.locator('#metadata-form [name="name"]');
  async function checkReachable() {
    await button.waitFor();
    const geometry = await button.evaluate(el => {
      const r = el.getBoundingClientRect();
      return {box: r.toJSON(), height: visualViewport.height, hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))};
    });
    const {box, height, hit} = geometry;
    assert.ok(box.height >= 44 && box.top >= 0 && box.bottom <= height + 1 && hit, JSON.stringify(geometry));
  }
  try {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(origin);
    await page.waitForFunction(() => !state.loading && albumShelf().length === 250);
    const start = page.url(), history = await page.evaluate(() => window.history.length);
    const shortcut = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta+k" : "Control+k");
    await page.keyboard.press(shortcut);
    assert.equal(await page.locator("#global-search:focus").count(), 1);
    await page.keyboard.press("Enter");
    assert.equal(await page.getAttribute("#menu-toggle", "aria-expanded"), "true");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#menu-toggle:focus").count(), 1);
    await page.click("#menu-toggle");
    await page.fill("#global-search", "Synthetic 000");
    let releaseTracks;
    const released = new Promise(resolve => { releaseTracks = resolve; });
    await page.route("**/api/tracks?*", async route => {
      await released;
      await route.continue();
    }, {times: 1});
    await page.press("#global-search", "Enter");
    try {
      assert.equal(await page.getAttribute("#menu-toggle", "aria-expanded"), "false");
      assert.match(await page.locator("#search-heading:focus").innerText(), /Synthetic 000/);
      assert.equal(await page.inputValue("#global-search"), "Synthetic 000");
    } finally { releaseTracks(); }
    await page.waitForFunction(() => !globalSearch.loading);
    assert.equal(await page.locator("#search-heading:focus").count(), 1);
    assert.equal(await page.evaluate(() => window.history.length), history + 1);
    await page.goBack();
    assert.equal(page.url(), start);
    await page.goForward();
    await page.locator(".search-top-name[data-album]").click();
    await page.locator("[data-edit-album]").first().click();
    await title.waitFor();
    assert.equal(await button.isVisible(), false);
    const before = await title.inputValue();
    await title.fill(before + " edit");
    await checkReachable();
    await title.fill(before);
    await button.waitFor({state: "hidden"});
    const genre = page.locator('[data-genres="genres"] input');
    await genre.fill("Soul");
    await checkReachable();
    assert.equal(await genre.inputValue(), "Soul", "Typing a label does not commit it");
    await page.setViewportSize({width: 390, height: 360});
    await page.waitForFunction(() => {
      const field = document.activeElement.getBoundingClientRect();
      const bounds = document.querySelector(".editor-scroll").getBoundingClientRect();
      return document.activeElement.closest('[data-genres="genres"]') && field.top >= bounds.top && field.bottom <= bounds.bottom + 1;
    });
    await checkReachable();
    await page.setViewportSize({width: 390, height: 844});
    await genre.fill("");
    await button.waitFor({state: "hidden"});

    await page.click("#editor-tab-tracks");
    await page.locator("#editor-tracks-panel [data-track]").first().click();
    await button.waitFor({state: "hidden"});
    const trackTitle = page.locator('#track-inline [data-key="title"]');
    const trackBefore = await trackTitle.inputValue();
    await trackTitle.fill(trackBefore + " edit");
    await checkReachable();
    await page.click("#editor-tab-album");
    await page.setViewportSize({width: 320, height: 420});
    await title.fill(before + " edit");
    await checkReachable();
    const scroll = page.locator("#editor .editor-scroll");
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await checkReachable();
    assert.ok(await page.locator(".editor-secondary-actions [data-close='editor']").isVisible());
    await button.click();
    assert.match(await page.locator("#review[open] #review-changes").innerText(), /Synthetic 000 edit/);
    assert.ok((await page.locator("#review-changes").innerText()).includes(trackBefore + " edit"));
    await page.click("#review-cancel");
    assert.equal(await title.inputValue(), before + " edit");

    await page.setViewportSize({width: 1366, height: 768});
    const fields = page.locator("#editor .editor-fields");
    for (const fraction of [0, 0.5, 1]) {
      await fields.evaluate((el, f) => { el.scrollTop = f * el.scrollHeight; }, fraction);
      await checkReachable();
      for (const id of ["#next-album", ".editor-secondary-actions [data-close='editor']"]) {
        const rect = await page.locator(id).boundingBox();
        assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 768);
      }
    }
    // Leaving asks first. Chromium forces a dialog closed after repeated Escape
    // presses unless the page handles the key, so try more than a few.
    const questions = [];
    let leave = false;
    page.on("dialog", dialog => { questions.push(dialog.type()); return leave ? dialog.accept() : dialog.dismiss(); });
    await title.focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press("Escape");
    await page.click(".editor-secondary-actions [data-close='editor']");
    assert.deepEqual(questions, Array(7).fill("confirm"));
    assert.equal(await title.inputValue(), before + " edit", "Staying keeps the draft");
    leave = true;
    await page.click(".editor-secondary-actions [data-close='editor']");
    assert.equal(await page.locator("#editor").isVisible(), false);
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
  } finally { await context.close(); }
}

// Check native tab order in both directions, including parts of a control
// obscured by the sticky tabs or clipped by either scrolling container.
async function editorKeyboardRoute(page, panel) {
  const tab = page.locator(`#editor-tab-${panel}`);
  await tab.focus();
  const stops = [];
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press(key);
      const stop = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const el = document.activeElement;
        const editor = document.querySelector("#editor");
        const rect = el.getBoundingClientRect();
        const tabs = editor.querySelector("#editor-tabs").getBoundingClientRect();
        const mobile = matchMedia("(max-width: 760px)").matches;
        const scroll = editor.querySelector(mobile ? ".editor-scroll" : ".editor-fields");
        const bounds = scroll.getBoundingClientRect();
        const inFields = el.closest("#editor-layout");
        const behindTabs = inFields && rect.top < tabs.bottom - 1 && rect.bottom > tabs.top + 1
          && rect.left < tabs.right && rect.right > tabs.left;
        const clipped = scroll.contains(el) && (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1);
        // A wrapping inline link has a separate painted box on each line.
        const blocked = [...el.getClientRects()].filter(r => r.width && r.height)
          .map(r => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          .findIndex(hit => !el.contains(hit));
        return {
          index: [...editor.querySelectorAll("#editor-content *")].indexOf(el),
          id: el.id, name: el.getAttribute("aria-label") || el.name || el.textContent.trim().slice(0, 40),
          visible: Boolean(rect.height) && !behindTabs && !clipped && blocked === -1,
          clipped, behindTabs: Boolean(behindTabs),
          footer: Boolean(el.closest(".editor-secondary-actions,.editor-review-action"))
        };
      });
      const description = JSON.stringify({panel, key, viewport: page.viewportSize(), stop});
      assert.ok(stop.index >= 0 && stop.visible, description);
      if (key === "Tab") {
        assert.ok(!stops.some(item => item.index === stop.index), description);
        stops.push(stop);
        if (stop.id === "review-button") break;
      } else {
        const previous = stops[stops.length - 2 - i];
        if (!previous) { assert.equal(stop.id, `editor-tab-${panel}`, description); break; }
        assert.equal(stop.index, previous.index, description);
      }
    }
  }
  assert.deepEqual(stops.filter(s => s.footer).map(s => s.id), ["", "next-album", "review-button"]);
  assert.equal(await tab.evaluate(el => el === document.activeElement), true);
}

async function translatedEditor(browser, origin, locale) {
  const context = await localContext(browser, origin, locale);
  const catalog = require(`../src/tagcast/static/i18n/${locale.split("-")[0]}.json`);
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.waitForFunction(() => !state.loading && albumShelf().length === 250);
    await page.evaluate(() => openEditor(["1000"], {onlineSuggestions: false}));
    const title = page.locator('#metadata-form [name="name"]');
    await title.fill("Keyboard draft");
    const review = page.locator("#review-button");
    assert.equal(await review.innerText(), catalog["editor.footer.review"]);
    for (const [width, height] of [[320, 680], [390, 844], [800, 600], [1366, 768]]) {
      await page.setViewportSize({width, height});
      await page.locator("#editor-tab-album").click();
      await editorKeyboardRoute(page, "album");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      assert.ok(await page.locator("#editor-tracks-panel [data-track]:focus").count());
      await page.keyboard.press("Enter");
      const trackTitle = page.locator('#track-inline [data-key="title"]');
      assert.ok(await trackTitle.evaluate(el => el === document.activeElement));
      await trackTitle.fill("Keyboard track");
      await page.locator("#track-lyrics-text").waitFor();
      await editorKeyboardRoute(page, "tracks");

      const textFits = await page.evaluate(() => {
        const labels = document.querySelectorAll(".editor-secondary-actions > *, #review-button");
        return [...labels].every(el => {
          const box = el.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(el);
          return box.width > 0 && box.left >= 0 && box.right <= innerWidth
            && [...range.getClientRects()].every(r => r.left >= box.left - 1 && r.right <= box.right + 1
              && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
        });
      });
      assert.ok(textFits, `${locale} editor footer at ${width} × ${height}`);
      await review.focus();
      await page.keyboard.press("Enter");
      const changes = await page.locator("#review[open] #review-changes").innerText();
      assert.match(changes, /Keyboard draft/);
      assert.match(changes, /Keyboard track/);
      await page.keyboard.press("Escape");
      assert.equal(await review.evaluate(el => el === document.activeElement), true);
    }
  } finally { await context.close(); }
}

async function artistControlsAndNotifications(browser, origin) {
  const context = await localContext(browser, origin, "nl-NL");
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(origin);
    await page.waitForFunction(() => !state.loading && albumShelf().length === 250);
    const toggle = page.locator("#artists-display-toggle"), filters = page.locator("#artists-browse-options");
    const card = page.locator("#artists-grid .artist-card").first();
    const toast = page.locator("#toast");
    const search = page.locator("#artists-search");
    await toast.waitFor({state: "hidden"});
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await filters.isVisible(), false);
    assert.ok(await search.isVisible());
    assert.equal(await page.locator("#artists-tabs button:visible").count(), 3);
    const collapsedTop = (await card.boundingBox()).y;
    await toggle.focus();
    await page.keyboard.press("Enter");
    await filters.waitFor();
    assert.ok((await card.boundingBox()).y > collapsedTop + 40);
    await filters.click();
    await page.locator('[data-browse-choice="filter:no_image"]').click();
    await page.locator('#artists-sort-buttons [data-sort-value="za"]').click();
    await page.locator('#artists-display-controls [data-cover-size="s"]').click();
    await page.locator('[data-artist-view="list"]').click();
    await toggle.click();
    assert.match(await toggle.innerText(), /Zonder afbeelding/);
    assert.match(await toggle.innerText(), /Z–A/);
    await card.click();
    await page.goBack();
    assert.equal(await filters.isVisible(), false);
    assert.match(await toggle.innerText(), /Zonder afbeelding/);
    await toggle.click();
    await page.reload();
    await filters.waitFor();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator('[data-artist-view="list"]').getAttribute("aria-pressed"), "true");
    await toggle.click();
    await page.setViewportSize({width: 1366, height: 768});
    assert.equal(await toggle.isVisible(), false);
    assert.ok(await filters.isVisible());

    // Exercise a real reload with a playing, muted local stream. The fixture
    // audio is long enough to keep the same queue occurrence throughout.
    await page.route("**/api/stream/**", async route => {
      const sound = await page.request.get(origin + "/_csp/tone.wav");
      await route.fulfill({response: sound});
    });
    await page.evaluate(async () => {
      audio.muted = true;
      playTracks((await albumDetails(["1000"]))[0]);
    });
    await page.waitForFunction(() => !audio.paused);
    await page.click("#player-queue");
    for (const [width, height] of [[320,680],[390,844],[768,1024],[1366,768],[1440,900]]) {
      const mobile = width <= 760;
      await page.setViewportSize({width, height});
      await page.evaluate(() => window.scrollTo(0, 0));
      if (mobile) await page.click("#menu-toggle");
      const loaded = page.waitForResponse("**/api/library");
      await page.click("#reload-button");
      await loaded;
      await page.waitForFunction(() => !state.loading && !document.querySelector("#toast").hidden);
      assert.match(await toast.innerText(), /albums.*iBroadcast/);
      const rect = await toast.boundingBox(), bar = await page.locator("#player").boundingBox();
      assert.ok(rect && bar && rect.y >= 0 && rect.y + rect.height <= bar.y, `Toast clears player at ${width} × ${height}`);
      assert.equal(await toast.evaluate(el => getComputedStyle(el).position), mobile ? "static" : "fixed");
      assert.ok(await page.locator("#gapless-play").evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }));
      assert.ok(await page.evaluate(() => !audio.paused && player.queue.length === 5));
    }
    await page.setViewportSize({width: 390, height: 844});
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.evaluate(() => toast("Undo test", () => { window.undoCalls = (window.undoCalls || 0) + 1; }));
    const undo = page.locator("#toast [data-toast-action]");
    assert.equal(await toast.evaluate(el => getComputedStyle(el).position), "fixed");
    await undo.click();
    assert.equal(await page.evaluate(() => window.undoCalls), 1);
    await toast.waitFor({state: "hidden"});
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function main() {
  const root = path.join(__dirname, "..");
  const fixture = spawn(process.env.TAGCAST_PYTHON || "python3", ["tools/browser_csp_fixture.py", "--library-views"],
    {cwd: root, env: {...process.env, PYTHONPATH: path.join(root, "src")}, stdio: ["pipe", "pipe", "inherit"]});
  const lines = readline.createInterface({input: fixture.stdout});
  const exit = once(fixture, "exit");
  let browser;
  try {
    const [line] = await Promise.race([once(lines, "line"), exit.then(() => { throw Error("Fixture failed to start"); })]);
    const origins = JSON.parse(line);
    browser = await (process.env.TAGCAST_TEST_WEBKIT ? require("playwright").webkit : chromium).launch();
    for (const locale of ["de-DE", "fr-FR"]) await translatedEditor(browser, origins.live, locale);
    await artistControlsAndNotifications(browser, origins.live);
    await mobileSearchAndEditor(browser, origins.live);
    for (const locale of ["en-GB", "nl-NL", "de-DE", "fr-FR", "es-ES", "ja-JP"]) {
      await firstStart(browser, origins.disconnected, locale);
    }
    await firstStart(browser, origins.disconnected, "nl-NL", "fr");
    await libraryViews(browser, origins.live, fixture, lines);
    console.log("Passed translated editor keyboard routes and footer layout, library disclosure, toast placement during playback, mobile search, draft review on mobile and laptop, first-start languages, Health reload, multi-disc counts, search pagination, roles and Back.");
  } finally {
    fixture.stdin.end();
    if (browser) await browser.close();
    await exit;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
