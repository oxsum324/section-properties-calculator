import { signoffConsent, signoffContent, signoffContentDigest, signoffContentChanged, latestSignoffVisit, latestUnitSignoff, canonicalJSON, clone, id, now, sha256, recordsDigest, signoffHash, photoIncluded, photoContent, observationText, unitIssues, latestUnitHistory, DEFAULT_SIGNING_STATEMENTS, UNIT_STATES, SIGNER_GROUPS, SIGNER_ROLES, SIGNER_STATUSES, assert } from './model.js';

export const RESIDENT_COPY_NOTICE = '僅確認現場會勘現況紀錄，非最終鑑定結論，不預判損害原因或責任歸屬';

export function signoffModalHTML({ p, u, x, unitId, visitId, changed, profile, active, defaultRole }) {
  const quickBar = unitId ? `<div class="signoff-quick-actions"><button type="button" id="quickResidentSign" class="primary full">${defaultRole === 'management' ? '管理代表' : '住戶'}一鍵直簽（預設帶入本戶資料）</button><button type="button" id="quickPreviewSign" class="secondary full">預覽本戶紀錄後簽名（唯讀隔離他戶）</button>${active.length ? '<button type="button" id="openResidentCopyTop" class="secondary full">匯出／分享住戶留存檔（簽認＋紀錄）</button>' : ''}</div>` : '';
  return `<p>案號：${esc(p.code)}　${unitId ? `戶別：${esc(u.code)} · ${esc(u.address)}` : `批次：${esc((p.visits || []).find(e => e.id === visitId)?.name || '第 1 次會勘')}`}</p>
    ${changed ? '<p class="modal-note danger-text">內容已變更；本次將另建修訂並重新簽認，原簽認保留。</p>' : ''}
    <p class="micro">簽署時摘要：${x.summary.records} 處紀錄、${x.summary.photos} 張採用照片、${x.summary.spaces.map(esc).join('、') || '尚無空間'}；待補 ${x.summary.pending} 項。</p>${quickBar}
    <div class="signoff-existing">${active.map(y => `<div class="panel">${esc(y.name || '姓名未另填')} · ${esc(SIGNER_ROLES[y.role])} · ${esc(SIGNER_STATUSES[y.status])}　<small>${esc(y.signedAt)}</small><button type="button" data-void-signer="${esc(y.id)}" class="quiet">作廢</button></div>`).join('') || '<p>尚未簽認。</p>'}</div>
    <form id="signoffForm"><div class="two-col"><label>本戶會勘日期<input type="date" name="date" value="${esc(x.date)}" required></label><label>本次狀態<select name="status">${Object.entries(UNIT_STATES).map(([v, t]) => `<option value="${v}" ${x.status === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <label data-signoff-unit-reason ${['partial', 'inaccessible'].includes(x.status) ? '' : 'hidden'}>未完成／無法入內原因<textarea name="reason" rows="2">${esc(x.reason)}</textarea></label>
    <label>本次會勘範圍<textarea name="scope" rows="2">${esc(x.scope)}</textarea></label>
    <div class="two-col"><label>簽署人角色<select name="role">${Object.entries(SIGNER_ROLES).filter(([key]) => unitId || !['resident', 'proxy', 'management'].includes(key)).map(([v, t]) => `<option value="${v}" ${v === defaultRole ? 'selected' : ''}>${t}</option>`).join('')}</select></label><label>簽認方式<select name="signerStatus">${Object.entries(SIGNER_STATUSES).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label></div>
    <label><span id="signoffNameLabel">姓名（選填，可直接觸控簽名）</span><input name="name" maxlength="200" autocomplete="off"></label>
    <label data-signoff-relation ${defaultRole === 'proxy' ? '' : 'hidden'}>與住戶關係（代理人必填）<input name="relation" maxlength="200"></label>
    ${profile ? '<label class="check-label"><input name="useProfile" type="checkbox">鑑定人員使用裝置預存簽名（只適用鑑定人員，表上會註明）</label>' : ''}
    <label data-signoff-reason hidden>拒簽／不在場原因<input name="signerReason" maxlength="500"></label>
    <label data-signoff-paper hidden>紙本簽章照片<input name="paper" type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif" capture="environment"></label>
    <details id="signoffOptionalFields"><summary>選填欄位與聲明全文（天氣、單位、職稱）</summary><div class="two-col"><label>天氣<select name="weather"><option value="">未記錄</option>${['晴', '陰', '雨', '其他'].map(v => `<option value="${v}" ${x.weather === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>單位<input name="org" maxlength="200"></label></div><label>職稱<input name="title" maxlength="200"></label><div class="statement-preview"><strong>簽署前聲明</strong><p>${esc(x.statement.text)}</p></div><p class="micro">拒簽、不在場須先由鑑定人員在本表簽名見證。</p></details>
    <button type="submit" class="primary full">交付手機開始觸控簽名</button></form>
    <div class="choice-chips"><button type="button" id="blankSignoff">空白簽認單</button>${x.signers.length ? '<button type="button" id="exportSignoff">預覽／匯出簽認單</button>' : ''}${unitId && active.length ? '<button type="button" id="exportResidentCopy" class="primary">住戶留存檔（簽認＋紀錄）</button>' : ''}</div>`;
}

export function residentCopyModalHTML(shortCode, canSharePng, canShareHtml) {
  return `<p>已整合本戶簽認單與本次現況紀錄，每頁加註「<strong>${esc(RESIDENT_COPY_NOTICE)}</strong>」浮水印及簽認識別短碼 <code>${esc(shortCode)}</code>。</p><div class="choice-chips"><button type="button" id="printResidentCopy" class="primary">列印／另存 PDF</button><button type="button" id="shareResidentPng" class="secondary" ${canSharePng ? '' : 'hidden'}>分享圖檔（LINE／AirDrop）</button><button type="button" id="downloadResidentPng" class="secondary">下載留存 PNG 圖檔</button><button type="button" id="downloadResidentHtml" class="secondary">下載獨立 HTML</button><button type="button" id="shareResidentHtml" class="secondary" ${canShareHtml ? '' : 'hidden'}>分享 HTML</button></div><p id="residentCopyStatus" class="micro" role="status"></p><iframe id="residentCopyPreview" title="住戶會勘留存檔預覽"></iframe>`;
}

export function createSignatureDrawing(canvas) {
  let strokes = [], active = null, pointer = null, width = 1, height = 1;
  const ctx = canvas.getContext('2d');
  function resize() {
    const box = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 3);
    width = Math.max(1, box.width); height = Math.max(1, box.height);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); redraw();
  }
  function redraw() {
    ctx.clearRect(0, 0, width, height); ctx.strokeStyle = '#111'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const stroke of strokes) {
      if (!stroke.length) continue;
      ctx.beginPath(); ctx.moveTo(stroke[0].x * width, stroke[0].y * height);
      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1], b = stroke[i]; ctx.quadraticCurveTo(a.x * width, a.y * height, (a.x + b.x) * width / 2, (a.y + b.y) * height / 2);
      }
      const last = stroke.at(-1); ctx.lineTo(last.x * width, last.y * height); ctx.stroke();
    }
  }
  const point = event => { const box = canvas.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)), t: Math.max(0, Math.round(performance.now() - canvas._started)), p: event.pressure || .5 }; };
  canvas.onpointerdown = event => { if (pointer !== null) return; pointer = event.pointerId; canvas.setPointerCapture(pointer); canvas._started = performance.now(); active = [point(event)]; strokes.push(active); redraw(); };
  canvas.onpointermove = event => { if (event.pointerId !== pointer || !active) return; active.push(point(event)); redraw(); };
  canvas.onpointerup = canvas.onpointercancel = event => { if (event.pointerId !== pointer) return; if (event.type === 'pointerup' && active) active.push(point(event)); else strokes.pop(); pointer = null; active = null; redraw(); };
  const observer = new ResizeObserver(resize); observer.observe(canvas); resize();
  return {
    clear() { strokes = []; active = null; pointer = null; redraw(); },
    valid() { const points = strokes.flat(); let distance = 0; for (const stroke of strokes) for (let i = 1; i < stroke.length; i++) distance += Math.hypot((stroke[i].x - stroke[i - 1].x) * width, (stroke[i].y - stroke[i - 1].y) * height); return points.length >= 10 && distance >= width * .08; },
    data() { return { aspect: width / height, strokes: clone(strokes) }; },
    async png() {
      const points = strokes.flat(), xs = points.map(p => p.x), ys = points.map(p => p.y);
      const pad = .04, left = Math.max(0, Math.min(...xs) - pad), right = Math.min(1, Math.max(...xs) + pad), top = Math.max(0, Math.min(...ys) - pad), bottom = Math.min(1, Math.max(...ys) + pad);
      const crop = document.createElement('canvas'), scale = Math.min(1, 1200 / Math.max(1, (right - left) * canvas.width));
      crop.width = Math.max(1, Math.ceil((right - left) * canvas.width * scale)); crop.height = Math.max(1, Math.ceil((bottom - top) * canvas.height * scale));
      crop.getContext('2d').drawImage(canvas, left * canvas.width, top * canvas.height, (right - left) * canvas.width, (bottom - top) * canvas.height, 0, 0, crop.width, crop.height);
      return new Promise(resolve => crop.toBlob(resolve, 'image/png'));
    },
    dispose() { observer.disconnect(); canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null; }
  };
}

