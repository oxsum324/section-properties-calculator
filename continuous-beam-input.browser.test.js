const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const root = __dirname;
const executables = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
const results = [];
const mime = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png' };
function server() {
  const s = http.createServer((req, res) => {
    let name;
    try { name = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
    catch { res.writeHead(400).end(); return; }
    const file = path.resolve(root, '.' + (name === '/' ? '/連續梁分析.html' : name));
    const rel = path.relative(root, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data);
    });
  });
  return new Promise((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', () => resolve(s)); });
}
function check(condition, detail) { if (!condition) throw new Error(detail); }
function near(actual, expected, detail) {
  check(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-6 * Math.max(1, Math.abs(expected)),
    detail + ': ' + actual + ' vs ' + expected);
}
// Two equal-EI spans, simple end supports and full-span uniform loads.
// Three-moment equation gives the internal support moment independently of the page solver.
function reactions(l1, l2, w1, w2) {
  const mb = -(w1*l1**3 + w2*l2**3)/(8*(l1+l2));
  const left = w1*l1/2 + mb/l1, right = w2*l2/2 + mb/l2;
  return [left, w1*l1 + w2*l2 - left - right, right];
}
const spanField = (p, col) => p.locator('.span-row[data-span-index="0"] input').nth(col);
const loadField = p => p.locator('#loadInputs .load-item input').first();
async function snapshot(p) {
  return p.evaluate(() => ({
    model: JSON.parse(JSON.stringify(window.model)),
    reactions: window.solution?.reactions?.map(r => r.Ry) || null,
    calls: window.__beamTest.calls,
    results: !!document.querySelector('#resultsCard')?.getClientRects().length,
    station: !document.querySelector('#stationInspectorBar').hidden,
    error: document.querySelector('#errorMsg')?.textContent || '',
    outputs: window.__beamTest.outputs.slice(),
    readiness: document.querySelector('#reportReadiness')?.innerText || ''
  }));
}
async function trigger(p, mode, field) {
  if (mode === 'focused') await field.press('Control+Enter');
  else if (mode === 'tab') { await field.press('Tab'); await p.keyboard.press('Control+Enter'); }
  else if (mode === 'meta') await field.press('Meta+Enter');
  else if (mode === 'quick') await p.getByRole('button', { name: /立即計算/ }).click();
  else await p.locator('.btn-calc').click();
}
async function verifyBlocked(p) {
  const before = await snapshot(p);
  await p.evaluate(() => { window.exportPDF(); window.dispatchDesign('steel-beam'); });
  const after = await snapshot(p);
  check(!after.reactions && !after.results && !after.station, '舊結果或站位仍可用 ' + JSON.stringify(after));
  check(after.outputs.length === before.outputs.length, '舊結果流出至報表或設計 ' + JSON.stringify(after.outputs));
}
async function testMoving(p,field) {
    await p.check('#ilEnabled');
    await p.selectOption('#ilType','moment');
    await p.fill('#ilParam','3');
    await p.check('#movingLoadEnabled');
    await p.selectOption('#vehiclePreset','truck2');
    await p.click('.btn-calc');
    await p.click('#viewModeAllBtn');
    const old=await snapshot(p);
    check(old.results && await p.isVisible('#movingLoadResultPanel'),'移動載重尚未算出');
    if (field==='軸列') await p.fill('#vehicleAxlesInput','');
    if (field==='位置') await p.fill('#ilParam','');
    if (field==='雙向') await p.uncheck('#vehicleBidirectional');
    if (field==='切換') await p.uncheck('#ilEnabled');
    if (field==='切換車型') await p.selectOption('#vehiclePreset','truck3');
    if (field==='關閉車列') await p.uncheck('#movingLoadEnabled');
    if (field==='切換效應') await p.selectOption('#ilType','shear');
    const cleared=await snapshot(p);
    check(!cleared.reactions && !cleared.results && !cleared.station && !cleared.readiness.includes('可作附件'),'變更後仍有舊解');
    check(!await p.isVisible('#movingLoadResultPanel') && !await p.isVisible('#ilCard'),'舊車位或影響線仍可見');
    await p.evaluate(()=>window.applyMovingLoadToSpans('pos'));
    check(!await p.isVisible('#copySpanLoadsDialog') && JSON.stringify(old.model.loads)===JSON.stringify((await snapshot(p)).model.loads),'仍能帶入舊車位');
    await verifyBlocked(p);
    if (field==='位置'||field==='軸列') {
      const target=p.locator(field==='位置'?'#ilParam':'#vehicleAxlesInput');
      await target.press('Control+Enter');
      const blocked=await snapshot(p);
      check(!blocked.results && blocked.calls===old.calls && !!blocked.error,'空欄未阻擋');
      await target.fill(field==='位置'?'4':'50@0, 60@4');
      await target.press('Control+Enter');
      await target.press('Tab');
      check(await p.isVisible('#movingLoadResultPanel'),'快捷鍵完成後失焦清除有效結果');
    } else await p.click('.btn-calc');
    const current=await snapshot(p);
    check(current.results && !!current.reactions,'更新後無法求解');
    return {staleOutputs:cleared.outputs,oldCalls:old.calls,finalCalls:current.calls};
}
async function run() {
  let srv, browser;
  try {
    srv = await server();
    const executablePath = executables.find(f => fs.existsSync(f));
    check(!!executablePath, '找不到 Chrome 或 Edge，請設定 CHROME_PATH');
    browser = await chromium.launch({ headless: true, executablePath });
    const base = 'http://127.0.0.1:' + srv.address().port + '/';
    async function test(name, width, action) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
      const p = await context.newPage(); p.setDefaultTimeout(4500);
      try {
        await p.goto(base, { waitUntil: 'load' });
        await p.waitForFunction(() => typeof window.runAnalysis === 'function' && window.model?.spans?.length === 2);
        await p.evaluate(() => {
          window.__beamTest = { calls: 0, outputs: [] };
          const original = window.solve;
          if (typeof original !== 'function') throw new Error('找不到求解入口');
          window.solve = function (...args) { window.__beamTest.calls++; return original.apply(this, args); };
          window.openReport = () => window.__beamTest.outputs.push('report');
          window.ForcePicker = { sendTo: () => window.__beamTest.outputs.push('design') };
        });
        const evidence = await action(p);
        results.push({ name, width, pass: true, evidence });
        console.log('PASS | ' + name + ' | ' + JSON.stringify(evidence));
      } catch (e) {
        let evidence;
        try { evidence = await snapshot(p); } catch { evidence = null; }
        results.push({ name, width, pass: false, error: String(e.message || e), evidence });
        console.log('FAIL | ' + name + ' | ' + String(e.message || e));
      } finally { await context.close(); }
    }
    for (const sample of [
      { name:'預設', l:6, w:10 }, { name:'第一跨 8 m', l:8, w:10 }, { name:'第一跨 20 kN/m', l:6, w:20 }
    ]) {
      for (const width of [375, 390, 1280]) {
        for (const mode of ['focused', 'tab', 'main', 'quick', 'meta']) {
          await test(sample.name + ' / ' + mode, width, async p => {
            await p.locator('#showAdvSpanToggle').check();
            const field = sample.w !== 10 ? loadField(p) : spanField(p, 0);
            await field.fill(String(sample.w !== 10 ? sample.w : sample.l));
            await trigger(p, mode, field);
            const s = await snapshot(p), expected = reactions(sample.l, 6, sample.w, 10);
            check(s.calls === 1, '求解次數 ' + s.calls);
            check(s.model.spans[0].L === sample.l && s.model.loads[0][0].w === sample.w, '模型未採用輸入 ' + JSON.stringify(s.model));
            check(!!s.reactions && s.results, '未完成計算 ' + s.error);
            s.reactions.forEach((r,i) => near(r, expected[i], '支承 ' + i));
            near(s.reactions.reduce((a,b) => a+b,0), sample.l*sample.w+60, '反力總和');
            return { reactions:s.reactions, expected, calls:s.calls };
          });
        }
      }
    }
    for (const kind of ['L','EI']) for (const value of ['', '0', '-2']) {
      await test(kind + ' 無效 ' + JSON.stringify(value) + ' 與修正', 390, async p => {
        await p.locator('.btn-calc').click();
        await p.locator('#showAdvSpanToggle').check();
        const field = spanField(p, kind === 'L' ? 0 : 1);
        await field.fill(value);
        check(!(await snapshot(p)).reactions, '編輯後未清除舊解');
        await field.press('Control+Enter');
        const s = await snapshot(p);
        check(await field.inputValue() === value, '原始輸入未保留');
        check(s.calls === 1 && !s.reactions && !s.results && !s.station, '無效值仍求解 ' + JSON.stringify(s));
        check(/跨\s*1/.test(s.error) && (kind === 'L' ? /長度|L/.test(s.error) : /EI/.test(s.error)), '提示未指出跨別與欄名 ' + s.error);
        await verifyBlocked(p);
        await p.getByRole('button', {name:/立即計算/}).click();
        check((await snapshot(p)).calls === 1 && await field.inputValue() === value, '按鈕誤採無效值');
        const draft = await p.evaluate(() => { window._localSaveDraft(); return JSON.parse(localStorage.getItem('continuousBeam.localDraft.v1')); });
        check(Number(kind === 'L' ? draft.data.model.spans[0].L : draft.data.model.spans[0].eiMul) !== 1,
          '無效草稿被代為 1');
        await p.evaluate(() => window._localLoadDraft());
        check(await field.inputValue() === value && !(await snapshot(p)).reactions, '未完成草稿回載不符');
        await p.locator('.btn-calc').click();
        const retried = await snapshot(p);
        check(!retried.reactions && retried.calls === 1 && retried.error, '無效草稿回載後仍可求解');
        await field.fill(kind === 'L' ? '8' : '2');
        await field.press('Control+Enter');
        const fixed = await snapshot(p);
        check(fixed.calls === 2 && fixed.results && !!fixed.reactions, '修正後無法重算 ' + JSON.stringify(fixed));
        return { invalid:s, correctedCalls:fixed.calls, correctedReactions:fixed.reactions };
      });
    }
    for (const value of ['0','-5','12']) {
      await test('均佈載重 ' + value, 375, async p => {
        await loadField(p).fill(value); await loadField(p).press('Control+Enter');
        const s = await snapshot(p), expected = reactions(6,6,Number(value),10);
        check(s.calls === 1 && !!s.reactions, '合法載重未求解 ' + s.error);
        s.reactions.forEach((r,i) => near(r,expected[i], '支承 ' + i));
        return { reactions:s.reactions, expected };
      });
    }
    for (const spring of ['vspring','rspring']) {
      await test('彈簧聚焦編輯 / ' + spring, 390, async p => {
        await p.locator('.support-row select').nth(1).selectOption(spring);
        const field = p.locator('.support-row .support-spring-field input').first();
        await field.fill(spring === 'vspring' ? '15000' : '30000');
        await field.press('Control+Enter');
        const s = await snapshot(p);
        const key = spring === 'vspring' ? 'kv' : 'kr';
        check(s.calls === 1 && !!s.reactions && s.model.supports[1][key] === Number(await field.inputValue()),
          '彈簧未採用焦點值 ' + JSON.stringify(s));
        near(s.reactions.reduce((a,b) => a+b,0),120,'彈簧反力總和');
        return { support:s.model.supports[1], reactions:s.reactions, calls:s.calls };
      });
    }
    await test('集中力位置聚焦編輯', 375, async p => {
      await p.locator('#loadInputs .load-item select').first().selectOption('point');
      const fields = p.locator('#loadInputs .load-item input');
      await fields.nth(0).fill('24'); await fields.nth(1).fill('2');
      await fields.nth(1).press('Control+Enter');
      const s = await snapshot(p);
      check(s.calls === 1 && !!s.reactions && s.model.loads[0][0].P === 24 && s.model.loads[0][0].a === 2,
        '集中力位置未採用 ' + JSON.stringify(s));
      near(s.reactions.reduce((a,b) => a+b,0),84,'集中力與第二跨均佈載重總和');
      return { load:s.model.loads[0][0], reactions:s.reactions };
    });
    await test('集中力位置越界與跨長縮短', 375, async p => {
      await p.locator('#loadInputs .load-item select').first().selectOption('point');
      const position = p.locator('#loadInputs .load-item input').nth(1);
      await position.fill('7'); await position.press('Control+Enter');
      const invalid = await snapshot(p);
      check(!invalid.calls && !invalid.results && invalid.error.includes('位置'), '越界位置被改算');
      await position.fill('5'); await position.press('Control+Enter');
      const valid = await snapshot(p);
      check(valid.calls === 1 && valid.results, '合法位置未求解');
      await spanField(p,0).fill('4'); await spanField(p,0).press('Control+Enter');
      const shortened = await snapshot(p);
      check(shortened.calls === 1 && !shortened.reactions && shortened.error.includes('位置'), '縮跨後未阻擋');
      return {invalid:invalid.error,shortened:shortened.error};
    });
    await test('快捷鍵組字、連按及彈窗保護', 1280, async p => {
      await p.evaluate(() => {
        for (const opts of [{isComposing:true}, {repeat:true}]) document.dispatchEvent(new KeyboardEvent('keydown',
          {key:'Enter',ctrlKey:true,bubbles:true,cancelable:true,...opts}));
        const dialog = document.querySelector('#saveModal'); dialog.classList.add('active');
        dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));
        dialog.classList.remove('active');
      });
      const s = await snapshot(p); check(s.calls === 0, '組字、連按或彈窗造成求解 ' + s.calls);
      return { calls:s.calls };
    });
    for (const mode of ['未開工具','關閉未選','成功導入','手改 I']) {
      await test('斷面來源 / ' + mode, 375, async p => {
        await p.locator('#globalI').fill('0.0006');
        await p.locator('#iMode').selectOption('section');
        if (mode === '關閉未選') {
          const popupPromise = p.waitForEvent('popup');
          await p.getByRole('button',{name:'開啟斷面性質工具'}).click();
          const popup = await popupPromise; await popup.close();
          await p.waitForTimeout(1100);
        }
        if (mode === '成功導入' || mode === '手改 I') {
          await p.evaluate(() => window.dispatchEvent(new MessageEvent('message', {data: {
            source:'sectionTool', Ix_cm4:45000, section:{shape:'rect',b:20,h:30}, title:'測試矩形'
          }})));
          if (mode === '手改 I') await p.locator('#globalI').fill('0.0006');
          await p.locator('.btn-calc').click();
          const s = await snapshot(p);
          check(!!s.reactions && s.results, '有效來源未求解 ' + s.error);
          const imported = await p.locator('#pickedSectionPanel').isVisible();
          check(imported === (mode === '成功導入'), '導入或改寫斷面後的來源不符');
          return { reactions:s.reactions, readiness:s.readiness, imported };
        }
        await p.locator('.btn-calc').click();
        const s = await snapshot(p);
        check(!s.reactions && !s.results && !s.station && s.calls === 0, '未選斷面仍求解 ' + JSON.stringify(s));
        check(!s.readiness.includes('可作附件'), '未選斷面仍可作附件');
        await verifyBlocked(p);
        await p.locator('#iMode').selectOption('direct');
        await p.locator('#globalI').fill('0.0006');
        await p.locator('.btn-calc').click();
        const fixed = await snapshot(p);
        check(!!fixed.reactions, '切回直接輸入後無法計算 ' + fixed.error);
        return { blocked:s.error, correctedCalls:fixed.calls };
      });
    }
    for (const field of ['軸列','位置','雙向','切換','切換車型','關閉車列','切換效應']) {
      await test('移動載重與影響線 / '+field,390,p=>testMoving(p,field));
    }
    await test('舊 JSON、改值、存檔再開與單位往返', 390, async p => {
      const saved = await p.evaluate(() => { window._localSaveDraft(); return JSON.parse(localStorage.getItem('continuousBeam.localDraft.v1')); });
      const legacy = JSON.parse(JSON.stringify(saved));
      legacy.tool.pageVersion = 'V1.4'; legacy.tool.calculationEngine = 'continuous-beam.inline.v1.4.0';
      delete legacy.data.analysisVersion; delete legacy.data.model.spans[0].eiMul;
      const load = async obj => { await p.evaluate(() => {document.querySelector('#saveStatus').textContent='';});
        await p.locator('#localJsonFile').setInputFiles({name:'synthetic-beam.json', mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))});
        await p.waitForFunction(() => document.querySelector('#saveStatus')?.textContent.includes('synthetic-beam.json'));
      };
      await load(legacy);
      await spanField(p,0).fill('8'); await spanField(p,0).press('Control+Enter');
      const initial = await snapshot(p);
      check(!!initial.reactions, '舊案改值未求解 ' + initial.error);
      reactions(8,6,10,10).forEach((r,i) => near(initial.reactions[i],r,'舊案支承 ' + i));
      const resaved = await p.evaluate(() => { window._localSaveDraft(); return JSON.parse(localStorage.getItem('continuousBeam.localDraft.v1')); });
      await load(resaved); await p.locator('.btn-calc').click();
      const reopened = await snapshot(p);
      reopened.reactions.forEach((r,i) => near(r,initial.reactions[i],'再開支承 ' + i));
      for (const [unit, factor] of [['tf-m',9.80665], ['kgf-cm',0.00980665], ['kN-m',1]]) {
        await p.locator('#unitSystem').selectOption(unit);
        check(!(await snapshot(p)).reactions, '單位切換未失效');
        await p.locator('.btn-calc').click();
        const s = await snapshot(p);
        check(!!s.reactions, '單位切換後無解 ' + s.error);
        s.reactions.forEach((r,i) => near(r*factor,initial.reactions[i],unit+' 支承 '+i));
      }
      return { initial:initial.reactions, reopened:reopened.reactions };
    });
  } catch (e) {
    results.push({ name:'初始化', pass:false, error:String(e.message || e) });
  } finally {
    if (browser) await browser.close();
    if (srv) await new Promise(resolve => srv.close(resolve));
    const receipt = { suite:'continuous-beam-input', results, passed:results.filter(r => r.pass).length,
      failed:results.filter(r => !r.pass).length, keyboard:'Windows Chromium；Meta 為模擬，未測實體 Mac' };
    const json = JSON.stringify(receipt, null, 2);
    if (process.env.CONTINUOUS_BEAM_INPUT_JSON) fs.writeFileSync(process.env.CONTINUOUS_BEAM_INPUT_JSON, json + '\n');
    console.log('R18_INPUT_JSON ' + JSON.stringify(receipt));
    if (receipt.failed) process.exitCode = 1;
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
