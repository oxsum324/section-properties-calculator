import assert from 'node:assert/strict';

export async function verifyModePanels(browser, base) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const idle = () => page.locator('#busy').waitFor({ state: 'hidden' });
  const click = async selector => { await page.locator(selector).click(); await idle(); };
  const open = selector => page.locator(selector).evaluate(el => el.open);
  const project = () => page.evaluate(async () => (await (await import('./store.js')).allProjects())[0]);
  const ready = () => page.waitForFunction(() => document.activeElement.id === 'recordHeading');
  const field = '#modeFieldBtn', office = '#modeOfficeBtn';
  const checkCapture = async () => {
    // Read the screen as it stands, without Playwright scrolling any control into view.
    const result = await page.evaluate(() => {
      const controls = document.querySelectorAll('#quickFloor, #quickSpace, #takePhoto, #component label, #commonConditions label, #moreSummary, #normalCondition label, #fieldShortcuts button, #nextRecord');
      const blocked = [];
      for (const el of controls) {
        const b = el.getBoundingClientRect();
        if (b.height < 44 || b.top < 0 || b.bottom > innerHeight ||
            [b.top + 3, b.top + b.height / 2, b.bottom - 3].some(y => !el.contains(document.elementFromPoint(b.left + b.width / 2, y)))) {
          blocked.push([el.textContent.trim(), b.top, b.bottom]);
        }
      }
      return { blocked, count: controls.length, top: document.querySelector('#commonConditions').getBoundingClientRect().top,
        screen: [innerWidth, innerHeight], large: document.body.classList.contains('large-type') };
    });
    assert.equal(result.count, 23);
    assert.deepEqual(result.blocked, [], JSON.stringify(result));
    return result.top;
  };
  const place = '[aria-controls=fieldPlace]', measure = '[aria-controls=fieldMeasure]', note = '[aria-controls=fieldNote]';
  const switchPlace = async (key, value) => {
    await click(key === 'floor' ? '#quickFloor' : '#quickSpace');
    await page.locator('#placePicker').waitFor();
    await click(`#placePicker [data-place-value="${value}"]`);
    assert.equal(await page.locator('#' + key).inputValue(), value);
    assert(await page.locator('#fieldPlace').isHidden());
  };
  const back = async () => { await click('#fieldBack'); await ready(); };
  const checkWidth = async () => {
    const overflow = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
      requestAnimationFrame(() => resolve(document.documentElement.scrollWidth - innerWidth)))));
    assert(overflow <= 1, 'horizontal overflow: ' + overflow);
  };
  try {
    await page.goto(base);
    await click(field);
    await click('#startCase');
    await page.locator('#caseForm [name=code]').fill('DEMO-02');
    await page.locator('#caseForm [name=name]').fill('鄰房會勘');
    await click('#caseForm [type=submit]');
    await click('#addUnit');
    await page.locator('#unitForm [name=code]').fill('A 棟 2 樓');
    await click('#unitForm [type=submit]');
    await click('#addRecord');
    await ready();
    const height = () => page.locator('#recordForm').evaluate(el => el.offsetHeight);
    const compact = await height();
    for (const selector of ['#placeShortcuts', '#mediaReview', '#recordAdvanced', '#recordFollowup']) assert.equal(await open(selector), false, selector);
    for (const selector of ['#takePhoto', '#pickPhotos', '#showPlan', '#component', '#conditionPicker', place, measure, note]) assert(await page.locator(selector).isVisible(), selector);
    for (const selector of ['#floor', '#space', '#location', '#notes', '#fieldBack']) assert(await page.locator(selector).isHidden(), selector);
    const startY = await checkCapture();
    assert.equal(await page.locator('#quickFloor strong').innerText(), '選樓層');
    assert.equal(await page.locator('#quickSpace strong').innerText(), '選空間');
    await switchPlace('floor', '2F');
    await switchPlace('space', '主臥');
    assert.equal(await checkCapture(), startY);
    assert.equal(await page.locator('#quickFloor strong').innerText(), '2F');
    assert.equal(await page.locator('#quickSpace strong').innerText(), '主臥');
    assert.equal(await page.locator('#component input').count(), 8);
    assert.equal(await page.locator('#fieldPlace #component').count(), 0);
    const component = value => page.locator('#component input[value="' + value + '"]');
    const camera = await page.locator('#takePhoto').boundingBox();
    const parts = await page.locator('#component').boundingBox();
    assert(camera.y + camera.height <= parts.y && parts.y + parts.height <= startY);
    await click(place);
    assert(await page.locator('#floor').isVisible());
    await back();
    assert.equal(await checkCapture(), startY);
    await click('#modeAutoBtn');
    assert(await page.locator('#quickSpace').isHidden());
    assert.match(await page.locator('#contextRecord').innerText(), /2F 主臥/);
    const normal = await height();
    assert(compact < normal * 0.82, JSON.stringify({ compact, normal }));
    await click(field);
    await click('#recordList button'); await ready();
    const beforePhotos = await checkCapture();
    await click(place);
    await click('#placeShortcuts > summary');
    await click('#floorChips [data-floor="2F"]');
    await click('#spaceChips [data-space="客廳"]');
    await click('#placeShortcuts > summary');
    await page.locator('#location').fill('靠陽台的窗角');
    await back();
    assert.equal(await page.locator('#quickSpace strong').innerText(), '客廳');
    const captureTop = await page.evaluate(() => scrollY);
    for (const part of ['梁', '柱', '牆面']) await component(part).check();
    assert.equal(await page.locator('#component input:checked').count(), 3);
    assert(await page.locator('#fieldPlace').isHidden());
    await page.locator('#condition input[value=crack]').check();
    await page.locator('#condition input[value=damp]').check();
    assert.equal(await page.evaluate(() => scrollY), captureTop);
    assert.equal(await checkCapture(), beforePhotos);
    await click(measure);
    assert(await page.locator('#widthPresets').isVisible());
    await click('#widthPresets [data-width=range0103]');
    await click(note);
    assert(await page.locator('#fieldMeasure').isHidden());
    await page.locator('#notes').fill('窗角往上有斜向裂縫');
    await back();
    assert.equal(await checkCapture(), beforePhotos);
    await click('#mediaReview > summary');
    await page.locator('#recordLocation .location-edit').waitFor();
    const photos = await page.evaluate(() => Array.from({length:4}, (_, i) => {
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 240;
      const g = canvas.getContext('2d');
      g.fillStyle = ['#b4c9cb', '#e7dfd0', '#ded5c1', '#b9c8c3'][i]; g.fillRect(0, 0, 320, 240);
      g.fillStyle = '#30514e'; g.font = 'bold 32px sans-serif'; g.fillText('示範 ' + (i + 1), 105, 130);
      return canvas.toDataURL().split(',')[1];
    }));
    const chooser = page.waitForEvent('filechooser');
    await click('#pickPhotos');
    await (await chooser).setFiles(photos.map((data, i) => ({ name: 'demo-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })));
    await page.locator('#photoGrid .photo-card').nth(3).waitFor(); await idle();
    assert.equal(await open('#mediaReview'), true);
    assert.equal(await page.locator('#photoGrid .photo-card:visible').count(), 3);
    assert(await page.locator('#photoGrid .photo-card').first().isHidden());
    await click('#togglePhotos');
    assert.equal(await page.locator('#photoGrid .photo-card:visible').count(), 4);
    await click('#togglePhotos');
    await back();
    assert.match(await page.locator('#fieldPhotoCount').innerText(), /4 張/);
    for (const [width, height] of [[320,568],[360,640],[375,667],[390,844],[430,932]]) {
      await page.setViewportSize({width, height});
      await click('#recordList button'); await ready();
      const captureY = await checkCapture();
      if (width === 320) {
        await click('#takePhoto');
        await click('#closeModal');
        assert.equal(await checkCapture(), captureY, 'Returning from the camera keeps all controls in place');
      }
      if (width >= 375) {
        await click('#fontSize');
        await click('#recordList button'); await ready();
        await checkCapture();
        await click('#fontSize');
      }
    }
    await page.setViewportSize({width:390, height:844});
    await click(note);
    assert.equal(await page.locator('#notes').inputValue(), '窗角往上有斜向裂縫');
    await page.locator('#notes').fill('窗角往上有斜向裂縫，已拍近照。');
    await click(office);
    const saved = await project();
    assert.equal(saved.records[0].notes, '窗角往上有斜向裂縫，已拍近照。');
    assert.equal(saved.records[0].floor, '2F');
    assert.equal(saved.records[0].space, '客廳');
    assert.equal(saved.records[0].photos.length, 4);
    assert.deepEqual(saved.records[0].components, ['牆面', '梁', '柱']);
    assert.equal(saved.records[0].widthMode, 'range0103');
    assert.deepEqual(saved.records[0].conditions, ['crack', 'damp']);
    assert(await page.locator('#fieldTools').isHidden());
    assert(await page.locator('#quickFloor').isHidden());
    for (const selector of ['#placeShortcuts', '#mediaReview', '#recordLocation > details', '#recordAdvanced', '#recordFollowup', '#visibilityOptions', '#materialOptions', '#conditionCard-crack', '#crackExtras']) assert.equal(await open(selector), true, selector);
    assert.equal(await page.locator('#photoGrid .photo-card:visible').count(), 4);
    assert(await page.locator('#widthPresets').isVisible());
    await click('#recordAdvanced > summary');
    await click('#officeShortcuts [data-section="#recordAdvanced"]');
    assert.equal(await open('#recordAdvanced'), true);
    await click('#recordLocation > details > summary');
    await click('#recordAdvanced > summary');
    await page.locator('#notes').fill('窗角往上有斜向裂縫，已拍全景及近照。');
    await click('[data-view=case]');
    assert.equal(await open('#caseSetup'), true);
    assert.equal(await open('#backupAdvanced'), true);
    await click('[data-view=work]');
    assert.equal(await open('#recordAdvanced'), false);
    assert.equal(await open('#recordLocation > details'), false);
    await click('[data-view=report]');
    assert.equal(await page.locator('#reportView').getAttribute('data-mode'), 'full');
    assert(await page.locator('#reportLayout').isVisible());
    assert.equal(await open('#reportLayout'), true);
    await click(field);
    assert(await page.locator('#workView').isVisible());
    await click('[data-view=case]');
    assert.equal(await open('#caseSetup'), false);
    assert(await page.locator('#prepareHandoff').isVisible());
    await click('#caseSetup > summary');
    assert(await page.locator('#caseSelect').isVisible());
    await click('[data-view=work]');
    const before = await project();
    for (const mode of [field, office]) {
      await click(mode);
      for (const [width, height] of [[320,640],[390,844],[430,932],[844,390],[1366,768]]) {
        await page.setViewportSize({width, height});
        await checkWidth(); await click('#fontSize'); await checkWidth(); await click('#fontSize');
        if (width === 1366 && mode === office) {
          const left = await page.locator('#photoGrid').boundingBox(), right = await page.locator('#component').boundingBox();
          assert(left.x + left.width < right.x, 'wide office layout places photos beside conditions');
        }
      }
    }
    await page.reload(); await page.locator('#recordForm').waitFor();
    assert.equal(await open('#recordAdvanced'), true);
    assert.equal(await page.locator('#modeOfficeBtn').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await project(), before);
    await click(field);
    await page.setViewportSize({width:390, height:844});
    await click('#recordList button'); await ready();
    await checkCapture();
    assert.equal(await page.locator('#component input:checked').count(), 3);
    await click('#nextRecord'); await ready();
    assert.equal(await page.locator('#component input:checked').count(), 0);
    await checkCapture();
    assert.equal(await page.locator('#condition input:checked').count(), 0);
    assert.equal(await page.locator('#notes').inputValue(), '');
    assert.equal(await page.locator('#space').inputValue(), '客廳');
    assert.equal(await page.locator('#photoGrid .photo-card').count(), 0);
    await click('#showRecordFollowup');
    await click('#recordIssues [data-fix-issue="缺部位"]');
    await page.waitForFunction(() => document.activeElement.id === 'componentPanel');
    assert(await page.locator('#fieldPlace').isHidden());
    assert(await page.locator('#component').isVisible());
    await back();
    await click('#showRecordFollowup');
    await click('#recordIssues [data-fix-issue^="缺位置"]');
    await page.locator('#fieldPlace:not([hidden])').waitFor();
    assert(await page.locator('#location').isVisible());
    await back();
    assert.equal(await open('#mediaReview'), false);
    assert.equal(await open('#recordAdvanced'), false);
    await click(office);
    assert.equal(await open('#mediaReview'), true);
    assert.equal(await open('#recordAdvanced'), true);
    assert(await page.locator('#nextRecord').isHidden());
    assert(await page.locator('#officeNext').isDisabled());
    const atTwo = await project();
    assert.equal(atTwo.records.length, 2);
    await click('#officePrev'); await ready();
    assert(await page.locator('#officePrev').isDisabled());
    assert.equal(await page.locator('#notes').inputValue(), before.records[0].notes);
    await click('#officeNext'); await ready();
    assert(await page.locator('#officeNext').isDisabled());
    assert.deepEqual(await project(), atTwo);
    // Changing rooms must not move an existing photo or change the previous room.
    await page.setViewportSize({width:320, height:568});
    await click(field);
    await click('#recordList button:last-child'); await ready();
    const freshY = await checkCapture();
    const custom = '書房 B & <窗側>';
    await click('#quickSpace');
    await page.locator('#customPlace').fill(custom);
    await click('#placePicker button[type=submit]');
    assert.equal(await page.locator('#quickSpace strong').innerText(), custom);
    assert.equal(await checkCapture(), freshY);
    assert(await page.locator('#fieldPlace').isHidden());
    const roomTwo = await project();
    assert.equal(roomTwo.records[1].space, custom);
    assert.notEqual(roomTwo.records[1].roomId, roomTwo.records[0].roomId);
    await click('#nextRecord'); await ready();
    assert.equal(await page.locator('#quickSpace strong').innerText(), custom);
    assert.equal((await project()).records[2].roomId, roomTwo.records[1].roomId);
    await switchPlace('space', '客廳');
    const roomThree = await project();
    assert.equal(roomThree.records[2].roomId, roomTwo.records[0].roomId);
    assert.deepEqual(roomThree.records.slice(0, 2), roomTwo.records);
    await click('#quickSpace');
    assert(await page.getByRole('button', { name: custom, exact: true }).isVisible());
    await click('#closeModal');
    assert.deepEqual(await project(), roomThree);
    // Switching from a captured room appends one fresh record, even when revisiting an older entry.
    await click('#recordList button:first-child'); await ready();
    await switchPlace('space', '客廳');
    assert.deepEqual(await project(), roomThree);
    await switchPlace('space', '主臥');
    const moved = await project();
    assert.equal(moved.records.length, 4);
    assert.deepEqual(moved.records.slice(0, 3), roomThree.records);
    const next = moved.records[3];
    assert.equal(next.space, '主臥');
    assert.equal(next.unitId, roomThree.records[0].unitId);
    assert.equal(next.floor, roomThree.records[0].floor);
    assert.notEqual(next.roomId, roomThree.records[0].roomId);
    assert.deepEqual(next.photos, []);
    assert.equal(next.condition + next.component + next.location + next.notes, '');
    await ready();
    assert.equal(await checkCapture(), freshY);
    assert.equal(await page.locator('#photoGrid .photo-card').count(), 0);
    assert.equal(await page.locator('#condition input:checked').count(), 0);
    // A changed mind on an empty record should not leave a blank one behind.
    await switchPlace('space', '客廳');
    assert.equal((await project()).records.length, 4);
    assert.equal((await project()).records[3].id, next.id);
    // A single pending check matters even before a photograph or the debounce timer.
    await component('柱').check();
    await click('#quickSpace');
    await page.locator('#customPlace').fill(custom);
    await click('#placePicker button[type=submit]');
    await ready();
    const customMove = await project();
    assert.equal(customMove.records.length, 5);
    assert.equal(customMove.records[3].space, '客廳');
    assert.deepEqual(customMove.records[3].components, ['柱']);
    assert.equal(customMove.records[4].roomId, roomTwo.records[1].roomId);
    assert.equal(await page.locator('#component input:checked').count(), 0);
    assert.equal(await checkCapture(), freshY);
    await click(place);
    await page.locator('#space').fill('更正房名');
    await back();
    await click('#quickSpace');
    await click('#closeModal');
    const corrected = await project();
    assert.equal(corrected.records.length, 5);
    assert.equal(corrected.records[4].space, '更正房名');
    assert.deepEqual(corrected.records.slice(0, 4), customMove.records.slice(0, 4));
    // Notes alone also protect a room. Assigning the first room after a photo/check is still an edit.
    await click(note);
    await page.locator('#notes').fill('窗角記錄');
    await back();
    await switchPlace('space', '主臥'); await ready();
    const withNote = await project();
    assert.equal(withNote.records.length, 6);
    assert.equal(withNote.records[4].notes, '窗角記錄');
    assert.equal(withNote.records[4].space, '更正房名');
    assert.equal(withNote.records[5].notes, '');
    await click(place); await page.locator('#space').fill(''); await back();
    await component('梁').check();
    await switchPlace('space', '客廳');
    const firstRoom = await project();
    assert.equal(firstRoom.records.length, 6);
    assert.equal(firstRoom.records[5].space, '客廳');
    assert.deepEqual(firstRoom.records[5].components, ['梁']);
    await switchPlace('floor', '3F');
    await click('#quickSpace');
    assert.equal(await page.getByRole('button', { name: custom, exact: true }).count(), 0);
    await click('#closeModal');
    assert.equal(await checkCapture(), freshY);
    await click('#modeAutoBtn');
    assert.equal(await open('#recordAdvanced'), false);
    assert(await page.locator('#recordLocation').isVisible());
    assert.deepEqual(errors, []);
    console.log('PASS field capture and office review: fold defaults, recent photos, editing, manual choices, reload and responsive views', { compact, normal });
  } finally {
    await context.close();
  }
}