export function handoffPreviewHTML(p, u, visitId) {
  if (!u) return '';
  const unitRecords = p.records.filter(r => r.unitId === u.id && r.visitId === visitId);
  const photoTotal = unitRecords.reduce((n, r) => n + r.photos.filter(photoIncluded).length, 0);
  const cards = unitRecords.length ? unitRecords.map((r, idx) => {
    const code = `位置 ${String(r.fieldNumber || idx + 1).padStart(3, '0')}`;
    const loc = [r.floor, r.space, r.location].filter(Boolean).join(' · ') || '未填位置';
    const desc = photoContent(r).text || observationText(r) || r.notes?.trim() || '已記錄現場影像';
    const photos = r.photos.filter(photoIncluded);
    return `<article class="handoff-record-card"><strong>${esc(code)} · ${esc(loc)}</strong>${r.observedOn ? ` <span class="micro">（${esc(r.observedOn)}）</span>` : ''}<p>${esc(desc)}</p>${photos.length ? `<div class="handoff-photo-grid">${photos.map((ph, pi) => `<button type="button" class="handoff-photo-btn" data-handoff-record="${esc(r.id)}" data-handoff-media="${esc(ph.mediaId)}" data-handoff-caption="${esc(photoContent(r, ph).caption || `${code} · 照片 ${pi + 1}`)}"><img alt="${esc(code)} 照片 ${pi + 1}"><span>照片 ${pi + 1}</span></button>`).join('')}</div>` : ''}</article>`;
  }).join('') : '<p class="micro">本戶本次尚無位置紀錄。</p>';
  return `<details id="handoffUnitPreview" class="handoff-preview"><summary>查看本戶本次會勘紀錄（${unitRecords.length} 處位置 · ${photoTotal} 張照片）</summary><div class="handoff-preview-body"><p class="micro handoff-safeguard">【本戶唯讀預覽】${esc(RESIDENT_COPY_NOTICE)}。畫面已鎖定本戶（${esc(u.code)}），不顯示他戶資料。</p>${cards}<button type="button" id="handoffGotoSign" class="secondary full">已閱畢本戶紀錄，前往下方簽名 ↓</button></div></details><div id="handoffLightbox" class="handoff-lightbox" hidden><div class="handoff-lightbox-card"><img id="handoffLightboxImg" alt="本戶照片放大檢視"><p id="handoffLightboxCaption"></p><button type="button" id="closeHandoffLightbox" class="primary full">關閉放大檢視，返回簽名</button></div></div>`;
}

