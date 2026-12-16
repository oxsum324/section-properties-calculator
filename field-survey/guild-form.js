import { assert, latestUnitSignoff, sha256 } from './model.js';
import { signoffChanged, residentSigners } from './signoff.js';

// Dimensions in points, measured from the supplied A4 Word form and Annex 3.
const title = '高雄市土木技師公會\n鑑定(估)會勘紀錄表';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dateText = date => {
  if (!date) return '';
  const [year, month, day] = date.split('-').map(Number);
  return `${year - 1911}年${month}月${day}日`;
};
const sum = list => list.reduce((s, n) => s + n, 0);
const cell = (text, props = {}) => ({ text, span: 1, size: 11, ...props });
const center = (text, props) => cell(text, { center: true, ...props });
const row = (height, ...cells) => ({ height, cells });
const chunks = (a, size) => Array.from({ length: Math.ceil(a.length / size) }, (_, i) => a.slice(i * size, (i + 1) * size));
const asURL = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function picture(blob) {
  const src = await asURL(blob), img = new Image();
  img.src = src;
  await img.decode();
  return { src, width: img.naturalWidth, height: img.naturalHeight };
}

async function unitEntry(p, uid, getMedia) {
  const u = p.units.find(item => item.id === uid);
  assert(u, '選取的戶別已不存在，請重新選取');
  const x = latestUnitSignoff(p, uid), identity = x?.signedContent?.identity;
  // Imported signoffs can be rebased onto a copy. Never transfer ink across addresses.
  const moved = identity && (identity.code !== p.code || identity.unitCode !== u.code ||
    ['address', 'building', 'floor'].some(key => identity[key] !== (u[key] || '')));
  const changed = x && (moved || await signoffChanged(p, x));
  const active = x && !changed ? residentSigners(x) : [];
  const inks = [];
  for (const y of active) {
    // A paper photo can contain the entire form, including other people's signatures.
    if (y.status !== 'signed' || y.source !== 'live') continue;
    const asset = await getMedia(y.mediaId), meta = p.media.find(m => m.id === y.mediaId);
    assert(meta?.kind === 'signature' && asset?.blob?.type === 'image/png' && await sha256(asset.blob) === meta.sha256,
      `${u.code} 的簽名影像遺失或核對不符，請檢查備份`);
    inks.push(await picture(asset.blob));
  }
  const address = [u.address, u.building, u.floor].filter((v, i, parts) =>
    v && !parts.slice(0, i).some(part => part?.includes(v))).join(' ');
  return { code: u.code, address, inks, signedName: inks.length ? identity?.name : '', date: inks.length ? x.date : '', scope: inks.length ? x.scope : '',
    paper: active.some(y => y.status === 'paper'), changed: !!changed };
}

export async function guildData(p, ids, getMedia) {
  assert(ids.length && new Set(ids).size === ids.length, '請選擇不重複的戶別');
  const units = [];
  for (const uid of ids) units.push(await unitEntry(p, uid, getMedia));
  const response = await fetch(new URL('./guild-logo.png', import.meta.url));
  assert(response.ok, '無法讀取公會表頭，請重新連線更新離線資源');
  const logo = await picture(await response.blob());
  // Use the original project title when the only addition is the app's copy suffix.
  const name = units.map(u => u.signedName).filter(n => n && p.name.startsWith(n) &&
    /^(?:（還原副本）)+$/.test(p.name.slice(n.length))).sort((a, b) => a.length - b.length)[0] || p.name;
  return { code: p.caseNumber || p.code, name, units, logo };
}

