import assert from 'node:assert/strict';
import { clickSurvey } from './ui-click.js';
import fs from 'node:fs/promises';
import path from 'node:path';

async function checkDownload(page, selector, expectedName) {
  const [file] = await Promise.all([page.waitForEvent('download'), clickSurvey(page, selector)]);
  assert.equal(file.suggestedFilename(), expectedName);
  const bytes = await fs.readFile(await file.path());
  if (expectedName.endsWith('.png')) {
    assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  } else {
    assert.match(bytes.toString('utf8'), /<html[ >]/i);
    assert.doesNotMatch(bytes.toString('utf8'), /他戶機密紀錄不可外洩/);
  }
}

async function openAdvancedSignoff(page) {
  await page.evaluate(() => { const d = document.querySelector('#signoffAdvancedDetails'); if (d) d.open = true; });
}

async function signAndReturn(page) {
  await page.locator('#signoffCanvas').waitFor();
  await page.locator('#signoffCanvas').scrollIntoViewIfNeeded();
  const box = await page.locator('#signoffCanvas').boundingBox();
  await page.mouse.move(box.x + box.width * .1, box.y + box.height * .35); await page.mouse.down();
  for (let i = 0; i < 18; i++) await page.mouse.move(box.x + box.width * (.1 + i * .037), box.y + box.height * (.35 + .2 * Math.sin(i / 2)));
  await page.mouse.up(); await clickSurvey(page, '#signoffSave');
  await page.locator('#signoffReturn').waitFor();
  await page.locator('#signoffReturn').hover(); await page.mouse.down(); await page.waitForTimeout(1650); await page.mouse.up();
  await page.locator('#signoffForm').waitFor({ state: 'attached' });
}

