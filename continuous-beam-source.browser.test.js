const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const root = __dirname;
const executables = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);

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
async function run() {
  const assert = require('node:assert/strict');
  const { pathToFileURL } = require('url');
  const out = process.env.CONTINUOUS_BEAM_REPORT_OUT || path.join(root, 'output/playwright/continuous-beam-source');
  const cases = [
    {id:'direct11'}, {id:'direct21', m:[2,1]}, {id:'direct12', m:[1,2]}, {id:'hinge', m:[1]},
    {id:'centroid', g:'rect-c', axis:'形心水平軸', cm4:45000},
    {id:'edge', g:'rect-e', axis:'底邊軸', cm4:180000, unit:'kgf-cm'},
    {id:'rotation', g:'rect-rot', axis:'旋轉矩形形心軸', cm4:38750, unit:'tf-m'},
    {id:'legacy', g:'rect-c', axis:'未記錄', cm4:45000},
    {id:'manual', g:'rect-e', cm4:180000},
  ];
  const srv = await server();
  const fingerprints = new Set();
  let browser;
  try {
    browser = await chromium.launch({executablePath:executables.find(f => fs.existsSync(f)),headless:true});
    const base = 'http://127.0.0.1:' + srv.address().port + '/';
    for (const {id,g,cm4,axis,unit='kN-m',m=[1,1]} of cases) {
      const dir = path.join(out,id);
      fs.mkdirSync(dir,{recursive:true});
      const write = (name,value) => fs.writeFileSync(path.join(dir,name),typeof value === 'string' ? value : JSON.stringify(value,null,2));
      const context = await browser.newContext({viewport:{width:1280,height:940}, acceptDownloads:true});
      context.setDefaultTimeout(10000);
      const page = await context.newPage();
      page.on('pageerror', error => console.error(id,error.message));
      await page.goto(base);
      await page.locator('#globalI').fill('0.0006');
      if (id==='hinge') {
        await page.selectOption('#numSpans','1');
        await page.locator('.support-row select').first().selectOption('fixed');
        await page.locator('.support-row select').last().selectOption('roller');
      }
      await page.check('#showAdvSpanToggle');
      for (const [i,mul] of m.entries()) {
        const inputs = page.locator('.span-row').nth(i).locator('input');
        await inputs.nth(1).fill(String(mul));
        if (id==='hinge') await inputs.nth(2).fill('3');
      }
      if (unit!=='kN-m') await page.selectOption('#unitSystem',unit);
      if (g) {
        await page.selectOption('#iMode','section');
        const [pick] = await Promise.all([page.waitForEvent('popup'),page.getByRole('button',{name:'開啟斷面性質工具'}).click()]);
        await pick.getByText('基本幾何斷面',{exact:true}).first().click();
        await pick.selectOption('#geo-type',g);
        await pick.fill('#g-b','200');
        await pick.fill('#g-h','300');
        if (g==='rect-rot') await pick.fill('#g-theta','30');
        const original = await pick.evaluate(()=>extractIx());
        near(original.value,cm4,'斷面原值');
        await pick.click('#btnPickI');
        await page.waitForFunction(()=>document.getElementById('iMode').value==='direct' && !!currentPickedSection());
        near(Number(await page.inputValue('#globalI')),cm4*(unit==='kgf-cm'?1:1e-8),'換算值');
        await page.evaluate(legacy=>{
          window._localSaveDraft();
          if (legacy) {
            const d = JSON.parse(localStorage.getItem('continuousBeam.localDraft.v1'));
            delete d.data.pickedSection.provenance;
            d.data.pickedSection.title='舊案矩形';
            localStorage.setItem('continuousBeam.localDraft.v1',JSON.stringify(d));
          }
          window._localLoadDraft();
        },id==='legacy');
        if (id==='manual') {
          await page.fill('#globalI','0.0007');
          assert.equal(await page.isVisible('#pickedSectionPanel'),false);
        } else {
          const text = await page.innerText('#pickedSectionText');
          assert.ok(text.includes(axis) && text.includes('複核'),text);
          if (g==='rect-rot') assert.ok(text.includes('30°'));
        }
      }
      await page.click('.btn-calc');
      const state = await page.evaluate(()=>{
        if (!solution || !diagrams) throw new Error('解不存在');
        return {
          model,source:stationAnalysisSource(),picked:currentPickedSection(),u:getUnit(),ready:continuousBeamReportReadinessModel(),
          elements:solution.topo.elems.map(({spanIdx,EI,x1,x2})=>({spanIdx,EI,x1,x2})),
          reactions:solution.reactions.map(r=>({Ry:r.Ry,formatted:fmtVal(r.Ry)})),
          peaks:diagrams.spans.map(s=>({v:[fmtVal(Math.min(...s.vs)),fmtVal(Math.max(...s.vs))],m:[fmtVal(Math.min(...s.ms)),fmtVal(Math.max(...s.ms))],deflection:formatSpanDeflection(s)}))
        };
      });
      write('solution.json',state);
      const {source,picked,u,ready,elements,reactions,peaks}=state;
      assert.equal(ready.tone,'review');
      assert.ok(ready.reviewItems.some(t=>t.includes(axis ? (id==='legacy'?'軸別未記錄':axis) : '直接輸入')));
      assert.equal(!!picked,!!axis);
      assert.equal(state.model.numSpans,m.length);
      const length=unit==='kgf-cm'?600:6, inertia=axis?cm4*(unit==='kgf-cm'?1:1e-8):id==='manual'?0.0007:0.0006;
      near(source.inertia,inertia,'採用 I');
      if (id==='hinge') {
        assert.deepEqual(state.model.spans[0].hinges,[3]);
        assert.equal(elements.length,2);
        near(elements[0].x2,3,'內鉸位置');
        [45,15].forEach((x,i)=>near(reactions[i].Ry,x,'內鉸支承'));
      } else {
        const w=state.model.loads[0][0].w;
        [3/8,5/4,3/8].forEach((k,i)=>near(reactions[i].Ry,k*length*w,'支承反力'));
      }
      const labels = [
        ['單位系統',unit],['彈性模數 E',source.elasticModulus,u.E],
        ['全梁基準慣性矩 I',axis?Number(inertia.toPrecision(15)):inertia,u.I],['I 值來源',axis?(id==='legacy'?'斷面性質工具':'斷面性質計算工具'):'直接輸入']
      ];
      if (axis) {
        labels.push(['計算軸別',axis],['原始導入值',cm4,'cm⁴']);
        if (id==='legacy') labels.push(['斷面輸入','矩形 (cm) b=20, h=30']);
        else {
          labels.push(['斷面輸入','b - 寬度 (mm) = 200'],['斷面輸入','h - 高度 (mm) = 300']);
          if (g==='rect-rot') labels.push(['旋轉角度','θ = 30°']);
        }
      }
      for (const [i,mul] of m.entries()) {
        const ei=source.elasticModulus*inertia*mul;
        const els=elements.filter(el=>el.spanIdx===i);
        assert.ok(els.length);
        els.forEach(el=>near(el.EI,ei,'逐跨有效 EI'));
        labels.push([`跨 ${i+1} 長度 L`,length,u.length],[`跨 ${i+1} EI 倍率`,mul,'無因次'],
          [`跨 ${i+1} 有效 EI`,Number(ei.toPrecision(12)),`${u.force}·${u.length}²`]);
      }
      if (id==='hinge') labels.push(['跨 1 內鉸位置','距跨左端 3','m']);
      const [rp] = await Promise.all([page.waitForEvent('popup'),page.locator('button[onclick="exportPDF()"]').click()]);
      await rp.locator('#repDownloadCurrentHtml').waitFor();
      const inspect = async p=>{
        await p.waitForFunction(()=>[...document.querySelectorAll('.rep-paper img')].filter(i=>i.complete && i.naturalWidth>0 && i.src.startsWith('data:image/')).length>=4);
        return p.evaluate(()=>({
          fingerprint:document.querySelector('[data-calculation-fingerprint]').dataset.calculationFingerprint,
          rows:[...document.querySelectorAll('table.rep-input tbody tr')].map(r=>[r.querySelector('th').innerText,r.querySelector('.val').innerText,r.querySelector('.unit').innerText]),
          text:document.querySelector('.rep-paper').innerText,
          images:document.querySelectorAll('.rep-paper img').length, integrity:{...document.body.dataset}
        }));
      };
      const preview = await inspect(rp);
      write('preview.json',preview);
      write('preview.html',await rp.content());
      const fingerprint = preview.fingerprint;
      assert.match(fingerprint,/^CF-/);
      assert.ok(!fingerprints.has(fingerprint));
      fingerprints.add(fingerprint);
      for (const [k,v,unit] of labels) assert.ok(preview.rows.some(([a,b,c])=>a===k && (k==='I 值來源'?b.startsWith(String(v)):b===String(v)) && c===(unit||'')),`${k} ${v} ${unit||''}`);
      const tokens = ['材料','E 值來源','支承反力','梁示意圖',`剪力圖 (${u.force})`,`彎矩圖 (${u.moment})`,'撓度曲線',...reactions.map(r=>`Ry = ${r.formatted} ${u.force}`),
        ...peaks.flatMap(p=>[`V = [${p.v.join(', ')}] ${u.force}`,`M = [${p.m.join(', ')}] ${u.moment}`,`|δ|max = ${p.deflection.magnitude} ${u.length}`,`距跨左端 x = ${p.deflection.station} ${u.length}`])];
      const forbidden=['逐跨指定','產報前檢查','報表預覽',...(!axis?['原始導入值','計算軸別','斷面性質計算工具']:[]),...(id==='legacy'?['形心水平軸']:[])];
      const regular = tokens.concat(labels.map(row=>row.join(' ')));
      const txt = tokens.concat(labels.map(([k,...rest])=>k+'：'+rest.join(' ')));
      write('expected.json',{tokens:{html:regular,txt,docx:regular,pdf:regular},fingerprint,minImages:4,forbidden});
      for (const [btn,ext] of [['Html','html'],['Text','txt'],['Word','docx']]) {
        const [download] = await Promise.all([rp.waitForEvent('download'),rp.click('#repDownloadCurrent'+btn)]);
        await download.saveAs(path.join(dir,'report.'+ext));
      }
      await rp.pdf({path:path.join(dir,'report.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true});
      const reopened=await context.newPage();
      await reopened.goto(pathToFileURL(path.join(dir,'report.html')).href);
      await reopened.waitForFunction(()=>document.body.dataset.contentIntegrity==='verified' && document.body.dataset.approvalIntegrity==='verified');
      const saved=await inspect(reopened);
      write('reopened.json',saved);
      assert.deepEqual(saved.rows,preview.rows);
      assert.equal(saved.fingerprint,fingerprint);
      await context.close();
      console.log(id,fingerprint,preview.rows.length,'rows',saved.images,'images');
    }
  } finally {
    if (browser) await browser.close();
    srv.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