function front(data, fields, unit, annex) {
  const dates = [...new Set((unit ? [unit] : data.units).map(u => u.date).filter(Boolean))].sort();
  const address = unit ? unit.address : fields.site;
  const kind = fields.kind || 'building';
  const location = `${kind === 'civil' ? '■' : '□'}(1)土木工程：${kind === 'civil' ? address : ''}\n${kind === 'building' ? '■' : '□'}(2)建築工程：\n　${kind === 'civil' ? '' : address || ''}`;
  const summary = fields.summary || unit?.scope || '';
  const info = unit ? `${unit.code}${address ? '　' + address : ''}` : '';
  return { kind: 'front', left: 83.5, top: 100, title, widths: [31.5, 58.5, 195, 56.5, 76.5], rows: [
    row(27, cell('案件編號', { span: 2 }), cell(data.code), center('會勘日期', { down: 2 }),
      center(dates.length > 4 ? '詳後附名冊' : dates.map(dateText).join('\n'), { down: 2, size: 9 })),
    row(46.5, cell('案件名稱', { span: 2 }), cell(data.name, { size: 12 })),
    row(41.5, cell('申請單位', { span: 2 }), cell(fields.applicant), center('申請日期'), center(dateText(fields.applied), { size: 9 })),
    row(84, cell('標的物座落', { span: 2 }), cell(location, { span: 3, size: 11, leading: 1.6 })),
    row(27, center('會\n勘\n人\n員\n簽\n章', { down: 3, leading: 1.8 }), cell('申請單位'), cell('', { span: 3 })),
    row(27, cell('鑑定技師'), cell('', { span: 3 })),
    row(79, cell('所有權人\n或代表人'), cell(info, { span: 3, inks: unit?.inks.slice(0, 3) || [], inkHeight: 39, role: 'owner' })),
    row(237, cell('會勘概述：\n' + summary, { span: 5, top: true, leading: 1.55 })),
    row(48, cell('備註：' + (fields.note || ''), { span: 5, top: true }))
  ], footer: annex ? '3-1' : '' };
}

function supplement(data, unit, inks) {
  return { kind: 'supplement', left: 83.5, top: 112.5, title: title + '(附頁)', widths: [89, 169.5, 58.5, 100], rows: [
    row(27, cell('案件編號'), cell(data.code), center('會勘日期', { down: 2 }), center(dateText(unit.date), { down: 2 })),
    row(27, cell('案件名稱'), cell(data.name)),
    row(49, cell(`所有權人或代表人簽章：　${unit.code}　${unit.address}`, { span: 4, openBottom: true })),
    ...Array.from({ length: 6 }, (_, i) => row(76, center('', { span: 4, inks: inks.slice(i * 3, i * 3 + 3), inkHeight: 55, openTop: true, openBottom: i < 5 })))
  ] };
}

function roster(entries, page) {
  const widths = [50, 248, 90, 74];
  const rows = [row(27.6, center('鑑定戶\n編號', { size: 10 }), center('鑑定標的物地址'), center('簽名'), center('日期'))];
  for (let i = 0; i < 25; i++) {
    const item = entries[i];
    rows.push(row(27.6, center(item?.code || ''), cell(item?.address || ''),
      center('', { inks: item?.inks || [], inkHeight: 20, role: 'signature' }), center(item?.date ? dateText(item.date) : '', { size: 8.5 })));
  }
  return { kind: 'roster', left: 62, top: 53.5, widths, rows, footer: `3-${page}` };
}

// Keep printable HTML and native Word tables on the same grid. Never truncate an identifier.
function layout(sheet, logo) {
  const measure = document.createElement('canvas').getContext('2d');
  const occupied = [];
  for (const [r, line] of sheet.rows.entries()) {
    let index = 0;
    for (const c of line.cells) {
      while (occupied[index] > r) index++;
      c.col = index;
      occupied[index] = r + (c.down || 1);
      c.width = sum(sheet.widths.slice(index, index + c.span));
      c.height = sum(sheet.rows.slice(r, r + (c.down || 1)).map(t => t.height));
      index += c.span;
      c.text = String(c.text || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, '');
      c.leading ||= 1.2;
      c.pictures = (c.inks || []).map(img => {
        const scale = Math.min(c.inkHeight / img.height, ((c.width - 10) / c.inks.length - 3) / img.width);
        return { img, w: img.width * scale, h: img.height * scale };
      });
      const space = c.height - (c.top ? 6 : 3) - (c.text && c.pictures.length ? c.inkHeight + 6 : 0);
      for (; c.size >= 7; c.size -= .5) {
        measure.font = `${c.size * 4}px "DFKai-SB", "BiauKai", serif`;
        const lines = [];
        for (const para of c.text.split('\n')) {
          let current = '';
          for (const ch of para) {
            if (current && measure.measureText(current + ch).width / 4 > c.width - 9) { lines.push(current); current = ''; }
            current += ch;
          }
          lines.push(current);
        }
        if (lines.length * c.size * c.leading <= space) { c.lines = lines; break; }
      }
      assert(c.lines, `「${c.text.slice(0, 20)}」超出公會表格欄位，請縮短內容後再匯出`);
    }
  }
  if (sheet.title) sheet.logo = logo;
  return sheet;
}

