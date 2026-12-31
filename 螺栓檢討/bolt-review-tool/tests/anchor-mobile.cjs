// 從 repo 根目錄執行。使用 RC 既有的 Playwright 與同步後的 anchor/。
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { once } = require('node:events');
const root = path.resolve(__dirname, '../../..');
const { chromium } = require(require.resolve('playwright', {
  paths: [path.join(root, '鋼筋混凝土/tools/.rc-index-testdeps'), __dirname],
}));

async function main() {
  const server = spawn(process.execPath, ['serve-local.js', '0', '--no-open'], {
    cwd: root, windowsHide: true, env: { ...process.env, PORT: '0' },
  });
  let browser;
  try {
    const base = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.once('exit', code => reject(new Error('serve-local exit ' + code)));
      server.stdout.on('data', data => {
        const match = /listening on (http:\/\/127\.0\.0\.1:\d+\/)/.exec(data);
        if (match) resolve(match[1]);
      });
    });
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 320, height: 812 }, serviceWorkers: 'block' });
    await page.goto(base + 'anchor/');
    const cards = page.locator('article.template-card');
    const field = page.getByLabel('案例名稱', { exact: true });
    const check = async label => {
      await cards.first().waitFor();
      for (const width of [320, 360, 375, 382, 383, 384, 390, 412, 768, 1280]) {
        await page.setViewportSize({ width, height: 812 });
        const diff = await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - innerWidth;
        });
        const clipped = await cards.locator('button').evaluateAll(buttons => buttons.filter(button => {
          const box = button.getBoundingClientRect();
          return !box.width || box.left < 0 || box.right > innerWidth || button.scrollWidth > button.clientWidth;
        }).map(button => button.textContent));
        console.log(label, width, diff, clipped.length);
        assert.equal(diff, 0, label + ' ' + width);
        assert.deepEqual(clipped, []);
      }
      await page.setViewportSize({ width: 320, height: 812 });
    };
    await check('案件');
    const button = cards.first().getByRole('button', { name: '套用為目前案例' });
    const title = await cards.first().locator('h4').innerText();
    await button.focus();
    await page.keyboard.press('Tab');
    assert.ok(await cards.nth(1).locator('button').evaluate(b => b === document.activeElement));
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await page.waitForFunction(name => document.querySelector('.toolbar input').value === name, title);
    const longName = '錨栓案例-' + 'A123456789'.repeat(4);
    await field.fill(longName);
    await field.press('Tab');
    await page.locator('.landing-card-cases').getByText(longName, { exact: false }).first().waitFor();
    await check('長案名');
    await page.getByRole('tab', { name: /產品模板/ }).click();
    const panel = page.locator('details.template-panel');
    if (!await panel.evaluate(el => el.open)) await panel.locator('summary').click();
    await check('產品');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode == null) {
      const done = once(server, 'exit');
      server.kill();
      await done;
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
