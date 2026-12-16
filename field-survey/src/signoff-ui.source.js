import { defaultSigningSettings, clone, id, now, sha256, latestSignoffVisit, photoStampText, sortedUnits, SIGNER_ROLES, assert } from './model.js';
import { residentSigners, signoffModalHTML, residentCopyModalHTML, bulkSignoffPickerHTML, handoffScreenHTML, createSignatureDrawing, decorateResidentCopyHTML, proposedSignoff, revisedSignoff, exportSignoff, sealSignoff, signoffChanged, signoffHTML, signoffPNGs, signoffRosterHTML, signoffRosterPNGs, residentCopyPNGs } from './signoff.js';
import { getProfileSignature, saveProfileSignature } from './store.js';
import { markedImage } from './annotation.js';
import { renderAttachment } from './report.js';
import { guildData, guildSheets, guildHTML, guildOptionsHTML } from './guild-form.js';
import { guildWord } from './guild-word.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || `UTC${-new Date().getTimezoneOffset() / 60}`;
const roleGroup = role => ['resident', 'proxy', 'management'].includes(role) ? 'resident' : role === 'surveyor' ? 'surveyor' : 'attendee';

export function createSignoffController(api) {
  const { $, action, commit, getProject, getMedia, openModal, closeModal, download, render } = api;
  let context = null, overlay = null, drawing = null, held = null, handoffURLs = [];
  const clearHandoffURLs = () => { for (const u of handoffURLs) URL.revokeObjectURL(u); handoffURLs = []; };
  const selected = () => {
    const p = getProject(); return (p.signoffs || []).findLast(x => x.level === context.level && x.unitId === context.unitId && x.visitId === context.visitId && (context.level === 'unit' || !context.date || x.date === context.date));
  };
  async function photoBlob(p, photo, full = false) {
    const asset = await getMedia(photo.mediaId); assert(asset?.blob, '找不到照片原檔');
    return photo.marks?.length ? markedImage(asset.blob, photo.marks, { stamp: photoStampText(p, photo) }) : (full ? asset.blob : (asset.thumb || asset.blob));
  }
  async function persist(x, asset) {
    const p = clone(getProject());
    if (asset) p.media.push(asset.meta);
    const previous = p.signoffs?.findIndex(y => y.id === x.id) ?? -1;
    p.signoffs ||= [];
    if (previous >= 0) p.signoffs[previous] = x; else p.signoffs.push(x);
    await sealSignoff(p, x);
    await commit(next => {
      if (asset) next.media.push(asset.meta);
      next.signoffs ||= [];
      const at = next.signoffs.findIndex(y => y.id === x.id);
      if (at >= 0) next.signoffs[at] = x; else next.signoffs.push(x);
    }, asset ? [{ id: asset.meta.id, blob: asset.blob }] : []);
  }
  async function assetFromBlob(blob, name, kind) {
    assert(blob instanceof Blob && blob.size > 0 && blob.size <= 60 * 1024 * 1024, '影像檔案大小不正確');
    return { meta: { id: id(), kind, name, type: blob.type, size: blob.size, sha256: await sha256(blob), importedAt: now() }, blob };
  }
  function snapshotForm(x) {
    const data = new FormData($('#signoffForm'));
    x.date = String(data.get('date')); x.weather = String(data.get('weather') ?? '').trim(); x.status = String(data.get('status'));
    x.reason = String(data.get('reason') ?? '').trim(); x.scope = String(data.get('scope') ?? '').trim();
    assert(!['partial', 'inaccessible'].includes(x.status) || x.reason, '請填未完成／無法入內原因');
    assert(x.date, '請確認會勘日期');
    const role = String(data.get('role')), status = String(data.get('signerStatus'));
    const signer = { id: id(), role, group: roleGroup(role), name: String(data.get('name') ?? '').trim(), org: String(data.get('org') ?? '').trim(), title: String(data.get('title') ?? '').trim(), relation: role === 'proxy' ? String(data.get('relation') ?? '').trim() : '',
      status, reason: ['absent', 'refused'].includes(status) ? String(data.get('signerReason') ?? '').trim() : '', signedAt: now(), timeZone: zone(), source: 'live' };
    assert(status === 'signed' || signer.name, '拒簽、不在場或紙本紀錄請填姓名');
    assert(role !== 'proxy' || signer.relation, '代理人須填與住戶關係');
    if (status === 'refused') assert(signer.reason, '拒簽須填原因');
    return signer;
  }
  function openVoidForm(button, save) {
    for (const other of $('#modalBody').querySelectorAll('.signoff-void')) other.remove();
    for (const other of $('#modalBody').querySelectorAll('[data-void-signer]')) other.hidden = false;
    const form = document.createElement('form');
    form.className = 'signoff-void'; form.noValidate = true;
    form.innerHTML = '<label>作廢原因（必填）<textarea name="voidReason" rows="2" maxlength="500" required></textarea></label><p class="micro">原簽名與紀錄會保留於案件備份，簽認單改列作廢。</p><p class="signoff-void-error danger-text" role="alert" hidden></p><div class="signoff-void-actions"><button type="button" class="secondary" data-void-cancel>取消</button><button type="submit" class="primary">確認作廢</button></div>';
    button.closest('.panel').append(form); button.hidden = true;
    const field = form.elements.voidReason, error = form.querySelector('.signoff-void-error');
    field.oninput = () => { error.hidden = true; };
    form.querySelector('[data-void-cancel]').onclick = () => { form.remove(); button.hidden = false; button.focus(); };
    form.onsubmit = event => {
      event.preventDefault();
      const reason = field.value.trim();
      if (!reason) { error.textContent = '請填作廢原因；未填原因不會作廢。'; error.hidden = false; field.focus(); return; }
      save(reason);
    };
    field.focus(); form.scrollIntoView({ block: 'nearest' });
  }
  async function open(unitId, visitId, date = '') {
    let p = getProject(); assert(p, '請先選擇案件');
    if (!p.visits?.length) {
      const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const dates = [p.date, today, ...p.records.map(r => r.observedOn)].filter(v => /^\d{4}-\d{2}-\d{2}$/.test(v)).sort();
      const first = { id: id(), name: '第 1 次會勘', start: dates[0] || today, end: dates.at(-1) || today };
      await commit(next => { next.visits = [first]; for (const r of next.records) if (!r.visitId) r.visitId = first.id; });
      visitId = first.id; await render(); p = getProject();
    } else if (!p.visits.some(v => v.id === visitId)) {
      visitId = (unitId && latestSignoffVisit(p, unitId)) || p.visits.at(-1).id;
    }
    if ($('#visitSelect') && $('#visitSelect').value !== visitId) { $('#visitSelect').value = visitId; $('#visitSelect').dispatchEvent(new Event('change')); }
    context = { level: unitId ? 'unit' : 'visit', unitId, visitId, date };
    const x = selected() || (unitId ? proposedSignoff(p, unitId, visitId) : {
      id: id(), level: 'visit', visitId, date: date || new Date().toISOString().slice(0, 10), weather: '', status: 'complete', reason: '', scope: '',
      statement: { text: p.signingSettings?.statement?.attendee || '', revision: '1' },
      summary: { records: 0, photos: 0, spaces: [], inaccessible: 0, pending: 0 },
      recordsDigest: '0'.repeat(64), snapshotHash: '0'.repeat(64), signers: [], createdAt: now(), updatedAt: now()
    });
    const u = p.units.find(u => u.id === unitId), changed = x.signers.length && await signoffChanged(p, x);
    const profile = p.signingSettings?.allowProfileSignature ? await getProfileSignature() : null;
    const active = x.signers.filter(y => !y.voided);
    const defaultRole = unitId ? u?.kind === 'public' ? 'management' : 'resident' : 'contractor';
    openModal(unitId ? `${u.code} · 會勘簽認` : '本批次會同人員簽到', signoffModalHTML({ p, u, x, unitId, visitId, changed, profile, active, defaultRole }));
    const form = $('#signoffForm');
    const updateSignerMode = () => {
      const signerStatus = form.elements.signerStatus.value, signed = signerStatus === 'signed';
      form.elements.name.required = !signed;
      $('#signoffNameLabel').textContent = signed ? '姓名（選填，可直接觸控簽名）' : '姓名（此紀錄必填）';
      form.querySelector('[data-signoff-unit-reason]').hidden = !['partial', 'inaccessible'].includes(form.elements.status.value);
      form.querySelector('[data-signoff-relation]').hidden = form.elements.role.value !== 'proxy';
      form.querySelector('[data-signoff-reason]').hidden = !['refused', 'absent'].includes(signerStatus);
      form.querySelector('[data-signoff-paper]').hidden = signerStatus !== 'paper';
      form.querySelector('button[type=submit]').textContent = signed ? '交付手機開始觸控簽名' : '保存簽認紀錄';
    };
    for (const name of ['signerStatus', 'status']) form.elements[name].onchange = updateSignerMode;
    let previousGroup = roleGroup(defaultRole);
    form.elements.role.onchange = () => {
      const group = roleGroup(form.elements.role.value);
      if (previousGroup !== group) for (const key of ['name', 'org', 'title', 'relation']) form.elements[key].value = '';
      previousGroup = group;
      if (unitId) {
        const role = group === 'resident' ? form.elements.role.value : defaultRole;
        $('#quickResidentSign').textContent = role === 'resident' ? '住戶簽名（一鍵直簽）' : `住戶簽名（${SIGNER_ROLES[role]}）`;
      }
      if (form.elements.useProfile) form.elements.useProfile.checked = false;
      updateSignerMode();
    };
    updateSignerMode();
    const quickStart = async previewOpen => {
      $('#modalError').hidden = true;
      form.elements.signerStatus.value = 'signed';
      if (roleGroup(form.elements.role.value) !== 'resident') {
        form.elements.role.value = defaultRole;
        form.elements.role.onchange();
      }
      updateSignerMode();
      let draft = clone(x);
      try {
        const signer = snapshotForm(draft);
        draft = await revisedSignoff(getProject(), draft);
        closeModal(true); startHandoff(draft, signer, p, u, previewOpen);
      } catch (error) { $('#modalError').textContent = error.message; $('#modalError').hidden = false; }
    };
    if ($('#quickResidentSign')) $('#quickResidentSign').onclick = () => quickStart(false);
    if ($('#quickPreviewSign')) $('#quickPreviewSign').onclick = () => quickStart(true);
    if ($('#openResidentCopyTop')) $('#openResidentCopyTop').onclick = () => action(() => outputResidentCopy(unitId), '製作住戶留存檔');
    form.onsubmit = async event => {
      event.preventDefault();
      let draft = clone(x);
      try {
        const signer = snapshotForm(draft), file = form.elements.paper.files[0];
        draft = await revisedSignoff(getProject(), draft);
        if (['refused', 'absent'].includes(signer.status)) {
          const witness = draft.signers.find(y => y.group === 'surveyor' && y.status === 'signed' && !y.voided);
          assert(witness, '請先由鑑定人員在本版簽名，才能記錄拒簽或不在場'); signer.attestedBy = witness.id;
          if (signer.status === 'absent') assert(signer.reason, '請填不在場原因');
        }
        if (signer.status === 'signed' && form.elements.useProfile?.checked) action(async () => {
          assert(signer.group === 'surveyor' && p.signingSettings?.allowProfileSignature && profile, '預存簽名只供已啟用的鑑定人員使用');
          const asset = await assetFromBlob(profile.blob, `${signer.name || SIGNER_ROLES[signer.role]}-預存簽名.png`, 'signature');
          signer.mediaId = asset.meta.id; signer.strokes = clone(profile.strokes); signer.source = 'profile'; draft.signers.push(signer);
          await persist(draft, asset); closeModal(true); await render(); await open(unitId, visitId, date);
        });
        else if (signer.status === 'signed') { closeModal(true); startHandoff(draft, signer, p, u, false); }
        else action(async () => {
          let asset;
          if (signer.status === 'paper') { assert(file, '請拍攝或選取紙本簽章照片'); asset = await assetFromBlob(file, file.name, 'image'); signer.mediaId = asset.meta.id; }
          draft.signers.push(signer); await persist(draft, asset); closeModal(true); await render(); await open(unitId, visitId, date);
        }, '保存簽認紀錄');
      } catch (error) { $('#modalError').textContent = error.message; $('#modalError').hidden = false; }
    };
    $('#modalBody').onclick = event => {
      const fileButton = event.target.closest('[data-resident-png]');
      if (fileButton) return action(async () => {
        const project = getProject(), current = await exportSignoff(project, unitId);
        assert(current.id === x.id, '簽認內容已變更，請重新核對本戶簽認');
        const files = residentSigners(current).filter(y => y.source === 'live' && y.status === 'signed');
        const index = files.findIndex(y => y.id === fileButton.dataset.residentPng);
        assert(index >= 0, '找不到本戶有效簽名');
        const asset = await getMedia(files[index].mediaId);
        assert(asset?.blob?.type === 'image/png' && asset.blob.size, '住戶簽名影像遺失或格式錯誤');
        download(asset.blob, `${project.code}-${u.code}-${current.date}-住戶簽名-${index + 1}-${current.snapshotHash.slice(0, 8)}.png`);
      }, '下載本戶住戶簽名');
      const voidButton = event.target.closest('[data-void-signer]');
      if (voidButton) openVoidForm(voidButton, reason => action(async () => { const draft = clone(x); draft.signers.find(y => y.id === voidButton.dataset.voidSigner).voided = { at: now(), reason }; await persist(draft); closeModal(true); await render(); await open(unitId, visitId, date); }, '作廢簽認紀錄'));
      if (event.target.closest('#guildUnit')) return action(() => openGuild([unitId], 'unit'), '套用公會會勘紀錄表');
      if (event.target.closest('#blankSignoff')) action(async () => output(x, true));
      if (event.target.closest('#exportSignoff')) action(async () => output(x, false));
      if (event.target.closest('#exportResidentCopy')) action(() => outputResidentCopy(unitId), '製作住戶留存檔');
    };
  }
  async function output(x, blank) {
    const p = getProject();
    if (!blank && x.level === 'unit') x = await exportSignoff(p, x.unitId);
    const changed = !blank && await signoffChanged(p, x);
    const html = await signoffHTML(p, x, getMedia, { blank, changed });
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    openModal(blank ? '空白簽認單' : '簽認單預覽', '<p>請核對戶別、日期、聲明與簽名。列印時選 A4，關閉瀏覽器頁首頁尾。</p><div class="choice-chips"><button id="printSignoff" class="secondary">列印／另存 PDF</button><button id="downloadSignoff" class="primary">下載獨立 HTML</button><button id="downloadSignoffPng" class="secondary">下載 PNG</button></div><iframe id="signoffPreview" title="會勘簽認單預覽"></iframe>', () => URL.revokeObjectURL(url));
    $('#signoffPreview').src = url;
    $('#printSignoff').onclick = () => $('#signoffPreview').contentWindow.print();
    $('#downloadSignoff').onclick = () => download(new Blob([html], { type: 'text/html;charset=utf-8' }), `${p.code}-${x.unitId ? p.units.find(u => u.id === x.unitId).code : '批次簽到'}-會勘簽認${blank ? '-空白' : ''}.html`);
    $('#downloadSignoffPng').onclick = () => action(async () => {
      const images = await signoffPNGs(p, x, getMedia, { blank, changed });
      for (const [i, blob] of images.entries()) download(blob, `${p.code}-${x.unitId ? p.units.find(u => u.id === x.unitId).code : '批次簽到'}-會勘簽認${blank ? '-空白' : ''}${images.length > 1 ? '-第' + (i + 1) + '頁' : ''}.png`);
    }, '產生簽認單 PNG');
  }
  async function outputResidentCopy(targetUnitId) {
    const p = getProject(), u = p.units.find(item => item.id === targetUnitId); assert(u, '請先選擇戶別');
    const x = await exportSignoff(p, targetUnitId), changed = await signoffChanged(p, x), shortCode = x.snapshotHash.slice(0, 8);
    const attachment = await renderAttachment(p, async mid => (await getMedia(mid)).blob, { unitId: u.id, format: 'standard', includeEmpty: true, includeSignoffs: true, toc: false, pageStart: 1, pagePrefix: '' });
    const html = decorateResidentCopyHTML(attachment.html, p, u, x);
    const htmlBlob = new Blob([html], { type: 'text/html;charset=utf-8' }), baseName = `${p.code}-${u.code}-住戶會勘留存參考`;
    const htmlFile = new File([htmlBlob], `${baseName}.html`, { type: 'text/html' });
    let canSharePng = false, canShareHtml = false;
    try {
      canSharePng = !!navigator.share && !!navigator.canShare?.({ files: [new File([new Uint8Array([137, 80, 78, 71])], 'p.png', { type: 'image/png' })] });
      canShareHtml = !!navigator.share && !!navigator.canShare?.({ files: [htmlFile] });
    } catch {}
    const url = URL.createObjectURL(htmlBlob);
    openModal(`${u.code} · 住戶會勘留存檔`, residentCopyModalHTML(shortCode, canSharePng, canShareHtml), () => URL.revokeObjectURL(url));
    $('#residentCopyPreview').src = url;
    $('#printResidentCopy').onclick = () => $('#residentCopyPreview').contentWindow.print();
    $('#downloadResidentHtml').onclick = () => { download(htmlBlob, `${baseName}.html`); $('#residentCopyStatus').textContent = '已下載住戶留存 HTML。'; };
    const makePngs = () => residentCopyPNGs(p, x, getMedia, { changed, renderPhoto: photo => photoBlob(p, photo, true) });
    $('#downloadResidentPng').onclick = () => action(async () => {
      const images = await makePngs();
      for (const [i, blob] of images.entries()) download(blob, `${baseName}${images.length > 1 ? '-第' + (i + 1) + '頁' : ''}.png`);
      $('#residentCopyStatus').textContent = `已下載 ${images.length} 張留存 PNG。`;
    }, '產生住戶留存 PNG');
    if (canSharePng) $('#shareResidentPng').onclick = () => action(async () => {
      const images = await makePngs();
      const files = images.map((blob, i) => new File([blob], `${baseName}${images.length > 1 ? '-第' + (i + 1) + '頁' : ''}.png`, { type: 'image/png' }));
      try { await navigator.share({ files, title: `${p.code} ${u.code} 會勘留存參考` }); $('#residentCopyStatus').textContent = '已交給系統分享。'; } catch (e) { if (e?.name !== 'AbortError') throw e; }
    }, '準備分享圖檔');
    if (canShareHtml) $('#shareResidentHtml').onclick = () => action(async () => {
      try { await navigator.share({ files: [htmlFile], title: `${p.code} ${u.code} 會勘留存參考` }); $('#residentCopyStatus').textContent = '已交給系統分享。'; } catch (e) { if (e?.name !== 'AbortError') throw e; }
    }, '準備分享 HTML');
  }
  async function settings() {
    const p = getProject(), s = p.signingSettings || { statement: { resident: '', attendee: '' }, attendeePolicy: 'visit-sheet', allowProfileSignature: false };
    const existing = (p.signoffs || []).flatMap(x => x.signers.filter(y => y.group === 'surveyor' && y.status === 'signed' && y.source === 'live' && !y.voided).map(y => ({ y, x })));
    const profile = await getProfileSignature();
    openModal('會勘簽認設定', `<form id="signoffSettings"><label>住戶側聲明<textarea name="resident" rows="5" required>${esc(s.statement.resident)}</textarea></label><label>會同人員聲明<textarea name="attendee" rows="4" required>${esc(s.statement.attendee)}</textarea></label><label>會同人員簽認方式<select name="attendeePolicy"><option value="visit-sheet" ${s.attendeePolicy === 'visit-sheet' ? 'selected' : ''}>每批次每日簽到一次</option><option value="per-unit" ${s.attendeePolicy === 'per-unit' ? 'selected' : ''}>每戶重簽</option></select></label><label class="check-label"><input name="allowProfileSignature" type="checkbox" ${s.allowProfileSignature ? 'checked' : ''}>允許鑑定人員使用本裝置預存簽名</label><button class="primary" type="submit">保存簽認設定</button></form><hr><p>本裝置預存簽名：${profile ? esc(profile.updatedAt) : '尚無'}。先在本案親簽一次，再選擇下方簽名存到本裝置；其他案件可使用，但不會隨程式發布。</p>${existing.length ? `<label>選擇已親簽的鑑定人員<select id="profileSource">${existing.map(({ y }) => `<option value="${esc(y.id)}">${esc(y.name || '姓名未另填')} · ${esc(y.signedAt)}</option>`).join('')}</select></label><button id="saveSignatureProfile" class="secondary">存為本裝置預存簽名</button>` : '<p class="micro">本案尚無鑑定人員親簽。</p>'}`);
    $('#signoffSettings').onsubmit = event => { event.preventDefault(); action(async () => {
      const form = new FormData($('#signoffSettings'));
      await commit(next => { next.signingSettings = { ...next.signingSettings, statement: { resident: String(form.get('resident')).trim(), attendee: String(form.get('attendee')).trim() }, attendeePolicy: String(form.get('attendeePolicy')), allowProfileSignature: form.has('allowProfileSignature'), surveyors: next.signingSettings?.surveyors || [] }; });
      closeModal(true); await render();
    }); };
    if (existing.length) $('#saveSignatureProfile').onclick = () => action(async () => {
      const y = existing.find(({ y }) => y.id === $('#profileSource').value)?.y; assert(y, '找不到簽名來源');
      const asset = await getMedia(y.mediaId); assert(asset?.blob, '找不到簽名影像');
      await saveProfileSignature(asset.blob, y.strokes); closeModal(true); await settings();
    });
  }
  async function openGuild(ids, mode) {
    assert(ids.length, '請至少勾選一戶');
    const p = getProject(), data = await guildData(p, ids, getMedia);
    const annex = mode === 'annex', heading = annex ? '公會附件三' : '公會會勘紀錄表';
    const name = [p.code, ids.length === 1 ? data.units[0].code : `${ids.length}戶`, heading].join('-');
    const signed = data.units.filter(u => u.inks.length).length;
    const paper = data.units.filter(u => u.paper).map(u => u.code);
    const changed = data.units.filter(u => u.changed).map(u => u.code);
    const notice = [paper.length && `紙本照片需另行核對，未自動貼入：${paper.join('、')}`, changed.length && `會勘內容有變，未沿用舊簽名：${changed.join('、')}`].filter(Boolean).join('。');
    let url = '', html, sheets, resize;
    openModal(heading, `<p>${data.units.length} 戶中，${signed} 戶已套入觸控簽名。${annex ? '首頁簽章格留白，名冊依鑑定戶編號排列。' : '簽名列在「所有權人或代表人」欄。'}</p>
      ${notice ? `<p class="modal-note danger-text">${esc(notice)}</p>` : ''}
      <form id="guildForm">${guildOptionsHTML(p.signingSettings?.guild || {})}</form>
      <div class="choice-chips"><button type="button" id="guildDocx" class="primary">下載 Word</button>
      <button type="button" id="guildPrint" class="secondary">列印／另存 PDF</button><button type="button" id="guildSave" class="secondary">下載 HTML</button></div>
      <p id="guildStatus" class="micro" role="status"></p>
      <iframe id="guildPreview" title="公會表格列印預覽"></iframe>`, () => { resize?.disconnect(); if (url) URL.revokeObjectURL(url); });
    const frame = $('#guildPreview'), form = $('#guildForm'), status = $('#guildStatus');
    const controls = ['#guildDocx', '#guildPrint', '#guildSave'].map(s => $(s));
    const lock = value => controls.forEach(el => { el.disabled = value; });
    let edited = false;
    function preview(pages) {
      lock(true);
      $('#modal').scrollTop = 0;
      $('#modalBody').scrollTop = 0;
      // Some mobile WebKit views offset fixed dialogs when the case list is scrolled.
      if ($('#modal').getBoundingClientRect().top < 0) window.scrollTo(0, 0);
      if (url) URL.revokeObjectURL(url);
      sheets = pages;
      html = guildHTML(sheets);
      url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      status.textContent = '正在載入預覽…';
      frame.onload = () => {
        if (!frame.isConnected || frame.contentDocument?.URL !== url) return;
        const style = frame.contentDocument.createElement('style');
        frame.contentDocument.head.append(style);
        const scale = () => { style.textContent = `@media screen{body{zoom:${Math.min(1, Math.max(.1, (frame.clientWidth - 16) / 794))}}}`; };
        resize?.disconnect(); resize = new ResizeObserver(scale); resize.observe(frame); scale();
        if (!edited) {
          lock(false);
          status.textContent = `共 ${sheets.length} 頁。列印請選 A4、實際大小、關閉頁首頁尾。`;
        }
      };
      frame.src = url;
    }
    const options = () => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
    form.oninput = () => { edited = true; lock(true); status.textContent = '表頭有變更，請先儲存並更新預覽。'; };
    form.onsubmit = event => {
      event.preventDefault();
      action(async () => {
        const fields = options(), pages = guildSheets(data, fields, mode);
        await commit(next => { next.signingSettings = { ...(next.signingSettings || defaultSigningSettings()), guild: fields }; });
        edited = false; form.querySelector('details').open = false; preview(pages);
      }, '儲存公會表頭');
    };
    $('#guildDocx').onclick = () => { try { download(guildWord(sheets), name + '.docx'); } catch (e) { status.textContent = e.message; } };
    $('#guildPrint').onclick = () => frame.contentWindow.print();
    $('#guildSave').onclick = () => download(new Blob([html], { type: 'text/html;charset=utf-8' }), name + '.html');
    lock(true);
    preview(guildSheets(data, options(), mode));
  }
  async function selectMany() {
    const p = getProject(), units = sortedUnits(p);
    assert(units.length, '尚無戶別可匯出');
    openModal('匯出會勘紀錄表／附件三名冊', await bulkSignoffPickerHTML(p, units));
    $('#selectAllSignoffs').onclick = () => $('#bulkSignoffUnits').querySelectorAll('input').forEach(i => { i.checked = true; });
    $('#selectSignedOnly').onclick = () => $('#bulkSignoffUnits').querySelectorAll('input').forEach(i => { i.checked = i.dataset.signed === '1'; });
    $('#clearAllSignoffs').onclick = () => $('#bulkSignoffUnits').querySelectorAll('input').forEach(i => { i.checked = false; });
    for (const [selector, mode] of [['#guildAnnex', 'annex'], ['#guildUnits', 'unit']]) {
      $(selector).onclick = () => action(() => openGuild([...$('#bulkSignoffUnits').querySelectorAll('input:checked')].map(i => i.value), mode), '套用公會表格');
    }
    $('#makeBulkRoster').onclick = () => action(async () => {
      const ids = [...$('#bulkSignoffUnits').querySelectorAll('input:checked')].map(i => i.value);
      assert(ids.length, '請至少勾選一戶');
      const html = await signoffRosterHTML(p, ids, getMedia);
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      openModal(`附件三：${ids.length} 戶住戶簽名名冊`, '<p>各戶住戶簽名與日期已自動貼入對應列（未簽戶留空）。列印時選 A4，關閉瀏覽器頁首頁尾。</p><div class="choice-chips"><button id="printBulkSignoffs" class="secondary">列印／另存 PDF</button><button id="downloadBulkSignoffs" class="primary">下載 HTML</button><button id="downloadBulkPng" class="secondary">下載各頁 PNG</button></div><iframe id="signoffPreview" title="附件三住戶簽名名冊預覽"></iframe>', () => URL.revokeObjectURL(url));
      $('#signoffPreview').src = url;
      $('#printBulkSignoffs').onclick = () => $('#signoffPreview').contentWindow.print();
      $('#downloadBulkSignoffs').onclick = () => download(new Blob([html], { type: 'text/html;charset=utf-8' }), `${p.code}-附件三-住戶簽名名冊-${ids.length}戶.html`);
      $('#downloadBulkPng').onclick = () => action(async () => {
        const images = await signoffRosterPNGs(p, ids, getMedia);
        for (const [i, blob] of images.entries()) download(blob, `${p.code}-附件三-住戶簽名名冊-第${i + 1}頁.png`);
      }, '產生附件三名冊 PNG');
    }, '製作附件三住戶簽名名冊');
    $('#makeBulkSignoffs').onclick = () => action(async () => {
      const ids = [...$('#bulkSignoffUnits').querySelectorAll('input:checked')].map(i => i.value);
      assert(ids.length, '請至少勾選一戶');
      const selected = await Promise.all(ids.map(uid => exportSignoff(p, uid)));
      const parser = new DOMParser(), doc = parser.parseFromString(await signoffHTML(p, selected[0], getMedia, { changed: await signoffChanged(p, selected[0]), page: 1 }), 'text/html');
      let nextPage = doc.querySelectorAll('.sheet').length + 1;
      for (let i = 1; i < selected.length; i++) {
        const x = selected[i], page = parser.parseFromString(await signoffHTML(p, x, getMedia, { changed: await signoffChanged(p, x), page: nextPage }), 'text/html');
        for (const sheet of page.querySelectorAll('.sheet')) doc.body.append(sheet);
        nextPage = doc.querySelectorAll('.sheet').length + 1;
      }
      const html = '<!doctype html>' + doc.documentElement.outerHTML;
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      openModal(`${selected.length} 戶會勘紀錄表`, `<p>依戶別分頁。請核對各戶日期、簽名與簽後更動提示。</p><div class="choice-chips"><button id="printBulkSignoffs" class="secondary">列印／另存 PDF</button><button id="downloadBulkSignoffs" class="primary">下載 HTML</button><button id="downloadBulkPng" class="secondary">下載各戶 PNG</button></div><iframe id="signoffPreview" title="所選會勘紀錄表預覽"></iframe>`, () => URL.revokeObjectURL(url));
      $('#signoffPreview').src = url;
      $('#printBulkSignoffs').onclick = () => $('#signoffPreview').contentWindow.print();
      $('#downloadBulkSignoffs').onclick = () => download(new Blob([html], { type: 'text/html;charset=utf-8' }), `${p.code}-所選${selected.length}戶-會勘紀錄表.html`);
      $('#downloadBulkPng').onclick = () => action(async () => {
        for (const x of selected) {
          const name = p.units.find(u => u.id === x.unitId).code;
          const images = await signoffPNGs(p, x, getMedia, { changed: await signoffChanged(p, x) });
          for (const [i, blob] of images.entries()) download(blob, `${p.code}-${name}-會勘紀錄表${images.length > 1 ? '-第' + (i + 1) + '頁' : ''}.png`);
        }
      }, '產生各戶會勘紀錄表 PNG');
    }, '製作所選會勘紀錄表');
  }
  function startHandoff(draft, signer, p, u, previewOpen = false) {
    clearHandoffURLs();
    const host = $('#signoffHandoff'); overlay = host;
    host.hidden = false; $('#app').inert = true;
    host.requestFullscreen?.().catch?.(() => {});
    const unitRecords = u ? p.records.filter(r => r.unitId === u.id && r.visitId === draft.visitId) : [];
    host.innerHTML = handoffScreenHTML(p, u, draft, signer);
    host.scrollTop = 0;
    let previewLoaded = false;
    const loadPreviewImages = async () => {
      if (previewLoaded || !u) return;
      previewLoaded = true;
      for (const btn of host.querySelectorAll('.handoff-photo-btn')) {
        if (overlay !== host) return;
        const ph = unitRecords.find(r => r.id === btn.dataset.handoffRecord)?.photos.find(item => item.mediaId === btn.dataset.handoffMedia);
        if (!ph) continue;
        try {
          const blob = await photoBlob(p, ph, false);
          if (overlay !== host) return;
          const url = URL.createObjectURL(blob); handoffURLs.push(url); btn.querySelector('img').src = url;
        } catch {}
      }
    };
    const previewEl = $('#handoffUnitPreview');
    if (previewEl) {
      if (previewOpen) previewEl.open = true;
      previewEl.addEventListener('toggle', () => { if (previewEl.open) loadPreviewImages(); });
      if (previewEl.open) loadPreviewImages();
      $('#handoffGotoSign').onclick = () => $('#signoffCanvas')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      previewEl.onclick = async event => {
        const btn = event.target.closest('.handoff-photo-btn');
        const ph = btn && unitRecords.find(r => r.id === btn.dataset.handoffRecord)?.photos.find(item => item.mediaId === btn.dataset.handoffMedia);
        if (!ph) return;
        const thumbSrc = btn.querySelector('img')?.src || '';
        if (thumbSrc) $('#handoffLightboxImg').src = thumbSrc;
        $('#handoffLightboxCaption').textContent = btn.dataset.handoffCaption;
        $('#handoffLightbox').hidden = false;
        try {
          const blob = await photoBlob(p, ph, true);
          if (overlay !== host || $('#handoffLightbox').hidden) return;
          const url = URL.createObjectURL(blob); handoffURLs.push(url);
          $('#handoffLightboxImg').src = url;
        } catch {}
      };
      $('#closeHandoffLightbox').onclick = () => { $('#handoffLightbox').hidden = true; };
    }
    drawing = createSignatureDrawing($('#signoffCanvas'));
    $('#signoffClear').onclick = () => drawing.clear();
    $('#signoffSave').onclick = async () => {
      if (!drawing.valid()) { $('#signoffDrawError').textContent = '筆跡過短，請重新簽名。'; return; }
      $('#signoffSave').disabled = true;
      try {
        const blob = await drawing.png(), asset = await assetFromBlob(blob, `${signer.name || SIGNER_ROLES[signer.role]}-簽名.png`, 'signature');
        signer.mediaId = asset.meta.id; signer.strokes = drawing.data();
        await persist({ ...draft, signers: [...draft.signers, signer] }, asset); clearHandoffURLs();
        drawing.dispose(); drawing = null;
        host.innerHTML = `<div class="signoff-handoff-body signoff-saved"><h1>${signer.group === 'resident' ? '住戶簽名已保存' : '簽名已保存'}</h1><p>${u ? esc(u.code) + ' · ' : ''}請將手機交還鑑定人員。</p><button id="signoffReturn" class="primary">長按 1.5 秒：交還確認</button></div>`;
        host.scrollTop = 0;
        const button = $('#signoffReturn');
        const cancel = () => { clearTimeout(held); held = null; button.classList.remove('holding'); };
        button.onpointerdown = event => { event.preventDefault(); cancel(); button.setPointerCapture(event.pointerId); button.classList.add('holding'); held = setTimeout(async () => { cancel(); endHandoff(); await render(); await open(context.unitId, context.visitId, context.date); }, 1500); };
        button.onpointerup = button.onpointercancel = button.onlostpointercapture = cancel;
      } catch (error) { $('#signoffDrawError').textContent = error.message; $('#signoffSave').disabled = false; }
    };
    history.pushState({ surveySignoff: true }, '');
    window.addEventListener('popstate', keepHandoff);
    window.addEventListener('beforeunload', warnHandoff);
    screen.orientation?.lock?.('landscape')?.catch?.(() => {});
    navigator.wakeLock?.request?.('screen').then(lock => { if (overlay === host) host._wakeLock = lock; else lock.release(); }).catch(() => {});
  }
  function keepHandoff() { if (overlay) history.pushState({ surveySignoff: true }, ''); }
  function warnHandoff(event) { if (overlay) { event.preventDefault(); event.returnValue = ''; } }
  function endHandoff() {
    if (!overlay) return;
    clearHandoffURLs();
    drawing?.dispose(); drawing = null; overlay._wakeLock?.release?.(); overlay.hidden = true; overlay.innerHTML = ''; overlay = null; $('#app').inert = false;
    if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
    window.removeEventListener('popstate', keepHandoff); window.removeEventListener('beforeunload', warnHandoff);
  }
  return { open, output, outputResidentCopy, settings, selectMany };
}
