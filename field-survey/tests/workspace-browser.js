import assert from 'node:assert/strict';

export async function verifyWorkspace(browser, base) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const idle = () => page.locator('#busy').waitFor({ state: 'hidden' });
  const click = async selector => { await page.locator(selector).click(); await idle(); };
  const project = () => page.evaluate(async () => (await (await import('./store.js')).allProjects())[0]);
  const checkButton = async selector => {
    const result = await page.locator(selector).evaluate(button => {
      const b = button.getBoundingClientRect();
      const nav = document.querySelector('#bottomNav');
      const bottom = nav.hidden ? innerHeight : nav.getBoundingClientRect().top;
      const clear = [b.top + 4, b.bottom - 4].every(y => button.contains(document.elementFromPoint(b.x + b.width / 2, y)));
      return { clear, top: b.top, bottom: b.bottom, limit: bottom };
    });
    assert(result.clear && result.top >= 0 && result.bottom <= result.limit, selector + ' obscured ' + JSON.stringify(result));
  };
  try {
    await page.goto(base);
    await page.locator('#startCase').waitFor();
    for (const selector of ['#startCase', '#welcomeImport', '#welcomeImportSeed']) await checkButton(selector);
    assert.equal(await page.locator('#modeAutoBtn').getAttribute('aria-pressed'), 'true');
    await click('#startCase');
    await page.locator('#caseForm [name=code]').fill('DEMO-012');
    await page.locator('#caseForm [name=name]').fill('鄰房現況鑑定・示範案件');
    await click('#caseForm [type=submit]');
    assert(await page.locator('#unitTools').isHidden());
    assert.match(await page.locator('#recordEmpty').innerText(), /先新增鑑定戶/);
    await click('#addUnit');
    await page.locator('#unitForm [name=code]').fill('A棟 2樓之1');
    await click('#unitForm [type=submit]');
    assert.match(await page.locator('#recordEmpty').innerText(), /新增第一個位置/);
    await checkButton('#addRecord');
    await click('#addRecord');
    await page.waitForFunction(() => document.activeElement.id === 'recordHeading');
    for (const selector of ['#takePhoto', '#pickPhotos', '#showPlan']) await checkButton(selector);
    await page.locator('#floor').fill('2F');
    await page.locator('#space').fill('客廳');
    for (let i = 0; i < 4; i++) await click('#nextRecord');
    await click('#contextRecord');
    await checkButton('#recordList [aria-current=true]');
    await click('#recordList button:first-child');
    await page.waitForFunction(() => document.activeElement.id === 'recordHeading');
    assert.match(await page.locator('#contextRecord').innerText(), /位置 001 · 2F 客廳/);
    await click('[data-view=review]');
    await click('.review-issues summary');
    await click('[data-review-issue^="缺位置"][data-review-record="' + (await project()).records[1].id + '"]');
    await page.waitForFunction(() => document.activeElement.contains(document.querySelector('#location')) && document.activeElement.tagName === 'LABEL');
    assert.match(await page.locator('#contextRecord').innerText(), /位置 002/);
    const location = await page.locator('#location').boundingBox();
    const strip = await page.locator('#contextStrip').boundingBox();
    assert(location.y > strip.y + strip.height, 'requested field is below the sticky header');
    await page.locator('#location').fill('靠陽台窗角');
    await click('[data-view=review]');
    assert.equal((await project()).records[1].location, '靠陽台窗角');
    await click('[data-view=report]');
    await click('#modeFieldBtn');
    assert(await page.locator('#workView').isVisible());
    assert(await page.locator('[data-view=report]').isHidden());
    await click('#modeAutoBtn');
    assert(await page.locator('[data-view=report]').isVisible());

    const before = await project();
    for (const [width, height] of [[320, 640], [390, 844], [430, 932], [844, 390], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      for (const large of [false, true]) {
        if (large) await click('#fontSize');
        for (const view of ['work', 'review', 'case', 'report']) {
          await click('[data-view=' + view + ']');
          // Let the ResizeObserver apply the new navigation height before measuring the next view.
          const overflow = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(document.documentElement.scrollWidth - innerWidth)))));
          assert(overflow <= 1, JSON.stringify({ width, height, large, view, overflow }));
          if (view === 'work' && !large && height >= 640) await checkButton('#addRecord');
        }
        if (large) await click('#fontSize');
      }
    }
    assert.deepEqual(await project(), before, 'display changes preserve the saved case');
    assert.deepEqual(errors, []);
    console.log('PASS survey workspace: opening actions, reachable camera, record navigation, targeted follow-ups, modes and responsive views');
  } finally {
    await context.close();
  }
}