export function decorateResidentCopyHTML(attachmentHtml, p, u, x) {
  const shortCode = x.snapshotHash.slice(0, 8);
  const doc = new DOMParser().parseFromString(attachmentHtml, 'text/html');
  doc.title = `${p.code} ${u.code} 住戶會勘留存參考本`;
  doc.querySelector('.archive')?.remove();
  const style = doc.createElement('style');
  style.textContent = '.sheet{position:relative;overflow:hidden}.resident-copy-banner{border:1.5px solid #173d3b;background:#f2f7f5;color:#173d3b;padding:2mm 3mm;margin:0 0 3mm;font-size:12px;font-weight:700;line-height:1.45}.resident-copy-watermark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:2;font-size:36px;font-weight:800;letter-spacing:3px;color:rgba(23,61,59,.07);transform:rotate(-28deg);white-space:nowrap;user-select:none}';
  doc.head.append(style);
  for (const sheet of doc.querySelectorAll('.sheet')) {
    const banner = doc.createElement('div');
    banner.className = 'resident-copy-banner';
    banner.textContent = `【住戶會勘留存參考本】${RESIDENT_COPY_NOTICE}。｜簽認識別短碼：${shortCode}`;
    sheet.prepend(banner);
    const wm = doc.createElement('div');
    wm.className = 'resident-copy-watermark';
    wm.setAttribute('aria-hidden', 'true');
    wm.textContent = '住戶留存參考・非鑑定結論';
    sheet.append(wm);
    const footer = sheet.querySelector('footer');
    if (footer) footer.textContent += `　｜　${RESIDENT_COPY_NOTICE}（短碼 ${shortCode}）`;
  }
  return '<!doctype html>' + doc.documentElement.outerHTML;
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function proposedSignoff(p, unitId, visitId) {
  const unit = p.units.find(u => u.id === unitId), visit = (p.visits || []).find(v => v.id === visitId);
  assert(unit && visit, '請先選擇戶別與會勘批次');
  const records = p.records.filter(r => r.unitId === unitId && r.visitId === visitId);
  const history = unit.visitHistory?.find(h => h.visitId === visitId) || latestUnitHistory(p, unit);
  const confirmed = records.map(r => r.observedOn).filter(Boolean);
  const commonDate = [...new Set(confirmed)].sort((a, b) => confirmed.filter(v => v === b).length - confirmed.filter(v => v === a).length)[0];
  const today = localDate();
  const date = history?.visitId === visitId && history.date || commonDate || today;
  return {
    id: id(), level: 'unit', unitId, visitId, date, weather: (p.signoffs || []).findLast(x => x.date === date && x.weather)?.weather || '', status: history?.status || unit.status,
    reason: history?.reason || unit.reason || '', scope: history?.scope || '',
    statement: { text: `住戶側：${p.signingSettings?.statement?.resident || DEFAULT_SIGNING_STATEMENTS.resident}\n會同人員：${p.signingSettings?.statement?.attendee || DEFAULT_SIGNING_STATEMENTS.attendee}`, revision: '1' },
    summary: {
      records: records.length, photos: records.flatMap(r => r.photos.filter(photoIncluded)).length,
      spaces: [...new Set(records.map(r => r.space.trim()).filter(Boolean))],
      inaccessible: records.filter(r => r.visibility === 'inaccessible').length,
      pending: unitIssues(p, unit).length
    },
    recordsDigest: '0'.repeat(64), snapshotHash: '0'.repeat(64), signers: [], createdAt: now(), updatedAt: now()
  };
}

export async function revisedSignoff(p, draft) {
  const previous = (p.signoffs || []).find(x => x.id === draft.id);
  if (!previous?.signers.length) {
    if (draft.signedContent && await signoffContentChanged(p, draft)) { for (const key of ['signedContent', 'contentDigest', 'comparisonIdentity']) delete draft[key]; draft.recordsDigest = draft.snapshotHash = '0'.repeat(64); }
    return draft;
  }
  if (previous.signedContent && !await signoffContentChanged(p, draft)) return draft;
  const next = clone(draft);
  next.id = id(); next.revisionOf = previous.id; next.signers = [];
  next.createdAt = next.updatedAt = now();
  for (const key of ['signedContent', 'contentDigest', 'comparisonIdentity', 'legacyTracking', 'sourceChanged', 'sourceSnapshotHash', 'sourceRecordsDigest']) delete next[key];
  next.recordsDigest = next.snapshotHash = '0'.repeat(64);
  if (next.level === 'unit') next.summary = proposedSignoff(p, next.unitId, next.visitId).summary;
  return next;
}
export async function exportSignoff(p, unitId) {
  const previous = latestUnitSignoff(p, unitId), visitId = latestSignoffVisit(p, unitId);
  assert(visitId, '尚無會勘批次');
  if (previous && !await signoffChanged(p, previous)) return previous;
  return proposedSignoff(p, unitId, visitId);
}

export async function sealSignoff(p, x) {
  if (!x.recordsDigest || /^0+$/.test(x.recordsDigest)) x.recordsDigest = x.level === 'unit' ? await recordsDigest(p, x.unitId, x.visitId) : await sha256(new TextEncoder().encode('visit:' + x.visitId));
  if (!x.signedContent) { x.signedContent = signoffContent(p, x); x.contentDigest = await signoffContentDigest(x.signedContent); }
  assert(canonicalJSON(signoffConsent(x)) === canonicalJSON(x.signedContent.consent), '已簽認內容不可覆寫，請另建修訂版');
  x.snapshotHash = await signoffHash(p, x); x.updatedAt = now(); return x;
}
export function signoffStatus(p, unitId, visitId) {
  const target = visitId || latestSignoffVisit(p, unitId);
  const records = (p.signoffs || []).filter(x => x.level === 'unit' && x.unitId === unitId && (!target || x.visitId === target));
  const current = records.at(-1); if (!current) return '未簽';
  const active = current.signers.filter(y => !y.voided);
  if (active.some(y => y.status === 'refused')) return '拒簽';
  if (active.some(y => y.status === 'absent')) return '不在場';
  const count = active.filter(y => ['signed', 'paper'].includes(y.status)).length;
  return count ? `已簽 ${count} 位` : '未簽';
}
export async function signoffChanged(p, x) {
  return x.level === 'unit' && x.signers.some(y => !y.voided) && await signoffContentChanged(p, x);
}
export function signoffFields(p, x) {
  const unit = p.units.find(u => u.id === x.unitId), visit = (p.visits || []).find(v => v.id === x.visitId);
  const identity = x.signedContent?.identity;
  const fields = {
    'project.code': identity?.code ?? p.code, 'project.name': identity?.name ?? p.name, 'unit.code': identity?.unitCode ?? unit?.code ?? '',
    'unit.address': identity?.address ?? unit?.address ?? '', 'unit.building': identity?.building ?? unit?.building ?? '', 'unit.floor': identity?.floor ?? unit?.floor ?? '',
    'unit.kind': (identity?.kind ?? unit?.kind) === 'public' ? '公設' : '住戶', 'visit.name': identity?.visitName ?? visit?.name ?? '',
    'signoff.date': x.date, 'signoff.weather': x.weather, 'signoff.status': UNIT_STATES[x.status],
    'signoff.reason': x.reason, 'signoff.scope': x.scope, 'summary.records': String(x.summary.records),
    'summary.photos': String(x.summary.photos), 'summary.spaces': x.summary.spaces.join('、'),
    'summary.pending': String(x.summary.pending), statement: x.statement.text, 'signoff.code': x.snapshotHash.slice(0, 8)
  };
  for (const group of Object.keys(SIGNER_GROUPS)) {
    let n = 0;
    for (const y of x.signers.filter(y => y.group === group && !y.voided)) {
      n++; const key = `sig.${group}.${n}`;
      Object.assign(fields, { [`${key}.image`]: y.mediaId || '', [`${key}.name`]: y.name, [`${key}.role`]: SIGNER_ROLES[y.role],
        [`${key}.relation`]: y.relation, [`${key}.signedAt`]: y.signedAt, [`${key}.note`]: y.status === 'refused' ? y.reason : y.status === 'absent' ? '不在場' : y.status === 'paper' ? '紙本簽章' : '',
        [`${key}.org`]: y.org, [`${key}.title`]: y.title });
    }
  }
  return fields;
}
async function signoffHTMLPage(p, x, getMedia, { blank = false, changed = false, page = 1, residentCopy = false } = {}) {
  const fields = signoffFields(p, x);
  const entries = ['unit.code', 'unit.address', 'unit.building', 'unit.floor', 'unit.kind', 'visit.name', 'signoff.date', 'signoff.weather', 'signoff.status', 'signoff.reason', 'signoff.scope', 'summary.records', 'summary.photos', 'summary.spaces']
    .map(key => `<tr><th>${esc(({ 'unit.code': '戶別', 'unit.address': '地址', 'unit.building': '棟別', 'unit.floor': '樓層', 'unit.kind': '單元種類', 'visit.name': '會勘批次', 'signoff.date': '會勘日期', 'signoff.weather': '天氣', 'signoff.status': '本次狀態', 'signoff.reason': '未完成／無法入內原因', 'signoff.scope': '會勘範圍', 'summary.records': '紀錄處數', 'summary.photos': '採用照片張數', 'summary.spaces': '紀錄空間' })[key])}</th><td>${esc(fields[key])}</td></tr>`).join('');
  const signerHTML = async group => {
    const signers = x.signers.filter(y => y.group === group && !y.voided);
    const cells = [];
    for (const y of signers) {
      let image = '';
      if (!blank && ['signed', 'paper'].includes(y.status)) {
        const asset = await getMedia(y.mediaId); assert(asset?.blob, '簽名或紙本影像遺失');
        const bytes = new Uint8Array(await asset.blob.arrayBuffer());
        let binary = ''; for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
        image = `<img src="data:${asset.blob.type};base64,${btoa(binary)}" alt="${esc(y.name)}${y.status === 'paper' ? '紙本簽章照片' : '簽名'}">`;
      }
      const note = y.status === 'refused' ? `住戶當場表示不願簽名，由鑑定人員記載如上。原因：${y.reason}` : y.status === 'absent' ? `本次會勘住戶未在場或未能簽名，由鑑定人員記載如上。原因：${y.reason}` : y.status === 'paper' ? '紙本簽章，原件照片存於案件備份。' : y.source === 'profile' ? '（預存簽名）' : '';
      cells.push(`<div class="signer"><div class="ink">${image}</div><div>姓名：${esc(y.name || '未另填')}　${esc(SIGNER_ROLES[y.role])}${y.relation ? '（' + esc(y.relation) + '）' : ''}</div><small>${esc([y.org, y.title, y.signedAt].filter(Boolean).join(' · '))}</small><small>${esc(note)}</small></div>`);
    }
    if (blank || !cells.length) cells.push('<div class="signer"><div class="ink"></div><div>姓名：＿＿＿＿＿＿　簽名／蓋章：＿＿＿＿＿＿</div></div>');
    return `<section class="signer-group"><h2>${SIGNER_GROUPS[group]}</h2><div class="signers">${cells.join('')}</div></section>`;
  };
  const groups = await Promise.all(Object.keys(SIGNER_GROUPS).map(signerHTML));
  const visitAttendees = (p.signoffs || []).filter(v => v.level === 'visit' && v.visitId === x.visitId && v.date === x.date).flatMap(v => v.signers.filter(y => y.group === 'attendee' && !y.voided && y.status === 'signed').map(y => y.name || `${SIGNER_ROLES[y.role]}（姓名未另填）`));
  const banner = residentCopy ? `<div class="resident-banner">【住戶會勘留存參考本】${esc(RESIDENT_COPY_NOTICE)}。｜簽認識別短碼：${esc(fields['signoff.code'])}</div><div class="watermark" aria-hidden="true">住戶留存參考・非鑑定結論</div>` : '';
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="condition-survey-private" content="signoff"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'"><title>${esc(fields['project.code'])} ${esc(fields['unit.code'])} 會勘簽認單</title><style>@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font-family:'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif;color:#111;margin:0;background:#eee}.sheet{width:210mm;min-height:297mm;margin:auto;background:white;padding:10mm;page-break-after:always;display:flex;flex-direction:column;position:relative;overflow:hidden}h1{text-align:center;font-size:18pt;margin:2mm 0 4mm}h2{font-size:11pt;margin:2mm 0 1mm}table{width:100%;border-collapse:collapse}th,td{border:1px solid #555;padding:1mm;text-align:left;font-size:9pt}th{width:34mm;background:#f5f5f5}.statement{border:1px solid #555;padding:2mm;margin:2mm 0;white-space:pre-wrap;font-size:9pt}.signers{display:flex;flex-wrap:wrap;gap:3mm}.signer{border:1px solid #888;width:48%;min-height:22mm;padding:1.5mm;font-size:8pt}.ink{height:12mm}.ink img{max-width:100%;max-height:100%;object-fit:contain}.signer small{display:block}.resident-banner{border:1.5px solid #173d3b;background:#f2f7f5;color:#173d3b;padding:2mm 3mm;margin:0 0 2mm;font-size:9pt;font-weight:700}.watermark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;font-size:34pt;font-weight:800;letter-spacing:3px;color:rgba(23,61,59,.07);transform:rotate(-28deg);white-space:nowrap;user-select:none}footer{margin-top:auto;padding-top:2mm;font-size:8pt;color:#555}@media print{body{background:white}.sheet{margin:0;padding:0;width:auto;min-height:273mm}}</style></head><body><article class="sheet">${banner}<h1>建築物現況會勘簽認單</h1><p>案號：${esc(fields['project.code'])}　案名：${esc(fields['project.name'])}</p><table>${entries}</table>${!blank && !x.signers.some(y => !y.voided) ? '<p>本次尚未簽認</p>' : ''}<p>簽署時本戶待補 ${x.summary.pending} 項${x.summary.inaccessible ? `；無法觀察位置 ${x.summary.inaccessible} 處` : ''}。</p><div class="statement">${esc(x.statement.text)}</div>${groups.join('')}${visitAttendees.length ? `<p>當日會同人員：${esc(visitAttendees.join('、'))}；詳 ${esc(x.date)} 簽到表。</p>` : ''}${changed ? '<p>簽署後紀錄有更動，請核對案件紀錄。</p>' : ''}<footer>簽認識別短碼：${esc(fields['signoff.code'])}　｜　僅確認會勘現況紀錄，非鑑定結論　｜　觸控簽名，非數位簽章　｜　第 ${page} 頁</footer></article></body></html>`;
}
export async function signoffHTML(p, x, getMedia, options = {}) {
  const active = x.signers.filter(y => !y.voided);
  if (options.blank || active.length <= 2) return signoffHTMLPage(p, x, getMedia, options);
  const chunks = Array.from({ length: Math.ceil(active.length / 2) }, (_, i) => active.slice(i * 2, i * 2 + 2));
  const parser = new DOMParser();
  const doc = parser.parseFromString(await signoffHTMLPage(p, { ...x, signers: chunks[0] }, getMedia, options), 'text/html');
  for (let i = 1; i < chunks.length; i++) {
    const other = parser.parseFromString(await signoffHTMLPage(p, { ...x, signers: chunks[i] }, getMedia, { ...options, page: (options.page || 1) + i }), 'text/html');
    doc.body.append(other.querySelector('.sheet'));
  }
  return '<!doctype html>' + doc.documentElement.outerHTML;
}
function drawCanvasWatermark(ctx) {
  ctx.save();
  ctx.translate(620, 877);
  ctx.rotate(-28 * Math.PI / 180);
  ctx.font = "bold 56px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
  ctx.fillStyle = 'rgba(23, 61, 59, 0.07)';
  ctx.textAlign = 'center';
  ctx.fillText('住戶留存參考・非鑑定結論', 0, 0);
  ctx.restore();
}
export async function signoffPNG(p, x, getMedia, { blank = false, changed = false, page = 1, residentCopy = false } = {}) {
  const canvas = document.createElement('canvas'); canvas.width = 1240; canvas.height = 1754;
  const ctx = canvas.getContext('2d'), left = 78, right = 1162, line = 36;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (residentCopy) drawCanvasWatermark(ctx);
  ctx.fillStyle = '#111';
  const font = (size, bold = false) => { ctx.font = `${bold ? 'bold ' : ''}${size}px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif`; };
  function wrap(value, maxWidth) {
    const rows = []; let row = '';
    for (const char of String(value ?? '')) {
      if (char === '\n') { rows.push(row); row = ''; continue; }
      if (ctx.measureText(row + char).width > maxWidth && row) { rows.push(row); row = char; } else row += char;
    }
    rows.push(row); return rows;
  }
  const f = signoffFields(p, x);
  let y = 78;
  if (residentCopy) {
    ctx.fillStyle = '#f2f7f5'; ctx.fillRect(left, 34, right - left, 42);
    ctx.strokeStyle = '#173d3b'; ctx.strokeRect(left, 34, right - left, 42);
    ctx.fillStyle = '#173d3b'; font(19, true);
    ctx.fillText(`【住戶會勘留存參考本】${RESIDENT_COPY_NOTICE}（短碼 ${x.snapshotHash.slice(0, 8)}）`, left + 12, 62);
    ctx.fillStyle = '#111'; y = 118;
  } else y = 96;
  font(40, true); ctx.textAlign = 'center'; ctx.fillText('建築物現況會勘簽認單', 620, y); ctx.textAlign = 'left'; y += 64;
  font(23); for (const row of wrap(`案號：${f['project.code']}　案名：${f['project.name']}`, right - left)) { ctx.fillText(row, left, y); y += line; }
  const rows = [['戶別', f['unit.code']], ['地址', f['unit.address']], ['棟別／樓層', `${f['unit.building']} ${f['unit.floor']}`], ['會勘日期／天氣', `${x.date}　${x.weather}`], ['會勘批次', f['visit.name']], ['本次狀態', f['signoff.status']], ['原因／範圍', `${x.reason} ${x.scope}`], ['紀錄摘要', `${x.summary.records} 處、${x.summary.photos} 張、待補 ${x.summary.pending} 項`], ['空間', f['summary.spaces']]];
  for (const [label, value] of rows) {
    const height = Math.max(50, wrap(value, 770).length * 30 + 14);
    ctx.strokeStyle = '#777'; ctx.strokeRect(left, y - 29, right - left, height); ctx.beginPath(); ctx.moveTo(340, y - 29); ctx.lineTo(340, y - 29 + height); ctx.stroke();
    font(22, true); ctx.fillText(label, left + 12, y); font(22);
    for (const part of wrap(value, right - 355)) { ctx.fillText(part, 355, y); y += 30; }
    y += height - Math.max(1, wrap(value, right - 355).length) * 30;
  }
  y += 22; font(21); for (const part of wrap(x.statement.text, right - left)) { ctx.fillText(part, left, y); y += 30; }
  y += 20;
  if (!blank && !x.signers.some(y => !y.voided)) { font(23, true); ctx.fillText('本次尚未簽認', left, y); y += 36; }
  for (const group of Object.keys(SIGNER_GROUPS)) {
    font(25, true); ctx.fillText(SIGNER_GROUPS[group], left, y); y += 16;
    const signers = x.signers.filter(s => s.group === group && !s.voided);
    for (const signer of signers.length ? signers : [{ name: '＿＿＿＿＿＿', role: group, status: 'paper' }]) {
      assert(y + 124 <= 1665, '簽認單 PNG 內容超過一頁，請縮短聲明或改用 HTML 列印');
      ctx.strokeStyle = '#777'; ctx.strokeRect(left, y, right - left, 114);
      if (!blank && signer.mediaId && ['signed', 'paper'].includes(signer.status)) {
        const asset = await getMedia(signer.mediaId); assert(asset?.blob, '簽名影像遺失');
        const bitmap = await createImageBitmap(asset.blob);
        const scale = Math.min(390 / bitmap.width, 86 / bitmap.height);
        ctx.drawImage(bitmap, left + 12, y + 5 + (86 - bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale);
        bitmap.close();
      }
      font(21); ctx.fillText(`姓名：${signer.name || '未另填'}　${SIGNER_ROLES[signer.role] || ''}　${signer.relation || ''}`, 520, y + 38);
      font(17); for (const part of wrap(`${signer.signedAt || ''}　${signer.status === 'refused' ? '拒簽：' + signer.reason : signer.status === 'absent' ? '不在場：' + signer.reason : signer.status === 'paper' ? '紙本簽章' : ''}`, 625)) ctx.fillText(part, 520, y + 73);
      y += 124;
    }
    y += 14;
  }
  if (changed) { font(21, true); ctx.fillText('簽署後紀錄有更動，請核對案件紀錄。', left, Math.min(y + 10, 1665)); }
  ctx.strokeStyle = '#aaa'; ctx.beginPath(); ctx.moveTo(left, 1680); ctx.lineTo(right, 1680); ctx.stroke();
  font(17); ctx.fillText(`簽認識別短碼：${x.snapshotHash.slice(0, 8)}　｜　僅確認會勘現況紀錄，非鑑定結論　｜　觸控簽名，非數位簽章　｜　第 ${page} 頁`, left, 1712);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
export async function signoffPNGs(p, x, getMedia, options = {}) {
  const active = x.signers.filter(y => !y.voided);
  const chunks = options.blank || active.length <= 2 ? [x.signers] : Array.from({ length: Math.ceil(active.length / 2) }, (_, i) => active.slice(i * 2, i * 2 + 2));
  const images = [];
  for (const [i, signers] of chunks.entries()) images.push(await signoffPNG(p, { ...x, signers }, getMedia, { ...options, page: (options.page || 1) + i }));
  return images;
}
export async function residentCopyPNGs(p, x, getMedia, { changed = false, renderPhoto } = {}) {
  const pages = await signoffPNGs(p, x, getMedia, { changed, residentCopy: true, page: 1 });
  if (x.level !== 'unit') return pages;
  const records = p.records.filter(r => r.unitId === x.unitId && r.visitId === x.visitId);
  if (!records.length) return pages;
  const f = signoffFields(p, x), shortCode = x.snapshotHash.slice(0, 8), left = 78, right = 1162, maxW = right - left;
  const measureWrap = (ctx, value, width) => {
    const rows = []; let row = '';
    for (const ch of String(value ?? '')) {
      if (ch === '\n') { rows.push(row); row = ''; continue; }
      if (ctx.measureText(row + ch).width > width && row) { rows.push(row); row = ch; } else row += ch;
    }
    rows.push(row); return rows;
  };
  let canvas, ctx, y = 0, itemsOnPage = 0;
  const pendingSheets = [];
  const startSheet = () => {
    canvas = document.createElement('canvas'); canvas.width = 1240; canvas.height = 1754;
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawCanvasWatermark(ctx);
    ctx.fillStyle = '#f2f7f5'; ctx.fillRect(left, 34, maxW, 42);
    ctx.strokeStyle = '#173d3b'; ctx.strokeRect(left, 34, maxW, 42);
    ctx.fillStyle = '#173d3b'; ctx.font = "bold 19px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
    ctx.fillText(`【住戶會勘留存參考本】${RESIDENT_COPY_NOTICE}（短碼 ${shortCode}）`, left + 12, 62);
    ctx.fillStyle = '#111'; ctx.font = "bold 34px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
    ctx.fillText(`${f['unit.code']} · 本次會勘現況紀錄一覽`, left, 122);
    ctx.font = "21px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
    ctx.fillText(`案號：${f['project.code']}　地址：${f['unit.address'] || '未另填'}　日期：${x.date}`, left, 158);
    ctx.strokeStyle = '#999'; ctx.beginPath(); ctx.moveTo(left, 174); ctx.lineTo(right, 174); ctx.stroke();
    y = 204; itemsOnPage = 0;
  };
  const finishSheet = () => {
    const pageNo = pages.length + pendingSheets.length + 1;
    ctx.strokeStyle = '#aaa'; ctx.beginPath(); ctx.moveTo(left, 1680); ctx.lineTo(right, 1680); ctx.stroke();
    ctx.fillStyle = '#111'; ctx.font = "17px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
    ctx.fillText(`簽認識別短碼：${shortCode}　｜　${RESIDENT_COPY_NOTICE}　｜　第 ${pageNo} 頁`, left, 1712);
    pendingSheets.push(canvas);
  };
  startSheet();
  for (const [idx, r] of records.entries()) {
    const code = `位置 ${String(r.fieldNumber || idx + 1).padStart(3, '0')}`;
    const loc = [r.floor, r.space, r.location].filter(Boolean).join(' · ') || '未填位置';
    const desc = photoContent(r).text || observationText(r) || r.notes?.trim() || '已記錄現場影像';
    const photos = r.photos.filter(photoIncluded);
    ctx.font = "20px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
    const descRows = measureWrap(ctx, desc, maxW - 32).slice(0, 6);
    const photoRows = Math.ceil(Math.min(photos.length, 6) / 3);
    const cardH = 54 + descRows.length * 28 + (photoRows ? photoRows * 224 + 12 : 8);
    if (itemsOnPage > 0 && y + cardH > 1650) { finishSheet(); startSheet(); }
    ctx.strokeStyle = '#8aa09a'; ctx.strokeRect(left, y, maxW, cardH);
    ctx.fillStyle = '#173d3b'; ctx.font = "bold 22px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
    ctx.fillText(`${code} · ${loc}${r.observedOn ? `（${r.observedOn}）` : ''}`, left + 16, y + 32);
    let cy = y + 64;
    ctx.fillStyle = '#222'; ctx.font = "20px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
    for (const lineText of descRows) { ctx.fillText(lineText, left + 16, cy); cy += 28; }
    if (photos.length) {
      cy += 6;
      for (const [pi, ph] of photos.slice(0, 6).entries()) {
        const col = pi % 3, row = Math.floor(pi / 3), px = left + 16 + col * 354, py = cy + row * 224 - 14;
        ctx.fillStyle = '#f6f8f7'; ctx.fillRect(px, py, 336, 186); ctx.strokeStyle = '#ccc'; ctx.strokeRect(px, py, 336, 186);
        const blob = renderPhoto ? await renderPhoto(ph) : (await getMedia(ph.mediaId))?.blob;
        if (blob) {
          const bitmap = await createImageBitmap(blob);
          const scale = Math.min(332 / bitmap.width, 182 / bitmap.height);
          ctx.drawImage(bitmap, px + (336 - bitmap.width * scale) / 2, py + (186 - bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale);
          bitmap.close();
        }
        ctx.fillStyle = '#333'; ctx.font = "17px 'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif";
        ctx.fillText(`照片 ${pi + 1}${photos.length > 6 && pi === 5 ? `（共 ${photos.length} 張）` : ''}`, px + 4, py + 206);
      }
    }
    y += cardH + 18; itemsOnPage++;
  }
  if (itemsOnPage > 0) finishSheet();
  for (const sheet of pendingSheets) pages.push(await new Promise(resolve => sheet.toBlob(resolve, 'image/png')));
  return pages;
}
