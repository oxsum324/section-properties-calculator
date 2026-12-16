import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { clickSurvey } from './ui-click.js';

export async function verifyGuild(browser, base, out, { offline = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  const click = selector => clickSurvey(page, selector);
  const frame = page.frameLocator('#guildPreview');
  const ready = async () => page.waitForFunction(() => document.querySelector('#guildDocx')?.disabled === false);
  async function save(prefix) {
    for (const [selector, ext] of [['#guildDocx', 'docx'], ['#guildSave', 'html']]) {
      const event = page.waitForEvent('download');
      await click(selector);
      const download = await event, file = path.join(out, prefix + '.' + ext);
      await download.saveAs(file);
      if (ext === 'docx') assert.equal((await fs.readFile(file)).subarray(0, 2).toString(), 'PK');
      else if (browser.browserType().name() === 'chromium') {
        const view = await context.newPage();
        await view.setContent(await fs.readFile(file, 'utf8'));
        await view.pdf({ path: path.join(out, prefix + '.pdf'), printBackground: true, preferCSSPageSize: true });
        await view.close();
      }
    }
  }
  try {
    await page.goto(base); await page.locator('#contextStrip').waitFor();
    await page.evaluate(async () => {
      const m = await import('./model.js'), s = await import('./store.js'), sig = await import('./signoff.js');
      const p = m.newProject('DEMO-013', '示範路住宅新建工程鄰房現況鑑定案（測試）', '2026-12-16'), files = [];
      async function addSignature(x, i, role) {
        const canvas = document.createElement('canvas'); canvas.width = 360; canvas.height = 125;
        const ctx = canvas.getContext('2d'); ctx.lineWidth = 5; ctx.strokeStyle = role === 'surveyor' ? 'red' : '#163697';
        ctx.beginPath();
        const points = Array.from({ length: 101 }, (_, k) => ({ x: (k + 5) / 110, y: .48 + Math.sin(k * (i % 4 + 1) * .045) * .34, t: k, p: .5 }));
        for (const q of points) ctx.lineTo(q.x * 360, q.y * 125);
        ctx.stroke();
        const blob = await new Promise(resolve => canvas.toBlob(resolve)), mid = m.id();
        p.media.push({ id: mid, kind: 'signature', name: '測試筆跡.png', type: blob.type, size: blob.size, sha256: await m.sha256(blob), importedAt: m.now() });
        files.push({ id: mid, blob });
        x.signers.push({ id: m.id(), role, group: role, name: role === 'surveyor' ? '測試見證人' : '', org: '', title: '', relation: '', status: 'signed', reason: '', signedAt: m.now(), timeZone: 'Asia/Taipei', mediaId: mid, strokes: { aspect: 2.88, strokes: [points] }, source: 'live' });
      }
      for (let i = 1; i <= 26; i++) {
        const u = m.newUnit('1-' + String(i).padStart(3, '0'), `高雄市示範區示範路${100 + i}號${i}樓`);
        p.units.push(u);
        if (![1, 2, 3, 4, 5, 25, 26].includes(i)) continue;
        const x = sig.proposedSignoff(p, u.id, p.visits[0].id);
        x.date = i === 26 ? '2026-12-17' : '2026-12-16';
        x.scope = '本戶客廳及臥室現況紀錄與拍照（測試資料）。';
        await addSignature(x, i, i === 2 ? 'surveyor' : 'resident');
        if (i === 1) await addSignature(x, i, 'surveyor');
        if (i === 3) await addSignature(x, i + 1, 'resident');
        if (i === 5) x.signers[0].voided = { at: m.now(), reason: '測試作廢' };
        await sig.sealSignoff(p, x); p.signoffs.push(x);
      }
      const saved = await s.saveProject(p, 0, files);
      saved.units[3].address += '之1';
      await s.saveProject(saved, saved.revision);
    });
    await page.reload(); await page.locator('#unitSignoff').waitFor();
    if (offline) {
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await context.setOffline(true); await page.reload();
    }
    await click('#unitSignoff'); await click('#guildUnit'); await ready();
    assert.equal(await frame.locator('.owner img').count(), 1);
    assert.match(await frame.locator('.owner').innerText(), /1-001/);
    assert.doesNotMatch(await frame.locator('body').innerText(), /測試見證人|1-002/);
    await click('#guildOptions summary');
    for (const [name, value] of Object.entries({ applicant: '示範營造有限公司（測試）', applied: '2026-12-10', site: '高雄市示範區示範路101至126號', note: '本表僅供版面測試，所有筆跡皆為合成。' })) await page.locator(`#guildForm [name=${name}]`).fill(value);
    assert(await page.locator('#guildDocx').isDisabled());
    await click('#guildForm button'); await ready();
    assert.match(await frame.locator('body').innerText(), /示範營造/);
    await save('guild-unit');
    await page.screenshot({path: path.join(out, 'guild-mobile.png')});
    await click('#closeModal');
    await page.reload(); await page.locator('#unitSignoff').waitFor();
    await click('#bottomNav [data-view="case"]');
    await page.locator('#bulkSignoffs').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await click('#bulkSignoffs');
    await click('#guildAnnex'); await ready();
    assert.equal(await frame.locator('article').count(), 3);
    assert.equal(await frame.locator('.owner img').count(), 0);
    assert.match(await frame.locator('.front').innerText(), /示範營造/);
    const rows = await frame.locator('.roster tr').evaluateAll(nodes => nodes.map(r => [r.cells[0].innerText, r.cells[2].querySelectorAll('img').length, r.cells[3].innerText]));
    assert.equal(rows.length, 52);
    for (let i = 1; i <= 26; i++) {
      const count = ({ 1: 1, 3: 2, 25: 1, 26: 1 })[i] || 0;
      assert.deepEqual(rows[i > 25 ? i + 1 : i], ['1-' + String(i).padStart(3, '0'), count, count ? (i === 26 ? '115年12月17日' : '115年12月16日') : '']);
    }
    assert.equal(rows[51][1], 0);
    await save('guild-annex');
    await click('#closeModal');
    await page.locator('#bulkSignoffs').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await click('#bulkSignoffs'); await click('#selectSignedOnly'); await click('#guildUnits'); await ready();
    assert.equal(await frame.locator('.front').count(), 4);
    assert.equal(await frame.locator('.owner img').count(), 5);
    await save('guild-selected');
    const restored = await page.evaluate(async () => {
      const m = await import('./model.js'), s = await import('./store.js'), g = await import('./guild-form.js');
      const p = (await s.allProjects())[0], { project, remap } = m.restoredCopy(p);
      const media = new Map([...remap].map(([old, copy]) => [copy, old]));
      const unit = project.units[0], load = () => g.guildData(project, [unit.id], id => s.getMedia(media.get(id)));
      await m.rebaseSignoffs(project, p);
      const same = await load();
      unit.address = '另一戶的門牌';
      await m.rebaseSignoffs(project, p);
      const moved = await load();
      return [same.name === p.name, same.units[0].inks.length, moved.units[0].inks.length];
    });
    assert.deepEqual(restored, [true, 1, 0]);
    const extra = await page.evaluate(async () => {
      const s = await import('./store.js'), g = await import('./guild-form.js'), w = await import('./guild-word.js');
      const p = (await s.allProjects())[0], u = p.units[0], data = await g.guildData(p, [u.id], s.getMedia);
      data.units[0].inks = Array(5).fill(data.units[0].inks[0]);
      const pages = g.guildSheets(data, p.signingSettings.guild, 'unit');
      const doc = new DOMParser().parseFromString(g.guildHTML(pages), 'text/html');
      const word = w.guildWord(pages);
      return [doc.querySelectorAll('.owner img').length, doc.querySelectorAll('.supplement .ink img').length, Array.from(new Uint8Array(await word.arrayBuffer()))];
    });
    assert.deepEqual(extra.slice(0, 2), [3, 2]);
    await fs.writeFile(path.join(out, 'guild-extra.docx'), Buffer.from(extra[2]));
    assert.deepEqual(errors, []);
    console.log('PASS guild native Word and print preview, ' + (offline ? 'offline' : 'online') + ', applicant settings, 25+1 roster, staff-only, changed and void rows, multi-signer, selected units');
  } catch (error) {
    console.error(errors, await page.locator('#modalError').textContent(), await page.locator('#errorText').textContent());
    await page.screenshot({ path: path.join(out, 'guild-error.png') });
    throw error;
  } finally { await context.close(); }
}