export async function verifyV030(browser, base, out) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await context.newPage(), errors = [], outbound = [];
  page.on('pageerror', e => errors.push(e.message));
  context.on('request', request => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(base).origin) outbound.push(request.url()); });
  try {
    await page.goto(base); await page.locator('#contextStrip').waitFor();
    await page.evaluate(async () => {
      const m = await import('./model.js'), s = await import('./store.js'), p = m.newProject('SIGNOFF-TEST', '簽認合成測試', '2026-09-29');
      const u = m.newUnit('A101', '測試地址'); p.units.push(u); await s.saveProject(p, 0);
    });
    await page.reload(); await page.locator('#unitSignoff').waitFor();
    assert.match(await page.locator('#unitSignoff').textContent(), /開始觸控簽名/);
    await clickSurvey(page, '#unitSignoff');
    await openAdvancedSignoff(page);
    assert.equal(await page.locator('#signoffForm [name=name]').evaluate(el => el.required), false);
    assert.match(await page.locator('#signoffForm button[type=submit]').textContent(), /交付手機開始觸控簽名/);
    await page.screenshot({ path: path.join(out, 'v0.30-signoff-start-mobile.png') });
    await clickSurvey(page, '#signoffForm button[type=submit]');
    await page.locator('#signoffCanvas').waitFor();
    assert.equal(await page.locator('#signoffHandoff h1').textContent(), '住戶簽名');
    assert.equal(await page.locator('#signoffTurnHint').textContent(), '請在下方簽名');
    const statement = '本人確認本日已進行房屋現況會勘。\n本簽名僅供本次會勘紀錄使用。';
    assert.equal(await page.locator('#signoffHandoff .handoff-statement').textContent(), statement);
    assert.match(await page.locator('#signoffHandoff').innerText(), /測試地址/);
    assert.match(await page.locator('#signoffHandoff').innerText(), /民國\d+年\d+月\d+日/);
    assert.doesNotMatch(await page.locator('#signoffHandoff').innerText(), /A101|案號|附件三|所有權人|張照片|非數位簽章/);
    await clickSurvey(page, '#handoffUnitPreview summary');
    assert.match(await page.locator('#handoffUnitPreview').innerText(), /SIGNOFF-TEST.*A101/);
    await clickSurvey(page, '#handoffGotoSign');
    assert.equal(await page.locator('#handoffUnitPreview').evaluate(el => el.open), false);
    for (const [width, height] of [[320,568], [844,390], [390,844]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => {
        const host = document.querySelector('#signoffHandoff'), button = document.querySelector('#signoffSave');
        return host.scrollWidth <= host.clientWidth + 1 && button.getBoundingClientRect().bottom <= host.clientHeight;
      });
    }
    assert.doesNotMatch(await page.locator('#signoffHandoff').innerText(), /申請單位|陪同人員|施工廠商|鑑定人員簽名/);
    await page.screenshot({ path: path.join(out, 'resident-handoff.png') });
    assert.equal(await page.locator('#app').evaluate(el => el.inert), true, 'handoff locks the main interface');
    await clickSurvey(page, '#signoffSave');
    assert.match(await page.locator('#signoffDrawError').textContent(), /筆跡過短/);
    await page.evaluate(() => history.back()); await page.waitForTimeout(150);
    assert.equal(await page.locator('#signoffHandoff').isVisible(), true, 'browser back remains on the handoff screen');
    await signAndReturn(page);
    assert.equal(await page.evaluate(async () => (await (await import('./store.js')).allProjects())[0].signoffs[0].signedContent.consent.statement.text), statement);
    await clickSurvey(page, '#residentSignatureFiles summary');
    const downloadEvent = page.waitForEvent('download');
    await clickSurvey(page, '[data-resident-png]');
    const signature = await downloadEvent;
    assert.match(signature.suggestedFilename(), /^SIGNOFF-TEST-A101-.*住戶簽名-1-.*\.png$/);
    const file = await fs.readFile(await signature.path());
    const stored = await page.evaluate(async () => {
      const s = await import('./store.js'), p = (await s.allProjects())[0];
      return [...new Uint8Array(await (await s.getMedia(p.signoffs[0].signers[0].mediaId)).blob.arrayBuffer())];
    });
    assert.deepEqual(file, Buffer.from(stored));
    for (const [selector, suffix] of [['#exportSignoff', ''], ['#blankSignoff', '-空白']]) {
      await clickSurvey(page, selector);
      await page.waitForFunction(() => document.querySelector('#signoffPreview')?.contentDocument?.querySelector('.sheet'));
      const name = 'SIGNOFF-TEST-A101-會勘簽認' + suffix;
      await checkDownload(page, '#downloadSignoff', name + '.html');
      await checkDownload(page, '#downloadSignoffPng', name + '.png');
      await clickSurvey(page, '#closeModal');
      await clickSurvey(page, '#unitSignoff');
    }
    const result = await page.evaluate(async () => {
      const m = await import('./model.js'), s = await import('./store.js'), b = await import('./bundle.js'), r = await import('./report.js'), signoff = await import('./signoff.js');
      const p = (await s.allProjects())[0], x = p.signoffs[0]; m.validateProject(p);
      const asset = await s.getMedia(x.signers[0].mediaId), get = async mid => (await s.getMedia(mid)).blob;
      const html = await signoff.signoffHTML(p, x, s.getMedia), png = await signoff.signoffPNG(p, x, s.getMedia);
      const many = { ...x, signers: Array.from({ length: 5 }, (_, i) => ({ ...x.signers[0], id: m.id(), name: `簽署人 ${i + 1}` })) };
      const manyHtml = await signoff.signoffHTML(p, many, s.getMedia), manyPNGs = await signoff.signoffPNGs(p, many, s.getMedia);
      const attachment = await r.renderAttachment(p, get, { format: 'standard', includeEmpty: true, includeSignoffs: true });
      const multiProject = structuredClone(p); multiProject.signoffs[0].signers = many.signers; multiProject.signoffs[0].snapshotHash = await m.signoffHash(multiProject, multiProject.signoffs[0]);
      const multiAttachment = await r.renderAttachment(multiProject, get, { format: 'standard', includeEmpty: true, includeSignoffs: true });
      const backup = await b.readBundle((await b.makeBundle(p, get)).blob);
      return { html, unnamed: x.signers[0].name === '', signers: x.signers.length, kind: asset.blob.type, imageSize: asset.blob.size, pngSize: png.size, multiPages: (manyHtml.match(/class="sheet"/g) || []).length, multiPNGs: manyPNGs.length, multiAttachmentPages: multiAttachment.index.sections.filter(x => x.type === 'signoff-sheet').length, meta: html.includes('condition-survey-private" content="signoff"'), attachment: attachment.html.includes('signoff-sheet'), sections: attachment.index.sections.map(x => x.type), backupVersion: backup.manifest.version, equal: JSON.stringify(backup.project) === JSON.stringify(p) };
    });
    assert.equal(result.signers, 1); assert.equal(result.kind, 'image/png'); assert(result.imageSize > 0 && result.pngSize > 0);
    assert.equal(result.multiPages, 3); assert.equal(result.multiPNGs, 3); assert.equal(result.multiAttachmentPages, 2);
    assert(result.unnamed && result.html.includes('姓名：未另填'));
    assert(result.html.includes('住戶簽名（所有權人或代表人）') && !result.html.includes('<h2>會同人員</h2>') && !result.html.includes('<h2>鑑定人員</h2>'));
    assert(result.meta && result.attachment && result.sections.includes('signoff-sheet'));
    assert.equal(result.backupVersion, 19); assert(result.equal);
    await openAdvancedSignoff(page);
    await page.locator('#signoffForm [name=role]').selectOption('surveyor');
    await page.locator('#signoffForm [name=name]').fill('甲技師');
    await clickSurvey(page, '#signoffForm button[type=submit]'); await signAndReturn(page);
    await openAdvancedSignoff(page);
    await page.locator('#signoffForm [name=role]').selectOption('resident');
    await page.locator('#signoffForm [name=signerStatus]').selectOption('refused');
    await page.locator('#signoffForm [name=name]').fill('乙住戶');
    await page.locator('#signoffForm [name=signerReason]').fill('當場表示不簽');
    await clickSurvey(page, '#signoffForm button[type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('.signoff-existing .panel').length === 3);
    await openAdvancedSignoff(page);
    await page.locator('#signoffForm [name=role]').selectOption('contractor');
    await page.locator('#signoffForm [name=signerStatus]').selectOption('paper');
    await page.locator('#signoffForm [name=name]').fill('施工代表');
    await page.locator('#signoffForm [name=paper]').setInputFiles({ name: '紙本.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=', 'base64') });
    await clickSurvey(page, '#signoffForm button[type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('.signoff-existing .panel').length === 4);
    const nativeDialogs = []; page.on('dialog', dialog => { nativeDialogs.push(dialog.type()); dialog.dismiss(); });
    const voidTarget = await page.locator('.signoff-existing [data-void-signer]').first().getAttribute('data-void-signer');
    await clickSurvey(page, `.signoff-existing [data-void-signer="${voidTarget}"]`);
    await page.locator('.signoff-void textarea[name=voidReason]').waitFor();
    await page.locator('.signoff-void textarea[name=voidReason]').fill('   ');
    await clickSurvey(page, '.signoff-void button[type=submit]');
    assert.match(await page.locator('.signoff-void-error').textContent(), /請填作廢原因/);
    assert.equal(await page.locator('.signoff-void-error').isVisible(), true);
    await clickSurvey(page, '.signoff-void [data-void-cancel]');
    assert.equal(await page.locator('.signoff-void').count(), 0);
    const untouched = await page.evaluate(async id => { const s = await import('./store.js'); return (await s.allProjects())[0].signoffs[0].signers.find(y => y.id === id).voided === undefined; }, voidTarget);
    assert(untouched); assert.equal(await page.locator('.signoff-existing .panel').count(), 4);
    await clickSurvey(page, `.signoff-existing [data-void-signer="${voidTarget}"]`);
    await page.locator('.signoff-void textarea[name=voidReason]').fill('  資料誤植  ');
    const voidFits = () => page.evaluate(() => { const form = document.querySelector('.signoff-void'), dialog = document.querySelector('#modal'); return form.scrollWidth <= form.clientWidth + 1 && dialog.scrollWidth <= dialog.clientWidth + 1 && [...form.querySelectorAll('button')].every(b => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().right <= innerWidth); });
    assert(await voidFits(), 'inline void form must fit 390 px without horizontal overflow');
    await page.screenshot({ path: path.join(out, 'v0.30-signoff-void-mobile.png') });
    await page.setViewportSize({ width: 320, height: 700 }); assert(await voidFits(), 'inline void form must fit 320 px without horizontal overflow');
    await page.screenshot({ path: path.join(out, 'v0.30-signoff-void-320.png') }); await page.setViewportSize({ width: 390, height: 844 });
    await clickSurvey(page, '.signoff-void button[type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('.signoff-existing .panel').length === 3);
    const voided = await page.evaluate(async id => { const s = await import('./store.js'); return (await s.allProjects())[0].signoffs[0].signers.find(y => y.id === id).voided; }, voidTarget);
    assert.deepEqual(Object.keys(voided).sort(), ['at', 'reason']); assert.equal(voided.reason, '資料誤植'); assert(Number.isFinite(Date.parse(voided.at)));
    assert.deepEqual(nativeDialogs, []);
    assert.equal(await page.locator('[data-resident-png],#exportResidentCopy').count(), 0);
    const variants = await page.evaluate(async () => {
      const s = await import('./store.js'), p = (await s.allProjects())[0], x = p.signoffs[0];
      return { total: x.signers.length, voided: x.signers.filter(y => y.voided).length, refused: x.signers.find(y => y.status === 'refused')?.attestedBy === x.signers.find(y => y.role === 'surveyor')?.id, paper: p.media.find(m => m.id === x.signers.find(y => y.status === 'paper')?.mediaId)?.kind };
    });
    assert.deepEqual(variants, { total: 4, voided: 1, refused: true, paper: 'image' });
    await clickSurvey(page, '#closeModal');
    await clickSurvey(page, '#bottomNav [data-view="case"]');
    await clickSurvey(page, '#signoffSettingsButton');
    await page.locator('#signoffSettings [name=allowProfileSignature]').check();
    await clickSurvey(page, '#signoffSettings button[type=submit]');
    await page.locator('#modal').waitFor({ state: 'hidden' });
    await clickSurvey(page, '#signoffSettingsButton');
    await clickSurvey(page, '#saveSignatureProfile');
    await page.locator('#signoffSettings').waitFor();
    await clickSurvey(page, '#closeModal');
    await clickSurvey(page, '#caseSignoff');
    await openAdvancedSignoff(page);
    await page.locator('#signoffForm [name=role]').selectOption('surveyor');
    await page.locator('#signoffForm [name=name]').fill('甲技師');
    await page.locator('#signoffForm [name=useProfile]').check();
    await clickSurvey(page, '#signoffForm button[type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('.signoff-existing .panel').length === 4);
    await clickSurvey(page, '#closeModal');
    await clickSurvey(page, '#visitSignoff');
    await page.locator('#signoffForm [name=name]').fill('監造代表');
    await page.locator('#signoffForm [name=role]').selectOption('supervisor');
    await clickSurvey(page, '#signoffForm button[type=submit]'); await signAndReturn(page);
    const batch = await page.evaluate(async () => {
      const m = await import('./model.js'), s = await import('./store.js'), p = (await s.allProjects())[0]; m.validateProject(p);
      const unit = p.signoffs.find(x => x.level === 'unit'), visit = p.signoffs.find(x => x.level === 'visit');
      return { profile: unit.signers.some(y => y.source === 'profile' && y.role === 'surveyor'), visit: visit.signers.some(y => y.role === 'supervisor' && y.status === 'signed') };
    });
    assert.deepEqual(batch, { profile: true, visit: true });
    const mixed = await page.evaluate(async () => {
      const s = await import('./store.js'), sign = await import('./signoff.js'), p = (await s.allProjects())[0];
      const uid = p.units[0].id, x = await sign.exportSignoff(p, uid);
      const blocked = async () => { throw Error('不應讀取見證、會同或已作廢的簽名'); };
      const html = await sign.signoffHTML(p, x, blocked), pngs = await sign.signoffPNGs(p, x, blocked);
      const roster = await sign.signoffRosterHTML(p, [uid], blocked), images = await sign.signoffRosterPNGs(p, [uid], blocked);
      const row = new DOMParser().parseFromString(roster, 'text/html').querySelector('tbody tr');
      return [html.includes('當場表示不簽') && !html.includes('甲技師') && !html.includes('施工代表'),
        pngs.length, images.length, row.querySelectorAll('img').length, row.cells[2].textContent, row.cells[3].textContent];
    });
    assert.deepEqual(mixed, [true, 1, 1, 0, '', '']);
    await clickSurvey(page, '#closeModal');

    // Verify simplified quick sign, unit-isolated preview before signing, and resident reference copy export
    await page.evaluate(async () => {
      const m = await import('./model.js'), s = await import('./store.js');
      const p = (await s.allProjects())[0], u1 = p.units[0], u2 = m.newUnit('B202', '他戶地址');
      p.units.push(u2);
      const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 90;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#2d5a52'; ctx.fillRect(0, 0, 120, 90);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png')), mid = m.id();
      p.media.push({ id: mid, kind: 'image', name: 'room.png', type: 'image/png', size: blob.size, sha256: await m.sha256(blob), importedAt: m.now() });
      const r1 = m.newRecord(u1.id, '1F', '客廳'); r1.visitId = p.visits[0].id; r1.observedOn = p.date; r1.location = '北側牆面'; r1.notes = '本戶客廳牆面現況紀錄';
      r1.photos.push({ mediaId: mid, role: 'overview', caption: '北側牆面全景', marks: [], excluded: false, excludedReason: '' });
      const r2 = m.newRecord(u2.id, '2F', '主臥'); r2.visitId = p.visits[0].id; r2.observedOn = p.date; r2.notes = '他戶機密紀錄不可外洩';
      p.records.push(r1, r2); m.syncRooms(p);
      await s.saveProject(p, p.revision, [{ id: mid, blob }]);
    });
    await page.reload(); await page.locator('#contextStrip').waitFor();
    await clickSurvey(page, '#bottomNav [data-view="work"]');
    await clickSurvey(page, '#unitSignoff');
    await page.locator('#quickPreviewSign').waitFor();
    await clickSurvey(page, '#quickPreviewSign');
    await page.locator('#handoffUnitPreview').waitFor();
    const handoffIsolation = await page.evaluate(() => {
      const el = document.querySelector('#signoffHandoff');
      return {
        previewOpen: document.querySelector('#handoffUnitPreview')?.open === true,
        hasOwnRecord: el.textContent.includes('本戶客廳牆面現況紀錄'),
        noOtherUnitLeak: !el.textContent.includes('他戶機密紀錄不可外洩') && !el.textContent.includes('B202'),
        hasSafeguard: el.textContent.includes('僅確認現場會勘現況紀錄，非最終鑑定結論')
      };
    });
    assert.deepEqual(handoffIsolation, { previewOpen: true, hasOwnRecord: true, noOtherUnitLeak: true, hasSafeguard: true });
    await page.waitForFunction(() => document.querySelector('.handoff-photo-btn img')?.src?.startsWith('blob:'));
    await clickSurvey(page, '.handoff-photo-btn');
    assert.equal(await page.locator('#handoffLightbox').isVisible(), true);
    await clickSurvey(page, '#closeHandoffLightbox');
    assert.equal(await page.locator('#handoffLightbox').isVisible(), false);
    await clickSurvey(page, '#handoffGotoSign');
    await signAndReturn(page);
    await page.locator('#quickResidentSign').waitFor();
    await openAdvancedSignoff(page);
    await page.locator('#signoffForm [name=role]').selectOption('contractor');
    await page.locator('#signoffForm [name=name]').fill('不應沿用的廠商姓名');
    await clickSurvey(page, '#quickResidentSign');
    assert.doesNotMatch(await page.locator('#signoffHandoff').innerText(), /廠商姓名/);
    await signAndReturn(page);
    await page.locator('#exportResidentCopy').waitFor();
    await clickSurvey(page, '#guildUnit');
    await page.waitForFunction(() => document.querySelector('#guildDocx')?.disabled === false);
    const guild = page.frameLocator('#guildPreview');
    assert.equal(await guild.locator('.owner img').count(), 2);
    assert.doesNotMatch(await guild.locator('body').innerText(), /他戶機密紀錄不可外洩|B202|不應沿用的廠商姓名/);
    await clickSurvey(page, '#closeModal');
    await clickSurvey(page, '#unitSignoff');
    await clickSurvey(page, '#exportResidentCopy');
    await page.locator('#residentCopyPreview').waitFor();
    await page.waitForFunction(() => document.querySelector('#residentCopyPreview')?.contentDocument?.querySelector('.sheet'));
    const residentCopyCheck = await page.evaluate(async () => {
      const s = await import('./store.js'), sign = await import('./signoff.js'), p = (await s.allProjects())[0], u1 = p.units[0];
      const html = document.querySelector('#residentCopyPreview').contentDocument.documentElement.outerHTML;
      const x = await sign.exportSignoff(p, u1.id), signPages = await sign.signoffPNGs(p, x, s.getMedia), pngs = await sign.residentCopyPNGs(p, x, s.getMedia);
      return {
        hasBanner: html.includes('住戶會勘留存參考本') && html.includes('僅確認現場會勘現況紀錄，非最終鑑定結論'),
        hasWatermark: html.includes('住戶留存參考・非鑑定結論'),
        hasShortCode: html.includes(x.snapshotHash.slice(0, 8)),
        hasOwnRecord: html.includes('本戶客廳牆面現況紀錄'),
        noOtherUnit: !html.includes('他戶機密紀錄不可外洩') && !html.includes('B202'),
        residentsOnly: html.includes('住戶簽名') && !/監造代表|甲技師|施工代表|當日會同人員|不應沿用/.test(html),
        noInternalArchive: !html.includes('class="archive"'),
        expectedPngPages: signPages.length + 1,
        pngPages: pngs.length,
        pngValid: pngs.every(b => b.type === 'image/png' && b.size > 0)
      };
    });
    assert.equal(residentCopyCheck.pngPages, residentCopyCheck.expectedPngPages);
    await checkDownload(page, '#downloadResidentHtml', 'SIGNOFF-TEST-A101-住戶會勘留存參考.html');
    for (const key of ['hasBanner', 'hasWatermark', 'hasShortCode', 'hasOwnRecord', 'noOtherUnit', 'residentsOnly', 'noInternalArchive', 'pngValid']) {
      assert.equal(residentCopyCheck[key], true, `residentCopyCheck.${key}`);
    }
    await clickSurvey(page, '#closeModal');

    // Verify Annex 3 multi-unit tabular signature roster (auto-pasting resident signature + ROC date into matching unit rows)
    await clickSurvey(page, '#bottomNav [data-view="case"]');
    await clickSurvey(page, '#bulkSignoffs');
    await page.locator('#guildAnnex').waitFor();
    await clickSurvey(page, '#selectSignedOnly');
    assert.equal(await page.locator('#bulkSignoffUnits input:checked').count(), 1);
    await clickSurvey(page, '#selectAllSignoffs');
    await clickSurvey(page, '#makeBulkRoster');
    await page.locator('#signoffPreview').waitFor();
    await page.waitForFunction(() => document.querySelector('#signoffPreview')?.contentDocument?.querySelector('.roster-table'));
    const rosterCheck = await page.evaluate(async () => {
      const s = await import('./store.js'), sign = await import('./signoff.js'), p = (await s.allProjects())[0];
      const html = document.querySelector('#signoffPreview').contentDocument.documentElement.outerHTML;
      const rows = document.querySelector('#signoffPreview').contentDocument.querySelectorAll('tbody tr');
      const pngs = await sign.signoffRosterPNGs(p, p.units.map(u => u.id), s.getMedia);
      return {
        hasColumns: html.includes('鑑定戶編號') && html.includes('鑑定標的物地址') && html.includes('簽名') && html.includes('日期'),
        hasUnit1Sig: rows[0].cells[0].textContent === 'A101' && rows[0].querySelectorAll('.roster-sig').length === 2 && !!rows[0].cells[3].textContent,
        hasUnit2Row: rows[1].cells[0].textContent === 'B202' && !rows[1].querySelector('img') && !rows[1].cells[3].textContent,
        hasRocDate: /\b\d{3}\/\d{1,2}\/\d{1,2}\b/.test(html),
        pngCount: pngs.length,
        pngValid: pngs.every(b => b.type === 'image/png' && b.size > 0)
      };
    });
    assert.deepEqual(rosterCheck, { hasColumns: true, hasUnit1Sig: true, hasUnit2Row: true, hasRocDate: true, pngCount: 1, pngValid: true });
    await checkDownload(page, '#downloadBulkSignoffs', 'SIGNOFF-TEST-附件三-住戶簽名名冊-2戶.html');
    await checkDownload(page, '#downloadBulkPng', 'SIGNOFF-TEST-附件三-住戶簽名名冊-2戶-第1頁.png');
    await clickSurvey(page, '#closeModal');
    await clickSurvey(page, '#bulkSignoffs');
    await clickSurvey(page, '#clearAllSignoffs');
    assert.equal(await page.locator('#bulkSignoffUnits input:checked').count(), 0);
    await clickSurvey(page, '#selectAllSignoffs');
    await clickSurvey(page, '#makeBulkSignoffs');
    await page.waitForFunction(() => document.querySelector('#signoffPreview')?.contentDocument?.querySelectorAll('.sheet').length >= 2);
    const text = await page.frameLocator('#signoffPreview').locator('body').innerText();
    assert.match(text, /A101/);
    assert.match(text, /B202/);
    await checkDownload(page, '#downloadBulkSignoffs', 'SIGNOFF-TEST-所選2戶-會勘紀錄表.html');
    await clickSurvey(page, '#closeModal');

    // Legacy case without p.visits ("尚未指定批次") must auto-initialize first visit and sign cleanly
    await page.evaluate(async () => {
      const m = await import('./model.js'), s = await import('./store.js');
      const legacy = m.newProject('115-222', 'try', '2026-12-15');
      delete legacy.visits;
      const u = m.newUnit('001', '舊案測試地址'); legacy.units.push(u);
      const r = m.newRecord(u.id, '1F', '客廳'); r.visitId = ''; r.observedOn = '2026-12-15'; r.notes = '舊案無批次紀錄';
      legacy.records.push(r); m.syncRooms(legacy);
      await s.saveProject(legacy, 0);
    });
    await page.reload(); await page.locator('#contextStrip').waitFor();
    await clickSurvey(page, '#bottomNav [data-view="case"]');
    await clickSurvey(page, '#caseSignoff');
    await page.locator('#quickResidentSign').waitFor();
    assert.match(await page.locator('#modalBody').textContent(), /1 處紀錄/);
    await clickSurvey(page, '#quickResidentSign');
    await signAndReturn(page);
    await clickSurvey(page, '#closeModal');

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      assert.equal(overflow, false, `no horizontal scroll at ${width}px`);
    }
    if (out) {
      await fs.mkdir(out, { recursive: true });
      await fs.writeFile(path.join(out, 'v0.30-signoff-preview.html'), result.html);
      const preview = await context.newPage(); await preview.setViewportSize({ width: 900, height: 1300 });
      await preview.setContent(result.html); await preview.screenshot({ path: path.join(out, 'v0.30-signoff-preview.png'), fullPage: true }); await preview.close();
    }
    assert.deepEqual(outbound, []); assert.deepEqual(errors, []);
    console.log('PASS V0.30 touch signoff, private standalone output, PNG, standard attachment pages and backup');
  } finally { await context.close(); }
}