export function guildSheets(data, fields, mode) {
  const sheets = [];
  if (mode === 'annex') {
    sheets.push(front(data, fields, null, true));
    const ordered = [...data.units].sort((a, b) => a.code.localeCompare(b.code, 'zh-Hant-TW', { numeric: true }));
    const entries = ordered.flatMap(u => u.inks.length > 3 ? chunks(u.inks, 3).map(inks => ({ ...u, inks })) : [u]);
    for (const group of chunks(entries, 25)) sheets.push(roster(group, sheets.length + 1));
  } else {
    for (const u of data.units) {
      sheets.push(front(data, fields, u, false));
      for (const extra of chunks(u.inks.slice(3), 18)) sheets.push(supplement(data, u, extra));
    }
  }
  return sheets.map(sheet => layout(sheet, data.logo));
}


export function guildHTML(sheets) {
  const pages = sheets.map(s => {
    const header = s.title ? `<header style="left:${s.kind === 'front' ? 166.8 : 145.5}pt;top:${s.top - 52}pt"><img width="71" height="61" src="${s.logo.src}" alt="公會會徽"><div>${esc(s.title)}</div></header>` : '';
    const rows = s.rows.map(line => `<tr style="height:${line.height}pt">${line.cells.map(c => {
      const style = [`font-size:${c.size}pt`, `line-height:${c.leading}`, c.center && 'text-align:center', c.top && 'vertical-align:top;padding-top:4pt', c.openTop && 'border-top:hidden', c.openBottom && 'border-bottom:hidden'].filter(Boolean).join(';');
      const ink = c.pictures.length ? `<div class="ink">${c.pictures.map(pic => `<img alt="住戶簽名" style="width:${pic.w}pt;height:${pic.h}pt" src="${pic.img.src}">`).join('')}</div>` : '';
      return `<td class="${c.role || ''}" colspan="${c.span}" rowspan="${c.down || 1}" style="${style}">${c.lines.map(esc).join('<br>')}${ink}</td>`;
    }).join('')}</tr>`).join('');
    return `<article class="${s.kind}">${header}<table style="left:${s.left}pt;top:${s.top}pt;width:${sum(s.widths)}pt"><colgroup>${s.widths.map(w => `<col style="width:${w}pt">`).join('')}</colgroup><tbody>${rows}</tbody></table>${s.footer ? `<footer>${esc(s.footer)}</footer>` : ''}</article>`;
  });
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="condition-survey-private" content="signoff"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'"><title>高雄市土木技師公會 鑑定(估)會勘紀錄表</title><style>
  @page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;background:#dedede;color:black;font-family:"DFKai-SB","BiauKai","Kaiti TC","Noto Serif TC",serif}
  article{width:210mm;height:296.6mm;margin:0 auto 12px;background:white;position:relative;break-after:page}article:last-child{break-after:auto}
  header{position:absolute;display:flex;gap:9pt;align-items:center;font-size:17pt;line-height:22pt;white-space:pre}
  table{position:absolute;table-layout:fixed;border-collapse:collapse}td{padding:0 3pt;border:.65pt solid black;white-space:pre;text-align:left;vertical-align:middle}
  .ink{display:flex;justify-content:center;align-items:center;gap:3pt}.owner .ink{margin-top:3pt}
  footer{position:absolute;top:805pt;text-align:center;width:100%;font:12pt "Times New Roman",serif}
  @media print{body{background:white}article{margin:0}}
  </style></head><body>${pages.join('')}</body></html>`;
}

export function guildOptionsHTML(fields) {
  return `<details id="guildOptions"><summary>公會表頭與會勘概述（選填）</summary>
    <label>申請單位<input name="applicant" maxlength="90" value="${esc(fields.applicant)}"></label>
    <label>申請日期<input name="applied" type="date" value="${esc(fields.applied)}"></label>
    <label>工程類別<select name="kind"><option value="building">建築工程</option><option value="civil" ${fields.kind === 'civil' ? 'selected' : ''}>土木工程</option></select></label>
    <label>附件三首頁標的物座落<input name="site" maxlength="120" value="${esc(fields.site)}" placeholder="多戶共同座落或門牌範圍"></label>
    <label>會勘概述<textarea name="summary" rows="3" maxlength="500" placeholder="未填時，單戶表採用該戶簽認的會勘範圍">${esc(fields.summary)}</textarea></label>
    <label>備註<input name="note" maxlength="90" value="${esc(fields.note)}"></label>
    <p class="micro">表頭及概述全案共用，請依實際會勘紀錄核對。單戶座落取自該戶地址。</p>
    <button type="submit" class="secondary">儲存並更新預覽</button></details>`;
}
