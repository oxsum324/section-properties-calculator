// 由 column.html 逐字抽出，勿手動分歧：本檔即 RC 柱頁主程式（原 column.html 主內嵌腳本，基準 b64b1ef5），一般 classic script，於 devlength.js 之後、forces-receive.js 之前同步載入；修改請直接改本檔，勿再內嵌回 column.html。
  function applyPanel(tab) {
    document.querySelectorAll('.section-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.subpanel').forEach(p => p.classList.toggle('active', p.dataset.panel === tab));
    document.querySelectorAll('[data-shows]').forEach(card => {
      const shows = card.dataset.shows.split(/\s+/);
      card.style.display = shows.includes(tab) ? '' : 'none';
    });
    // 計算過程卡：未勾選 showSteps 一律隱藏；勾選時依 data-shows 規則並依啟用條件
    const showStepsOn = document.getElementById('showSteps')?.checked;
    document.querySelectorAll('.steps-card').forEach(card => {
      if (!showStepsOn) { card.style.display = 'none'; return; }
      const shows = (card.dataset.shows || '').split(/\s+/);
      card.style.display = shows.includes(tab) ? '' : 'none';
    });
    if (showStepsOn && tab === 'summary') {
      const seismicOn = document.getElementById('seismicMode')?.checked;
      if (!seismicOn) { const c = document.getElementById('stepsSeismic'); if (c) c.style.display = 'none'; }
    }
    const scopeMap = { geom:'幾何', rebar:'配筋', loads:'載重', pm:'P-M 撓曲', shear:'剪力', summary:'整體' };
    // 螺箍筋卡僅圓形螺箍柱顯示；箍筋卡供矩形柱與圓形箍筋柱使用
    const ct = document.getElementById('colType')?.value;
    const isSpiralColumn = (ct === 'circle');
    const spiral = document.getElementById('spiralCard');
    const rectTie = document.getElementById('rectTieCard');
    const seisOn = document.getElementById('seismicMode')?.checked;
    const seismicDetail = document.getElementById('seismicDetailCard');
    if (spiral) spiral.style.display = (isSpiralColumn && tab === 'rebar') ? '' : 'none';
    if (rectTie) rectTie.style.display = (!isSpiralColumn && tab === 'rebar') ? '' : 'none';
    if (seismicDetail) seismicDetail.style.display = (seisOn && tab === 'rebar') ? '' : 'none';
    // 耐震載重卡僅 seismicMode 顯示
    const seisCard = document.getElementById('seismicLoadCard');
    if (seisCard && tab === 'loads') seisCard.style.display = seisOn ? '' : 'none';
    // 設計模式 + 配筋 tab：尚未有實際根數與繫筋量，先隱藏剖面示意圖
    const colSectionCard = document.getElementById('colSectionCard');
    if (colSectionCard && tab === 'rebar' && currentMode === 'design') {
      colSectionCard.style.display = 'none';
    }
    const el = document.getElementById('conclusionScope');
    if (el) el.textContent = scopeMap[tab] || '';
    if (typeof calcColumn === 'function') calcColumn();
  }
  document.querySelectorAll('.section-tabs button').forEach(btn => {
    btn.addEventListener('click', () => applyPanel(btn.dataset.tab));
  });

  // 模式切換 (設計 / 檢核)
  let currentMode = 'design';
  let adoptedColumnForceImport = null;
  let lastColumnShape = document.getElementById('colType')?.value || 'rect';

  function syncColumnShapeDimensions() {
    const type = document.getElementById('colType')?.value || 'rect';
    const circular = type === 'circle' || type === 'circleTied';
    const bEl = document.getElementById('b');
    const hEl = document.getElementById('h');
    const bLabel = document.getElementById('columnDimBLabel');
    const hGroup = document.getElementById('columnDimHGroup');
    const wasCircular = lastColumnShape === 'circle' || lastColumnShape === 'circleTied';
    if (circular) {
      if (!wasCircular && hEl) hEl.dataset.rectValue = hEl.value;
      if (bLabel) bLabel.textContent = '直徑 D (cm)';
      if (hGroup) hGroup.style.display = 'none';
      if (bEl && hEl && String(bEl.value) !== String(hEl.value)) hEl.value = bEl.value;
    } else {
      if (bLabel) bLabel.textContent = 'b (cm)';
      if (hGroup) hGroup.style.display = '';
      if (wasCircular && hEl && hEl.dataset.rectValue != null) hEl.value = hEl.dataset.rectValue;
    }
    lastColumnShape = type;
    return { type, circular, b:Number(bEl?.value), h:Number(hEl?.value) };
  }
  window.syncColumnShapeDimensions = syncColumnShapeDimensions;

  function syncDesignFields() {
    // 設計模式下：主筋根數 / 箍筋與繫筋間距與數均由系統反算自動填入 (隱藏輸入)
    // 檢核模式下：使用者自行輸入主筋號數 / 根數 / 間距
    const isCheck = (currentMode === 'check');
    const nBarEl = document.getElementById('nBar');
    if (nBarEl) nBarEl.readOnly = !isCheck;
    const hideInDesign = ['nBarFG','tieSFG','crossTieSFG','spiralSFG',
                          'manualLayoutRow','manualLayoutFields',
                          'tieOverrideRow','tieOverrideHint','crossTieNumsRow'];
    hideInDesign.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (isCheck) {
        // 還原預設顯示 (manualLayoutFields 與 spiralSFG 由其他邏輯接管)
        if (id === 'manualLayoutFields') {
          el.style.display = document.getElementById('manualLayout')?.checked ? '' : 'none';
        } else {
          el.style.display = '';
        }
      } else {
        el.style.display = 'none';
      }
    });
    // Tab 順序：設計模式採用「幾何 → 載重 → 配筋 → P-M」流程；檢核模式維持「幾何 → 配筋 → 載重 → P-M」
    const tabOrder = isCheck
      ? ['geom','rebar','loads','pm','shear','summary']
      : ['geom','loads','rebar','pm','shear','summary'];
    const tabBar = document.querySelector('.section-tabs');
    if (tabBar) {
      tabOrder.forEach(name => {
        const btn = tabBar.querySelector(`button[data-tab="${name}"]`);
        if (btn) tabBar.appendChild(btn);
      });
    }
  }
  function setColumnMode(mode, options = {}) {
    const nextMode = mode === 'check' ? 'check' : 'design';
    currentMode = nextMode;
    document.querySelectorAll('.mode-btn').forEach(b => {
      const active = b.dataset.mode === currentMode;
      b.classList.toggle('active', active);
      b.style.background = active ? 'var(--primary)' : 'var(--bg-surface)';
      b.style.color = active ? 'var(--bg-surface)' : 'var(--primary)';
    });
    document.getElementById('modeHint').textContent = (currentMode === 'design')
      ? '設計模式：給定載重，建議鋼筋配置。'
      : '檢核模式：給定配筋與載重，檢核是否合於規範。';
    const h2 = document.querySelector('#designSuggestCard h2');
    if (h2 && h2.childNodes[0]) {
      h2.childNodes[0].nodeValue =
        (currentMode === 'design') ? '設計建議 ' : '需求對比 ';
    }
    syncDesignFields();
    if (currentMode === 'check' && options.enforceCheckDefaults !== false) {
      const ml = document.getElementById('manualLayout');
      if (ml && !ml.checked) { ml.checked = true; ml.dispatchEvent(new Event('change')); }
      const to = document.getElementById('tieOverride');
      if (to && !to.checked) { to.checked = true; to.dispatchEvent(new Event('change')); }
    }
    if (options.recalculate !== false && typeof calcColumn === 'function') calcColumn();
    if (options.applyPanel !== false) {
      const activeTab = document.querySelector('.section-tabs button.active')?.dataset.tab || 'geom';
      applyPanel(activeTab);
    }
  }
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => setColumnMode(btn.dataset.mode));
  });

  // showSteps change → 重算 + 重套面板
  (function(){
    const el = document.getElementById('showSteps');
    if (el) el.addEventListener('change', () => {
      const cur = document.querySelector('.section-tabs button.active')?.dataset.tab || 'geom';
      if (typeof calcColumn === 'function') calcColumn();
      applyPanel(cur);
    });
  })();

  // tieOverride 切換 → 切換 legsX/legsY 唯讀並重算
  (function(){
    const el = document.getElementById('tieOverride');
    if (!el) return;
    el.addEventListener('change', () => {
      const override = el.checked;
      const lx = document.getElementById('legsX');
      const ly = document.getElementById('legsY');
      if (lx) lx.readOnly = !override;
      if (ly) ly.readOnly = !override;
      const hint = document.getElementById('tieOverrideHint');
      if (hint) hint.textContent = override
        ? '已切換為自由配置：規範檢核改為提示，由工程師判斷後核可。'
        : '未勾選：依規範 25.7.2.3 自動填入最少肢數 (X/Y 欄為唯讀)。';
      if (typeof calcColumn === 'function') calcColumn();
    });
  })();

  // manualLayout 切換 → 顯示/隱藏手動欄位 + 切換 nBar 唯讀 + 重算
  (function(){
    const el = document.getElementById('manualLayout');
    if (!el) return;
    function apply() {
      const on = el.checked;
      const wrap = document.getElementById('manualLayoutFields');
      if (wrap) wrap.style.display = on ? '' : 'none';
      const nBarEl = document.getElementById('nBar');
      if (nBarEl) nBarEl.readOnly = on;  // 手動模式下 nBar 由系統算出
    }
    el.addEventListener('change', () => {
      apply();
      if (typeof calcColumn === 'function') calcColumn();
    });
    [
      'nFaceB','nFaceH','cornerBundle','interiorBundle',
      'nFaceTop','nFaceBot','nFaceLeft','nFaceRight',
      'cornerBundleI','topBundle','botBundle','leftBundle','rightBundle'
    ].forEach(id => {
      const f = document.getElementById(id);
      if (f) f.addEventListener('input', () => {
        if (typeof calcColumn === 'function') calcColumn();
      });
      if (f) f.addEventListener('change', () => {
        if (typeof calcColumn === 'function') calcColumn();
      });
    });
    apply();
  })();

  // layoutMode 切換 → 顯示對稱 / 4 面欄位
  (function(){
    const sel = document.getElementById('layoutMode');
    if (!sel) return;
    function apply() {
      const mode = sel.value;
      const sym = document.getElementById('symFields');
      const ind = document.getElementById('indepFields');
      if (sym) sym.style.display = (mode === 'sym') ? '' : 'none';
      if (ind) ind.style.display = (mode === 'indep') ? '' : 'none';
    }
    sel.addEventListener('change', () => {
      apply();
      if (typeof calcColumn === 'function') calcColumn();
    });
    apply();
  })();

  // ========== 柱計算邏輯 ==========
  const $ = id => document.getElementById(id);
  const updateBondPlanes = BondConfinement.mount('column', calcColumn);
  const num = id => parseFloat($(id).value) || 0;
  const COLUMN_PROJECT_SCHEMA = 'rc-column-project-v1';
  const LEGACY_REPLAY_VERSIONS = Object.freeze(['V3.2', 'V3.3', 'V3.4', 'V3.5']);
  // V3.4 起主筋中心 = 保護層（量至箍筋外緣）＋橫向鋼筋直徑＋主筋直徑/2；此前版本為保護層＋主筋直徑/2。
  // 這些舊版檔讀入後一律揭露計算定義變更，即使摘要判定未翻轉也不得靜默換值。
  const BAR_CENTER_DEFINITION_CHANGED_VERSIONS = Object.freeze(['V3.2', 'V3.3']);
  const BAR_CENTER_DEFINITION_NOTICE = '計算定義已變更（主筋中心改為量至箍筋外緣：保護層＋箍筋直徑＋主筋直徑/2），P-M、剪力有效深度與 Mpr／Ve 等結果與舊版不同';
  const columnPreview = document.body?.hasAttribute?.('data-rc-preview') === true;
  const COLUMN_PROJECT_STORAGE_KEY = columnPreview ? 'rc.column.preview.draft' : 'rc.column.project.draft';
  const COLUMN_PROJECT_TOOL = columnPreview ? 'rc-column-pro' : 'rc-column';
  const COLUMN_PROJECT_EXCLUDED_IDS = new Set(['columnProjectFile']);
  let columnReviewResolutions = [];
  const BEAM_COLUMN_JOINT_SCHEMA = 'rc-beam-column-joint-v1';
  const BEAM_COLUMN_JOINT_STORAGE_KEY = 'rc.pendingBeamColumnJoint';
  const BEAM_COLUMN_JOINT_LABELS = {
    scwbBeamXLeft: 'X 向左梁',
    scwbBeamXRight: 'X 向右梁',
    scwbBeamYFront: 'Y 向前梁',
    scwbBeamYBack: 'Y 向後梁',
    VeBeamCapX: '梁 Mpr 控制剪力上限 X',
    VeBeamCapY: '梁 Mpr 控制剪力上限 Y'
  };

  const optNum = id => {
    const el = $(id);
    if (!el || String(el.value).trim() === '') return null;
    const v = parseFloat(el.value);
    return Number.isFinite(v) ? v : null;
  };

  function setResult(id, val, unit, digits = 2, status = null) {
    const el = $(id); if (!el) return;
    el.classList.remove('rc-pending');
    const v = el.querySelector('.value'), u = el.querySelector('.unit');
    v.textContent = (val == null || isNaN(val)) ? '—' : Number(val).toFixed(digits);
    if (u && unit !== undefined) u.textContent = unit;
    el.classList.remove('ok','warn','fail');
    if (status) el.classList.add(status);
  }
  function setCheck(id, pass, text) {
    const el = $(id); if (!el) return;
    el.classList.remove('rc-pending');
    el.querySelector('.value').textContent = text || (pass ? '✓ OK' : '✗ NG');
    el.classList.remove('ok','warn','fail');
    el.classList.add(pass === true ? 'ok' : pass === false ? 'fail' : 'warn');
  }
  function setStatusItem(id, text, status = null) {
    const el = $(id); if (!el) return;
    el.classList.remove('rc-pending');
    const v = el.querySelector('.value');
    if (v) v.textContent = text || '—';
    el.classList.remove('ok','warn','fail');
    if (status) el.classList.add(status);
  }
  function markAllResultsPending() {
    document.querySelectorAll('.result-item').forEach(el => el.classList.add('rc-pending'));
  }

  window.lastBeamColumnJointImport = null;

  function formatBeamJointImportNumber(value, digits = 4) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Number(n.toFixed(digits)).toString();
  }

  function setBeamJointImportField(id, value) {
    const el = $(id);
    const formatted = formatBeamJointImportNumber(value);
    if (!el || formatted == null) return false;
    el.value = formatted;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function showBeamColumnJointImportNotice(message, status = 'ok') {
    const note = document.createElement('div');
    note.textContent = message;
    note.style.cssText = `position:fixed;top:10px;right:10px;z-index:9999;background:${status === 'fail' ? 'var(--hy-danger-100)' : 'var(--hy-success-100)'};color:${status === 'fail' ? 'var(--hy-red-deep)' : 'var(--hy-success)'};border:1px solid ${status === 'fail' ? 'var(--hy-danger)' : 'var(--hy-success)'};padding:10px 14px;border-radius:var(--radius-lg);font-size:var(--fs-sm);box-shadow:var(--shadow-md);max-width:min(420px,calc(100vw - 20px));`;
    document.body.appendChild(note);
    setTimeout(() => note.remove(), status === 'fail' ? 6000 : 5000);
  }

  function showColumnProjectStatus(message, status = 'ok') {
    const el = $('projectFileStatus');
    if (el) {
      el.textContent = message || '';
      el.style.color = ['error', 'fail'].includes(status) ? 'var(--danger)' : (status === 'warn' ? 'var(--warn)' : 'var(--text-light)');
    }
    if (message) showBeamColumnJointImportNotice(message, ['error', 'fail'].includes(status) ? 'fail' : 'ok');
  }

  // 幾何失敗的試算沒有 colLast；候選僅暫存於工作頁，套用後仍走正式檢核。
  let columnBlockedDesignSearch = null;

  function renderColumnRebarDesignCandidates(result) {
    const host = $('columnRebarDesignCandidates');
    if (!host) return;
    if (currentMode !== 'design') {
      host.style.display = 'none';
      host.innerHTML = '';
      return;
    }
    host.style.display = '';
    const candidates = result?.candidates || [];
    if (!candidates.length) {
      const reason = window.RCUI?.escapeHtml
        ? window.RCUI.escapeHtml(result?.reason || '尚無容量式候選。')
        : '尚無容量式候選。';
      host.innerHTML = `<div data-ui="notice" data-ui-tone="warning"><strong>未找到可直接套用方案</strong><br>${reason}。可調整柱寬、柱深、保護層、材料或載重後再計算。</div>`;
      return;
    }
    const candidateType = window.colLast?.colType || $('colType')?.value || 'rect';
    const circular = candidateType === 'circle' || candidateType === 'circleTied';
    const rows = candidates.map((candidate, index) => `
      <tr>
        <td data-ui-align="center">${index + 1}</td>
        <td>${candidate.nBar}-${candidate.barNo}</td>
        <td data-ui-align="center">${circular ? '圓周均布' : candidate.nSide}</td>
        <td data-ui-align="center">${circular ? `淨距 ${candidate.clear.toFixed(1)} cm` : (candidate.bundle > 1 ? `×${candidate.bundle} 束筋` : '單筋')}</td>
        <td>${candidate.transverse ? (circular ? `${candidateType === 'circle' ? '螺箍筋' : '圓形閉合箍筋'} ${candidate.transverse.hoopNo} @ ${candidate.transverse.spacing} cm` : `${candidate.transverse.tieNo} @ ${candidate.transverse.spacing} cm；X/Y 繫筋 ${candidate.transverse.nCrossTieX}/${candidate.transverse.nCrossTieY}`) : '—'}</td>
        <td data-ui-align="numeric">${candidate.Ast.toFixed(2)} / ${(candidate.rhog * 100).toFixed(2)}%</td>
        <td data-ui-align="numeric">${candidate.pmUtilization.toFixed(3)} / ${candidate.transverse?.utilization?.toFixed(3) || '—'}</td>
        <td data-ui-align="center"><button type="button" class="column-design-apply" data-candidate-index="${index}" data-ui-button="primary">套用並檢核</button></td>
      </tr>`).join('');
    host.innerHTML = `
      <div data-ui="candidate-intro">${circular ? '圓柱' : '矩形柱'}整體配筋候選依主筋量、橫向筋量、擁擠程度與利用率排序；每列已預先通過雙軸 P–M、配筋率、${circular ? '圓周淨距' : '排內配置與側撐'}、兩向剪力、Av,min、斷面上限、間距及耐震圍束量。套用後仍由正式流程重算；錨定、搭接、首支箍筋、ℓo 外間距及施工圖維持正式／人工複核。候選只留在工作頁。</div>
      <div data-ui="scroll-region">
        <table data-ui-table="candidates">
          <thead><tr data-ui-row="header"><th>#</th><th>主筋</th><th>${circular ? '主筋配置' : '每邊位置數'}</th><th>${circular ? '圓周淨距' : '配置'}</th><th>${circular ? '橫向筋' : '箍筋／繫筋'}</th><th>Ast / ρg</th><th>P–M / 橫向利用率</th><th>操作</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function applyColumnRebarCandidate(index) {
    const candidate = (window.colLast?.designSearch || columnBlockedDesignSearch)?.candidates?.[Number(index)];
    if (!candidate) return false;
    const candidateType = window.colLast?.colType || $('colType')?.value || 'rect';
    const circular = candidateType === 'circle' || candidateType === 'circleTied';
    const values = circular ? {
      barNo:candidate.barNo,
      faceBarNo:candidate.barNo,
      nBar:candidate.nBar,
      nCrossTieX:0,
      nCrossTieY:0,
      legsX:2,
      legsY:2,
      ...(candidateType === 'circle'
        ? { spiralBar:candidate.transverse?.hoopNo, spiralS:candidate.transverse?.spacing }
        : { tieNo:candidate.transverse?.hoopNo, tieS:candidate.transverse?.spacing }),
    } : {
      barNo:candidate.barNo,
      faceBarNo:candidate.barNo,
      layoutMode:'sym',
      nFaceB:candidate.nSide,
      nFaceH:candidate.nSide,
      cornerBundle:candidate.bundle,
      interiorBundle:candidate.bundle,
      nBar:candidate.nBar,
      tieNo:candidate.transverse?.tieNo,
      crossTieNo:candidate.transverse?.crossTieNo,
      tieS:candidate.transverse?.spacing,
      crossTieS:candidate.transverse?.spacing,
      nCrossTieX:candidate.transverse?.nCrossTieX,
      nCrossTieY:candidate.transverse?.nCrossTieY,
    };
    Object.entries(values).forEach(([id, value]) => {
      const el = $(id);
      if (el && value != null) el.value = value;
    });
    setColumnMode('check');
    showColumnProjectStatus(`已套用容量式柱配筋候選 ${Number(index) + 1}，並切換至正式檢核模式。`);
    return true;
  }
  window.applyColumnRebarCandidate = applyColumnRebarCandidate;

  document.addEventListener('click', event => {
    const button = event.target.closest?.('.column-design-apply');
    if (button) applyColumnRebarCandidate(button.dataset.candidateIndex);
  });

  const columnProjectStorage = window.RCProjectStorage.createManager({
    documentRef: document,
    getElement: $,
    excludedIds: COLUMN_PROJECT_EXCLUDED_IDS,
    storageKey: COLUMN_PROJECT_STORAGE_KEY,
    fallbackBase: 'RC柱專案',
    normalizeProjectFieldValue: value => window.RCUI.normalizeProjectFieldValue(value)
  });

  function collectColumnProjectData() {
    if (!BondConfinement.readyFor($('fy').value)) throw new Error(BondConfinement.message());
    if (typeof calcColumn === 'function') calcColumn();
    const fields = columnProjectStorage.collectFields();
    if (!fields.bondPlaneData?.value) delete fields.bondPlaneData;
    const bannerText = $('bannerStatus')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const payload = {
      schema: COLUMN_PROJECT_SCHEMA,
      tool: COLUMN_PROJECT_TOOL,
      toolTitle: '柱 Column 設計／檢核',
      appVersion: 'V3.6',
      savedAt: new Date().toISOString(),
      mode: currentMode,
      activeTab: document.querySelector('.section-tabs button.active')?.dataset.tab || 'geom',
      metadata: {
        projectName: window.RCUI.normalizeProjectFieldValue($('projName')?.value),
        projectNo: window.RCUI.normalizeProjectFieldValue($('projNo')?.value),
        designer: window.RCUI.normalizeProjectFieldValue($('projDesigner')?.value)
      },
      forceImport: serializeColumnForceImport(),
      reviewResolutions: serializeColumnReviewResolutions(),
      fields,
      summary: {
        banner: bannerText,
        manualReviewItems: collectColumnManualReviewItems(window.colLast || {})
      }
    };
    return window.RCReportFingerprint.withProjectCalculationFingerprint(payload, { ignoredKeys: ['activeTab'] });
  }

  function columnProjectFilename(payload) {
    return columnProjectStorage.buildFilename(payload);
  }

  function downloadColumnProjectFile() {
    if (!BondConfinement.allowOutput($('fy').value, showColumnProjectStatus)) return null;
    try {
      const payload = collectColumnProjectData();
      const filename = columnProjectStorage.downloadJson(payload);
      showColumnProjectStatus(`已下載柱專案檔：${filename}`);
      return payload;
    } catch (err) {
      console.error('column project save failed', err);
      showColumnProjectStatus('柱專案檔存檔失敗，請查看瀏覽器主控台。', 'fail');
      return null;
    }
  }

  function normalizeColumnProjectPayload(raw) {
    // V3.2／V3.3 舊檔：以原版本驗證存檔指紋後依 V3.4 重新計算；版本正規化與舊版判定見 shared/project-replay.js
    const payload = window.RCProjectReplay.validateLegacyProjectSource(raw, {
      expectedSchema: COLUMN_PROJECT_SCHEMA,
      expectedToolId: COLUMN_PROJECT_TOOL,
      expectedVersion: 'V3.6',
      legacyVersions: LEGACY_REPLAY_VERSIONS,
      sourceKey: 'fields',
      fingerprintOptions: { ignoredKeys: ['activeTab'] }
    });
    const type = String(payload.fields?.colType?.value || 'rect');
    const circular = type === 'circle' || type === 'circleTied';
    const bValue = payload.fields?.b?.value;
    if (circular && bValue != null && payload.fields?.h && String(payload.fields.h.value) !== String(bValue)) {
      const migrated = {
        ...payload,
        fields:{
          ...payload.fields,
          h:{ ...payload.fields.h, value:String(bValue) },
        },
      };
      return window.RCReportFingerprint.withProjectCalculationFingerprint(migrated, { ignoredKeys:['activeTab'] });
    }
    return payload;
  }

  function setColumnProjectControl(id, saved) {
    return columnProjectStorage.setControl(id, saved);
  }

  let restoringColumnFields = false;
  function applyColumnProjectData(raw, options = {}) {
    const payload = normalizeColumnProjectPayload(raw);
    return BondConfinement.replay(payload, $('fy').value, () => applyColumnProjectDataFields(payload, options));
  }

  function applyColumnProjectDataFields(payload, options) {
    const previous = options.skipReplayCheck ? null : collectColumnProjectData();
    setColumnMode(payload.mode, { enforceCheckDefaults: false, recalculate: false, applyPanel: false });
    let applied = 0;
    $('bondPlaneData').value = '';
    restoringColumnFields = true;
    try {
      Object.entries(payload.fields).forEach(([id, saved]) => {
        if (setColumnProjectControl(id, saved)) applied += 1;
      });
    } finally {
      restoringColumnFields = false;
    }
    restoreColumnForceImport(payload.forceImport);
    restoreColumnReviewResolutions(payload.reviewResolutions);
    syncDesignFields();
    if (typeof calcColumn === 'function') calcColumn();
    const tab = ['geom','rebar','loads','pm','shear','summary'].includes(payload.activeTab) ? payload.activeTab : 'geom';
    applyPanel(tab);
    let replay = null;
    if (!options.skipReplayCheck) {
      try {
        // 現行版嚴格比對指紋；舊版須輸入逐欄重現，僅結果不同時以 V3.4 結果接受並揭露
        replay = window.RCProjectReplay.reconcileProjectCalculationReplay(payload, collectColumnProjectData(), {
          legacyVersions: LEGACY_REPLAY_VERSIONS,
          sourceKey: 'fields',
          fingerprintOptions: { ignoredKeys: ['activeTab'] }
        });
      } catch (error) {
        applyColumnProjectDataFields(previous, { silent: true, skipReplayCheck: true });
        throw error;
      }
    }
    if (!options.silent && replay) {
      const notice = window.RCProjectReplay.describeProjectCalculationReplay(replay, {
        sourceLabel: options.sourceLabel || '柱專案檔',
        applied
      });
      if (replay.legacy && BAR_CENTER_DEFINITION_CHANGED_VERSIONS.includes(replay.sourceVersion)) {
        // 摘要判定相同時共用文字為「並重現計算」；主筋定義已變，數值必然不同，改稱重新計算以免誤認為逐值重現
        const lead = notice.message.replace('並重現計算：', `並依 ${replay.currentVersion} 重新計算：`);
        showColumnProjectStatus(`${lead}｜${replay.sourceVersion} → ${replay.currentVersion}：${BAR_CENTER_DEFINITION_NOTICE}`, ['error', 'fail'].includes(notice.status) ? notice.status : 'warn');
      } else if (replay.legacy) {
        showColumnProjectStatus(notice.message.replace('並重現計算', '並重新計算') + '｜受拉搭接與 §10.7.1.3 圍束已依 V3.6 重算。', 'warn');
      } else {
        showColumnProjectStatus(notice.message, notice.status);
      }
    } else if (!options.silent) {
      const source = options.sourceLabel || '柱專案檔';
      const name = window.RCUI.normalizeProjectFieldValue(payload.metadata?.projectName)
        || window.RCUI.normalizeProjectFieldValue(payload.metadata?.projectNo)
        || '未命名專案';
      showColumnProjectStatus(`已讀取${source}並重現計算：${name}，套用 ${applied} 個欄位｜計算指紋 ${payload.calculationFingerprint}`);
    }
    return { payload, applied, replay };
  }

  async function loadColumnProjectFile(file) {
    if (!file) return null;
    try {
      const text = await columnProjectStorage.readProjectFile(file);
      return await applyColumnProjectData(text, { sourceLabel: '柱專案檔' });
    } catch (err) {
      console.error('column project load failed', err);
      showColumnProjectStatus(`柱專案檔讀取失敗，已保留原輸入：${err?.message || '檔案格式或版本不符。'}`, 'fail');
      return null;
    }
  }

  function saveColumnProjectDraft() {
    if (!BondConfinement.allowOutput($('fy').value, showColumnProjectStatus)) return null;
    try {
      const payload = collectColumnProjectData();
      columnProjectStorage.writeDraft(payload);
      const name = columnProjectStorage.projectDisplayName(payload);
      showColumnProjectStatus(`已暫存到此瀏覽器：${name}`);
      return payload;
    } catch (err) {
      console.error('column project draft save failed', err);
      showColumnProjectStatus('瀏覽器暫存失敗，可能是儲存空間或隱私模式限制。', 'fail');
      return null;
    }
  }

  function loadColumnProjectDraft() {
    const onError = err => {
      showColumnProjectStatus(`瀏覽器暫存讀取失敗，已保留原輸入：${err?.message || '檔案格式或版本不符。'}`, 'fail');
      return null;
    };
    try {
      const raw = columnProjectStorage.readDraft();
      if (!raw) {
        showColumnProjectStatus('此瀏覽器目前沒有柱專案暫存。', 'fail');
        return null;
      }
      const result = applyColumnProjectData(raw, { sourceLabel: '瀏覽器暫存' });
      return result?.catch?.(onError) ?? result;
    } catch (err) {
      return onError(err);
    }
  }

  function bindColumnProjectStorage() {
    $('btnSaveProject')?.addEventListener('click', downloadColumnProjectFile);
    $('btnLoadProject')?.addEventListener('click', () => $('columnProjectFile')?.click());
    $('btnSaveDraft')?.addEventListener('click', saveColumnProjectDraft);
    $('btnLoadDraft')?.addEventListener('click', loadColumnProjectDraft);
    $('columnProjectFile')?.addEventListener('change', event => {
      const file = event.target.files && event.target.files[0];
      loadColumnProjectFile(file).finally(() => { event.target.value = ''; });
    });
  }

  function applyBeamColumnJointImport() {
    const qp = new URLSearchParams(location.search);
    if (qp.get('beamJoint') !== '1') return null;
    let payload = null;
    try {
      const raw = localStorage.getItem(BEAM_COLUMN_JOINT_STORAGE_KEY);
      if (!raw) {
        showBeamColumnJointImportNotice('未找到梁頁送出的接頭資料；請由梁工具重新送出。', 'fail');
        return null;
      }
      payload = JSON.parse(raw);
    } catch (err) {
      console.error('beam-column joint import parse failed', err);
      showBeamColumnJointImportNotice('梁柱接頭資料格式無法讀取，請由梁工具重新送出。', 'fail');
      return null;
    }
    if (!payload || payload.schema !== BEAM_COLUMN_JOINT_SCHEMA || !payload.columnFields) {
      showBeamColumnJointImportNotice('梁柱接頭資料版本不符，請由梁工具重新送出。', 'fail');
      return null;
    }
    const seismicEl = $('seismicMode');
    if (seismicEl && !seismicEl.checked) {
      seismicEl.checked = true;
      seismicEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const applied = [];
    Object.entries(payload.columnFields).forEach(([id, value]) => {
      if (setBeamJointImportField(id, value)) applied.push(`${BEAM_COLUMN_JOINT_LABELS[id] || id}=${formatBeamJointImportNumber(value, 2)}`);
    });
    window.lastBeamColumnJointImport = payload;
    localStorage.removeItem(BEAM_COLUMN_JOINT_STORAGE_KEY);
    showBeamColumnJointImportNotice(`已匯入梁柱接頭資料：${payload.targetLabel || '梁端'}；${applied.join('，')}`);
    return payload;
  }

  window.applyBeamColumnJointImport = applyBeamColumnJointImport;
  window.collectColumnProjectData = collectColumnProjectData;
  window.applyColumnProjectData = applyColumnProjectData;
  window.saveColumnProjectDraft = saveColumnProjectDraft;
  window.loadColumnProjectDraft = loadColumnProjectDraft;
  window.downloadColumnProjectFile = downloadColumnProjectFile;
  window.serializeColumnReviewResolutions = serializeColumnReviewResolutions;
  window.confirmColumnReviewResolution = confirmColumnReviewResolution;
  window.reopenColumnReviewResolution = reopenColumnReviewResolution;

  // === 規範 25.7.2.3 / 18.4.5.2 縱筋橫向支撐 ===
  // face   : 該邊邊長 (cm)
  // nSide  : 該邊位置數 (含兩端角隅；束筋仍視為一個位置)
  // c      : 保護層 (cm，混凝土表面量至箍筋外緣)
  // tieDb  : 箍筋直徑 (cm)
  // dbEq   : 主筋等效直徑 (束筋: √n·db；單根: db)
  // isSeismic : 是否啟用 SMRF (規範 18.4.5.2)
  function lateralSupportCheck(face, nSide, c, tieDb, dbEq, isSeismic, hxLimit = 35, requireEveryBarSupport = false) {
    const hxLimitUse = isSeismic ? (Number.isFinite(hxLimit) ? hxLimit : 35) : null;
    if (nSide <= 2) {
      return { ok: true, legsMin: 2, pitch: 0, unsupClear: 0, hx: 0,
               crossTies: 0, okClear: true, okHx: true, hxLimit: hxLimitUse,
               requireEveryBarSupport,
               detail: '每側 2 個位置 → 角筋直接由箍筋彎角支撐' };
    }
    // pitch 為相鄰位置中心距，使用 db_eq 扣除位置寬度
    const pitch = (face - 2*c - 2*tieDb - dbEq) / (nSide - 1);
    const nMid = nSide - 2;
    // 18.4.5.2(f) 觸發時，每一周邊縱筋或束筋皆需由箍筋轉角或繫筋彎轉段側撐。
    const crossTies = requireEveryBarSupport ? nMid : Math.ceil(nMid / 2);
    const legsMin = 2 + crossTies;
    const unsupClear = requireEveryBarSupport ? 0 : ((nMid <= 1) ? 0 : Math.max(0, pitch - dbEq));
    const okClear = requireEveryBarSupport ? true : unsupClear <= 15;
    const hx = requireEveryBarSupport ? pitch : ((nMid <= 1) ? pitch : 2 * pitch);
    const okHx = isSeismic ? (hx <= hxLimitUse + 1e-6) : true;
    return { ok: okClear && okHx, legsMin, pitch, unsupClear, hx,
             crossTies, okClear, okHx, hxLimit: hxLimitUse, requireEveryBarSupport };
  }

  function seismicLongBarSpacingLimit(fy, db) {
    const factor = fy <= 4200 ? 6 : (fy <= 5000 ? 5.5 : 5);
    const label = fy <= 4200 ? 'fy≤4200 → 6db' : (fy <= 5000 ? 'fy≤5000 → 5.5db' : 'fy>5000 → 5db');
    return { factor, limit: factor * db, label };
  }

  function seismicSoLimit(hx) {
    if (!(Number.isFinite(hx) && hx > 0)) {
      return { hx: null, raw: 15, limit: 15, label: 'hx 不適用，so=15 cm' };
    }
    const raw = 10 + (35 - hx) / 3;
    const limit = Math.max(10, Math.min(15, raw));
    return { hx, raw, limit, label: 'so=max(10,min(15,10+(35−hx)/3))' };
  }

  function maxFinite(values) {
    const nums = values.filter(v => Number.isFinite(v));
    return nums.length ? Math.max(...nums) : null;
  }

  function seismicHxForColumn({ colType, b, h, cover, transverseDb, dbLong, nBar, lsTop, lsBot, lsLeft, lsRight }) {
    if (colType === 'rect') {
      return maxFinite([lsTop?.hx, lsBot?.hx, lsLeft?.hx, lsRight?.hx]);
    }
    if (colType === 'circle' || colType === 'circleTied') {
      const rLong = Math.max(0, b / 2 - cover - transverseDb - dbLong / 2);
      return nBar > 1 && rLong > 0 ? 2 * rLong * Math.sin(Math.PI / nBar) : null;
    }
    return null;
  }

  function seismicHoopSpacingLimit({ colType, b, h, fy, dbLong, hx }) {
    const minDim = (colType === 'circle' || colType === 'circleTied') ? b : Math.min(b, h);
    const dbLimit = seismicLongBarSpacingLimit(fy, dbLong);
    const so = seismicSoLimit(hx);
    const limit = Math.min(minDim / 4, dbLimit.limit, so.limit);
    const parts = [
      `最小尺度/4=${(minDim / 4).toFixed(2)}`,
      `${dbLimit.label}=${dbLimit.limit.toFixed(2)}`,
      `so=${so.limit.toFixed(2)}`
    ];
    return { limit, minDim, dbLimit, so, parts, reason: parts.join('；') };
  }

  function confinementDemand({ Ag, Ach, fc, fyt, PuKgf, nl, circular }) {
    const valid = Ach > 0 && fyt > 0 && Ag > Ach;
    if (!valid) {
      return { req: NaN, highTrigger: false, kf: NaN, kn: NaN, parts: {} };
    }
    const kf = Math.max(1.0, fc / 1750 + 0.6);
    const kn = (!circular && nl > 2) ? nl / (nl - 2) : 1.0;
    const highTrigger = PuKgf > 0.3 * Ag * fc || fc > 700;
    if (circular) {
      const d = 0.45 * (Ag / Ach - 1) * fc / fyt;
      const e = 0.12 * fc / fyt;
      const f = 0.35 * PuKgf * kf / (fyt * Ach);
      return { req: highTrigger ? Math.max(d, e, f) : Math.max(d, e), highTrigger, kf, kn, parts: { d, e, f } };
    }
    const a = 0.3 * (Ag / Ach - 1) * fc / fyt;
    const bTerm = 0.09 * fc / fyt;
    const cTerm = 0.2 * PuKgf * kf * kn / (fyt * Ach);
    return { req: highTrigger ? Math.max(a, bTerm, cTerm) : Math.max(a, bTerm), highTrigger, kf, kn, parts: { a, b: bTerm, c: cTerm } };
  }

  // 將 P-M 圖以「應變相容法」計算：給定中性軸 c，求 (Pn, Mn)
  // 對矩形雙層配筋柱：等距分布主筋 nBar 顆於 4 邊
  // === 圓形斷面：圓弓形封閉解析積分 ===
  // D: 外徑(cm)；c: 中性軸至壓力面距離(cm)；bars: [{y, As}] (y = 壓力面起算深度)
  // 圓柱 P-M 點：壓力區為圓弓形，採封閉解析積分（非數值條帶）。
  // 推導 (y 為自壓力面量起的深度；R = D/2)：
  //   弓形面積  A_seg = R²·acos((R−a)/R) − (R−a)·√(2Ra − a²)
  //   對圓心一次矩 S_seg = ∫ 2·ξ·√(R²−ξ²) dξ |_(R−a)^R = (2/3)·(2Ra − a²)^(3/2)
  //                      (S_seg 沿壓力面方向為正)
  // 端點驗算：a = R → A = πR²/2 ✓；a = 2R → A = πR² ✓
  function calcPMPointCircle(c, D, fc, fy, bars, beta1) {
    // 委派共用模組 shared/pmsection.js（圓弓形封閉解析積分；已對全 c 掃描逐點驗證與本式 bit 級一致）
    return PMSection.pointCircle(c, { shape: 'circle', D, bars }, { fc, fy, beta1, Es: ES });
  }

  // 設計模式整體候選逐一試算的橫向鋼筋號數（同 shared/column-transverse-designer.js DEFAULT_BARS）
  const CANDIDATE_TRANSVERSE_BARS = Object.freeze(['#3', '#4', '#5']);

  // 主筋中心至混凝土表面距離 = 保護層 + 橫向鋼筋直徑 + 主筋直徑/2
  // 本頁「保護層 cover」一律指混凝土表面量至箍筋／螺箍筋外緣（與搭接、hx、Ach、配筋可容根數同一定義）。
  // 依據：112 年混凝土結構設計規範第 2 章名詞定義「規定混凝土保護層」（量至鋼筋最外層表面）；20.5.1 解說：
  // 橫向鋼筋圍繞主筋時量至箍筋、繫筋或螺箍筋之較外側邊緣（結構混凝土施工規範 5.6.1 解說同）。量測位置僅見於解說。
  // 橫向鋼筋直徑由頁面箍筋／螺箍筋號數取得，不得省略或自設預設值。
  function longBarCenterInset(cover, transverseDb, db) {
    const c = Number(cover), t = Number(transverseDb), d = Number(db);
    if (!Number.isFinite(c) || !Number.isFinite(t) || t <= 0 || !Number.isFinite(d) || d <= 0) {
      throw new Error(`主筋位置需要有限的保護層，橫向鋼筋直徑與主筋直徑須為有限且大於 0 的值（cover=${cover}, transverseDb=${transverseDb}, db=${db}）`);
    }
    return c + t + d / 2;
  }

  // 僅檢查輸入／配置的幾何可行性，不修正尺寸、座標或任何強度公式。
  function columnBarGeometryError(colType, b, h, cover, transverseDb, db, layout = null, nBar = 0) {
    const dims = colType === 'rect' ? [b, h] : [b];
    if (!dims.every(v => Number.isFinite(v) && v > 0) || !Number.isFinite(cover) || cover < 0) {
      return '斷面尺寸須為正值，保護層須為非負值。';
    }
    const inset = longBarCenterInset(cover, transverseDb, db);
    // 1e-9 cm 僅涵蓋十進位輸入相等時的浮點誤差，避免零半徑被算成極小正值。
    if (inset >= Math.min(...dims) / 2 - 1e-9) return '主筋中心內縮量須小於斷面最小半邊／半徑，主筋無法排入。';
    if (colType !== 'rect') {
      const r = b / 2 - inset;
      if (nBar > 1 && 2 * r * Math.sin(Math.PI / nBar) < db - 1e-9) return '圓周主筋互相重疊，主筋無法排入。';
    } else if (layout) {
      const positions = getRebarPositions(layout, b, h, cover, transverseDb);
      for (let i = 0; i < positions.length; i++) {
        const p = positions[i];
        if (p.x - p.db / 2 < 0 || p.x + p.db / 2 > b || p.y - p.db / 2 < 0 || p.y + p.db / 2 > h) {
          return '主筋超出混凝土斷面，主筋無法排入。';
        }
        for (let j = 0; j < i; j++) {
          const q = positions[j];
          // 1e-9 cm 僅排除束筋相切座標的浮點誤差，不是規範淨距容許差。
          if (Math.hypot(p.x - q.x, p.y - q.y) < (p.db + q.db) / 2 - 1e-9) {
            return '主筋互相重疊，主筋無法排入。';
          }
        }
      }
    }
    return '';
  }

  function blockColumnGeometry(message) {
    columnBlockedDesignSearch = null;
    window.columnGeometryError = message;
    document.querySelector('[data-bond-confinement]').hidden = true;
    window.colLast = null;
    window.lastColumnReportConfig = null;
    pmCurve = []; pmCurveY = [];
    document.querySelectorAll('.result-item .value').forEach(el => { el.textContent = '—'; });
    document.querySelectorAll('.steps-card').forEach(el => { el.style.display = 'none'; });
    ['colSectionCanvas', 'pmCanvas', 'pmCanvasY'].forEach(id => {
      const cv = $(id);
      if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
    });
    if ($('colSectionHint')) $('colSectionHint').textContent = '幾何不成立，未繪製斷面。';
    if ($('bannerKey')) $('bannerKey').textContent = '';
    if ($('columnRebarDesignCandidates')) $('columnRebarDesignCandidates').textContent = '';
    updateColumnAttachmentReadiness(null);
    const error = $('columnGeometryError');
    if (error) { error.hidden = false; error.textContent = `幾何錯誤：${message} 已停止計算及計算書輸出。`; }
    const banner = $('bannerStatus');
    if (banner) { banner.className = 'banner-status fail'; banner.textContent = `幾何錯誤：${message} 已停止計算。`; }
  }

  // 圓形斷面：均勻分布鋼筋於圓周（半徑 = R − cover − 橫向鋼筋 db − 主筋 db/2）
  function buildBarsCircle(D, cover, nBar, ab, db, transverseDb) {
    const R = D / 2;
    const r = R - longBarCenterInset(cover, transverseDb, db);
    const bars = [];
    for (let i = 0; i < nBar; i++) {
      // 角度 θ：第 0 根置於壓力面 (θ=0 → y=0)；其餘均布
      const theta = (2 * Math.PI * i) / nBar;
      // 自壓力面的深度 y = R − r·cos(θ)
      const y = R - r * Math.cos(theta);
      bars.push({ y, As: ab });
    }
    return bars;
  }

  function calcPMPoint(c, b, h, fc, fy, bars, beta1) {
    // 委派共用模組 shared/pmsection.js（單軸矩形應變相容；已對全 c 掃描逐點驗證與本式 bit 級一致）
    return PMSection.point(c, { b, h, bars }, { fc, fy, beta1, Es: ES });
  }

  // === 通用配筋 layout 模型 ===
  //   layout = {
  //     topN, botN, leftN, rightN  : 各面位置數 (含 2 角)
  //     cornerBundle               : 4 角共用束筋數
  //     topBundle, botBundle, leftBundle, rightBundle : 各面內部 (邊上中段) 束筋數
  //   }
  function makeLayoutSym(nFaceB, nFaceH, cb, ib) {
    return {
      topN: nFaceB, botN: nFaceB, leftN: nFaceH, rightN: nFaceH,
      cornerBundle: cb, topBundle: ib, botBundle: ib, leftBundle: ib, rightBundle: ib,
      cornerAb: 0, cornerDb: 0, faceAb: 0, faceDb: 0
    };
  }
  function makeLayoutIndep(nT, nB, nL, nR, cb, tb, bb, lb, rb) {
    return {
      topN: nT, botN: nB, leftN: nL, rightN: nR,
      cornerBundle: cb, topBundle: tb, botBundle: bb, leftBundle: lb, rightBundle: rb,
      cornerAb: 0, cornerDb: 0, faceAb: 0, faceDb: 0
    };
  }
  function attachBarSize(L, cornerAb, cornerDb, faceAb, faceDb) {
    L.cornerAb = cornerAb; L.cornerDb = cornerDb;
    L.faceAb = faceAb;     L.faceDb = faceDb;
    return L;
  }
  function rotateLayoutForY(L) {
    // 旋轉 90°：top↔left, bot↔right (用於 Y 向 PM 計算)
    return {
      topN: L.leftN, botN: L.rightN, leftN: L.topN, rightN: L.botN,
      cornerBundle: L.cornerBundle,
      topBundle: L.leftBundle, botBundle: L.rightBundle,
      leftBundle: L.topBundle, rightBundle: L.botBundle,
      cornerAb: L.cornerAb, cornerDb: L.cornerDb,
      faceAb: L.faceAb, faceDb: L.faceDb
    };
  }
  function layoutTotalBars(L) {
    return 4 * L.cornerBundle
      + Math.max(0, L.topN - 2) * L.topBundle
      + Math.max(0, L.botN - 2) * L.botBundle
      + Math.max(0, L.leftN - 2) * L.leftBundle
      + Math.max(0, L.rightN - 2) * L.rightBundle;
  }
  function layoutMaxBundle(L) {
    return Math.max(L.cornerBundle, L.topBundle, L.botBundle, L.leftBundle, L.rightBundle);
  }

  // 將單一束筋錨點展開成個別主筋位置
  //  - 面內部 (top/bot/left/right)：沿垂直於該面的方向往斷面內部排列
  //  - 角隅 (corner)：沿對角線方向往斷面中心排列
  //  - 1 根：原位置
  // 回傳：[{x, y, kind, bundleIdx, bundleSize}]，bundleIdx=0 為錨點
  function expandBundle(ax, ay, bundle, kind, db, bDim, hDim) {
    const bars = [];
    let dx = 0, dy = 0;
    if (kind === 'top')   { dy =  db; }
    else if (kind === 'bot')   { dy = -db; }
    else if (kind === 'left')  { dx =  db; }
    else if (kind === 'right') { dx = -db; }
    else if (kind === 'corner') {
      const inv = 1 / Math.sqrt(2);
      dx = (ax < bDim/2 ? 1 : -1) * db * inv;
      dy = (ay < hDim/2 ? 1 : -1) * db * inv;
    }
    for (let i = 0; i < bundle; i++) {
      bars.push({
        x: ax + dx * i,
        y: ay + dy * i,
        kind, bundleIdx: i, bundleSize: bundle
      });
    }
    return bars;
  }

  // 取得所有主筋位置 (cm 座標, 原點在斷面左上角)
  // 束筋會展開為各個獨立鋼筋；面內部往內、角隅沿對角線往內
  // 角隅與面筋可使用不同的鋼筋號數 (cornerDb/cornerAb vs faceDb/faceAb)
  // 回傳: [{x, y, kind, bundleIdx, bundleSize, ab, db}]
  function getRebarPositions(L, bDim, hDim, cover, transverseDb) {
    const cornerDb = L.cornerDb || 2.54;
    const cornerAb = L.cornerAb || 5.067;
    const faceDb   = L.faceDb   || cornerDb;
    const faceAb   = L.faceAb   || cornerAb;
    // 主筋中心 = 保護層（至箍筋外緣）+ 箍筋 db + 主筋 db/2
    const inset = longBarCenterInset(cover, transverseDb, Math.max(cornerDb, faceDb));
    const xL = inset;
    const xR = bDim - inset;
    const yT = inset;
    const yB = hDim - inset;
    const out = [];
    const tag = (arr, ab, db) => arr.map(p => Object.assign(p, { ab, db }));
    // 4 角 (使用 cornerDb / cornerAb)
    out.push(...tag(expandBundle(xL, yT, L.cornerBundle, 'corner', cornerDb, bDim, hDim), cornerAb, cornerDb));
    out.push(...tag(expandBundle(xR, yT, L.cornerBundle, 'corner', cornerDb, bDim, hDim), cornerAb, cornerDb));
    out.push(...tag(expandBundle(xL, yB, L.cornerBundle, 'corner', cornerDb, bDim, hDim), cornerAb, cornerDb));
    out.push(...tag(expandBundle(xR, yB, L.cornerBundle, 'corner', cornerDb, bDim, hDim), cornerAb, cornerDb));
    // 上邊內部
    const tm = Math.max(0, L.topN - 2);
    for (let i = 1; i <= tm; i++) {
      out.push(...tag(expandBundle(xL + (xR-xL)*i/(tm+1), yT, L.topBundle, 'top', faceDb, bDim, hDim), faceAb, faceDb));
    }
    const bm = Math.max(0, L.botN - 2);
    for (let i = 1; i <= bm; i++) {
      out.push(...tag(expandBundle(xL + (xR-xL)*i/(bm+1), yB, L.botBundle, 'bot', faceDb, bDim, hDim), faceAb, faceDb));
    }
    const lm = Math.max(0, L.leftN - 2);
    for (let i = 1; i <= lm; i++) {
      out.push(...tag(expandBundle(xL, yT + (yB-yT)*i/(lm+1), L.leftBundle, 'left', faceDb, bDim, hDim), faceAb, faceDb));
    }
    const rm = Math.max(0, L.rightN - 2);
    for (let i = 1; i <= rm; i++) {
      out.push(...tag(expandBundle(xR, yT + (yB-yT)*i/(rm+1), L.rightBundle, 'right', faceDb, bDim, hDim), faceAb, faceDb));
    }
    return out;
  }

  // 建立矩形柱配筋分布 — 由位置 (x,y) 聚合到 y 排，供 PM 應變相容掃描使用
  // 每根使用其自身的 ab (角隅與面筋可不同)
  function buildBars(bDim, hDim, cover, layout, transverseDb) {
    const positions = getRebarPositions(layout, bDim, hDim, cover, transverseDb);
    const yMap = new Map();
    positions.forEach(p => {
      const yKey = p.y.toFixed(3);
      if (!yMap.has(yKey)) yMap.set(yKey, { y: p.y, As: 0 });
      yMap.get(yKey).As += p.ab;
    });
    return Array.from(yMap.values()).sort((a,b)=>a.y-b.y);
  }

  function buildBiaxialBars(colType, bDim, hDim, cover, nBar, ab, db, layout, transverseDb) {
    if (colType === 'rect' && layout) {
      return getRebarPositions(layout, bDim, hDim, cover, transverseDb).map(p => ({
        x: p.x - bDim / 2,
        y: hDim / 2 - p.y,
        As: p.ab,
        db: p.db
      }));
    }
    const D = bDim;
    const R = D / 2;
    const rBar = R - longBarCenterInset(cover, transverseDb, db || 2.22);
    const bars = [];
    for (let i = 0; i < nBar; i++) {
      const theta = (2 * Math.PI * i) / nBar;
      bars.push({
        x: rBar * Math.sin(theta),
        y: rBar * Math.cos(theta),
        As: ab,
        db: db || 2.22
      });
    }
    return bars;
  }

  function buildShearDepths(colType, bDim, hDim, cover, nBar, ab, db, layout, transverseDb) {
    let positions = [];
    if (colType === 'rect' && layout) {
      positions = getRebarPositions(layout, bDim, hDim, cover, transverseDb).map(p => ({ x: p.x, y: p.y }));
    } else {
      const D = bDim;
      const R = D / 2;
      const rBar = R - longBarCenterInset(cover, transverseDb, db);
      for (let i = 0; i < nBar; i++) {
        const theta = (2 * Math.PI * i) / nBar;
        positions.push({
          x: R + rBar * Math.sin(theta),
          y: R - rBar * Math.cos(theta)
        });
      }
    }
    const fallbackDx = Math.max(0, (colType === 'rect' ? hDim : bDim) - longBarCenterInset(cover, transverseDb, db));
    const fallbackDy = Math.max(0, bDim - longBarCenterInset(cover, transverseDb, db));
    if (!positions.length) {
      return { d_x: fallbackDx, d_y: fallbackDy, dTop: fallbackDx, dBottom: fallbackDx, dLeft: fallbackDy, dRight: fallbackDy, source: 'fallback' };
    }
    const xs = positions.map(p => p.x);
    const ys = positions.map(p => p.y);
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    const yMin = Math.min(...ys), yMax = Math.max(...ys);
    const secH = colType === 'rect' ? hDim : bDim;
    const dTop = yMax;
    const dBottom = secH - yMin;
    const dLeft = xMax;
    const dRight = bDim - xMin;
    return {
      d_x: Math.max(0, Math.min(dTop, dBottom)),
      d_y: Math.max(0, Math.min(dLeft, dRight)),
      dTop, dBottom, dLeft, dRight,
      source: 'bar-centroid'
    };
  }

  function buildScwbCheck({ phiMnX, phiMnY, phi, SMnb }) {
    const autoMncX = phi > 0 ? (phiMnX || 0) / phi : 0;
    const autoMncY = phi > 0 ? (phiMnY || 0) / phi : 0;
    const choose = (id, autoVal) => {
      const v = num(id);
      return v > 0 ? v : autoVal;
    };
    const x = {
      colTop: choose('scwbColXTop', autoMncX),
      colBot: choose('scwbColXBot', autoMncX),
      beamA: num('scwbBeamXLeft'),
      beamB: num('scwbBeamXRight'),
      fallbackBeam: SMnb
    };
    const y = {
      colTop: choose('scwbColYTop', autoMncY),
      colBot: choose('scwbColYBot', autoMncY),
      beamA: num('scwbBeamYFront'),
      beamB: num('scwbBeamYBack'),
      fallbackBeam: 0
    };
    const evalDir = (d) => {
      const explicitBeam = d.beamA + d.beamB;
      const beamSum = explicitBeam > 0 ? explicitBeam : d.fallbackBeam;
      const colSum = d.colTop + d.colBot;
      const demand = 1.2 * beamSum;
      const active = beamSum > 0;
      return {
        colTop: d.colTop,
        colBot: d.colBot,
        colSum,
        beamA: d.beamA,
        beamB: d.beamB,
        beamSum,
        demand,
        explicitBeam: explicitBeam > 0,
        active,
        ratio: active && demand > 0 ? colSum / demand : null,
        ok: active ? colSum >= demand : null
      };
    };
    const xRes = evalDir(x);
    const yRes = evalDir(y);
    const active = xRes.active || yRes.active;
    const ok = active ? [xRes.ok, yRes.ok].filter(v => v !== null).every(Boolean) : null;
    return { x: xRes, y: yRes, autoMncX, autoMncY, active, ok };
  }

  function buildProbableShearDemand(opts) {
    const analysisX = Math.abs(opts.VuxTf || 0);
    const analysisY = Math.abs(opts.VuyTf || 0);
    const manual = Math.abs(opts.manualVe || 0);
    const mprFactor = Math.max(1, opts.mprFactor || 1.25);
    const clearHeightM = Math.max(0, (opts.lu || 0) / 100);
    const capX = Math.abs(opts.beamCapX || 0);
    const capY = Math.abs(opts.beamCapY || 0);
    const fyProb = (opts.fy || 0) * mprFactor;
    const hasPuRange = Number.isFinite(opts.PuMin) && Number.isFinite(opts.PuMax) && opts.PuMin !== opts.PuMax;
    const PuMin = hasPuRange ? Math.min(opts.PuMin, opts.PuMax) : opts.Pu;
    const PuMax = hasPuRange ? Math.max(opts.PuMin, opts.PuMax) : opts.Pu;
    const puSamples = (() => {
      if (!hasPuRange) return [opts.Pu];
      const out = [];
      const n = 10;
      for (let i = 0; i <= n; i++) out.push(PuMin + (PuMax - PuMin) * i / n);
      if (opts.Pu >= PuMin && opts.Pu <= PuMax) out.push(opts.Pu);
      return Array.from(new Set(out.map(v => Number(v.toFixed(6)))));
    })();
    const momentInPuRange = (bDim, hDim, layout) => {
      if (!opts.auto || !opts.seismic || clearHeightM <= 0 || fyProb <= 0) return { M: 0, Pu: opts.Pu };
      const sec = computePMSection(bDim, hDim, opts.fc, fyProb, opts.cover, opts.nBar, opts.ab, opts.beta1, opts.colType, opts.db, layout, opts.transverseDb);
      let best = { M: 0, Pu: opts.Pu };
      puSamples.forEach(pu => {
        const m = interpAt(sec.curve, pu, 'P', p => Math.abs(p.M));
        if (isFinite(m) && m > best.M) best = { M: m, Pu: pu };
      });
      return best;
    };
    const layoutY = opts.colType === 'rect' && opts.layout ? rotateLayoutForY(opts.layout) : null;
    const mprX = momentInPuRange(opts.b, opts.h, opts.layout);
    const mprY = momentInPuRange(opts.h, opts.b, layoutY);
    const MprX = mprX.M;
    const MprY = mprY.M;
    const columnX = clearHeightM > 0 ? 2 * MprX / clearHeightM : 0;
    const columnY = clearHeightM > 0 ? 2 * MprY / clearHeightM : 0;
    const applyBeamCap = (columnVe, cap) => (cap > 0 && columnVe > 0) ? Math.min(columnVe, cap) : columnVe;
    const autoX = applyBeamCap(columnX, capX);
    const autoY = applyBeamCap(columnY, capY);
    const designX = opts.seismic ? Math.max(analysisX, manual, opts.auto ? autoX : 0) : analysisX;
    const designY = opts.seismic ? Math.max(analysisY, manual, opts.auto ? autoY : 0) : analysisY;
    const governing = Math.max(designX, designY);
    return {
      auto: !!opts.auto,
      mprFactor,
      fyProb,
      manual,
      capX,
      capY,
      hasPuRange,
      PuMin,
      PuMax,
      PuAtMprX: mprX.Pu,
      PuAtMprY: mprY.Pu,
      MprX,
      MprY,
      columnX,
      columnY,
      autoX,
      autoY,
      analysisX,
      analysisY,
      designX,
      designY,
      governing,
      source: opts.seismic ? (opts.auto ? '18.4.6.1 Mpr 自動估算' : '手動 Ve / 分析剪力') : '非耐震'
    };
  }

  function buildConcreteFibers(colType, bDim, hDim) {
    const fibers = [];
    if (colType === 'rect') {
      const target = Math.max(bDim, hDim) / 28;
      const nx = Math.max(12, Math.min(40, Math.ceil(bDim / target)));
      const ny = Math.max(12, Math.min(40, Math.ceil(hDim / target)));
      const dx = bDim / nx;
      const dy = hDim / ny;
      const area = dx * dy;
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          fibers.push({
            x: -bDim / 2 + (i + 0.5) * dx,
            y:  hDim / 2 - (j + 0.5) * dy,
            area
          });
        }
      }
      return { fibers, count: fibers.length };
    }

    const D = bDim;
    const R = D / 2;
    const n = 34;
    const d = D / n;
    let rawArea = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const x = -R + (i + 0.5) * d;
        const y =  R - (j + 0.5) * d;
        if (x * x + y * y <= R * R) {
          fibers.push({ x, y, area: d * d });
          rawArea += d * d;
        }
      }
    }
    const exactArea = Math.PI * R * R;
    const scale = rawArea > 0 ? exactArea / rawArea : 1;
    fibers.forEach(f => { f.area *= scale; });
    return { fibers, count: fibers.length };
  }

  function convexHull(points) {
    const uniq = new Map();
    points.forEach(p => {
      if (!isFinite(p.x) || !isFinite(p.y)) return;
      const x = Math.max(0, p.x);
      const y = Math.max(0, p.y);
      uniq.set(`${x.toFixed(4)},${y.toFixed(4)}`, { x, y });
    });
    const pts = [...uniq.values()].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
    if (pts.length <= 1) return pts;
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    pts.forEach(p => {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    });
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function rayHullCapacity(hull, ux, uy) {
    if (!hull || hull.length < 2) return 0;
    const cross = (a, b, c, d) => a * d - b * c;
    let best = 0;
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i];
      const q = hull[(i + 1) % hull.length];
      const rx = q.x - p.x;
      const ry = q.y - p.y;
      const denom = cross(ux, uy, rx, ry);
      if (Math.abs(denom) < 1e-9) continue;
      const lambda = cross(p.x, p.y, rx, ry) / denom;
      const t = cross(p.x, p.y, ux, uy) / denom;
      if (lambda >= -1e-8 && t >= -1e-8 && t <= 1 + 1e-8) {
        best = Math.max(best, lambda);
      }
    }
    return best;
  }

  function columnPhiFromTensionStrain(epsT, fy, phiFactorComp) {
    const epsTy = fy / ES;
    if (epsT >= epsTy + 0.003) return PHI.tension;
    if (epsT <= epsTy) return phiFactorComp;
    return phiFactorComp + (PHI.tension - phiFactorComp) * (epsT - epsTy) / 0.003;
  }

  function calcBiaxialFiberPoint(c, theta, sec, fc, fy, beta1, phiFactorComp, phiPnMax) {
    const nx = Math.sin(theta);
    const ny = Math.cos(theta);
    const zMax = sec.isCircle
      ? sec.b / 2
      : Math.abs(nx) * sec.b / 2 + Math.abs(ny) * sec.h / 2;
    const zMin = -zMax;
    const width = zMax - zMin;
    const a = Math.max(0, Math.min(beta1 * c, width));
    const blockEdge = zMax - a;
    const neutral = zMax - c;
    let Pn = 0, Mx = 0, My = 0;

    sec.fibers.forEach(f => {
      const z = f.x * nx + f.y * ny;
      if (z >= blockEdge) {
        const F = 0.85 * fc * f.area;
        Pn += F;
        Mx += F * f.y;
        My += F * f.x;
      }
    });

    let zMinBar = Infinity;
    sec.bars.forEach(bar => { zMinBar = Math.min(zMinBar, bar.x * nx + bar.y * ny); });
    sec.bars.forEach(bar => {
      const z = bar.x * nx + bar.y * ny;
      const epsS = 0.003 * (z - neutral) / c;
      let fs = epsS * ES;
      if (fs > fy) fs = fy;
      if (fs < -fy) fs = -fy;
      const inComp = z >= blockEdge;
      const Fnet = inComp ? (fs - 0.85 * fc) * bar.As : fs * bar.As;
      Pn += Fnet;
      Mx += Fnet * bar.y;
      My += Fnet * bar.x;
    });

    const epsT = isFinite(zMinBar) ? 0.003 * ((zMax - zMinBar) - c) / c : 0;
    const phi = columnPhiFromTensionStrain(epsT, fy, phiFactorComp);

    let phiP = (Pn / 1000) * phi;
    if (Pn > 0 && phiP > phiPnMax) phiP = phiPnMax;
    return {
      P: phiP,
      Mx: Math.abs(Mx) * phi / 1e5,
      My: Math.abs(My) * phi / 1e5,
      phi
    };
  }

  function computeBiaxialSurfaceAtPu(opts) {
    const demandMx = Math.abs(opts.Mx || 0);
    const demandMy = Math.abs(opts.My || 0);
    const demand = Math.hypot(demandMx, demandMy);
    if (demand <= 1e-9) {
      return { ok: true, ratio: 0, cap: Infinity, capMx: 0, capMy: 0, angleSteps: 0, pointCount: 0, fiberCount: 0 };
    }
    const isCircle = opts.colType === 'circle' || opts.colType === 'circleTied';
    const bars = buildBiaxialBars(opts.colType, opts.b, opts.h, opts.cover, opts.nBar, opts.ab, opts.db, opts.layout, opts.transverseDb);
    const fiberPack = buildConcreteFibers(isCircle ? 'circle' : 'rect', opts.b, opts.h);
    const sec = { b: opts.b, h: opts.h, isCircle, bars, fibers: fiberPack.fibers };
    const angleSteps = 32;
    const cRef = isCircle ? opts.b : Math.hypot(opts.b, opts.h);
    const points = [{ x: 0, y: 0 }];
    if (isFinite(opts.phiMnAtPu || NaN)) points.push({ x: Math.max(0, opts.phiMnAtPu), y: 0 });
    if (isFinite(opts.phiMnyAtPu || NaN)) points.push({ x: 0, y: Math.max(0, opts.phiMnyAtPu) });

    const Ast = bars.reduce((s, bar) => s + bar.As, 0);
    const tensionEnd = { P: -Ast * opts.fy * PHI.tension / 1000, Mx: 0, My: 0 };
    for (let ai = 0; ai < angleSteps; ai++) {
      const theta = (2 * Math.PI * ai) / angleSteps;
      let prev = { P: opts.phiPnMax, Mx: 0, My: 0 };
      let best = null;
      for (let cR = 5; cR >= 0.05; cR -= 0.05) {
        const cur = calcBiaxialFiberPoint(cR * cRef, theta, sec, opts.fc, opts.fy, opts.beta1, opts.phiFactorComp, opts.phiPnMax);
        if ((prev.P - opts.Pu) * (cur.P - opts.Pu) <= 0 && prev.P !== cur.P) {
          const t = (opts.Pu - prev.P) / (cur.P - prev.P);
          const Mx = prev.Mx + t * (cur.Mx - prev.Mx);
          const My = prev.My + t * (cur.My - prev.My);
          const cand = { x: Math.abs(Mx), y: Math.abs(My) };
          if (!best || Math.hypot(cand.x, cand.y) > Math.hypot(best.x, best.y)) best = cand;
        }
        prev = cur;
      }
      if ((prev.P - opts.Pu) * (tensionEnd.P - opts.Pu) <= 0 && prev.P !== tensionEnd.P) {
        const t = (opts.Pu - prev.P) / (tensionEnd.P - prev.P);
        const cand = { x: Math.abs(prev.Mx * (1 - t)), y: Math.abs(prev.My * (1 - t)) };
        if (!best || Math.hypot(cand.x, cand.y) > Math.hypot(best.x, best.y)) best = cand;
      }
      if (best) points.push(best);
    }

    const hull = convexHull(points);
    const ux = demandMx / demand;
    const uy = demandMy / demand;
    const cap = rayHullCapacity(hull, ux, uy);
    const ratio = cap > 0 ? demand / cap : Infinity;
    return {
      ok: ratio <= 1.0,
      ratio,
      cap,
      capMx: cap * ux,
      capMy: cap * uy,
      demand,
      demandMx,
      demandMy,
      angleSteps,
      pointCount: points.length,
      hullCount: hull.length,
      fiberCount: fiberPack.count
    };
  }

  let pmCurve = [];
  let pmCurveY = [];
  const COLUMN_PM_SCAN_RATIOS = (() => {
    const out = [];
    for (let cR = 5; cR >= 0.05 - 1e-9; cR -= 0.05) out.push(Number(cR.toFixed(10)));
    return out;
  })();

  // 對給定方向 (寬 bDim, 深 hDim) 計算完整 P-M 互制設計曲線
  // layout = { nFaceB, nFaceH, nPerBundle } (僅矩形需要)
  function computePMSection(bDim, hDim, fc, fy, cover, nBar, ab, beta1, colType, db, layout, transverseDb) {
    const isCirc = (colType === 'circle' || colType === 'circleTied');
    const D = isCirc ? bDim : null;
    const Ag = isCirc ? Math.PI * D * D / 4 : bDim * hDim;
    const bars = isCirc
      ? buildBarsCircle(D, cover, nBar, ab, db || 2.22, transverseDb)
      : buildBars(bDim, hDim, cover, layout, transverseDb);
    // Ast：圓柱用 nBar*ab；矩形由 bars 加總 (角隅與面筋可不同 ab)
    const Ast = isCirc ? (nBar * ab) : bars.reduce((s,r)=>s+r.As, 0);
    const Po = (0.85 * fc * (Ag - Ast) + fy * Ast) / 1000;
    const phiFactorComp = (colType === 'circle') ? PHI.compSpiral : PHI.compTied;
    const PnMaxFactor = (colType === 'circle') ? 0.85 : 0.80;
    const phiPnMax = phiFactorComp * PnMaxFactor * Po;
    const pmCore = (typeof PMSection !== 'undefined') ? PMSection : null;
    if (pmCore && typeof pmCore.curve === 'function') {
      const coreSection = isCirc ? { shape: 'circle', D, bars } : { b: bDim, h: hDim, bars };
      const core = pmCore.curve(
        coreSection,
        { fc, fy, beta1, Es: ES, phiComp: phiFactorComp, phiTen: PHI.tension, PnMaxFactor },
        { cRatios: COLUMN_PM_SCAN_RATIOS }
      );
      return {
        curve: core.nominal.map(p => ({ P: p.P, M: p.M, phi: p.phi })),
        pmDesign: core.design.map(p => ({ P: p.P, M: p.M })),
        phiPnMax: core.phiPnMax,
        phiFactorComp: core.phiFactorComp,
        Po: core.Po,
        Ast: core.Ast,
        engine: 'shared-pmsection',
        shape: core.shape
      };
    }
    const hRef = isCirc ? D : hDim;
    // dt = 最外受拉鋼筋位置 (自壓力面量起的最大 y 值)
    const dt = Math.max(...bars.map(bar => bar.y));
    const curve = [];
    curve.push({ P: Po, M: 0, phi: phiFactorComp });
    for (let cR = 5; cR >= 0.05; cR -= 0.05) {
      const c = cR * hRef;
      const { Pn, Mn } = isCirc
        ? calcPMPointCircle(c, D, fc, fy, bars, beta1)
        : calcPMPoint(c, bDim, hDim, fc, fy, bars, beta1);
      const epsT = 0.003 * (dt - c) / c;
      const phi = columnPhiFromTensionStrain(epsT, fy, phiFactorComp);
      curve.push({ P: Pn / 1000, M: Mn / 1e5, phi });
    }
    curve.push({ P: -Ast * fy / 1000, M: 0, phi: PHI.tension });
    const pmDesign = curve.map(p => {
      let phiP = p.P * p.phi;
      if (p.P > 0 && phiP > phiPnMax) phiP = phiPnMax;
      return { P: phiP, M: Math.abs(p.M) * p.phi };
    });
    return { curve, pmDesign, phiPnMax, phiFactorComp, Po, Ast, engine: 'local-column', shape: isCirc ? 'circle' : 'rect' };
  }

  function interpAt(pmDesign, target, key, getOther) {
    let result = null;
    for (let i = 0; i < pmDesign.length - 1; i++) {
      const a = pmDesign[i], b2 = pmDesign[i + 1];
      if ((a[key] - target) * (b2[key] - target) <= 0 && a[key] !== b2[key]) {
        const t = (target - a[key]) / (b2[key] - a[key]);
        const v = getOther(a) + t * (getOther(b2) - getOther(a));
        if (result === null || v > result) result = v;
      }
    }
    return result;
  }

  function calcColumn() {
    if (restoringColumnFields) return;
    // 全域規則：先標記所有結果項為「未檢核」，下方各 setResult/setCheck 觸及時清除
    markAllResultsPending();
    columnBlockedDesignSearch = null;
    window.columnGeometryError = '';
    if ($('columnGeometryError')) $('columnGeometryError').hidden = true;
    const seismic = $('seismicMode').checked;
    const colType = $('colType').value;
    syncColumnShapeDimensions();
    const fc = num('fc'), fy = num('fy');
    const b = num('b'), h = num('h');
    const lu = num('lu'), k = num('k');
    const cover = num('cover');
    const barNo = $('barNo').value;
    let nBar = num('nBar');
    const Pu = num('Pu');         // tf
    const Mux = num('Mux');       // tf·m
    const Muy = num('Muy');       // tf·m
    const Vux = num('Vu') * 1000;  // kgf
    const Vuy = num('Vuy') * 1000; // kgf
    const Vu = Vux;               // 兼容既有變數 / 載重組合 V 欄位
    const tieNo = $('tieNo').value;
    const skipBaseTieAuto = window.__columnSkipBaseTieAuto === true;
    window.__columnSkipBaseTieAuto = false;
    // 設計模式：依規範建議間距預先自動填入 (檢核模式不動)
    if (currentMode === 'design' && !skipBaseTieAuto) {
      const _seismicEarly = document.getElementById('seismicMode')?.checked;
      const _dbCorner = REBAR_TABLE[barNo].db;
      const _faceBarNoE = document.getElementById('faceBarNo')?.value || barNo;
      const _faceDbE = REBAR_TABLE[_faceBarNoE]?.db || _dbCorner;
      const _dbLongEarly = Math.min(_dbCorner, _faceDbE);
      const _tieDbE = REBAR_TABLE[tieNo].db;
      const _colTypeEarly = document.getElementById('colType')?.value || colType;
      const _minDim = (_colTypeEarly === 'circle' || _colTypeEarly === 'circleTied') ? b : Math.min(b, h);
      const _seisDbLimit = seismicLongBarSpacingLimit(fy, _dbLongEarly);
      // 規範上限 (25.7.2 / 18.4.5.3)，so 會在完整布局後再精算收斂
      const _sCode = _seismicEarly
        ? Math.min(_minDim / 4, _seisDbLimit.limit, 15)
        : Math.min(16 * _dbLongEarly, 48 * _tieDbE, _minDim);
      // 工程實務上限 (避免規範極限造成不合理疏配)
      const _sPractical = _seismicEarly ? 10 : 15;
      const _sFinal = Math.min(_sCode, _sPractical);
      // 取 5 cm 倍數以利施工
      const _sRound = Math.max(5, Math.floor(_sFinal / 5) * 5);
      const _tieSEl = document.getElementById('tieS');
      const _ctSEl  = document.getElementById('crossTieS');
      const _spSEl  = document.getElementById('spiralS');
      let _tieSRound = _sRound;
      let _spSRound = Math.min(_sRound, 7.5);
      if (_seismicEarly && (_colTypeEarly === 'circle' || _colTypeEarly === 'circleTied')) {
        const _Dch = Math.max(0, b - 2 * cover);
        const _Ach = Math.PI * _Dch * _Dch / 4;
        const _Ag = Math.PI * b * b / 4;
        if (_Dch > 0 && _Ach > 0) {
          if (_colTypeEarly === 'circle') {
            const _spBar = document.getElementById('spiralBar')?.value || '#4';
            const _Asp = REBAR_TABLE[_spBar].area;
            const _spFy = parseFloat(document.getElementById('spiralFy')?.value) || 2800;
            const _rhoReq = confinementDemand({ Ag: _Ag, Ach: _Ach, fc, fyt: _spFy, PuKgf: Pu * 1000, nl: nBar, circular: true }).req;
            const _sMaxRho = _rhoReq > 0 ? 4 * _Asp / (_Dch * _rhoReq) : _spSRound;
            _spSRound = Math.max(2.5, Math.floor(Math.min(_spSRound, _sMaxRho) * 2) / 2);
          } else {
            const _tieFyE = parseFloat(document.getElementById('tieFy')?.value) || 2800;
            const _rhoReq = confinementDemand({ Ag: _Ag, Ach: _Ach, fc, fyt: _tieFyE, PuKgf: Pu * 1000, nl: nBar, circular: true }).req;
            const _sMaxRho = _rhoReq > 0 ? 4 * REBAR_TABLE[tieNo].area / (_Dch * _rhoReq) : _tieSRound;
            _tieSRound = Math.max(2.5, Math.floor(Math.min(_tieSRound, _sMaxRho) * 2) / 2);
          }
        }
      }
      if (_tieSEl) _tieSEl.value = _tieSRound;
      if (_ctSEl)  _ctSEl.value  = _tieSRound;
      if (_spSEl)  _spSEl.value  = _spSRound;
    }
    const tieS = num('tieS');
    const tieFy = num('tieFy') || 2800;
    const crossTieFy = num('crossTieFy') || tieFy;
    const spiralFy = num('spiralFy') || tieFy;
    const legs = num('legs');
    // 繫筋 (cross-tie) 可獨立指定號數與間距
    const crossTieNo = $('crossTieNo') ? $('crossTieNo').value : tieNo;
    const crossTieAb = REBAR_TABLE[crossTieNo].area;
    const crossTieDb = REBAR_TABLE[crossTieNo].db;
    const crossTieS = num('crossTieS') || tieS;
    const SMnb = num('SMnb');

    // 角隅筋 (corner) 與面筋 (face) 可使用不同號數
    const ab = REBAR_TABLE[barNo].area;       // 角隅 ab (兼容變數)
    const db = REBAR_TABLE[barNo].db;         // 角隅 db (兼容變數)
    const cornerAb = ab, cornerDb = db;
    const faceBarNo = $('faceBarNo') ? $('faceBarNo').value : barNo;
    const faceAb = REBAR_TABLE[faceBarNo].area;
    const faceDb = REBAR_TABLE[faceBarNo].db;
    const tieDb = REBAR_TABLE[tieNo].db;
    // 此直徑亦用於有效深度 d、Mpr 與剪力；不是只供主筋圖示定位。
    // 主筋定位用橫向鋼筋直徑：螺箍柱取螺箍筋，其餘取箍筋（與 hx 計算同一來源）
    const spiralBarForBars = $('spiralBar') ? $('spiralBar').value : tieNo;
    const transverseDbForBars = (colType === 'circle') ? REBAR_TABLE[spiralBarForBars].db : tieDb;
    const centerDb = colType === 'rect' ? Math.max(cornerDb, faceDb) : db;
    let inputGeometryError;
    try {
      if ($('columnBarCenterInset')) $('columnBarCenterInset').textContent = `${fmt(longBarCenterInset(cover, transverseDbForBars, centerDb), 3)} cm`;
      inputGeometryError = columnBarGeometryError(colType, b, h, cover, transverseDbForBars, centerDb);
    } catch (error) {
      if ($('columnBarCenterInset')) $('columnBarCenterInset').textContent = '—';
      blockColumnGeometry(error.message || '主筋幾何資料無效。');
      return;
    }
    if (inputGeometryError) { blockColumnGeometry(inputGeometryError); return; }
    const Ag = (colType === 'circle' || colType === 'circleTied')
      ? Math.PI * b * b / 4 : b * h;

    const seismicHighHxTrigger = seismic && colType === 'rect' && (Pu * 1000 > 0.3 * Ag * fc || fc > 700);
    const seismicHxLimit = seismic ? (seismicHighHxTrigger ? 20 : 35) : null;

    // === 手動配筋 (含束筋) 讀取 ===
    const manualLayout = document.getElementById('manualLayout')?.checked;
    const layoutMode = document.getElementById('layoutMode')?.value || 'sym';
    let nFaceB = 2, nFaceH = 2;
    let columnLayout = null;
    if (colType === 'rect') {
      if (manualLayout && layoutMode === 'sym') {
        nFaceB = Math.max(2, Math.round(num('nFaceB') || 2));
        nFaceH = Math.max(2, Math.round(num('nFaceH') || 2));
        const cb = Math.max(1, Math.min(4, Math.round(num('cornerBundle') || 1)));
        const ib = Math.max(1, Math.min(4, Math.round(num('interiorBundle') || 1)));
        columnLayout = makeLayoutSym(nFaceB, nFaceH, cb, ib);
      } else if (manualLayout && layoutMode === 'indep') {
        const nT = Math.max(2, Math.round(num('nFaceTop') || 2));
        const nB = Math.max(2, Math.round(num('nFaceBot') || 2));
        const nL = Math.max(2, Math.round(num('nFaceLeft') || 2));
        const nR = Math.max(2, Math.round(num('nFaceRight') || 2));
        const cb = Math.max(1, Math.min(4, Math.round(num('cornerBundleI') || 1)));
        const tb = Math.max(1, Math.min(4, Math.round(num('topBundle') || 1)));
        const bb = Math.max(1, Math.min(4, Math.round(num('botBundle') || 1)));
        const lb = Math.max(1, Math.min(4, Math.round(num('leftBundle') || 1)));
        const rb = Math.max(1, Math.min(4, Math.round(num('rightBundle') || 1)));
        columnLayout = makeLayoutIndep(nT, nB, nL, nR, cb, tb, bb, lb, rb);
        // 取最大邊位置數作為 nFaceB / nFaceH 兼容值 (僅顯示用)
        nFaceB = Math.max(nT, nB);
        nFaceH = Math.max(nL, nR);
      }
      if (manualLayout) {
        attachBarSize(columnLayout, cornerAb, cornerDb, faceAb, faceDb);
        nBar = layoutTotalBars(columnLayout);
        const nBarEl = document.getElementById('nBar');
        if (nBarEl && Number(nBarEl.value) !== nBar) nBarEl.value = nBar;
      }
    }
    // 兼容舊變數 (顯示/檢核用) — 設計模式自動疊代後會以最終 layout 重算
    let cornerBundle = columnLayout ? columnLayout.cornerBundle : 1;
    let maxBundleAll = columnLayout ? layoutMaxBundle(columnLayout) : 1;
    let nPerBundle = maxBundleAll;
    // 等效直徑 (規範 25.6.1.4)：以全斷面最大束筋數估算 (用於排內最大根數的保守檢查)
    // 取 corner/face 最大 db 作保守值
    const dbMax = Math.max(cornerDb, faceDb);
    let dbEq = (maxBundleAll > 1) ? Math.sqrt(maxBundleAll) * dbMax : dbMax;

    // === 規範 25.7.2 排內最大根數 (位置)：clear ≥ max(1.5·db_eq, 4 cm) ===
    // 矩形柱：每側 (b 邊 / h 邊) 可容納的最大「位置」數
    let sClearCol = Math.max(1.5 * dbEq, 4);
    const maxBarsPerSideFor = (face, _dbEq, _sClear) => {
      const avail = face - 2 * cover - 2 * tieDb - _dbEq;
      if (avail <= 0) return 0;
      return Math.max(0, Math.floor(avail / (_dbEq + _sClear)) + 1);
    };
    let nMaxB = maxBarsPerSideFor(b, dbEq, sClearCol);
    let nMaxH = maxBarsPerSideFor(h, dbEq, sClearCol);
    // 矩形柱總根數上限 = (兩邊 × 位置 − 4) × 每位置束筋數
    let nBarMaxRect = (colType === 'rect')
      ? (2 * nMaxB + 2 * nMaxH - 4) * (manualLayout ? nPerBundle : 1)
      : (4 * nMaxB - 4);

    // === 幾何 / 材料規範要求 (geom tab；不依賴鋼筋號數) ===
    {
      const isCircCol2 = (colType === 'circle' || colType === 'circleTied');
      const AstMin = 0.01 * Ag;
      const AstMax = 0.08 * Ag;
      const minBarsCode = isCircCol2 ? 6 : 4;
      setResult('g-AstMin', AstMin, 'cm²', 1);
      setResult('g-AstMax', AstMax, 'cm²', 1);
      {
        const el = $('g-minBars');
        if (el) {
          el.querySelector('.value').textContent = `${minBarsCode} (${isCircCol2 ? '圓柱' : '矩形'})`;
          el.classList.remove('ok','warn','fail');
        }
      }
      // Ag 充裕性：以 4·#11 (矩形) 或 6·#11 (圓柱) 為「實務上能合理塞入的最大鋼筋量」門檻
      // 若 Ast,max (8%·Ag) < 此門檻，代表斷面太小；反之為充裕
      const Ab11 = REBAR_TABLE['#11'].area;
      const minPracticalAst = minBarsCode * Ab11;
      const agAmple = AstMax >= minPracticalAst;
      {
        const el = $('g-AgHint');
        if (el) {
          el.querySelector('.value').textContent = agAmple
            ? `✓ 8% 上限 ${AstMax.toFixed(0)} ≥ ${minBarsCode}·#11 (${minPracticalAst.toFixed(1)})`
            : `偏小：8% 上限 ${AstMax.toFixed(1)} < ${minBarsCode}·#11 (${minPracticalAst.toFixed(1)})`;
          el.classList.remove('ok','warn','fail');
          el.classList.add(agAmple ? 'ok' : 'warn');
        }
      }
      const note = $('g-feasNote');
      if (note) {
        if (!agAmple) {
          note.textContent = `Ag 偏小：建議放大斷面，或改以較高 fc' 提升軸向承載。鋼筋號數與排列檢核請至「配筋」分頁。`;
          note.style.color = 'var(--rc-warning-ink)';
        } else {
          note.textContent = `斷面與材料符合規範範圍。鋼筋號數 / 根數與排內間距檢核請至「配筋」分頁。`;
          note.style.color = 'var(--hy-slate-700)';
        }
      }
    }

    // 設計模式自動配筋束筋因子 (auto-design 帶入後續 layout 建立)
    var autoBundleK = 1;
    // === 設計模式：由 Ast 需求反算 nBar 並自動填入 (僅自動模式) ===
    if (currentMode === 'design' && !manualLayout) {
      // 需先估 AstReq (與下方反算同邏輯，僅為自動填數使用)
      // 預估細長放大 δns_est：與後續 PM 流程一致 (採 EI=0.4·Ec·Ig/(1+βdns)、Cm=0.6+0.4·m1m2)
      const PuKgfTmp = Pu * 1000;
      const phiTmp = (colType === 'circle') ? PHI.compSpiral : PHI.compTied;
      let AstReqEst = (PuKgfTmp / phiTmp - 0.85 * fc * Ag) / (fy - 0.85 * fc);
      // 細長放大估算 (僅幾何/材料相依，不需鋼筋量)
      const _Ec = 12000 * Math.sqrt(fc);
      const _Ig = (colType === 'rect') ? (b * h * h * h / 12) : (Math.PI * Math.pow(b,4) / 64);
      const _r  = (colType === 'rect') ? 0.3 * Math.min(b, h) : 0.25 * b;
      const _klr = k * lu / _r;
      const _m1m2 = num('m1m2');
      const _bDns = Math.min(1, Math.max(0, num('betaDns')));
      const _Cm = Math.max(0.4, 0.6 + 0.4 * _m1m2);
      const _klu = k * lu;
      const _EI = 0.4 * _Ec * _Ig / (1 + _bDns);
      const _Pc = (Math.PI * Math.PI * _EI) / (_klu * _klu) / 1000;  // tf
      const _isShort = _klr <= Math.min(40, 34 - 12 * _m1m2);
      let _dnsEst = 1.0;
      if (!_isShort && _Pc > 0) {
        const _denom = 1 - Pu / (0.75 * _Pc);
        _dnsEst = (_denom > 0) ? Math.max(1.0, _Cm / _denom) : 5.0;  // 失控時保守取 5
      }
      const _MxAmp = (Mux || 0) * _dnsEst;
      const _MyAmp = (Muy || 0) * _dnsEst;
      const _MtotAmp = _MxAmp + _MyAmp;  // 雙向保守疊加
      if (_MtotAmp > 0) {
        const dEffTmp = h - longBarCenterInset(cover, transverseDbForBars, dbMax); // 最終設計建議會用實際主筋座標重算 d_x
        AstReqEst += 2 * (_MtotAmp * 1e5) / (0.9 * fy * 0.8 * dEffTmp);
      }
      AstReqEst = Math.max(AstReqEst, 0.01 * Ag);
      const minBarsTmp = (colType === 'rect') ? 4 : 6;
      // 矩形柱：4 角隅 + 面筋；圓柱：全部同號數
      let nNeeded;
      if (colType === 'rect') {
        const remain = AstReqEst - 4 * cornerAb;
        nNeeded = (remain <= 0) ? 4 : (4 + Math.ceil(remain / faceAb));
      } else {
        nNeeded = Math.ceil(AstReqEst / ab);
      }
      if (nNeeded < minBarsTmp) nNeeded = minBarsTmp;
      // 矩形柱要 4 的倍數 (每邊對稱)；圓柱限偶數
      if (colType === 'rect') {
        if (nNeeded % 4 !== 0) nNeeded = nNeeded + (4 - (nNeeded % 4));
      } else {
        if (nNeeded % 2 !== 0) nNeeded += 1;
      }
      // 排內最大根數檢核 — 若單根模式不足，嘗試以束筋 (規範 25.6.1) 增加位置承載
      // 注意：對稱 layout 會將「位置/邊」圓整到 ceil((positions+4)/4)，
      //       因此即便 nNeeded ≤ nBarMaxRect 也可能因圓整使每邊位置 > nMaxB/nMaxH，
      //       觸發 c-barsPerSide 失敗。下面以實際 layout 規則預判，確保束筋能正確啟動。
      const dbMaxLocal = Math.max(cornerDb, faceDb);
      const sideMaxFor = (k) => {
        const dbEqK = (k > 1) ? Math.sqrt(k) * dbMaxLocal : dbMaxLocal;
        const sClearK = Math.max(1.5 * dbEqK, 4);
        const perSide = (side) => {
          const avail = side - 2 * cover - 2 * tieDb - dbEqK;
          if (avail <= 0) return 2;
          return Math.max(2, Math.floor(avail / (dbEqK + sClearK)) + 1);
        };
        return { nMaxBk: perSide(b), nMaxHk: perSide(h) };
      };
      // 預測自動模式對稱 layout：每邊位置 = ceil((positions+4)/4)，positions=ceil(nNeeded/k)
      const predictSym = (k) => {
        const positions = Math.max(4, Math.ceil(nNeeded / k));
        const nSide = Math.max(2, Math.ceil((positions + 4) / 4));
        const totalPos = 4 * nSide - 4;
        return { nSide, totalPos, totalBars: totalPos * k };
      };
      // 實際 ρg 估算 (用 nNeeded × ab，避開 AstReqEst 因彎矩近似公式造成的過估)
      const AstProvNeed = 4 * cornerAb + Math.max(0, nNeeded - 4) * faceAb;
      const rhogProvNeed = AstProvNeed / Ag;
      if (colType === 'rect' && rhogProvNeed < 0.08) {
        const single = predictSym(1);
        const cap1 = sideMaxFor(1);
        const singleFits = (single.nSide <= cap1.nMaxBk) && (single.nSide <= cap1.nMaxHk);
        if (!singleFits) {
          // 嘗試 k = 2,3,4 束筋因子，取最小可行（同時滿足每邊位置上限）
          for (let k = 2; k <= 4; k++) {
            const sym = predictSym(k);
            const cap = sideMaxFor(k);
            if (sym.nSide <= cap.nMaxBk && sym.nSide <= cap.nMaxHk && sym.totalBars >= nNeeded) {
              autoBundleK = k; break;
            }
          }
        }
      }
      // 仍超過時 (即便 k=4 也不夠) → 截斷至上限，後續 c-barsPerSide / c-rhog 將顯示警示
      const totalCapWithBundle = (autoBundleK > 1)
        ? (() => {
            const dbEqK = Math.sqrt(autoBundleK) * Math.max(cornerDb, faceDb);
            const sClearK = Math.max(1.5 * dbEqK, 4);
            const perSide = (side) => {
              const avail = side - 2 * cover - 2 * tieDb - dbEqK;
              if (avail <= 0) return 2;
              return Math.max(2, Math.floor(avail / (dbEqK + sClearK)) + 1);
            };
            return (2 * perSide(b) + 2 * perSide(h) - 4) * autoBundleK;
          })()
        : Math.max(minBarsTmp, nBarMaxRect);
      if (nNeeded > totalCapWithBundle) nNeeded = totalCapWithBundle;
      nBar = nNeeded;
      // 直接覆寫 input (avoid event recursion)
      const nBarEl = document.getElementById('nBar');
      if (nBarEl && Number(nBarEl.value) !== nBar) nBarEl.value = nBar;
    }

    // Ast：矩形柱會在自動模式建立 layout 後重算 (考慮 corner/face 不同號數)
    let Ast = nBar * ab;
    let rhog = Ast / Ag;
    const beta1 = calcBeta1(fc);

    // === 細長比 + δns 放大 (非搖擺架構, 規範 6.6.4) ===
    const r = (colType === 'circle' || colType === 'circleTied') ? 0.25 * b : 0.3 * Math.min(b, h);
    const klr = k * lu / r;
    const m1m2 = num('m1m2');
    const betaDns = Math.min(1, Math.max(0, num('betaDns')));
    const klrLim = Math.min(40, 34 - 12 * m1m2);
    const isShort = klr <= klrLim;
    const Cm = Math.max(0.4, 0.6 + 0.4 * m1m2);
    const Ec = 12000 * Math.sqrt(fc);  // 規範 19.2.2 常重混凝土
    const Ig_x = b * h * h * h / 12;
    const Ig_y = h * b * b * b / 12;
    const klu_cm = k * lu;
    function pcCalc(Ig){
      const EI = 0.4 * Ec * Ig / (1 + betaDns);
      return (Math.PI * Math.PI * EI) / (klu_cm * klu_cm) / 1000;
    }
    const Pc = pcCalc(Ig_x);
    const Pc_y = pcCalc(Ig_y);
    // 搖擺架構 δs (規範 6.6.4.6.2)
    const swayMode = $('swayMode')?.checked;
    const sumPu = num('sumPu');
    const sumPc = num('sumPc');
    let deltaS = 1.0;
    if (swayMode && sumPc > 0) {
      const denomS = 1 - sumPu / (0.75 * sumPc);
      deltaS = denomS > 0 ? Math.max(1.0, 1 / denomS) : Infinity;
    }
    // 切換 sway 輸入區可見性
    const swayInputs = $('swayInputs');
    if (swayInputs) swayInputs.style.display = swayMode ? '' : 'none';
    // 搖擺架構: Mc = δns·M_ns + δs·M_s
    // ⚠ 簡化處理：本工具未分離 sway / non-sway 彎矩，採 Mc = δns·δs·Mu 乘積法保守估算
    const swayMul = swayMode ? deltaS : 1;
    // 6.6.4.5.4 M2,min = Pu·(1.5 + 0.03h)，h 為彎曲方向斷面深度 (cm)
    const isCircM2 = (colType === 'circle' || colType === 'circleTied');
    const minEccX = 1.5 + 0.03 * (isCircM2 ? b : h);
    const minEccY = 1.5 + 0.03 * b;
    const magnifiedX = ColumnEvaluator.magnifyAxis({ Pc, Cm, isShort, minEccCm:minEccX }, Pu, Mux, swayMul);
    const magnifiedY = ColumnEvaluator.magnifyAxis({ Pc:Pc_y, Cm, isShort, minEccCm:minEccY }, Pu, Muy, swayMul);
    const deltaNS = magnifiedX.delta;
    const deltaNS_y = magnifiedY.delta;
    const Mc = magnifiedX.moment;
    const Mcy = magnifiedY.moment;

    // === 自動模式：建立 layout + PM；設計模式下若 PM NG 則疊代加筋 ===
    let secX, secY, pmDesign, Po, phiFactorComp, phiPnMax;
    let phiMnAtPu, phiPnAtMu, phiMnyAtPu, phiPnAtMuy;
    let layoutY;
    let trialGeometryError = '';
    const canSearchDesign = currentMode === 'design' && !manualLayout && window.ColumnRebarDesigner && window.ColumnTransverseDesigner;
    const buildLayoutAndPM = () => {
      if (!manualLayout && colType === 'rect') {
        const positions = Math.max(4, Math.ceil(nBar / autoBundleK));
        const nSideEst = Math.max(2, Math.ceil((positions + 4) / 4));
        nFaceB = nSideEst;
        nFaceH = nSideEst;
        columnLayout = makeLayoutSym(nFaceB, nFaceH, autoBundleK, autoBundleK);
        attachBarSize(columnLayout, cornerAb, cornerDb, faceAb, faceDb);
        nBar = layoutTotalBars(columnLayout);
      }
      try {
        trialGeometryError = columnBarGeometryError(colType, b, h, cover, transverseDbForBars, centerDb, columnLayout, nBar);
      } catch (error) {
        trialGeometryError = error.message || '主筋幾何資料無效。';
      }
      if (trialGeometryError) return false;
      const layoutX = columnLayout;
      secX = computePMSection(b, h, fc, fy, cover, nBar, ab, beta1, colType, db, layoutX, transverseDbForBars);
      pmCurve = secX.curve;
      pmDesign = secX.pmDesign;
      Po = secX.Po;
      Ast = secX.Ast;
      rhog = Ast / Ag;
      phiFactorComp = secX.phiFactorComp;
      phiPnMax = secX.phiPnMax;
      phiMnAtPu = interpAt(pmDesign, Pu, 'P', p => p.M);
      phiPnAtMu = interpAt(pmDesign, Mc, 'M', p => p.P);
      layoutY = colType === 'rect' ? rotateLayoutForY(columnLayout) : null;
      secY = computePMSection(h, b, fc, fy, cover, nBar, ab, beta1, colType, db, layoutY, transverseDbForBars);
      pmCurveY = secY.curve;
      phiMnyAtPu = interpAt(secY.pmDesign, Pu, 'P', p => p.M);
      phiPnAtMuy = interpAt(secY.pmDesign, Mcy, 'M', p => p.P);
      return true;
    };
    if (!buildLayoutAndPM() && !canSearchDesign) { blockColumnGeometry(trialGeometryError); return; }
    // 設計模式：若 PM NG 或排內位置過多則自動加筋/升級束筋疊代
    if (!trialGeometryError && currentMode === 'design' && !manualLayout && colType === 'rect') {
      const rhogMaxLoc = seismic ? 0.06 : 0.08;
      const sideMaxNow = () => {
        const _dbEqK = (autoBundleK > 1) ? Math.sqrt(autoBundleK) * dbMax : dbMax;
        const _sClearK = Math.max(1.5 * _dbEqK, 4);
        return {
          mB: maxBarsPerSideFor(b, _dbEqK, _sClearK),
          mH: maxBarsPerSideFor(h, _dbEqK, _sClearK)
        };
      };
      const pmFails = () => {
        const failPmax = (Pu > phiPnMax);
        const failMx   = (phiMnAtPu == null) || (Mc  > phiMnAtPu);
        const failMy   = (Mcy > 0) && ((phiMnyAtPu == null) || (Mcy > phiMnyAtPu));
        return failPmax || failMx || failMy;
      };
      const sideFails = () => {
        const cap = sideMaxNow();
        return columnLayout && (columnLayout.topN > cap.mB || columnLayout.leftN > cap.mH);
      };
      let guard = 0;
      while ((pmFails() || sideFails()) && guard < 16) {
        guard++;
        // (a) 排內位置超出 → 升級束筋因子 (規範 25.6.1)
        if (sideFails() && autoBundleK < 4) {
          autoBundleK += 1;
          if (!buildLayoutAndPM()) break;
          continue;
        }
        // (b) PM NG → 嘗試加筋 (+4，對稱)
        const nextNBar = nBar + 4;
        // ρg 估算須反映 corner/face 不同號數的實際鋼筋面積
        const nextAst = 4 * cornerAb + Math.max(0, nextNBar - 4) * faceAb;
        const nextRhog = nextAst / Ag;
        if (nextRhog <= rhogMaxLoc) {
          nBar = nextNBar;
          if (!buildLayoutAndPM()) break;
          continue;
        }
        // (c) ρg 即將超限 → 升級束筋
        if (autoBundleK < 4) {
          autoBundleK += 1;
          if (!buildLayoutAndPM()) break;
          continue;
        }
        break;  // 無法再加筋 — 已達實務上限
      }
      // 重算 dbEq / nMaxB / nMaxH / nBarMaxRect 以反映最終 layout (供 c-barsPerSide 使用)
      maxBundleAll = layoutMaxBundle(columnLayout);
      cornerBundle = columnLayout.cornerBundle;
      nPerBundle = maxBundleAll;
      dbEq = (maxBundleAll > 1) ? Math.sqrt(maxBundleAll) * dbMax : dbMax;
      sClearCol = Math.max(1.5 * dbEq, 4);
      nMaxB = maxBarsPerSideFor(b, dbEq, sClearCol);
      nMaxH = maxBarsPerSideFor(h, dbEq, sClearCol);
      nBarMaxRect = (2 * nMaxB + 2 * nMaxH - 4) * nPerBundle;
    }
    if (!manualLayout && colType === 'rect') {
      const nBarEl = document.getElementById('nBar');
      if (nBarEl && Number(nBarEl.value) !== nBar) nBarEl.value = nBar;
    }

    // 沿用本頁既有每側可容位置數判斷；只阻斷排不下的輸入，不改淨距公式。
    if (colType === 'rect' && columnLayout &&
        (columnLayout.topN > nMaxB || columnLayout.botN > nMaxB || columnLayout.leftN > nMaxH || columnLayout.rightN > nMaxH)) {
      trialGeometryError ||= '主筋位置數超過現有淨距檢核可容位置數，主筋無法排入。';
    }

    // 容量式候選只供 HTML 工作頁比較；正式計算書僅採用套用後的實際配筋與檢核結果。
    const candidateEvaluator = canSearchDesign
      ? function evaluateColumnCandidate(candidate) {
            const isRectCandidate = colType === 'rect';
            const layout = isRectCandidate ? attachBarSize(
              makeLayoutSym(candidate.nSide, candidate.nSide, candidate.bundle, candidate.bundle),
              candidate.ab, candidate.db, candidate.ab, candidate.db
            ) : null;
            const candidateOptional = id => {
              const el = $(id);
              if (!el || String(el.value || '').trim() === '') return null;
              const value = Number(el.value);
              return Number.isFinite(value) ? value : null;
            };
            // 主筋中心依「保護層＋橫向鋼筋 db＋主筋 db/2」定位，P-M、Mpr 與有效深度都隨橫向鋼筋號數改變；
            // 因此逐一橫向鋼筋號數以同號數幾何重算，再只在該號數內搜尋，使預測與套用後正式重算一致。
            // 先以各號數幾何算有效深度、Mpr 與橫向筋搜尋（較輕），再依搜尋排序逐一核 P-M（較重），取第一個通過者；
            // 結果與「各號數全算後再排序」相同。
            const transverseForBar = transverseNo => {
              const tDb = REBAR_TABLE[transverseNo].db;
              if (columnBarGeometryError(colType, b, h, cover, tDb, candidate.db, layout, candidate.nBar)) return null;
              const candidateDepth = buildShearDepths(colType, b, h, cover, candidate.nBar, candidate.ab, candidate.db, layout, tDb);
              const candidateVe = buildProbableShearDemand({
                seismic,
                auto:$('autoVe')?.checked !== false,
                colType, b, h, fc, fy, cover, transverseDb:tDb,
                nBar:candidate.nBar, ab:candidate.ab, beta1, db:candidate.db, layout,
                Pu, lu,
                VuxTf:Math.abs(num('Vu')), VuyTf:Math.abs(num('Vuy')), manualVe:num('Ve'),
                mprFactor:num('mprFactor') || 1.25,
                PuMin:candidateOptional('mprPuMin'), PuMax:candidateOptional('mprPuMax'),
                beamCapX:num('VeBeamCapX'), beamCapY:num('VeBeamCapY'),
              });
              const candidateNu = Pu * 1000;
              const candidateLowAxial = candidateNu < Ag * fc / 20;
              const candidateEqX = seismic ? (($('autoVe')?.checked !== false) ? Math.max(candidateVe.autoX, candidateVe.manual) : candidateVe.manual) : 0;
              const candidateEqY = seismic ? (($('autoVe')?.checked !== false) ? Math.max(candidateVe.autoY, candidateVe.manual) : candidateVe.manual) : 0;
              const forceVc0X = seismic && candidateLowAxial && candidateVe.designX > 0 && candidateEqX >= 0.5 * candidateVe.designX;
              const forceVc0Y = seismic && candidateLowAxial && candidateVe.designY > 0 && candidateEqY >= 0.5 * candidateVe.designY;
              const transverseSearch = isRectCandidate
                ? ColumnTransverseDesigner.search({
                    b, h, cover, Ag, fc, fy, Pu,
                    mainDb:candidate.db, bundle:candidate.bundle, nSide:candidate.nSide,
                    dX:candidateDepth.d_x, dY:candidateDepth.d_y,
                    designVx:candidateVe.designX, designVy:candidateVe.designY,
                    forceVc0X, forceVc0Y,
                    seismic, tieFy, crossTieFy, phiShear:PHI.shear,
                    barTable:REBAR_TABLE, bars:[transverseNo], limit:1,
                  })
                : ColumnTransverseDesigner.searchCircular({
                    D:b, cover, Ag, fc, fy, Pu,
                    mainDb:candidate.db, nBar:candidate.nBar,
                    dX:candidateDepth.d_x, dY:candidateDepth.d_y,
                    designVx:candidateVe.designX, designVy:candidateVe.designY,
                    forceVc0X, forceVc0Y,
                    seismic, hoopFy:colType === 'circle' ? spiralFy : tieFy, phiShear:PHI.shear,
                    barTable:REBAR_TABLE, bars:[transverseNo], limit:1,
                  });
              const transverse = transverseSearch.candidates?.[0] || null;
              return transverse ? {
                tDb,
                transverse:{
                  ...transverse,
                  designVx:candidateVe.designX,
                  designVy:candidateVe.designY,
                  forceVc0X, forceVc0Y,
                },
              } : null;
            };
            const pmForBar = tDb => {
              const candidateX = computePMSection(b, h, fc, fy, cover, candidate.nBar, candidate.ab, beta1, colType, candidate.db, layout, tDb);
              const candidateY = isRectCandidate
                ? computePMSection(h, b, fc, fy, cover, candidate.nBar, candidate.ab, beta1, colType, candidate.db, rotateLayoutForY(layout), tDb)
                : computePMSection(b, b, fc, fy, cover, candidate.nBar, candidate.ab, beta1, colType, candidate.db, null, tDb);
              return ColumnEvaluator.evaluateDemand({
                pmDesignX:candidateX.pmDesign,
                pmDesignY:candidateY.pmDesign,
                axisX:{ Pc, Cm, isShort, minEccCm:minEccX },
                axisY:{ Pc:Pc_y, Cm, isShort, minEccCm:minEccY },
                swayMode,
                deltaS,
                biaxialOptions:{
                  colType, b, h, cover, nBar:candidate.nBar, ab:candidate.ab, db:candidate.db, layout, transverseDb:tDb,
                  fc, fy, beta1, phiFactorComp:candidateX.phiFactorComp, phiPnMax:candidateX.phiPnMax,
                },
              }, { Pu, Mx:Mux, My:Muy }, { capacityAtPu:computeBiaxialSurfaceAtPu });
            };
            // 號數清單與排序鍵同 shared/column-transverse-designer.js 的 DEFAULT_BARS 與 search／searchCircular 排序。
            const compareTransverse = isRectCandidate
              ? (a, c) => a.transverseSteel - c.transverseSteel || a.nCrossTieX + a.nCrossTieY - c.nCrossTieX - c.nCrossTieY || c.spacing - a.spacing || c.utilization - a.utilization
              : (a, c) => a.transverseSteel - c.transverseSteel || c.spacing - a.spacing || c.utilization - a.utilization;
            const ranked = CANDIDATE_TRANSVERSE_BARS.map(transverseForBar).filter(Boolean)
              .sort((a, c) => compareTransverse(a.transverse, c.transverse));
            let lastPmUtilization = Infinity;
            for (const option of ranked) {
              const evaluation = pmForBar(option.tDb);
              if (!(evaluation.status === 'evaluated' && evaluation.ok)) {
                if (Number.isFinite(evaluation.utilization)) lastPmUtilization = evaluation.utilization;
                continue;
              }
              return {
                ok:true,
                utilization:Math.max(evaluation.utilization, option.transverse.utilization),
                pmUtilization:evaluation.utilization,
                phiMnX:evaluation.phiMnAtPu,
                phiMnY:evaluation.phiMnyAtPu,
                transverse:option.transverse,
              };
            }
            return { ok:false, utilization:ranked.length ? lastPmUtilization : Infinity };
          }
      : null;
    const designSearch = !candidateEvaluator
      ? null
      : (colType === 'rect'
          ? window.ColumnRebarDesigner.search({
              b, h, cover, tieDb:REBAR_TABLE['#5'].db, seismic, barTable:REBAR_TABLE, limit:5,
              evaluateCandidate:candidateEvaluator,
            })
          : window.ColumnRebarDesigner.searchCircular({
              D:b, cover, transverseDb:REBAR_TABLE['#5'].db, seismic, barTable:REBAR_TABLE, limit:5,
              evaluateCandidate:candidateEvaluator,
            }));

    // 不對失敗試算發布容量或計算書，但仍提供獨立搜尋所得候選供使用者套用。
    if (trialGeometryError) {
      blockColumnGeometry(trialGeometryError);
      if (designSearch) {
        columnBlockedDesignSearch = designSearch;
        renderColumnRebarDesignCandidates(designSearch);
      }
      return;
    }

    const columnEvaluatorBase = {
      pmDesignX: secX.pmDesign,
      pmDesignY: secY.pmDesign,
      axisX: { Pc, Cm, isShort, minEccCm:minEccX },
      axisY: { Pc:Pc_y, Cm, isShort, minEccCm:minEccY },
      swayMode,
      deltaS,
      biaxialOptions: {
        colType, b, h, cover, nBar, ab, db, layout:columnLayout, transverseDb:transverseDbForBars,
        fc, fy, beta1, phiFactorComp, phiPnMax,
      },
    };

    // === Bresler reciprocal / load contour (使用放大後 Mc, Mcy) ===
    let breslerRatio = null, breslerMethod = null, breslerOk = null;
    if (Mcy > 0 || Mc > 0) {
      const ratioPu = (phiPnMax > 0) ? Pu / phiPnMax : 0;
      if (ratioPu >= 0.1 && Pu > 0) {
        const phiPo = phiFactorComp * Po;
        if (phiPnAtMu && phiPnAtMuy && phiPnAtMu > 0 && phiPnAtMuy > 0) {
          const invPn = 1 / phiPnAtMu + 1 / phiPnAtMuy - 1 / phiPo;
          const phiPnBres = (invPn > 0) ? 1 / invPn : Infinity;
          breslerRatio = Pu / phiPnBres;
          breslerMethod = 'Bresler reciprocal';
          breslerOk = breslerRatio <= 1.0;
        }
      } else {
        if (phiMnAtPu && phiMnyAtPu && phiMnAtPu > 0 && phiMnyAtPu > 0) {
          breslerRatio = Mc / phiMnAtPu + Mcy / phiMnyAtPu;
          breslerMethod = '載重輪廓 α=1';
          breslerOk = breslerRatio <= 1.0;
        }
      }
    }

    // 6.6.4.5.4 M2,min 逐軸分別施加：(Mc 含 M2,min, Mcy 實際) 與 (Mc 實際, Mcy 含 M2,min) 取較不利者
    const biaxialScenarios = (magnifiedX.m2minGoverns || magnifiedY.m2minGoverns)
      ? [
          { Mx: Mc, My: magnifiedY.m2minGoverns ? magnifiedY.momentActual : Mcy },
          { Mx: magnifiedX.m2minGoverns ? magnifiedX.momentActual : Mc, My: Mcy },
        ]
      : [{ Mx: Mc, My: Mcy }];
    const biaxialSurface = biaxialScenarios
      .map(scenario => computeBiaxialSurfaceAtPu({
        colType, b, h, cover, nBar, ab, db, layout: columnLayout, transverseDb: transverseDbForBars,
        fc, fy, beta1, Pu, Mx: scenario.Mx, My: scenario.My,
        phiFactorComp, phiPnMax, phiMnAtPu, phiMnyAtPu
      }))
      .reduce((worst, item) => (!worst || item.ratio > worst.ratio) ? item : worst, null);
    const biaxialSurfaceRatio = biaxialSurface.ratio;
    const biaxialSurfaceOk = biaxialSurface.ok;

    // === 縱筋橫向支撐檢核 (規範 25.7.2.3 / 18.4.5.2) — 4 面獨立 ===
    let lsTop = null, lsBot = null, lsLeft = null, lsRight = null;
    let lsB = null, lsH = null;  // 兼容變數 (顯示用)
    let legsXMin = 2, legsYMin = 2;
    if (colType === 'rect' && columnLayout) {
      // 各面採用 max(角隅, 該面內部) 的束筋等效直徑作保守估算
      const dbT = Math.sqrt(Math.max(columnLayout.cornerBundle, columnLayout.topBundle))   * db;
      const dbBo= Math.sqrt(Math.max(columnLayout.cornerBundle, columnLayout.botBundle))   * db;
      const dbL = Math.sqrt(Math.max(columnLayout.cornerBundle, columnLayout.leftBundle))  * db;
      const dbR = Math.sqrt(Math.max(columnLayout.cornerBundle, columnLayout.rightBundle)) * db;
      lsTop   = lateralSupportCheck(b, columnLayout.topN,   cover, tieDb, dbT,  seismic, seismicHxLimit, seismicHighHxTrigger);
      lsBot   = lateralSupportCheck(b, columnLayout.botN,   cover, tieDb, dbBo, seismic, seismicHxLimit, seismicHighHxTrigger);
      lsLeft  = lateralSupportCheck(h, columnLayout.leftN,  cover, tieDb, dbL,  seismic, seismicHxLimit, seismicHighHxTrigger);
      lsRight = lateralSupportCheck(h, columnLayout.rightN, cover, tieDb, dbR,  seismic, seismicHxLimit, seismicHighHxTrigger);
      // X 向肢數：取上下面所需肢數的最大值 (因為箍筋同時繞兩面)
      legsXMin = Math.max(lsTop.legsMin, lsBot.legsMin);
      legsYMin = Math.max(lsLeft.legsMin, lsRight.legsMin);
      // 兼容變數：取較嚴格者
      lsB = (lsTop.unsupClear >= lsBot.unsupClear) ? lsTop : lsBot;
      lsH = (lsLeft.unsupClear >= lsRight.unsupClear) ? lsLeft : lsRight;
    }

    // === 自動建議 vs 工程師核可 ===
    // 繫筋數 nct = legs - 2 (扣除周邊箍筋本身的 2 肢)
    const tieOverride = document.getElementById('tieOverride')?.checked;
    const nctXEl = document.getElementById('nCrossTieX');
    const nctYEl = document.getElementById('nCrossTieY');
    const lxEl = document.getElementById('legsX');
    const lyEl = document.getElementById('legsY');
    if (!tieOverride && colType === 'rect') {
      const nctXMin = Math.max(0, legsXMin - 2);
      const nctYMin = Math.max(0, legsYMin - 2);
      if (nctXEl) { if (Number(nctXEl.value) !== nctXMin) nctXEl.value = nctXMin; nctXEl.readOnly = true; }
      if (nctYEl) { if (Number(nctYEl.value) !== nctYMin) nctYEl.value = nctYMin; nctYEl.readOnly = true; }
      if (lxEl) lxEl.value = legsXMin;
      if (lyEl) lyEl.value = legsYMin;
    } else {
      if (nctXEl) nctXEl.readOnly = false;
      if (nctYEl) nctYEl.readOnly = false;
      // 由 nCrossTie* 反推 legs* (使用者指定)
      if (lxEl && nctXEl) lxEl.value = 2 + Math.max(0, Math.round(Number(nctXEl.value) || 0));
      if (lyEl && nctYEl) lyEl.value = 2 + Math.max(0, Math.round(Number(nctYEl.value) || 0));
    }

    // === 剪力 (兩方向獨立) ===
    // X/Y 有效深度由實際主筋座標推算，並取可逆彎矩下較小值作保守檢核。
    const legsX = num('legsX') || legs;
    const legsY = num('legsY') || legs;
    const shearDepth = buildShearDepths(colType, b, h, cover, nBar, ab, db, columnLayout, transverseDbForBars);
    const d_x = shearDepth.d_x;
    const d_y = shearDepth.d_y;
    const d = d_x;  // 兼容後續變數
    const Nu = Pu * 1000;  // kgf
    const lambdaC = 1.0;   // 常重混凝土
    const sqrtFc = Math.sqrt(fc);
    const vcBaseStress = 0.53 * lambdaC * sqrtFc;
    const vcNuTermRaw = Ag > 0 ? Nu / (6 * Ag) : 0;
    const vcNuTerm = vcNuTermRaw > 0 ? Math.min(vcNuTermRaw, 0.05 * fc) : vcNuTermRaw;
    const vcStress = Math.max(0, vcBaseStress + vcNuTerm);
    const shearWidthY = (colType === 'circle' || colType === 'circleTied') ? b : h;
    const Vc_x_raw = vcStress * b * d_x;
    const Vc_y_raw = vcStress * shearWidthY * d_y;
    const Vc_x_cap = 1.33 * lambdaC * sqrtFc * b * d_x;
    const Vc_y_cap = 1.33 * lambdaC * sqrtFc * shearWidthY * d_y;
    const Vc_x = Math.min(Vc_x_raw, Vc_x_cap);
    const Vc_y = Math.min(Vc_y_raw, Vc_y_cap);
    const Vc = Vc_x;
    const phiVc = PHI.shear * Vc_x;
    const phiVc_y = PHI.shear * Vc_y;
    const tieAb = REBAR_TABLE[tieNo].area;
    const spiralBar = $('spiralBar') ? $('spiralBar').value : tieNo;
    const spiralAb = REBAR_TABLE[spiralBar]?.area || tieAb;
    const spiralS = num('spiralS') || tieS;
    const dbLongSpacing = (colType === 'rect') ? Math.min(cornerDb, faceDb) : db;
    const transverseDbForHx = (colType === 'circle') ? (REBAR_TABLE[spiralBar]?.db || tieDb) : tieDb;
    const seismicHx = seismic ? seismicHxForColumn({
      colType, b, h, cover, transverseDb: transverseDbForHx, dbLong: dbLongSpacing, nBar,
      lsTop, lsBot, lsLeft, lsRight
    }) : null;
    const seismicTieSpacing = seismic ? seismicHoopSpacingLimit({ colType, b, h, fy, dbLong: dbLongSpacing, hx: seismicHx }) : null;
    const nonseismicTieSpacingLimit = Math.min(16 * dbLongSpacing, 48 * tieDb, (colType === 'circle' || colType === 'circleTied') ? b : Math.min(b, h));
    const codeTieSpacingLimit = seismic ? seismicTieSpacing.limit : nonseismicTieSpacingLimit;
    const codeTieSpacingReason = seismic ? `18.4.5.3 (${seismicTieSpacing.reason})` : '10.7 一般柱箍筋間距';
    const adoptedTieSpacing = (colType === 'circle') ? spiralS : tieS;
    const firstHoopDist = optNum('firstHoopDist');
    const outsideTieSInput = optNum('outsideTieS');
    const outsideTieS = outsideTieSInput == null ? adoptedTieSpacing : outsideTieSInput;
    const lapSpliceStart = optNum('lapSpliceStart');
    const lapSpliceEnd = optNum('lapSpliceEnd');
    const lapSpliceHasInput = lapSpliceStart != null || lapSpliceEnd != null;
    const lapSpliceComplete = lapSpliceStart != null && lapSpliceEnd != null;
    const seismicLo = seismic ? Math.max(lu / 6, Math.max(b, h), 45) : null;
    const seismicFirstHoopLimit = seismic ? codeTieSpacingLimit / 2 : null;
    const seismicMidSpacingLimit = seismic ? Math.min(6 * dbLongSpacing, 15) : null;
    const lapMiddleStart = seismic ? lu / 4 : null;
    const lapMiddleEnd = seismic ? 3 * lu / 4 : null;
    const okFirstHoop = !seismic ? null : (firstHoopDist == null ? null : firstHoopDist <= seismicFirstHoopLimit + 1e-6);
    const okOutsideTieSpacing = !seismic ? null : outsideTieS <= seismicMidSpacingLimit + 1e-6;
    const okLapZone = !seismic ? null : (!lapSpliceHasInput ? null : (
      lapSpliceComplete && lapSpliceStart < lapSpliceEnd - 1e-6 &&
      lapSpliceStart >= lapMiddleStart - 1e-6 && lapSpliceEnd <= lapMiddleEnd + 1e-6
    ));
    const lapSpliceLength = optNum('lapSpliceLength');
    const lapSpliceRatio = optNum('lapSpliceRatio');
    const lapSpliceClassRequested = String($('lapSpliceClass')?.value || 'B').toUpperCase() === 'A' ? 'A' : 'B';
    let lapSpliceClass = lapSpliceClassRequested;
    let lapSpliceClassB = lapSpliceClass !== 'A';
    const bondBars = [{ key:barNo, label:(colType === 'rect' ? '角隅筋 ' : '縱筋 ') + barNo, db }];
    const hasFaceBars = colType === 'rect' && columnLayout && ['topN','botN','leftN','rightN'].some(k=>columnLayout[k] > 2);
    if (hasFaceBars && faceBarNo !== barNo) bondBars.push({key:faceBarNo,label:'面筋 ' + faceBarNo, db:faceDb});
    const bond = updateBondPlanes(fy, bondBars, [colType,b,h,lu,cover,nBar,columnLayout,tieNo,tieS,crossTieNo,crossTieS,spiralBarForBars,spiralS,legs,legsX,legsY,
      $('columnDevTop').value,$('columnDevBottom').value,lapSpliceStart,lapSpliceEnd,lapSpliceLength]);
    const lapDb = dbMax;
    // 表 25.4.2.3 條件：以實際最小淨距判定（矩形柱取四側位置數，圓形柱取弦長淨距），
    // 淨保護層 = cover + 箍筋 db；箍筋間距 ≤ 規範上限時才視為「肋筋或箍筋不少於最小值」
    const columnClearCover = cover + tieDb;
    const columnClearSpacing = (() => {
      if (colType === 'rect' && columnLayout) {
        const side = (face, n) => n > 1 ? (face - 2 * columnClearCover - n * dbEq) / (n - 1) : Infinity;
        return Math.min(side(b, columnLayout.topN), side(b, columnLayout.botN), side(h, columnLayout.leftN), side(h, columnLayout.rightN));
      }
      if (colType !== 'rect' && nBar > 1) {
        const radius = (b - 2 * columnClearCover - dbEq) / 2;
        return 2 * radius * Math.sin(Math.PI / nBar) - dbEq;
      }
      return NaN;
    })();
    const columnTieSpacingOk = adoptedTieSpacing <= codeTieSpacingLimit + 1e-6;
    const columnDevCondition = DevLength.spacingCondition({
      db: dbEq, clearSpacing: columnClearSpacing, clearCover: columnClearCover, minTransverse: columnTieSpacingOk
    });
    const lapDevOpts = { fc, fy, db: lapDb, lambda: 1.0, psit: 1.0, psie: 1.0, condition: columnDevCondition };
    const lapPsiG = DevLength.lapGradeFactor(fy);
    const lapLdTension = window.DevLength?.ldTension ? window.DevLength.ldTension(lapDevOpts) : null;
    const lapLengthReqA = window.DevLength?.lapSplice ? window.DevLength.lapSplice({ ...lapDevOpts, classB: false }) : null;
    const lapLengthReqB = window.DevLength?.lapSplice ? window.DevLength.lapSplice({ ...lapDevOpts, classB: true }) : null;
    let lapLengthReq = lapSpliceClassB ? lapLengthReqB : lapLengthReqA;
    let okLapLength = !seismic ? null : (lapSpliceLength == null || lapLengthReq == null ? null : lapSpliceLength >= lapLengthReq - 1e-6);
    let lapClassAAstRatio = null;
    let lapClassAAstOk = null;
    let lapClassASpliceOk = null;
    let okLapClassA = lapSpliceClassRequested === 'A' ? null : true;
    let lapClassANote = '';
    const columnDevTop = optNum('columnDevTop');
    const columnDevBottom = optNum('columnDevBottom');
    const columnDevTypeLabels = { straight:'直線錨定', hook:'彎鉤錨定', mechanical:'機械錨定', other:'其他端部構造' };
    const normalizeColumnDevType = (value) => columnDevTypeLabels[value] ? value : 'straight';
    const columnDevTopType = normalizeColumnDevType(String($('columnDevTopType')?.value || 'straight'));
    const columnDevBottomType = normalizeColumnDevType(String($('columnDevBottomType')?.value || 'straight'));
    const columnDevDb = dbMax;
    const columnDevOpts = { fc, fy, db: columnDevDb, lambda: 1.0, psit: 1.0, psie: 1.0, condition: columnDevCondition };
    const columnLdTension = window.DevLength?.ldTension ? window.DevLength.ldTension(columnDevOpts) : null;
    const columnLdCompression = window.DevLength?.ldCompression ? window.DevLength.ldCompression(columnDevOpts) : null;
    const columnDevReq = columnLdTension;
    const buildColumnDevEndCheck = (type, value, label) => {
      const typeLabel = columnDevTypeLabels[type] || columnDevTypeLabels.straight;
      if (type !== 'straight') {
        const note = type === 'mechanical'
          ? '須依產品認可資料、專案文件與配筋圖人工複核'
          : '須依配筋圖與相對應錨定構造規定人工複核';
        return { type, typeLabel, value, ok:null, manual:true, hasInput:true, text:`${label}${typeLabel}；非直線 ℓd 自動檢核，${note}` };
      }
      if (value == null || columnDevReq == null) {
        return { type, typeLabel, value, ok:null, manual:true, hasInput:false, text:`${label}${typeLabel}；未輸入；ℓd,req=${columnDevReq?.toFixed(1) ?? '—'} cm，需人工複核` };
      }
      const ok = value >= columnDevReq - 1e-6;
      return { type, typeLabel, value, ok, manual:false, hasInput:true, text:`${label}${value.toFixed(1)} cm ${ok ? '≥' : '<'} ℓd,req ${columnDevReq.toFixed(1)} cm` };
    };
    const columnDevTopCheck = buildColumnDevEndCheck(columnDevTopType, columnDevTop, '柱頂');
    const columnDevBottomCheck = buildColumnDevEndCheck(columnDevBottomType, columnDevBottom, '柱底');
    const okColumnDevTop = columnDevTopCheck.ok;
    const okColumnDevBottom = columnDevBottomCheck.ok;
    const columnDevelopmentHasInput = columnDevTopCheck.hasInput || columnDevBottomCheck.hasInput;
    const columnDevelopmentManual = columnDevelopmentHasInput && (columnDevTopCheck.manual || columnDevBottomCheck.manual);
    const okColumnDevelopment = columnDevelopmentHasInput
      ? ([okColumnDevTop, okColumnDevBottom].some(v => v === false) ? false : (columnDevelopmentManual ? null : true))
      : null;
    // 剪力鋼筋面積：分離外箍 (2 肢) + 繫筋 (各方向獨立號數/間距)
    const nctX = Math.max(0, legsX - 2);  // X 向繫筋數
    const nctY = Math.max(0, legsY - 2);  // Y 向繫筋數
    const useSpiralShear = colType === 'circle';
    const shearMainAb = useSpiralShear ? spiralAb : tieAb;
    const shearMainS = useSpiralShear ? spiralS : tieS;
    const shearMainFy = useSpiralShear ? spiralFy : tieFy;
    const shearMainLabel = useSpiralShear ? '螺箍筋' : '外箍';
    const shearNctX = useSpiralShear ? 0 : nctX;
    const shearNctY = useSpiralShear ? 0 : nctY;
    const Av_x = 2 * shearMainAb + shearNctX * crossTieAb;
    const Av_y = 2 * shearMainAb + shearNctY * crossTieAb;
    const Av = Av_x;  // 兼容
    // Vs = 主要橫向筋貢獻 (2 肢) + 繫筋貢獻 (矩形柱各方向獨立)
    const Vs_tie_x  = (2 * shearMainAb * shearMainFy * d_x) / shearMainS;
    const Vs_ct_x   = shearNctX > 0 ? (shearNctX * crossTieAb * crossTieFy * d_x) / crossTieS : 0;
    const Vs = Vs_tie_x + Vs_ct_x;
    const Vs_tie_y  = (2 * shearMainAb * shearMainFy * d_y) / shearMainS;
    const Vs_ct_y   = shearNctY > 0 ? (shearNctY * crossTieAb * crossTieFy * d_y) / crossTieS : 0;
    const Vs_y = Vs_tie_y + Vs_ct_y;
    const phiVs = PHI.shear * Vs;
    const phiVs_y = PHI.shear * Vs_y;

    // === 耐震橫向鋼筋量 (規範 18.4.5.4) ===
    let rhoS = NaN, rhoSReq = NaN, rhoSReqParts = null;
    let ashRatioX = NaN, ashRatioY = NaN, ashRatioReq = NaN;
    let ashDemand = null, confinementOk = null, confinementHighTrigger = false;
    let confinementNote = '—';
    const fytLimit = 7000;
    const fytLimitOk = (() => {
      if (colType === 'circle') return spiralFy <= fytLimit;
      if (colType === 'circleTied') return tieFy <= fytLimit;
      return Math.max(tieFy, crossTieFy) <= fytLimit;
    })();
    if (colType === 'circle' || colType === 'circleTied') {
      const D = b;
      const Dch = Math.max(0, D - 2 * cover);
      const Ach_sp = Math.PI * Dch * Dch / 4;
      const hoopBar = (colType === 'circle') ? ($('spiralBar')?.value || '#4') : tieNo;
      const hoopArea = REBAR_TABLE[hoopBar].area;
      const hoopS = (colType === 'circle') ? (num('spiralS') || 5) : tieS;
      const hoopFy = (colType === 'circle') ? spiralFy : tieFy;
      rhoS = Dch > 0 && hoopS > 0 ? (4 * hoopArea) / (Dch * hoopS) : NaN;
      ashDemand = confinementDemand({ Ag, Ach: Ach_sp, fc, fyt: hoopFy, PuKgf: Nu, nl: nBar, circular: true });
      rhoSReq = ashDemand.req;
      rhoSReqParts = ashDemand.parts;
      confinementHighTrigger = ashDemand.highTrigger;
      confinementOk = !seismic ? null : (rhoS >= rhoSReq && fytLimitOk);
      confinementNote = `ρs=${isFinite(rhoS)?rhoS.toFixed(4):'—'} / req=${isFinite(rhoSReq)?rhoSReq.toFixed(4):'—'}`;
    } else {
      const coreB = Math.max(0, b - 2 * cover);
      const coreH = Math.max(0, h - 2 * cover);
      const Ach_rect = coreB * coreH;
      const nl = columnLayout
        ? 4 + Math.max(0, columnLayout.topN - 2) + Math.max(0, columnLayout.botN - 2)
            + Math.max(0, columnLayout.leftN - 2) + Math.max(0, columnLayout.rightN - 2)
        : Math.max(4, nBar);
      const fytConf = Math.min(tieFy, crossTieFy);
      ashDemand = confinementDemand({ Ag, Ach: Ach_rect, fc, fyt: fytConf, PuKgf: Nu, nl, circular: false });
      ashRatioReq = ashDemand.req;
      confinementHighTrigger = ashDemand.highTrigger;
      // 以每單位柱高的橫向筋面積 / 核心尺度計算，可處理外箍與繫筋間距不同的情況。
      const AshPerLenX = (2 * tieAb) / tieS + (nctX > 0 ? (nctX * crossTieAb) / crossTieS : 0);
      const AshPerLenY = (2 * tieAb) / tieS + (nctY > 0 ? (nctY * crossTieAb) / crossTieS : 0);
      ashRatioX = coreH > 0 ? AshPerLenX / coreH : NaN;
      ashRatioY = coreB > 0 ? AshPerLenY / coreB : NaN;
      confinementOk = !seismic ? null : (ashRatioX >= ashRatioReq && ashRatioY >= ashRatioReq && fytLimitOk);
      confinementNote = `X=${isFinite(ashRatioX)?ashRatioX.toFixed(4):'—'}, Y=${isFinite(ashRatioY)?ashRatioY.toFixed(4):'—'} / req=${isFinite(ashRatioReq)?ashRatioReq.toFixed(4):'—'}`;
    }

    // === 耐震設計剪力 Ve 與塑鉸區 Vc=0 (規範 18.4.6.1 / 18.4.6.2.1) ===
    const autoVeOn = $('autoVe') ? $('autoVe').checked : true;
    const optionalNum = (id) => {
      const el = $(id);
      if (!el || String(el.value || '').trim() === '') return null;
      const v = parseFloat(el.value);
      return Number.isFinite(v) ? v : null;
    };
    const veDemand = buildProbableShearDemand({
      seismic,
      auto: autoVeOn,
      colType,
      b,
      h,
      fc,
      fy,
      cover,
      transverseDb: transverseDbForBars,
      nBar,
      ab,
      beta1,
      db,
      layout: columnLayout,
      Pu,
      lu,
      VuxTf: Math.abs(num('Vu')),
      VuyTf: Math.abs(num('Vuy')),
      manualVe: num('Ve'),
      mprFactor: num('mprFactor') || 1.25,
      PuMin: optionalNum('mprPuMin'),
      PuMax: optionalNum('mprPuMax'),
      beamCapX: num('VeBeamCapX'),
      beamCapY: num('VeBeamCapY')
    });
    const Ve = seismic ? veDemand.governing : veDemand.manual; // tf, 耐震 X/Y 控制值
    const designVxTf = veDemand.designX;
    const designVyTf = veDemand.designY;
    const eqShearX = seismic ? (autoVeOn ? Math.max(veDemand.autoX, veDemand.manual) : veDemand.manual) : 0;
    const eqShearY = seismic ? (autoVeOn ? Math.max(veDemand.autoY, veDemand.manual) : veDemand.manual) : 0;
    const lowAxialCol = Nu < (Ag * fc / 20);     // kgf
    const highEqShearX = designVxTf > 0 && eqShearX >= 0.5 * designVxTf;
    const highEqShearY = designVyTf > 0 && eqShearY >= 0.5 * designVyTf;
    const highEqShear = highEqShearX || highEqShearY;
    const forceVc0X = seismic && lowAxialCol && highEqShearX;
    const forceVc0Y = seismic && lowAxialCol && highEqShearY;
    const forceVc0 = forceVc0X || forceVc0Y;
    const phiVc_eff = forceVc0X ? 0 : phiVc;
    const phiVc_y_eff = forceVc0Y ? 0 : phiVc_y;
    const phiVn = phiVc_eff + phiVs;
    const phiVn_y = phiVc_y_eff + phiVs_y;
    const shearSectionNomX = Vc_x + 2.12 * lambdaC * sqrtFc * b * d_x;
    const shearSectionNomY = Vc_y + 2.12 * lambdaC * sqrtFc * shearWidthY * d_y;
    const shearSectionLimitX = PHI.shear * shearSectionNomX;
    const shearSectionLimitY = PHI.shear * shearSectionNomY;
    const avMinTriggerX = PHI.shear * 0.265 * lambdaC * sqrtFc * b * d_x;
    const avMinTriggerY = PHI.shear * 0.265 * lambdaC * sqrtFc * shearWidthY * d_y;
    const avMinRequiredX = designVxTf * 1000 > avMinTriggerX + 1e-6;
    const avMinRequiredY = designVyTf * 1000 > avMinTriggerY + 1e-6;
    const avMinDemandFytPerLenX = Math.max(0.2 * lambdaC * sqrtFc * b, 3.5 * b);
    const avMinDemandFytPerLenY = Math.max(0.2 * lambdaC * sqrtFc * shearWidthY, 3.5 * shearWidthY);
    const avMinDemandRootX = 0.2 * lambdaC * sqrtFc * b;
    const avMinDemandRootY = 0.2 * lambdaC * sqrtFc * shearWidthY;
    const avMinDemandFlatX = 3.5 * b;
    const avMinDemandFlatY = 3.5 * shearWidthY;
    const avMinProvidedFytPerLenX =
      (2 * shearMainAb * shearMainFy) / shearMainS +
      (shearNctX > 0 ? (shearNctX * crossTieAb * crossTieFy) / crossTieS : 0);
    const avMinProvidedFytPerLenY =
      (2 * shearMainAb * shearMainFy) / shearMainS +
      (shearNctY > 0 ? (shearNctY * crossTieAb * crossTieFy) / crossTieS : 0);
    const okShearAvMinX = !avMinRequiredX || avMinProvidedFytPerLenX + 1e-6 >= avMinDemandFytPerLenX;
    const okShearAvMinY = !avMinRequiredY || avMinProvidedFytPerLenY + 1e-6 >= avMinDemandFytPerLenY;
    const okShearAvMinNow = okShearAvMinX && okShearAvMinY;
    let shearSpacingLimitAuto = Infinity;
    let shearSpacingReason = '';
    {
      const forcePerSpacingX = 2 * shearMainAb * shearMainFy + shearNctX * crossTieAb * crossTieFy;
      const forcePerSpacingY = 2 * shearMainAb * shearMainFy + shearNctY * crossTieAb * crossTieFy;
      const caps = [];
      const addCap = (label, cap) => {
        if (Number.isFinite(cap) && cap > 0) caps.push({ label, cap });
      };
      const reqVsX = Math.max(0, (designVxTf * 1000 - phiVc_eff) / PHI.shear);
      const reqVsY = Math.max(0, (designVyTf * 1000 - phiVc_y_eff) / PHI.shear);
      addCap('X 剪力強度', reqVsX > 0 ? forcePerSpacingX * d_x / reqVsX : Infinity);
      addCap('Y 剪力強度', reqVsY > 0 ? forcePerSpacingY * d_y / reqVsY : Infinity);
      addCap('X Av,min', avMinRequiredX ? forcePerSpacingX / avMinDemandFytPerLenX : Infinity);
      addCap('Y Av,min', avMinRequiredY ? forcePerSpacingY / avMinDemandFytPerLenY : Infinity);
      if (caps.length) {
        const governing = caps.reduce((a, b) => b.cap < a.cap ? b : a);
        shearSpacingLimitAuto = governing.cap;
        shearSpacingReason = governing.label;
      }
    }
    const totalSpacingLimitAuto = Math.min(codeTieSpacingLimit, shearSpacingLimitAuto);
    const totalSpacingReasonAuto = Number.isFinite(shearSpacingLimitAuto) && shearSpacingLimitAuto < codeTieSpacingLimit - 1e-6
      ? shearSpacingReason
      : codeTieSpacingReason;
    if (currentMode === 'design' && !tieOverride && Number.isFinite(totalSpacingLimitAuto)) {
      const currentSpacing = adoptedTieSpacing;
      const targetSpacing = Math.max(2.5, Math.floor(Math.min(currentSpacing, totalSpacingLimitAuto) * 2) / 2);
      if (targetSpacing + 1e-6 < currentSpacing) {
        if (useSpiralShear) {
          const spEl = $('spiralS');
          if (spEl) spEl.value = targetSpacing;
        } else {
          const tieSEl = $('tieS');
          const ctSEl = $('crossTieS');
          if (tieSEl) tieSEl.value = targetSpacing;
          if (ctSEl) ctSEl.value = targetSpacing;
        }
        window.__columnSkipBaseTieAuto = true;
        calcColumn();
        return;
      }
    }

    // (細長效應計算已上移至 P-M 計算之前)

    // === 結果輸出 ===
    setResult('r-Po', Po, 'tf', 1);
    setResult('r-PnMax', phiPnMax, 'tf', 1);
    setResult('r-PnAtMu', phiPnAtMu, 'tf', 1);
    setResult('r-MnAtPu', phiMnAtPu, 'tf·m', 2);
    setResult('r-MnyAtPu', phiMnyAtPu, 'tf·m', 2);
    {
      const el = $('r-biaxialSurface');
      if (el) {
        const v = el.querySelector('.value');
        el.classList.remove('ok','warn','fail');
        if (!isFinite(biaxialSurfaceRatio)) {
          v.textContent = '—';
          el.classList.add('warn');
        } else {
          v.textContent = `${biaxialSurfaceRatio.toFixed(3)}`;
          el.classList.add(biaxialSurfaceOk ? 'ok' : 'fail');
        }
      }
    }
    {
      const el = $('r-bresler');
      if (el) {
        const v = el.querySelector('.value');
        el.classList.remove('ok','warn','fail');
        if (breslerRatio == null) {
          v.textContent = '— (Muy=0)';
        } else {
          v.textContent = `${breslerRatio.toFixed(3)} (${breslerMethod})`;
          el.classList.add(breslerOk ? 'ok' : 'fail');
        }
      }
    }
    setResult('r-rhog', rhog, '', 4);
    setResult('r-dx', d_x, 'cm', 2);
    setResult('r-dy', d_y, 'cm', 2);
    setResult('r-phiVn', phiVn / 1000, 'tf', 2);
    setResult('r-phiVnY', phiVn_y / 1000, 'tf', 2);
    setResult('r-slender', klr, '', 1, isShort ? 'ok' : 'warn');
    {
      const el = $('r-deltaNS');
      if (el){
        const v = el.querySelector('.value');
        v.textContent = isFinite(deltaNS) ? deltaNS.toFixed(3) : '∞ (屈挫)';
        el.classList.remove('ok','warn','fail');
        if (!isFinite(deltaNS) || deltaNS > 1.4) el.classList.add('fail');
        else if (deltaNS > 1.0) el.classList.add('warn');
        else el.classList.add('ok');
      }
    }
    setResult('r-Mc', isFinite(Mc) ? Mc : NaN, 'tf·m', 2);
    setResult('r-Ast', Ast, 'cm²', 2);
    setResult('r-Ag', Ag, 'cm²', 0);
    setResult('r-loadPu', Pu, 'tf', 1);
    setResult('r-loadMux', Mux, 'tf·m', 2);
    setResult('r-loadMuy', Muy, 'tf·m', 2);
    setResult('r-loadVu', Vu / 1000, 'tf', 2);
    setResult('r-loadVuy', Vuy / 1000, 'tf', 2);
    {
      const el = $('r-deltaS');
      if (el) {
        const v = el.querySelector('.value');
        v.textContent = swayMode ? (isFinite(deltaS) ? deltaS.toFixed(3) : '∞') : '— (非搖擺)';
        el.classList.remove('ok','warn','fail');
        if (swayMode) {
          if (!isFinite(deltaS) || deltaS > 1.5) el.classList.add('fail');
          else if (deltaS > 1.0) el.classList.add('warn');
          else el.classList.add('ok');
        }
      }
    }
    if (colType === 'circle' || colType === 'circleTied') {
      setResult('r-rhoS', rhoS, '', 4, rhoS >= rhoSReq ? 'ok' : 'fail');
      setResult('r-rhoSReq', rhoSReq, '', 4);
    } else {
      ['r-rhoS','r-rhoSReq'].forEach(id => {
        const el = $(id); if (!el) return;
        el.querySelector('.value').textContent = '— (非螺箍)';
        el.classList.remove('ok','warn','fail');
      });
    }
    if (colType === 'rect') {
      setResult('r-ashX', ashRatioX, '', 4, seismic ? (ashRatioX >= ashRatioReq ? 'ok' : 'fail') : null);
      setResult('r-ashY', ashRatioY, '', 4, seismic ? (ashRatioY >= ashRatioReq ? 'ok' : 'fail') : null);
      setResult('r-ashReq', ashRatioReq, '', 4);
    } else {
      const okRho = rhoS >= rhoSReq;
      setResult('r-ashX', rhoS, '', 4, seismic ? (okRho ? 'ok' : 'fail') : null);
      const ashYEl = $('r-ashY');
      if (ashYEl) {
        ashYEl.querySelector('.value').textContent = '— (圓形同向)';
        ashYEl.classList.remove('ok','warn','fail');
      }
      setResult('r-ashReq', rhoSReq, '', 4);
    }

    // === 規範檢核 ===
    const rhogMax = seismic ? 0.06 : 0.08;
    var okRhog = rhog >= 0.01 && rhog <= rhogMax;
    var pmOk;
    setCheck('c-rhog', okRhog, `${rhog.toFixed(4)} (上限 ${rhogMax})`);
    const minBars = (colType === 'circle' || colType === 'circleTied') ? 6 : 4;
    setCheck('c-nbar', nBar >= minBars, `${nBar} / ${minBars}`);

    // 排內最大根數 (位置數) 檢核 (規範 25.7.2.1：clear ≥ max(1.5·db_eq, 4 cm))
    let okBarsPerSide, barsPerSideDetail;
    if (colType === 'rect' && columnLayout) {
      const L = columnLayout;
      okBarsPerSide = (L.topN <= nMaxB) && (L.botN <= nMaxB)
                    && (L.leftN <= nMaxH) && (L.rightN <= nMaxH);
      const bundleNote = maxBundleAll > 1 ? ` (最大束筋 ${maxBundleAll} 根/位, db_eq=${dbEq.toFixed(2)})` : '';
      if (layoutMode === 'indep' && manualLayout) {
        barsPerSideDetail = `上 ${L.topN}/${nMaxB}，下 ${L.botN}/${nMaxB}，左 ${L.leftN}/${nMaxH}，右 ${L.rightN}/${nMaxH}${bundleNote}`;
      } else {
        barsPerSideDetail = `b 邊 ${L.topN}/${nMaxB}，h 邊 ${L.leftN}/${nMaxH}${bundleNote}`;
      }
    } else {
      okBarsPerSide = nBar <= nBarMaxRect;
      barsPerSideDetail = `${nBar} ≤ 圓周上限 ${nBarMaxRect}`;
    }
    setCheck('c-barsPerSide', okBarsPerSide, barsPerSideDetail);

    // 縱筋橫向支撐 (規範 25.7.2.3 / 18.4.5.2) — 4 面獨立檢核
    let okLateralSupport = null;
    let lateralSupportDetail = '—';
    if (colType === 'rect' && lsTop && lsBot && lsLeft && lsRight) {
      const geomOk = lsTop.ok && lsBot.ok && lsLeft.ok && lsRight.ok;
      const legsOk = (legsX >= legsXMin) && (legsY >= legsYMin);
      const lsOk = geomOk && legsOk;
      const passArg = geomOk ? (tieOverride ? (lsOk ? true : null) : lsOk) : false;
      const hxRuleText = seismic ? `；hx ≤ ${seismicHxLimit.toFixed(0)} cm${seismicHighHxTrigger ? ' (18.4.5.2(f) 每支周邊縱筋側撐)' : ''}` : '';
      let detail;
      if (lsOk) {
        detail = `${seismicHighHxTrigger ? '各周邊縱筋已納入側撐；' : ''}各面未支撐淨距 ≤ 15 cm${hxRuleText}；實配 X=${legsX}, Y=${legsY} ≥ 建議 X≥${legsXMin}, Y≥${legsYMin}`;
      } else if (!legsOk && geomOk) {
        detail = (tieOverride ? '⚠ 工程師核可：' : '') +
                 `肢數不足 — 實配 X=${legsX}/${legsXMin}, Y=${legsY}/${legsYMin}${hxRuleText}`;
      } else {
        const fails = [];
        const collect = (name, ls) => {
          if (!ls.okClear) fails.push(`${name} 未支撐淨距 ${ls.unsupClear.toFixed(1)} > 15`);
          if (!ls.okHx) fails.push(`${name} hx ${ls.hx.toFixed(1)} > ${ls.hxLimit.toFixed(0)}`);
        };
        collect('上', lsTop); collect('下', lsBot); collect('左', lsLeft); collect('右', lsRight);
        detail = `${fails.join('；')}${hxRuleText}`;
      }
      okLateralSupport = passArg;
      lateralSupportDetail = detail;
      setCheck('c-lateralSupport', passArg, detail);
    } else {
      setCheck('c-lateralSupport', null, '— (圓柱以螺箍/環箍處理)');
    }
    setCheck('c-devTop', okColumnDevTop, columnDevTopCheck.text);
    setCheck('c-devBottom', okColumnDevBottom, columnDevBottomCheck.text);

    if (seismic) {
      const highTxt = confinementHighTrigger ? '；已套用高軸力/高強度加嚴式' : '';
      const fytTxt = fytLimitOk ? '' : '；fyt 超過 7000 kgf/cm² 上限';
      if (colType === 'rect') {
        setCheck('c-confinement', confinementOk,
          `Ash/sbc X=${ashRatioX.toFixed(4)}, Y=${ashRatioY.toFixed(4)} ≥ ${ashRatioReq.toFixed(4)}${highTxt}${fytTxt}`);
      } else {
        setCheck('c-confinement', confinementOk,
          `ρs=${rhoS.toFixed(4)} ≥ ${rhoSReq.toFixed(4)}${highTxt}${fytTxt}`);
      }
    } else {
      setCheck('c-confinement', null, '— (未啟用 SMRF)');
    }

    // 鋼筋配置提示 (UI hint，鋼筋配置下方)
    {
      const info = $('barLayoutInfo');
      if (info && colType === 'rect' && columnLayout) {
        const L = columnLayout;
        const totalPos = 4 + Math.max(0,L.topN-2) + Math.max(0,L.botN-2) + Math.max(0,L.leftN-2) + Math.max(0,L.rightN-2);
        const bundleTxt = maxBundleAll > 1
          ? `；共 ${nBar} 根 (含束筋, max db_eq=${dbEq.toFixed(2)} cm)`
          : `；共 ${nBar} 根`;
        const modeTxt = manualLayout ? (layoutMode === 'indep' ? '【手動 4 面】' : '【手動對稱】') : '【自動】';
        let layoutTxt;
        if (manualLayout && layoutMode === 'indep') {
          layoutTxt = `上 ${L.topN}, 下 ${L.botN}, 左 ${L.leftN}, 右 ${L.rightN} 位置`;
        } else {
          layoutTxt = `b 邊 ${L.topN} 位置, h 邊 ${L.leftN} 位置`;
        }
        const cornTxt = (L.cornerBundle > 1) ? `, 角隅 ${L.cornerBundle} 束` : '';
        info.textContent = `${modeTxt} ${layoutTxt} (${totalPos} 位置${cornTxt})${bundleTxt}；建議箍筋肢數 X≥${legsXMin}, Y≥${legsYMin}`;
      } else if (info) {
        info.textContent = `圓柱：${nBar} 根均布於圓周`;
      }
      const tieInfo = $('tieAutoInfo');
      if (tieInfo && colType === 'rect') {
        tieInfo.textContent = tieOverride
          ? `自由配置中 (建議下限 X≥${legsXMin}, Y≥${legsYMin})`
          : `已依規範自動填入：X=${legsXMin}, Y=${legsYMin} 肢`;
      } else if (tieInfo) {
        tieInfo.textContent = '圓柱請以螺箍 ρs 檢核';
      }
    }

    // P-M 點在封包內：判斷 (Pu, Mux) 是否在 pmDesign 內
    pmOk = (phiMnAtPu !== null && Mc <= phiMnAtPu) && (Pu <= phiPnMax);
    setCheck('c-pmEnv', pmOk, pmOk ? `Mc=${Mc.toFixed(2)} ≤ φMn=${(phiMnAtPu||0).toFixed(1)}` : `✗ Mc=${Mc.toFixed(2)} > φMn=${(phiMnAtPu||0).toFixed(1)}`);
    if (Math.abs(Mcy) > 1e-9 && Math.abs(Mc) > 1e-9) {
      const breslerTxt = breslerRatio == null ? '' : `；Bresler參考=${breslerRatio.toFixed(3)}`;
      setCheck('c-biaxial', biaxialSurfaceOk, isFinite(biaxialSurfaceRatio)
        ? `角度掃描比值=${biaxialSurfaceRatio.toFixed(3)} ${biaxialSurfaceOk?'≤ 1.0':'> 1.0'}${breslerTxt}`
        : '角度掃描無法取得容量交會');
    } else {
      setCheck('c-biaxial', null, '單向 (Muy=0)');
    }
    // 剪力檢核：耐震時以 Ve 控制之設計剪力，非耐震時採分析剪力。
    const okShearXNow = (phiVn / 1000) >= designVxTf;
    const okShearYNow = (phiVn_y / 1000) >= designVyTf;
    const okShearStrengthNow = okShearXNow && okShearYNow;
    const okShearSizeXNow = (shearSectionLimitX / 1000) >= designVxTf;
    const okShearSizeYNow = (shearSectionLimitY / 1000) >= designVyTf;
    const okShearSizeNow = okShearSizeXNow && okShearSizeYNow;
    const avMinLine = (required, provided, demand) => {
      if (!required) return `免，ΣAvfyt/s=${provided.toFixed(0)} (門檻未觸發)`;
      const op = provided + 1e-6 >= demand ? '≥' : '<';
      return `需，ΣAvfyt/s=${provided.toFixed(0)} ${op} ${demand.toFixed(0)}`;
    };
    setCheck('c-shear', okShearStrengthNow,
      `X: φVnx=${(phiVn/1000).toFixed(1)} ≥ Vd,x=${designVxTf.toFixed(1)}；Y: φVny=${(phiVn_y/1000).toFixed(1)} ≥ Vd,y=${designVyTf.toFixed(1)}`);
    setCheck('c-shearAvMin', okShearAvMinNow,
      `X: ${avMinLine(avMinRequiredX, avMinProvidedFytPerLenX, avMinDemandFytPerLenX)}；Y: ${avMinLine(avMinRequiredY, avMinProvidedFytPerLenY, avMinDemandFytPerLenY)}`);
    setCheck('c-shearSize', okShearSizeNow,
      `X: ${(shearSectionLimitX/1000).toFixed(1)} ≥ ${designVxTf.toFixed(1)}；Y: ${(shearSectionLimitY/1000).toFixed(1)} ≥ ${designVyTf.toFixed(1)} tf`);

    // === 耐震檢核 ===
    let scwb = null;
    const okSeismicTieSpacing = !seismic || adoptedTieSpacing <= codeTieSpacingLimit + 1e-6;
    if (seismic) {
      const minDim = Math.min(b, h);
      const okMinDim = minDim >= 30;
      const ratio = Math.min(b, h) / Math.max(b, h);
      const okRatio = ratio >= 0.4;
      scwb = buildScwbCheck({ phiMnX: phiMnAtPu, phiMnY: phiMnyAtPu, phi: phiFactorComp, SMnb });
      // ℓo 長度
      const lo = seismicLo;
      // 箍筋間距上限 (ℓo 內): min(最小尺度/4, 主筋直徑倍率, so)
      const sLimit = codeTieSpacingLimit;

      setCheck('s-minDim', okMinDim, `${minDim} / 30`);
      setCheck('s-ratio', okRatio, `${ratio.toFixed(2)} / 0.4`);
      {
        const parts = [];
        if (scwb.x.active) parts.push(`X ${scwb.x.colSum.toFixed(1)} / ${scwb.x.demand.toFixed(1)} (${scwb.x.ok?'OK':'NG'})`);
        if (scwb.y.active) parts.push(`Y ${scwb.y.colSum.toFixed(1)} / ${scwb.y.demand.toFixed(1)} (${scwb.y.ok?'OK':'NG'})`);
        setCheck('s-scwb', scwb.ok, parts.length ? parts.join('；') : '未輸入梁端 Mnb，未檢核');
      }
      setResult('s-lo', lo, 'cm', 1);
      setResult('s-tieS', sLimit, 'cm', 1, okSeismicTieSpacing ? 'ok' : 'fail');
      setCheck('s-rhogSeis', rhog <= 0.06, `${rhog.toFixed(4)}`);
      setResult('s-ve', Ve, 'tf', 2, autoVeOn ? 'ok' : null);
      setCheck('s-vc0', !forceVc0,
        forceVc0
          ? `⚠ ${forceVc0X&&forceVc0Y?'X/Y':forceVc0X?'X':'Y'} 向 Vc=0 (Pu=${Pu.toFixed(1)} < Ag·fc'/20=${(Ag*fc/20/1000).toFixed(1)})`
          : (lowAxialCol ? `Pu低，但 Ve 未達 0.5Vd` : '一般 (Pu高)'));
      // 規範 18.4.5.3：so = 10 + (35 - hx) / 3，10 cm ≤ so ≤ 15 cm
      const soText = seismicTieSpacing.so.hx == null
        ? 'hx 不適用；so=15.0 cm'
        : `hx=${seismicTieSpacing.so.hx.toFixed(1)} cm；so=${seismicTieSpacing.so.limit.toFixed(1)} cm (raw=${seismicTieSpacing.so.raw.toFixed(1)})`;
      const firstHoopText = firstHoopDist == null
        ? `未輸入；需人工確認首支距構材接合面 ≤ ${seismicFirstHoopLimit.toFixed(1)} cm`
        : `首支=${firstHoopDist.toFixed(1)} cm ${okFirstHoop?'≤':'>'} ${seismicFirstHoopLimit.toFixed(1)} cm`;
      setCheck('s-firstHoop', okFirstHoop, firstHoopText);
      setCheck('s-soSpacing', adoptedTieSpacing <= seismicTieSpacing.so.limit + 1e-6, `${soText}；採用 s=${adoptedTieSpacing.toFixed(1)} cm`);
      // 規範 18.4.4.3：搭接僅限柱中央 1/2 區域，且須以箍筋圍束
      let lapZoneText;
      if (!lapSpliceHasInput) {
        lapZoneText = `未輸入；允許搭接區 ${lapMiddleStart.toFixed(0)}~${lapMiddleEnd.toFixed(0)} cm，需人工確認搭接長度與圍束`;
      } else if (!lapSpliceComplete) {
        lapZoneText = `搭接起終點需成對輸入；允許區 ${lapMiddleStart.toFixed(0)}~${lapMiddleEnd.toFixed(0)} cm`;
      } else {
        lapZoneText = `搭接 ${lapSpliceStart.toFixed(1)}~${lapSpliceEnd.toFixed(1)} cm；允許 ${lapMiddleStart.toFixed(1)}~${lapMiddleEnd.toFixed(1)} cm`;
      }
      setCheck('s-lapZone', okLapZone, lapZoneText);
      // ℓo 外間距 (規範 18.4.5.5): ≤ min(6db, 15)
      const outsideSource = outsideTieSInput == null ? '採用 ℓo 內 s' : '輸入值';
      const outsideText = `${outsideSource} ${outsideTieS.toFixed(1)} cm ${okOutsideTieSpacing?'≤':'>'} ${seismicMidSpacingLimit.toFixed(1)} cm`;
      setCheck('s-midSpacing', okOutsideTieSpacing, outsideText);
      { const u = $('s-midSpacing')?.querySelector('.unit'); if (u) u.textContent = ''; }
    } else {
      ['s-minDim','s-ratio','s-scwb','s-lo','s-tieS','s-rhogSeis','s-ve','s-vc0','s-firstHoop','s-soSpacing','s-lapZone','s-lapLength','s-midSpacing'].forEach(id => {
        const el = $(id); if (!el) return;
        el.querySelector('.value').textContent = '— (未啟用)';
        el.classList.remove('ok','warn','fail');
      });
    }

    // === 設計建議反算 (兩種模式都算) ===
    // 注意：採用 Mc / Mcy (細長放大後) 而非原始 Mux/Muy，避免長柱推薦量不足造成
    //       後續 PM 檢核 NG。雙向時取 Mc + Mcy 之保守和。
    const PuKgf = Pu * 1000;
    let AstReq = (PuKgf / phiFactorComp - 0.85 * fc * Ag) / (fy - 0.85 * fc);
    const McForReq  = isFinite(Mc)  ? Mc  : Mux;
    const McyForReq = isFinite(Mcy) ? Mcy : Muy;
    const MtotForReq = McForReq + McyForReq;  // 雙向保守疊加
    if (MtotForReq > 0) {
      const dEff = d_x;
      const AsFlex = (MtotForReq * 1e5) / (0.9 * fy * 0.8 * dEff);
      AstReq += 2 * AsFlex;
    }
    AstReq = Math.max(AstReq, 0.01 * Ag);
    const rhogReq = AstReq / Ag;

    if (lapSpliceClassRequested === 'A') {
      lapClassAAstRatio = AstReq > 0 ? Ast / AstReq : null;
      lapClassAAstOk = lapClassAAstRatio != null ? lapClassAAstRatio >= 2 - 1e-6 : null;
      lapClassASpliceOk = lapSpliceRatio == null ? null : lapSpliceRatio > 0 && lapSpliceRatio <= 50;
      okLapClassA = (lapClassAAstOk === true && lapClassASpliceOk === true)
        ? true
        : (lapClassAAstOk === false || lapClassASpliceOk === false ? false : null);
      if (okLapClassA === true) {
        lapSpliceClass = 'A';
        lapSpliceClassB = false;
        lapLengthReq = lapLengthReqA;
      } else {
        lapSpliceClass = 'B';
        lapSpliceClassB = true;
        lapLengthReq = lapLengthReqB;
      }
      const ratioText = lapClassAAstRatio == null
        ? 'Ast/Ast,req=—'
        : `Ast/Ast,req=${lapClassAAstRatio.toFixed(2)} ${lapClassAAstOk ? '≥' : '<'} 2.00`;
      const spliceText = lapSpliceRatio == null
        ? '搭接比例未輸入'
        : lapSpliceRatio <= 0 ? '有效搭接比例須大於 0%' : `搭接比例=${lapSpliceRatio.toFixed(0)}% ${lapClassASpliceOk ? '≤' : '>'} 50%`;
      lapClassANote = `${ratioText}；${spliceText}`;
    } else {
      lapSpliceClass = 'B';
      lapSpliceClassB = true;
      lapLengthReq = lapLengthReqB;
      okLapClassA = true;
      lapClassANote = '';
    }
    okLapLength = !seismic ? null : (lapSpliceLength == null || lapLengthReq == null ? null : lapSpliceLength >= lapLengthReq - 1e-6);
    if (seismic) {
      const lapLengthNeedFinal = lapLengthReq == null ? '—' : lapLengthReq.toFixed(1);
      const classNote = lapSpliceClassRequested === 'A'
        ? (okLapClassA === true ? `；Class A成立 (${lapClassANote})` : `；Class A未成立，按 Class B (${lapClassANote})`)
        : '';
      const lapLengthTextFinal = lapSpliceLength == null
        ? `未輸入；${lapSpliceClass} 需求 ℓs,req=${lapLengthNeedFinal} cm，需人工確認${classNote}`
        : `ℓs=${lapSpliceLength.toFixed(1)} cm ${okLapLength ? '≥' : '<'} ${lapLengthNeedFinal} cm (${lapSpliceClass})${classNote}`;
      setCheck('s-lapLength', okLapLength, lapLengthReq == null ? DevLength.LAP_GRADE_REVIEW : lapLengthTextFinal + '；ψg＝' + lapPsiG);
    }

    {
      const fytLimitText = seismic && !fytLimitOk ? '；超過上限' : '';
      if (colType === 'circle') {
        setStatusItem('i-transverseFy', `螺箍 ${spiralFy}${fytLimitText}`, seismic && !fytLimitOk ? 'fail' : 'ok');
      } else if (colType === 'rect') {
        setStatusItem('i-transverseFy', `箍筋 ${tieFy} / 繫筋 ${crossTieFy}${fytLimitText}`, seismic && !fytLimitOk ? 'fail' : 'ok');
      } else {
        setStatusItem('i-transverseFy', `箍筋 ${tieFy}${fytLimitText}`, seismic && !fytLimitOk ? 'fail' : 'ok');
      }

      setStatusItem('i-seismicMode', seismic ? 'SMRF 已啟用' : '一般柱', seismic ? 'ok' : null);

      const anchorageStatus = okColumnDevelopment === true ? 'ok' : okColumnDevelopment === false ? 'fail' : 'warn';
      const anchorageText = !columnDevelopmentHasInput
        ? '未輸入，人工複核'
        : (columnDevelopmentManual ? '非直線/人工複核' : '已輸入並符合');
      setStatusItem('i-anchorageInput', anchorageText, anchorageStatus);

      let detailStatus = null;
      let detailText = '未啟用';
      if (seismic) {
        const detailFails = [];
        const detailWarns = [];
        if (okFirstHoop === false) detailFails.push('首支不符');
        else if (okFirstHoop === null) detailWarns.push('首支未輸入');
        if (okOutsideTieSpacing === false) detailFails.push('外區不符');
        if (detailFails.length) {
          detailStatus = 'fail';
          detailText = detailFails.join('、');
        } else if (detailWarns.length) {
          detailStatus = 'warn';
          detailText = detailWarns.join('、');
        } else {
          detailStatus = 'ok';
          detailText = outsideTieSInput == null ? '已檢核，外區採ℓo內s' : '已輸入並符合';
        }
      }
      setStatusItem('i-seismicDetailInput', detailText, detailStatus);

      let lapStatus = null;
      let lapText = '未啟用';
      if (seismic) {
        const lapFail = [okLapZone, okLapLength, okLapClassA].some(v => v === false);
        const lapCompleteForReview = lapSpliceHasInput && lapSpliceComplete && lapSpliceLength != null;
        if (!lapSpliceHasInput && lapSpliceLength == null) {
          lapStatus = 'warn';
          lapText = '未輸入，人工複核';
        } else if (lapFail) {
          lapStatus = 'fail';
          lapText = '不符，需修正';
        } else if (!lapCompleteForReview) {
          lapStatus = 'warn';
          lapText = '未完整，人工複核';
        } else {
          lapStatus = 'ok';
          lapText = `已檢核 (${lapSpliceClass})`;
        }
      }
      setStatusItem('i-lapInput', lapText, lapStatus);

      const riskNotes = [];
      if (seismic && !fytLimitOk) riskNotes.push('耐震橫向筋 fyt 超過 7000 kgf/cm² 上限');
      if (!columnDevelopmentHasInput) riskNotes.push('柱端錨定長度未輸入，報告僅列需求');
      else if (columnDevelopmentManual) riskNotes.push('柱端採非直線或人工複核型式，須以配筋圖或產品資料確認');
      if (seismic) {
        if (okFirstHoop === null) riskNotes.push(`首支箍筋距離未輸入，需確認 ≤ ${seismicFirstHoopLimit.toFixed(1)} cm`);
        if (okFirstHoop === false) riskNotes.push('首支箍筋距離不符');
        if (okOutsideTieSpacing === false) riskNotes.push('ℓo 外橫向筋間距不符');
        if (!lapSpliceHasInput && lapSpliceLength == null) riskNotes.push('耐震搭接位置與長度未輸入');
        else if (lapSpliceHasInput && !lapSpliceComplete) riskNotes.push('搭接起終點需成對輸入');
        if (okLapZone === false) riskNotes.push('搭接位置不在柱淨高中段 1/2');
        if (okLapLength === false) riskNotes.push('搭接長度小於規範需求');
        if (lapSpliceClassRequested === 'A' && okLapClassA !== true) riskNotes.push('Class A 條件未成立，已按 Class B 需求檢核');
      }
      const hint = $('inputRiskHint');
      if (hint) {
        hint.textContent = riskNotes.length
          ? riskNotes.join('；')
          : '目前高風險輸入已可進入規範檢核；仍需與施工圖、材料規格及專案文件一致。';
      }
    }
    // 依使用者選定號數 (角隅 + 面筋) 反算根數
    let bestCombo = '—';
    {
      const isCircCol = (colType === 'circle' || colType === 'circleTied');
      const minBarsCombo = isCircCol ? 6 : 4;
      let nNeed, AstProvided;
      if (!isCircCol && faceBarNo !== barNo) {
        // 矩形 + 角隅/面筋不同號：4 角先用 cornerAb，剩餘用 faceAb
        const remain = AstReq - 4 * cornerAb;
        nNeed = (remain <= 0) ? 4 : (4 + Math.ceil(remain / faceAb));
        if (nNeed < minBarsCombo) nNeed = minBarsCombo;
        if (!isCircCol && nNeed % 4 !== 0) nNeed += (4 - (nNeed % 4));
        AstProvided = 4 * cornerAb + (nNeed - 4) * faceAb;
        bestCombo = `4-${barNo} (角) + ${nNeed - 4}-${faceBarNo} (面) = ${nNeed} 支 (Ast=${AstProvided.toFixed(1)} cm²)`;
      } else {
        // 同號數：直接以 cornerAb 反算
        nNeed = Math.ceil(AstReq / cornerAb);
        if (nNeed < minBarsCombo) nNeed = minBarsCombo;
        if (isCircCol) { if (nNeed % 2 !== 0) nNeed += 1; }
        else if (nNeed % 4 !== 0) nNeed += (4 - (nNeed % 4));
        AstProvided = nNeed * cornerAb;
        bestCombo = `${nNeed}-${barNo} (Ast=${AstProvided.toFixed(1)} cm²)`;
      }
      if (currentMode === 'design' && autoBundleK > 1) {
        bestCombo += ` ｜ 採束筋 ×${autoBundleK} (規範 25.6.1)`;
      }
      // 設計模式：若疊代後實際 nBar 大於上述初估，以實際採用值覆寫顯示
      if (currentMode === 'design' && !manualLayout && colType === 'rect' && nBar > nNeed) {
        const AstReal = (faceBarNo !== barNo)
          ? (4 * cornerAb + Math.max(0, nBar - 4) * faceAb)
          : (nBar * cornerAb);
        bestCombo = (faceBarNo !== barNo)
          ? `4-${barNo} (角) + ${nBar - 4}-${faceBarNo} (面) = ${nBar} 支 (Ast=${AstReal.toFixed(1)} cm²)`
          : `${nBar}-${barNo} (Ast=${AstReal.toFixed(1)} cm²)`;
        if (autoBundleK > 1) bestCombo += ` ｜ 採束筋 ×${autoBundleK} (規範 25.6.1)`;
      }
    }
    const sCodeSugg = codeTieSpacingLimit;
    const sSugg = Math.min(sCodeSugg, shearSpacingLimitAuto);
    const sSuggReason = Number.isFinite(shearSpacingLimitAuto) && shearSpacingLimitAuto < sCodeSugg - 1e-6
      ? shearSpacingReason
      : '規範間距';
    const ratio = Ast / AstReq;
    $('heroAstReq').textContent = `${AstReq.toFixed(2)} cm²`;
    $('heroCombo').textContent = bestCombo;
    $('heroRatio').textContent = `${Ast.toFixed(2)} / ${AstReq.toFixed(2)} cm² (ρg ${(rhog*100).toFixed(2)}% / ${(rhogReq*100).toFixed(2)}%)`;
    document.getElementById('rebarHeroMain').classList.toggle('fail', ratio < 1);
    $('heroTieS').textContent = (currentMode === 'design')
      ? `${adoptedTieSpacing} cm (採用) — 控制上限 ${sSugg.toFixed(1)} cm${sSuggReason !== '規範間距' ? ` (${sSuggReason})` : ''}`
      : `${sSugg.toFixed(1)} cm (控制上限${sSuggReason !== '規範間距' ? `：${sSuggReason}` : ''})`;
    drawPM('pmCanvas', pmCurve, Pu, Mux, phiPnMax);
    drawPM('pmCanvasY', pmCurveY, Pu, num('Muy'), secY.phiPnMax);

    // === PM 曲線計算明細 (供工程師查核) ===
    {
      const isCircCol = (colType === 'circle' || colType === 'circleTied');
      const hRefX = isCircCol ? b : h;
      const hRefY = isCircCol ? b : b;
      // 演算法說明
      const algoLines = [
        '【計算方法】應變相容法 + 等值矩形應力塊 (規範 22.2)',
        '  • 假設斷面平面，極限壓應變 εcu = 0.003 (規範 22.2.2.1)',
        `  • 等值矩形塊深度 a = β₁·c，β₁ = ${beta1.toFixed(4)} (規範 22.2.2.4.3)`,
        '  • 混凝土壓力 Cc = 0.85·fc\'·a·b (矩形) 或 0.85·fc\'·A_seg (圓柱封閉解)',
        '  • 鋼筋應力 fs = Es·εs，限 |fs| ≤ fy (彈—完全塑)',
        '  • 壓力區內鋼筋扣除混凝土排擠：Fnet = (fs − 0.85·fc\')·As',
        '',
        '【取點掃描】中性軸 c 從 5·h 掃到 0.05·h，步距 ΔcR = 0.05',
        '  • 共 100 個 c 值 + 端點 (Po, 0) + (−Ast·fy, 0) → 共 102 點',
        '  • 對應從純壓 Po 平滑掃到純拉狀態，覆蓋整條 PM 曲線',
        '',
        '【φ 強度折減】依最外受拉鋼筋實際位置 dt 計算拉應變 εt (規範 21.2.2)',
        `  • εty = fy/Es = ${(fy / ES).toFixed(6)}`,
        `  • εt ≤ εty → 壓控 φ = ${(colType==='circle'?PHI.compSpiral:PHI.compTied).toFixed(2)}`,
        `  • εt ≥ εty + 0.003 = ${(fy / ES + 0.003).toFixed(6)} → 拉控 φ = ${PHI.tension.toFixed(2)}`,
        '  • εty < εt < εty + 0.003 → 線性過渡',
        '',
        '【最大軸力封頂】(規範 22.4.2.1)',
        `  • φPn,max = ${(colType==='circle'?0.85:0.80)} · φ · Po (上限封頂)`,
        '',
        '【鋼筋幾何】束筋以 db_eq = √k·db 等效；位置以原錨點為基準，',
        '  面內部沿垂直邊方向往內排，角隅沿對角線往內排，',
        '  每根仍以個別 (x,y) 參與應變相容計算 (非合併質點)',
        '',
        '【圓形斷面壓力區】採封閉解析積分 (非數值條帶)：',
        '  • A_seg = R²·acos((R−a)/R) − (R−a)·√(2Ra−a²)',
        '  • S_seg(對圓心) = (2/3)·(2Ra−a²)^(3/2)',
        '  • Cc = 0.85·fc\'·A_seg；Mc = 0.85·fc\'·S_seg',
        '  • 端點驗算：a=R → A=πR²/2 ✓；a=2R → A=πR² ✓',
      ];
      const algoEl = document.getElementById('pmAlgoDesc');
      if (algoEl) algoEl.textContent = algoLines.join('\n');

      // 主筋位置列表
      const fmtBars = (L, bDim, hDim) => {
        if (isCircCol || !L) {
          if (isCircCol) {
            const D = bDim, R = D/2, dbV = db || 2.22;
            const rIn = R - longBarCenterInset(cover, transverseDbForBars, dbV);
            const lines = ['第# | θ(deg) | y_自壓力面 | As'];
            for (let i = 0; i < nBar; i++) {
              const theta = (2*Math.PI*i)/nBar;
              const y = R - rIn*Math.cos(theta);
              lines.push(`${String(i+1).padStart(2)}  | ${(theta*180/Math.PI).toFixed(1).padStart(6)} | ${y.toFixed(2).padStart(8)}  | ${ab.toFixed(2)}`);
            }
            return lines.join('\n');
          }
          return '—';
        }
        const positions = getRebarPositions(L, bDim, hDim, cover, transverseDbForBars);
        const yMap = new Map();
        positions.forEach(p => {
          const k = p.y.toFixed(3);
          if (!yMap.has(k)) yMap.set(k, { y:p.y, As:0, n:0, dbList:new Set() });
          const e = yMap.get(k); e.As += p.ab; e.n += 1; e.dbList.add(p.db.toFixed(2));
        });
        const sorted = [...yMap.values()].sort((a,b)=>a.y-b.y);
        const lines = ['排# | y_自壓力面 | n根 | ΣAs | db'];
        sorted.forEach((row, i) => {
          lines.push(`${String(i+1).padStart(2)}  | ${row.y.toFixed(2).padStart(8)}  | ${String(row.n).padStart(3)} | ${row.As.toFixed(2).padStart(6)} | ${[...row.dbList].join(',')}`);
        });
        lines.push(`合計：${positions.length} 根 (含束筋展開)，總 As = ${positions.reduce((s,p)=>s+p.ab,0).toFixed(2)} cm²`);
        return lines.join('\n');
      };
      const barsXEl = document.getElementById('pmBarsX');
      const barsYEl = document.getElementById('pmBarsY');
      if (barsXEl) barsXEl.textContent = fmtBars(columnLayout, b, h);
      if (barsYEl) barsYEl.textContent = isCircCol ? '(圓柱：同 X 向)' : fmtBars(layoutY, h, b);

      // 取點表 (取樣 cR 以節省空間)
      const fmtCurve = (curve, hR) => {
        const lines = ['  cR  |   c    |    Pn    |    Mn    | φ    |  φPn   |  φMn'];
        // 端點 Po
        const p0 = curve[0];
        lines.push(`  ∞   |  Po    | ${p0.P.toFixed(1).padStart(8)} | ${p0.M.toFixed(2).padStart(8)} | ${p0.phi.toFixed(2)} | ${(p0.P*p0.phi).toFixed(1).padStart(7)} | ${(p0.M*p0.phi).toFixed(1).padStart(6)}`);
        // 中間：每隔 5 點取 1 個
        const sampleCRs = [3.0, 2.0, 1.5, 1.0, 0.8, 0.6, 0.5, 0.4, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075, 0.05];
        sampleCRs.forEach(cR => {
          // curve 中對應 cR 的索引：curve[0]=Po, curve[1..100]=cR=5..0.05 (1+(5-cR)/0.05)
          const idx = Math.round(1 + (5 - cR)/0.05);
          if (idx >= 1 && idx < curve.length-1) {
            const p = curve[idx];
            const phiP = Math.min(p.P*p.phi, p.P>0 ? curve[0].P*p.phi : Infinity);
            lines.push(` ${cR.toFixed(2)} | ${(cR*hR).toFixed(2).padStart(6)} | ${p.P.toFixed(1).padStart(8)} | ${p.M.toFixed(2).padStart(8)} | ${p.phi.toFixed(2)} | ${(p.P*p.phi).toFixed(1).padStart(7)} | ${(Math.abs(p.M)*p.phi).toFixed(1).padStart(6)}`);
          }
        });
        // 端點 純拉
        const pL = curve[curve.length-1];
        lines.push(`  0   | 純拉   | ${pL.P.toFixed(1).padStart(8)} | ${pL.M.toFixed(2).padStart(8)} | ${pL.phi.toFixed(2)} | ${(pL.P*pL.phi).toFixed(1).padStart(7)} | ${(pL.M*pL.phi).toFixed(1).padStart(6)}`);
        lines.push('');
        lines.push(`(P 單位 tf，M 單位 tf·m；φPn 已含 φPn,max 封頂)`);
        return lines.join('\n');
      };
      const ptsXEl = document.getElementById('pmPointsX');
      const ptsYEl = document.getElementById('pmPointsY');
      if (ptsXEl) ptsXEl.textContent = fmtCurve(pmCurve, hRefX);
      if (ptsYEl) ptsYEl.textContent = fmtCurve(pmCurveY, hRefY);
    }

    // === 綜合結論 banner ===
    const okRhogChk = okRhog;
    const okShearChk = okShearStrengthNow && okShearAvMinNow && okShearSizeNow;
    updateBanner({
      bond, okRhog: okRhogChk, pmOk, okShear: okShearChk, okNbar: nBar >= minBars,
      Pu, Mux, phiMnAtPu, phiPnMax, phiVn:phiVn/1000, phiVnY:phiVn_y/1000, Vu:Vu/1000, Vuy:Vuy/1000,
      designVxTf, designVyTf, veDemand,
      okShearStrength: okShearStrengthNow, okShearAvMin: okShearAvMinNow, okShearSize: okShearSizeNow,
      Ast, AstReq, rhog, rhogReq, klr, seismic, Ag, confinementOk, okSeismicTieSpacing, okFirstHoop, okOutsideTieSpacing, okLateralSupport, okColumnDevelopment, columnDevelopmentHasInput, columnDevelopmentManual, okLapZone, okLapLength,
      Mcy, biaxialSurfaceOk, biaxialSurfaceRatio, scwb
    });

    // === 計算過程文字 (依 showSteps 顯示) ===
    if ($('showSteps')?.checked) {

      // 幾何 & 長細
      const stepsGeomTxt =
`【1】斷面與材料常數
  fc' = ${fc} kgf/cm²    fy = ${fy} kgf/cm²
  β₁ = ${fmt(beta1,4)}    (規範 22.2.2.4.3)
  Ec = 12000·√fc' = 12000·√${fc} = ${fmt(Ec,0)} kgf/cm²    (規範 19.2.2 常重)
  斷面: ${colType==='rect'?'矩形':'圓形'}  ${colType==='rect'?`b×h = ${b}×${h}`:`D = ${b}`} cm
  Ag = ${fmt(Ag,0)} cm²    Ast = ${nBar}·${fmt(ab,2)} = ${fmt(Ast,2)} cm²
  ρg = Ast/Ag = ${fmt(rhog,4)}  (限 0.01 ~ ${rhogMax})

【2】長細比 (規範 6.6.4)
  r = ${colType==='circle'?'0.25·D':'0.3·min(b,h)'} = ${fmt(r,2)} cm
  k·ℓu/r = ${k}·${lu}/${fmt(r,2)} = ${fmt(klr,1)}
  上限 = min(40, 34 − 12·M1/M2) = min(40, 34 − 12·${m1m2}) = ${fmt(klrLim,1)}
  → ${isShort?'短柱 (δns = 1.0)':'長柱 (需放大)'}

【3】排內最大位置數 (規範 25.7.2.1)
  ${nPerBundle>1?`束筋等效直徑 db_eq = √${nPerBundle}·${fmt(db,2)} = ${fmt(dbEq,2)} cm  (規範 25.6.1.4)`:''}
  淨距 ≥ max(1.5·db_eq, 4 cm) = max(${fmt(1.5*dbEq,2)}, 4) = ${fmt(sClearCol,2)} cm
  pitch = db_eq + clear = ${fmt(dbEq,2)} + ${fmt(sClearCol,2)} = ${fmt(dbEq+sClearCol,2)} cm
  b 邊可容: floor((${b}−2·${cover}−2·${fmt(tieDb,2)}−${fmt(dbEq,2)})/${fmt(dbEq+sClearCol,2)})+1 = ${nMaxB}
  h 邊可容: floor((${h}−2·${cover}−2·${fmt(tieDb,2)}−${fmt(dbEq,2)})/${fmt(dbEq+sClearCol,2)})+1 = ${nMaxH}
  矩形總位置上限 ≈ 2·${nMaxB} + 2·${nMaxH} − 4 = ${2*nMaxB+2*nMaxH-4}
  目前 b 邊 ${nFaceB}/${nMaxB}, h 邊 ${nFaceH}/${nMaxH}, 共 ${nBar} 根${nPerBundle>1?` (${2*nFaceB+2*nFaceH-4} 位置 × ${nPerBundle} 束)`:''} → ${okBarsPerSide?'✓':'✗'}`;
      const sg = $('stepsGeomBody'); if (sg) sg.textContent = stepsGeomTxt;

      // P-M 互制
      const stepsPMTxt =
`【1】純壓強度 Po (規範 22.4.2)
  Po = 0.85·fc·(Ag−Ast) + fy·Ast
     = 0.85·${fc}·(${fmt(Ag,0)}−${fmt(Ast,2)}) + ${fy}·${fmt(Ast,2)}
     = ${fmt(Po,1)} tf
  φPn,max = ${colType==='circle'?'0.85':'0.80'}·φ·Po
          = ${colType==='circle'?'0.85':'0.80'}·${phiFactorComp}·${fmt(Po,1)}
          = ${fmt(phiPnMax,1)} tf

【2】細長放大 (X 方向, 繞 y 軸)
  Cm = max(0.4, 0.6 + 0.4·${m1m2}) = ${fmt(Cm,3)}
  EI = 0.4·Ec·Ig_x / (1+βdns) = 0.4·${fmt(Ec,0)}·${fmt(Ig_x,0)}/(1+${betaDns})
  Pc_x = π²·EI/(k·ℓu)² = π²·EI/(${k}·${lu})² = ${fmt(Pc,1)} tf
  δns,x = ${isShort?'1.0 (短柱)':`Cm/(1−Pu/(0.75·Pc)) = ${fmt(magnifiedX.Cm,3)}/(1−${Pu}/(0.75·${fmt(Pc,1)})) = ${isFinite(deltaNS)?fmt(deltaNS,3):'∞'}`}
  M2,min = Pu·(1.5+0.03h) = ${Pu}·${fmt(minEccX,2)}/100 = ${fmt(magnifiedX.M2min,2)} tf·m${isShort?' (短柱不適用)':(magnifiedX.m2minGoverns?' → 控制，Cm 取 1.0 (6.6.4.5.4)':'')}
  Mc = δns·max(Mux, M2,min) = ${isFinite(deltaNS)?fmt(deltaNS,3):'∞'}·${fmt(magnifiedX.M2used,2)} = ${isFinite(Mc)?fmt(Mc,2):'∞'} tf·m

【3】P-M 互制掃描 (應變相容)
  在曲線上找 P=Pu 對應的 φMn = ${fmt(phiMnAtPu,2)} tf·m
  檢核: Mc = ${isFinite(Mc)?fmt(Mc,2):'∞'} ≤ φMn = ${fmt(phiMnAtPu,2)} → ${pmOk?'✓':'✗'}

${Math.abs(Mcy)>1e-9 ? `【4】雙向 P-Mx-My 角度掃描
  方法: 纖維斷面 + ${biaxialSurface.angleSteps} 個中性軸角度，於 Pu=${fmt(Pu,2)} tf 水平面建立 Mx-My 容量邊界
  需求: Mc=${fmt(Mc,2)} tf·m, Mcy=${fmt(Mcy,2)} tf·m
  容量交會: Mx=${fmt(biaxialSurface.capMx,2)} tf·m, My=${fmt(biaxialSurface.capMy,2)} tf·m
  比值 = ${isFinite(biaxialSurfaceRatio)?fmt(biaxialSurfaceRatio,3):'—'} ${biaxialSurfaceOk?'≤ 1.0 ✓':'> 1.0 ✗'}
  Bresler 參考 = ${breslerRatio!=null?fmt(breslerRatio,3):'—'} (${breslerMethod || '未套用'})` : '【4】單向彎矩 (Muy=0)，免雙向檢核'}`;
      const sp = $('stepsPMBody'); if (sp) sp.textContent = stepsPMTxt;

      // 剪力
      const _ctSame = (crossTieNo === tieNo && crossTieS === tieS);
      const stepsShearTxt =
`【1】混凝土剪力 Vc (表 22.5.5.1，非預力構材簡式)
  有效深度：由實際主筋座標推算（主筋中心至表面 = 保護層（至箍筋外緣）${fmt(cover,2)} + 橫向鋼筋 db ${fmt(transverseDbForBars,3)} + 主筋 db/2）
  d_x = min(上緣至下側最外主筋 ${fmt(shearDepth.dTop,2)}, 下緣至上側最外主筋 ${fmt(shearDepth.dBottom,2)}) = ${fmt(d_x,2)} cm
  d_y = min(左緣至右側最外主筋 ${fmt(shearDepth.dLeft,2)}, 右緣至左側最外主筋 ${fmt(shearDepth.dRight,2)}) = ${fmt(d_y,2)} cm

  vc = 0.53λ√fc' + Nu/(6Ag)，其中 Nu/(6Ag) ≤ 0.05fc'
     = ${fmt(vcBaseStress,2)} + ${fmt(vcNuTerm,2)} = ${fmt(vcStress,2)} kgf/cm²
  Vc,x(raw) = vc·b·d_x = ${fmt(vcStress,2)}·${b}·${fmt(d_x,1)} = ${fmt(Vc_x_raw,0)} kgf
  Vc,x ≤ 1.33λ√fc'·b·d_x = ${fmt(Vc_x_cap,0)} kgf
  Vc,x = ${fmt(Vc_x,0)} kgf = ${fmt(Vc_x/1000,2)} tf
  φVc = 0.75·Vc = ${fmt(phiVc/1000,2)} tf${forceVc0X?'  ⚠ X 向耐震塑鉸區強制 = 0':''}

【2】鋼筋剪力 Vs (規範 22.5.8.5.3) — X 向
  ${shearMainLabel}: 2 肢 × ${fmt(shearMainAb,2)} cm² = ${fmt(2*shearMainAb,2)} cm², 間距 s=${shearMainS} cm, fyt=${shearMainFy} kgf/cm²
  ${useSpiralShear?'繫筋: 螺箍柱剪力檢核不採隱藏矩形繫筋欄位':`繫筋: ${shearNctX} 肢 × ${fmt(crossTieAb,2)} cm² = ${fmt(shearNctX*crossTieAb,2)} cm², 間距 s_ct=${crossTieS} cm, fyt,ct=${crossTieFy} kgf/cm²`}
  Vs_main = 2·${fmt(shearMainAb,2)}·${shearMainFy}·${fmt(d_x,1)}/${shearMainS} = ${fmt(Vs_tie_x,0)} kgf
  ${shearNctX>0?`Vs_ct   = ${shearNctX}·${fmt(crossTieAb,2)}·${crossTieFy}·${fmt(d_x,1)}/${crossTieS} = ${fmt(Vs_ct_x,0)} kgf`:'Vs_ct   = 0 (無繫筋或螺箍柱)'}
  Vs = Vs_main + Vs_ct = ${fmt(Vs,0)} kgf = ${fmt(Vs/1000,2)} tf
  φVs = 0.75·Vs = ${fmt(phiVs/1000,2)} tf

【3】最少剪力鋼筋 Av,min (規範 10.6.2)
  觸發條件: Vd > φ·0.265λ√fc'·bw·d
  X: 門檻 = ${fmt(avMinTriggerX/1000,2)} tf，Vd,x = ${fmt(designVxTf,2)} tf → ${avMinRequiredX?'需配置 Av,min':'免配置 Av,min'}
  Y: 門檻 = ${fmt(avMinTriggerY/1000,2)} tf，Vd,y = ${fmt(designVyTf,2)} tf → ${avMinRequiredY?'需配置 Av,min':'免配置 Av,min'}
  需求: Σ(Av·fyt/s) ≥ max(0.2λ√fc'·bw, 3.5bw)
  X 供給 = ${fmt(avMinProvidedFytPerLenX,0)} kgf/cm；需求 = max(${fmt(avMinDemandRootX,0)}, ${fmt(avMinDemandFlatX,0)}) = ${fmt(avMinDemandFytPerLenX,0)} → ${okShearAvMinX?'✓':'✗'}
  Y 供給 = ${fmt(avMinProvidedFytPerLenY,0)} kgf/cm；需求 = max(${fmt(avMinDemandRootY,0)}, ${fmt(avMinDemandFlatY,0)}) = ${fmt(avMinDemandFytPerLenY,0)} → ${okShearAvMinY?'✓':'✗'}

【4】總剪力強度 (X 向)
  φVnx = φVc + φVs = ${fmt(phiVc_eff/1000+phiVs/1000,2)} tf
  Vd,x = ${fmt(designVxTf,2)} tf ${seismic?'(耐震採 Ve / 分析剪力控制)':'(分析剪力)'}
  檢核: φVnx ≥ Vd,x → ${(phiVn/1000)>=designVxTf?'✓':'✗'}

【5】總剪力強度 (Y 向)
  φVcy = ${fmt(phiVc_y/1000,2)} tf${forceVc0Y?'  ⚠ Y 向耐震塑鉸區強制 = 0':''}
  φVny = ${fmt(phiVn_y/1000,2)} tf
  Vd,y = ${fmt(designVyTf,2)} tf ${seismic?'(耐震採 Ve / 分析剪力控制)':'(分析剪力)'}
  檢核: φVny ≥ Vd,y → ${(phiVn_y/1000)>=designVyTf?'✓':'✗'}

【6】斷面尺度上限 (規範 22.5.1.2)
  Vd ≤ φ·(Vc + 2.12λ√fc'·bw·d)
  X 上限 = ${fmt(shearSectionLimitX/1000,2)} tf ≥ Vd,x=${fmt(designVxTf,2)} → ${okShearSizeXNow?'✓':'✗'}
  Y 上限 = ${fmt(shearSectionLimitY/1000,2)} tf ≥ Vd,y=${fmt(designVyTf,2)} → ${okShearSizeYNow?'✓':'✗'}`;
      const ss = $('stepsShearBody'); if (ss) ss.textContent = stepsShearTxt;

      // 橫向鋼筋
      const minDimT = (colType === 'circle' || colType === 'circleTied') ? b : Math.min(b, h);
      const sLimitT = codeTieSpacingLimit;
      const stepsTiesTxt =
`【1】橫向鋼筋
  箍筋: ${tieNo}, X 向 ${legsX} 肢, Y 向 ${legsY} 肢, fyt = ${tieFy} kgf/cm²
  繫筋: ${crossTieNo}, fyt,ct = ${crossTieFy} kgf/cm²
  間距 s = ${tieS} cm

【2】間距上限
  ${seismic?'耐震塑鉸區': '一般'} s ≤ ${seismic?`min(最小尺度/4, ${seismicTieSpacing.dbLimit.factor}·db_min, so)`:'min(16·db_min, 48·dt, b)'}
    = min(${seismic?`${fmt(seismicTieSpacing.minDim/4,2)}, ${fmt(seismicTieSpacing.dbLimit.limit,2)}, ${fmt(seismicTieSpacing.so.limit,2)}`:`${fmt(16*dbLongSpacing,2)}, ${fmt(48*tieDb,2)}, ${minDimT}`})
    = ${fmt(sLimitT,2)} cm
  目前 s = ${adoptedTieSpacing} → ${adoptedTieSpacing<=sLimitT?'✓':'✗'}

${colType==='rect' && lsB && lsH ? `【3】縱筋橫向支撐 (規範 25.7.2.3${seismic?' / 18.4.5.2':''})
  ${nPerBundle>1?`束筋: ${nPerBundle} 根/位置 → db_eq = √${nPerBundle}·${fmt(db,2)} = ${fmt(dbEq,2)} cm`:`單根: db = ${fmt(db,2)} cm`}
  b 邊：位置數 ${nFaceB}
    pitch = (${b}−2·${cover}−2·${fmt(tieDb,2)}−${fmt(dbEq,2)})/(${nFaceB}−1) = ${fmt(lsB.pitch,2)} cm
    未支撐位置淨距 = pitch − db_eq = ${fmt(lsB.unsupClear,2)} cm ${lsB.okClear?'≤ 15 ✓':'> 15 ✗'}
    ${seismic?`hx = ${fmt(lsB.hx,2)} cm ${lsB.okHx?'≤':'>'} ${fmt(lsB.hxLimit,0)} ${lsB.okHx?'✓':'✗'}${seismicHighHxTrigger?'；18.4.5.2(f) 每支周邊縱筋側撐':''}`:''}
    建議肢數 ≥ 2 + ceil((${nFaceB}−2)/2) = ${legsXMin}
  h 邊：位置數 ${nFaceH}
    pitch = (${h}−2·${cover}−2·${fmt(tieDb,2)}−${fmt(dbEq,2)})/(${nFaceH}−1) = ${fmt(lsH.pitch,2)} cm
    未支撐位置淨距 = ${fmt(lsH.unsupClear,2)} cm ${lsH.okClear?'≤ 15 ✓':'> 15 ✗'}
    ${seismic?`hx = ${fmt(lsH.hx,2)} cm ${lsH.okHx?'≤':'>'} ${fmt(lsH.hxLimit,0)} ${lsH.okHx?'✓':'✗'}${seismicHighHxTrigger?'；18.4.5.2(f) 每支周邊縱筋側撐':''}`:''}
    建議肢數 ≥ ${legsYMin}
  目前 X=${legsX} (建議 ≥${legsXMin}), Y=${legsY} (建議 ≥${legsYMin})
  ${tieOverride?'※ 工程師核可自訂模式 — 上述為提示，不強制 NG':'※ 已依規範自動配置'}

【4】耐震橫向鋼筋量 (表 18.4.5.4)
  Ach = (b−2c)·(h−2c) = ${(Math.max(0,b-2*cover)*Math.max(0,h-2*cover)).toFixed(0)} cm²
  Ash/sbc 需求 = max(a,b${confinementHighTrigger?',c':''}) = ${fmt(ashRatioReq,4)}${confinementHighTrigger?' (Pu > 0.3Agfc′ 或 fc′ > 700)':''}
  實配 X = ${fmt(ashRatioX,4)}, Y = ${fmt(ashRatioY,4)}
  → ${confinementOk===true?'✓':confinementOk===false?'✗':'—'}` : ''}
${(colType==='circle' || colType==='circleTied')?`【4】${colType==='circle'?'螺箍筋':'圓形閉合箍筋'} ρs (表 18.4.5.4)
  ρs = 4·Asp/(Dch·s) = ${fmt(rhoS,4)}
  ρs,min = max(d,e${confinementHighTrigger?',f':''}), fyt=${colType==='circle'?spiralFy:tieFy} = ${fmt(rhoSReq,4)}${confinementHighTrigger?' (Pu > 0.3Agfc′ 或 fc′ > 700)':''}
  → ${rhoS>=rhoSReq?'✓':'✗'}`:''}`;
      const st = $('stepsTiesBody'); if (st) st.textContent = stepsTiesTxt;

      // 耐震
      if (seismic) {
        const minDimS = (colType === 'circle' || colType === 'circleTied') ? b : Math.min(b, h);
        const ratioS = (colType === 'circle' || colType === 'circleTied') ? 1 : Math.min(b,h)/Math.max(b,h);
        const loS = Math.max(lu/6, Math.max(b,h), 45);
        const sLimitS = codeTieSpacingLimit;
        const soLineS = seismicTieSpacing.so.hx == null ? 'hx 不適用，so=15 cm' : `hx=${fmt(seismicTieSpacing.so.hx,2)} cm，so=${fmt(seismicTieSpacing.so.limit,2)} cm`;
        const firstHoopLineS = firstHoopDist == null
          ? `首支箍筋：未輸入，需確認 ≤ ${fmt(seismicFirstHoopLimit,1)} cm`
          : `首支箍筋：${fmt(firstHoopDist,1)} cm ${okFirstHoop?'≤':'>'} ${fmt(seismicFirstHoopLimit,1)} cm`;
        const outsideLineS = `${outsideTieSInput == null ? 'ℓo 外間距未輸入，採 ℓo 內 s' : 'ℓo 外間距輸入值'} ${fmt(outsideTieS,1)} cm ${okOutsideTieSpacing?'≤':'>'} ${fmt(seismicMidSpacingLimit,1)} cm`;
        const lapLineS = !lapSpliceHasInput
          ? `搭接位置：未輸入，需確認位於 ${fmt(lapMiddleStart,1)}~${fmt(lapMiddleEnd,1)} cm`
          : (!lapSpliceComplete
              ? `搭接位置：起終點需成對輸入；允許 ${fmt(lapMiddleStart,1)}~${fmt(lapMiddleEnd,1)} cm`
              : `搭接位置：${fmt(lapSpliceStart,1)}~${fmt(lapSpliceEnd,1)} cm ${okLapZone?'位於':'不在'} ${fmt(lapMiddleStart,1)}~${fmt(lapMiddleEnd,1)} cm`);
        const lapClassLineS = lapSpliceClassRequested === 'A'
          ? `；${okLapClassA === true ? 'Class A成立' : 'Class A未成立，按 Class B'} (${lapClassANote})`
          : '';
        const lapLengthLineS = lapLengthReq == null ? DevLength.LAP_GRADE_REVIEW : lapSpliceLength == null
          ? `搭接長度：未輸入；${lapSpliceClass} 需求 ℓs,req=${fmt(lapLengthReq,1)} cm (25.5.2)${lapClassLineS}`
          : `搭接長度：ℓs=${fmt(lapSpliceLength,1)} cm ${okLapLength?'≥':'<'} ${fmt(lapLengthReq,1)} cm (${lapSpliceClass}, 25.5.2)${lapClassLineS}`;
        const scwbLine = (dir, label) => dir.active
          ? `${label}: ΣMnc = ${fmt(dir.colTop,2)} + ${fmt(dir.colBot,2)} = ${fmt(dir.colSum,2)} tf·m；1.2ΣMnb = 1.2·${fmt(dir.beamSum,2)} = ${fmt(dir.demand,2)} tf·m → ${dir.ok?'✓':'✗'}`
          : `${label}: 未輸入梁端 Mnb，未檢核`;
        const stepsSeismicTxt =
`【1】斷面尺度 (規範 18.4.2)
  最小尺度 = ${minDimS} cm ≥ 30 → ${minDimS>=30?'✓':'✗'}
  比值 = ${minDimS}/${Math.max(b,h)} = ${fmt(ratioS,2)} ≥ 0.4 → ${ratioS>=0.4?'✓':'✗'}

【2】縱向鋼筋限值 (規範 18.4.4)
  ρg = ${fmt(rhog,4)} ≤ 0.06 → ${rhog<=0.06?'✓':'✗'}

【3】強柱弱梁 (規範 18.4.3.2)
  柱自動估算: Mnc,x = φMnx/φ = ${fmt(phiMnAtPu,2)}/${phiFactorComp} = ${fmt(scwb.autoMncX,2)} tf·m；Mnc,y = ${fmt(scwb.autoMncY,2)} tf·m
  ${scwbLine(scwb.x, 'X 向')}
  ${scwbLine(scwb.y, 'Y 向')}

【4】塑鉸區 ℓo (規範 18.4.5.1)
  ℓo = max(ℓu/6, max(b,h), 45) = max(${fmt(lu/6,1)}, ${Math.max(b,h)}, 45) = ${fmt(loS,0)} cm

【5】塑鉸區箍筋間距 (規範 18.4.5.3)
  s ≤ min(最小尺度/4, ${seismicTieSpacing.dbLimit.factor}·db_min, so)
    = min(${fmt(seismicTieSpacing.minDim/4,2)}, ${fmt(seismicTieSpacing.dbLimit.limit,2)}, ${fmt(seismicTieSpacing.so.limit,2)}) = ${fmt(sLimitS,2)} cm；${soLineS}
  目前 s = ${adoptedTieSpacing} → ${adoptedTieSpacing<=sLimitS?'✓':'✗'}
  ${firstHoopLineS}
  ${outsideLineS}
  ${lapLineS}
  ${lapLengthLineS}
【6】設計剪力 Ve (規範 18.4.6.1)
  來源: ${veDemand.source}
  Mpr 鋼筋強度倍率 = ${fmt(veDemand.mprFactor,2)}，fy,prob = ${fmt(veDemand.fyProb,0)} kgf/cm²
  Mpr 軸力範圍 = ${veDemand.hasPuRange?`${fmt(veDemand.PuMin,2)} ~ ${fmt(veDemand.PuMax,2)} tf`:`目前 Pu=${fmt(Pu,2)} tf`}
  X 向: Mpr,x = ${fmt(veDemand.MprX,2)} tf·m (控制 Pu=${fmt(veDemand.PuAtMprX,2)} tf) → 2Mpr/ℓu = ${fmt(veDemand.columnX,2)} tf${veDemand.capX>0?`，梁 Mpr 上限 ${fmt(veDemand.capX,2)} tf → ${fmt(veDemand.autoX,2)} tf`:''}
  Y 向: Mpr,y = ${fmt(veDemand.MprY,2)} tf·m (控制 Pu=${fmt(veDemand.PuAtMprY,2)} tf) → 2Mpr/ℓu = ${fmt(veDemand.columnY,2)} tf${veDemand.capY>0?`，梁 Mpr 上限 ${fmt(veDemand.capY,2)} tf → ${fmt(veDemand.autoY,2)} tf`:''}
  分析剪力: Vux=${fmt(veDemand.analysisX,2)} tf, Vuy=${fmt(veDemand.analysisY,2)} tf；手動下限 Ve=${fmt(veDemand.manual,2)} tf
  控制需求: Vd,x=${fmt(designVxTf,2)} tf, Vd,y=${fmt(designVyTf,2)} tf

【7】Vc 是否歸零 (規範 18.4.6.2.1)
  條件: 耐震 + Ve,dir ≥ 0.5·Vd,dir + Pu < Ag·fc'/20
  Pu = ${fmt(Pu,2)} tf    Ag·fc'/20 = ${fmt(Ag*fc/20/1000,2)} tf
  X: Ve=${fmt(eqShearX,2)} tf vs 0.5Vd,x=${fmt(designVxTf*0.5,2)} tf → ${forceVc0X?'Vc=0':'Vc 可計入'}
  Y: Ve=${fmt(eqShearY,2)} tf vs 0.5Vd,y=${fmt(designVyTf*0.5,2)} tf → ${forceVc0Y?'Vc=0':'Vc 可計入'}
  → ${forceVc0?'⚠ 部分方向 Vc 強制 = 0':'一般 (Vc 仍可計入)'}`;
        const sm = $('stepsSeismicBody'); if (sm) sm.textContent = stepsSeismicTxt;
      } else {
        const sm = $('stepsSeismicBody'); if (sm) sm.textContent = '未啟用 SMRF 耐震規定。';
      }
    }

    // === 儲存供計算書 ===
    window.colLast = {
      seismic, colType, fc, fy, b, h, lu, k, cover, transverseDbForBars,
      bond, barNo, nBar, ab, db, tieDb, Ast, Ag, rhog, beta1,
      Pu, Mux, Muy: num('Muy'), Vu_in: num('Vu'), Vuy_in: num('Vuy'),
      phiVn: phiVn/1000, phiVnY: phiVn_y/1000, Vu: Vu/1000, Vuy: Vuy/1000,
      tieNo, tieS, tieFy, crossTieNo, crossTieFy, spiralBar, spiralS, spiralAb, spiralFy, legs, legsX, legsY, SMnb,
      scwb,
      beamJointImport: window.lastBeamColumnJointImport || null,
      Po, phiPnMax, phiFactorComp, pmEngine: secX?.engine || null, pmEngineY: secY?.engine || null,
      phiMnAtPu, phiPnAtMu, phiMnyAtPu, phiPnAtMuy,
      breslerRatio, breslerMethod, breslerOk,
      biaxialSurface, biaxialSurfaceRatio, biaxialSurfaceOk,
      columnEvaluatorBase,
      designSearch,
      lambdaC, sqrtFc, vcBaseStress, vcNuTermRaw, vcNuTerm, vcStress,
      Vc_kgf:Vc, Vc_y_kgf:Vc_y, Vc_x_raw, Vc_y_raw, Vc_x_cap, Vc_y_cap,
      phiVc_kgf:phiVc, phiVc_y_kgf:phiVc_y,
      phiVc_eff, phiVc_y_eff,
      shearSectionLimitX, shearSectionLimitY,
      avMinTriggerX, avMinTriggerY, avMinRequiredX, avMinRequiredY,
      avMinDemandFytPerLenX, avMinDemandFytPerLenY, avMinDemandRootX, avMinDemandRootY, avMinDemandFlatX, avMinDemandFlatY,
      avMinProvidedFytPerLenX, avMinProvidedFytPerLenY,
      okShearAvMinX, okShearAvMinY, okShearAvMin: okShearAvMinNow,
      okShearStrength: okShearStrengthNow, okShearSize: okShearSizeNow,
      Vs_kgf:Vs, phiVn_kgf:phiVn, phiVn_y_kgf:phiVn_y,
      Vs_tie_x, Vs_ct_x, Vs_tie_y, Vs_ct_y,
      shearMainAb, shearMainS, shearMainFy, shearMainLabel, shearNctX, shearNctY,
      Av_x, Av_y, nctX, nctY, crossTieAb, crossTieS,
      ashRatioX, ashRatioY, ashRatioReq, rhoS, rhoSReq, rhoSReqParts, ashDemand,
      confinementOk, confinementHighTrigger, confinementNote, fytLimitOk,
      Ve, Ve_input: veDemand.manual, autoVeOn, veDemand,
      designVxTf, designVyTf, eqShearX, eqShearY,
      forceVc0, forceVc0X, forceVc0Y, lowAxialCol, highEqShear, highEqShearX, highEqShearY,
      d, d_x, d_y, shearDepth, klr, r, klrLim, isShort, m1m2, betaDns, Cm, Ec, Ig_x, Ig_y, Pc, Pc_y,
      deltaNS, deltaNS_y, Mc, Mcy,
      M2minX:magnifiedX.M2min, M2minY:magnifiedY.M2min, M2usedX:magnifiedX.M2used, M2usedY:magnifiedY.M2used,
      m2minGovernsX:magnifiedX.m2minGoverns, m2minGovernsY:magnifiedY.m2minGoverns, CmUsedX:magnifiedX.Cm, CmUsedY:magnifiedY.Cm,
      AstReq, rhogReq, bestCombo, sCodeSugg, sSugg, sSuggReason, shearSpacingLimitAuto, shearSpacingReason,
      dbLongSpacing, adoptedTieSpacing, nonseismicTieSpacingLimit, codeTieSpacingLimit, codeTieSpacingReason,
      seismicHx, seismicTieSpacing, okSeismicTieSpacing, seismicHighHxTrigger, seismicHxLimit, okLateralSupport, lateralSupportDetail,
      firstHoopDist, seismicFirstHoopLimit, okFirstHoop,
      outsideTieSInput, outsideTieS, seismicMidSpacingLimit, okOutsideTieSpacing,
      lapSpliceStart, lapSpliceEnd, lapMiddleStart, lapMiddleEnd, okLapZone,
      columnDevTop, columnDevBottom, columnDevTopType, columnDevBottomType,
      columnDevTopTypeLabel: columnDevTopCheck.typeLabel, columnDevBottomTypeLabel: columnDevBottomCheck.typeLabel,
      columnDevTopText: columnDevTopCheck.text, columnDevBottomText: columnDevBottomCheck.text,
      columnDevDb, columnDevCondition, columnLdTension, columnLdCompression, columnDevReq, okColumnDevTop, okColumnDevBottom, okColumnDevelopment,
      columnDevelopmentHasInput, columnDevelopmentManual,
      lapSpliceLength, lapSpliceRatio, lapSpliceClassRequested, lapSpliceClass, lapDb, lapPsiG, lapLdTension, lapLengthReqA, lapLengthReqB, lapLengthReq, okLapLength,
      lapClassAAstRatio, lapClassAAstOk, lapClassASpliceOk, okLapClassA, lapClassANote,
      totalSpacingLimitAuto, totalSpacingReasonAuto,
      sClearCol, nMaxB, nMaxH, nBarMaxRect, okBarsPerSide, barsPerSideDetail,
      lsB, lsH, legsXMin, legsYMin, tieOverride,      manualLayout, layoutMode, columnLayout, nFaceB, nFaceH, nPerBundle, dbEq,
      okRhog, pmOk, okShear: okShearChk, okNbar: nBar >= minBars
    };

    if (window.rcColumnLoadComboConfig && window.LoadCombo?.refreshLimitStateSuggestions) {
      window.LoadCombo.refreshLimitStateSuggestions(window.rcColumnLoadComboConfig);
    }

    updateColumnAttachmentReadiness(window.colLast);
    updateBanner(window.colLast);
    renderColumnRebarDesignCandidates(designSearch);

    // 繪製剖面示意圖
    drawColumnSection();
  }

  function columnReviewContextKey(id, values) {
    const text = `${id}|${JSON.stringify(values)}`;
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `rc-column-review-v1-${(hash >>> 0).toString(16).padStart(8, '0')}`;
  }

  function collectColumnManualReviewRequirements(r) {
    const items = [];
    const columnLapNeedsManualReview = r.seismic && (r.okLapZone == null || r.okLapLength == null);
    if (!r.columnDevelopmentHasInput || r.columnDevelopmentManual) {
      items.push({
        id: 'column-anchorage',
        label: '柱端錨定',
        contextKey: columnReviewContextKey('column-anchorage', {
          colType: r.colType,
          b: r.b,
          h: r.h,
          fc: r.fc,
          fy: r.fy,
          barNo: r.barNo,
          nBar: r.nBar,
          topType: r.columnDevTopType,
          bottomType: r.columnDevBottomType,
          topLength: r.columnDevTop,
          bottomLength: r.columnDevBottom,
          requiredLength: r.columnDevReq
        })
      });
    }
    if (columnLapNeedsManualReview) {
      items.push({
        id: 'seismic-lap-detail',
        label: '搭接 / 施工圖',
        contextKey: columnReviewContextKey('seismic-lap-detail', {
          seismic: r.seismic,
          lu: r.lu,
          barNo: r.barNo,
          lapStart: r.lapSpliceStart,
          lapEnd: r.lapSpliceEnd,
          lapLength: r.lapSpliceLength,
          lapRatio: r.lapSpliceRatio,
          lapClass: r.lapSpliceClassRequested,
          requiredLength: r.lapLengthReq,
          ...(r.lapPsiG == null ? { fy:r.fy } : {})
        })
      });
    }
    return items;
  }

  function collectColumnManualReviewItems(r) {
    return collectColumnManualReviewRequirements(r).map(item => item.label);
  }

  const COLUMN_REVIEW_BASIS_LABELS = {
    drawing: '配筋圖',
    'project-document': '專案文件',
    'product-approval': '產品認可資料',
    calculation: '另案計算',
    other: '其他可追溯文件'
  };

  function serializeColumnReviewResolutions() {
    return columnReviewResolutions.map(item => ({ ...item }));
  }

  function restoreColumnReviewResolutions(input) {
    columnReviewResolutions = window.RCUI.normalizeReviewResolutions(input);
    return serializeColumnReviewResolutions();
  }

  function columnReviewLocalDateTime(value) {
    const date = value ? new Date(value) : new Date();
    if (Number.isNaN(date.getTime())) return '';
    const pad = number => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function formatColumnReviewDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('zh-TW', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(date);
  }

  function renderColumnReviewResolutionPanel(readiness) {
    const panel = $('columnReviewResolutionPanel');
    if (!panel) return;
    const requirements = (readiness?.reviewRequirements || []).filter(item=>item.label !== BondConfinement.label);
    if (!requirements.length) {
      panel.hidden = true;
      panel.innerHTML = '';
      return;
    }
    const escape = window.RCUI.escapeHtml;
    const resolutionById = new Map((readiness.reviewResolutions || []).map(item => [item.id, item]));
    const reviewById = new Map([
      ...(readiness.resolvedReviews || []),
      ...(readiness.unresolvedReviews || [])
    ].map(item => [item.requirement.id, item]));
    const basisOptions = Object.entries(COLUMN_REVIEW_BASIS_LABELS);

    panel.hidden = false;
    panel.innerHTML = `
      <h3 class="column-review-resolution__title">人工複核紀錄</h3>
      <p class="column-review-resolution__lead">不是勾選放行。每一項都必須留下複核依據、文件編號、複核人與時間；相關計算條件變更後，原紀錄會自動失效。</p>
      ${requirements.map(requirement => {
        const review = reviewById.get(requirement.id);
        const resolution = resolutionById.get(requirement.id) || {};
        const complete = !!review?.validation?.valid;
        const stale = !!resolution.id && review?.validation?.contextMatches === false;
        const stateText = complete ? '已完成／條件相符' : (stale ? '條件已變更／須重新複核' : '尚未完成');
        const selectedBasis = resolution.basis || '';
        return `<section class="column-review-item ${complete ? 'is-complete' : (stale ? 'is-stale' : '')}" data-review-item="${escape(requirement.id)}">
          <div class="column-review-item__head"><span>${escape(requirement.label)}</span><span class="column-review-item__state">${escape(stateText)}</span></div>
          ${complete ? `
            <div class="column-review-item__record">
              依據：${escape(COLUMN_REVIEW_BASIS_LABELS[resolution.basis] || resolution.basis)}／${escape(resolution.reference)}<br>
              複核：${escape(resolution.reviewer)}／${escape(formatColumnReviewDate(resolution.reviewedAt))}
            </div>
            <div class="column-review-actions"><button class="btn-secondary" type="button" data-review-action="reopen" data-review-id="${escape(requirement.id)}">重新複核</button></div>
          ` : `
            ${stale ? '<p class="column-review-item__error">原複核紀錄對應的計算條件已變更，不能沿用。</p>' : ''}
            <div class="column-review-item__grid" data-review-form="${escape(requirement.id)}">
              <label>複核依據
                <select data-review-field="basis">
                  <option value="">請選擇</option>
                  ${basisOptions.map(([value, label]) => `<option value="${escape(value)}"${selectedBasis === value ? ' selected' : ''}>${escape(label)}</option>`).join('')}
                </select>
              </label>
              <label>依據編號 / 圖號
                <input data-review-field="reference" type="text" value="${escape(resolution.reference || '')}" placeholder="例如 S-302／核准文件編號">
              </label>
              <label>複核人
                <input data-review-field="reviewer" type="text" value="${escape(resolution.reviewer || '')}" placeholder="姓名或可辨識代號">
              </label>
              <label>複核時間
                <input data-review-field="reviewedAt" type="datetime-local" value="${escape(columnReviewLocalDateTime(resolution.reviewedAt))}">
              </label>
            </div>
            <p class="column-review-item__error" data-review-error hidden></p>
            <div class="column-review-actions"><button class="btn-secondary" type="button" data-review-action="confirm" data-review-id="${escape(requirement.id)}">記錄複核完成</button></div>
          `}
        </section>`;
      }).join('')}
    `;
  }

  function confirmColumnReviewResolution(id) {
    const requirements = collectColumnManualReviewRequirements(window.colLast || {});
    const requirement = requirements.find(item => item.id === id);
    const panel = $('columnReviewResolutionPanel');
    const item = Array.from(panel?.querySelectorAll('[data-review-item]') || []).find(el => el.dataset.reviewItem === id);
    const form = item?.querySelector('[data-review-form]');
    if (!requirement || !form) return false;
    const read = field => form.querySelector(`[data-review-field="${field}"]`)?.value?.trim() || '';
    const basis = read('basis');
    const reference = read('reference');
    const reviewer = read('reviewer');
    const reviewedAtInput = read('reviewedAt');
    const error = item.querySelector('[data-review-error]');
    const missing = [
      !basis ? '複核依據' : '',
      !reference ? '依據編號 / 圖號' : '',
      !reviewer ? '複核人' : '',
      !reviewedAtInput ? '複核時間' : ''
    ].filter(Boolean);
    if (missing.length) {
      if (error) {
        error.hidden = false;
        error.textContent = `請補齊：${missing.join('、')}。`;
      }
      return false;
    }
    const reviewedAtDate = new Date(reviewedAtInput);
    if (Number.isNaN(reviewedAtDate.getTime())) {
      if (error) {
        error.hidden = false;
        error.textContent = '複核時間格式無法辨識。';
      }
      return false;
    }
    const resolution = {
      id: requirement.id,
      label: requirement.label,
      status: 'confirmed',
      basis,
      reference,
      reviewer,
      reviewedAt: reviewedAtDate.toISOString(),
      contextKey: requirement.contextKey
    };
    columnReviewResolutions = [
      ...columnReviewResolutions.filter(itemResolution => itemResolution.id !== id),
      resolution
    ];
    calcColumn();
    return true;
  }

  function reopenColumnReviewResolution(id) {
    columnReviewResolutions = columnReviewResolutions.filter(item => item.id !== id);
    calcColumn();
  }

  function bindColumnReviewResolutionPanel() {
    $('columnReviewResolutionPanel')?.addEventListener('click', event => {
      const button = event.target.closest('[data-review-action]');
      if (!button) return;
      const id = button.dataset.reviewId || '';
      if (button.dataset.reviewAction === 'confirm') confirmColumnReviewResolution(id);
      if (button.dataset.reviewAction === 'reopen') reopenColumnReviewResolution(id);
    });
  }

  function getColumnProjectInfo() {
    return window.RCUI.getProjectMetadataState({
      name: $('projName')?.value,
      no: $('projNo')?.value,
      designer: $('projDesigner')?.value
    }).project;
  }

  function updateColumnAttachmentReadiness(r) {
    if (!window.RCUI?.renderAttachmentReadiness) return;
    if (!r || !r.Ag) {
      window.lastColumnAttachmentReadiness = window.RCUI.assessFormalAttachment({
        project: getColumnProjectInfo(),
        calculated: false
      });
      window.RCUI.renderAttachmentReadiness('columnAttachmentReadiness', {
        status: 'neutral',
        summary: '完成計算後顯示是否適合作為公司計算附件。'
      });
      renderColumnReviewResolutionPanel(window.lastColumnAttachmentReadiness);
      return window.lastColumnAttachmentReadiness;
    }
    const checks = [
      ['配筋比', r.okRhog],
      ['主筋根數', r.okNbar],
      ['每側根數 / 淨距', r.okBarsPerSide],
      ['長細比', r.isShort],
      ['P-M 強度', r.pmOk],
      ['剪力強度', r.okShearStrength],
      ['剪力 Av,min', r.okShearAvMin],
      ['剪力斷面上限', r.okShearSize]
    ];
    if (r.bond?.active) checks.push([BondConfinement.label, r.bond.ok]);
    if (r.okLateralSupport === true || r.okLateralSupport === false) checks.push(['縱筋橫向支撐', r.okLateralSupport]);
    if (r.columnDevelopmentHasInput && !r.columnDevelopmentManual) checks.push(['柱端錨定', r.okColumnDevelopment]);
    if (r.seismic) {
      checks.push(['耐震箍筋間距', r.okSeismicTieSpacing]);
      checks.push(['首支箍筋位置', r.okFirstHoop]);
      checks.push(['ℓo 外橫向筋間距', r.okOutsideTieSpacing]);
      checks.push(['耐震圍束量', r.confinementOk]);
      if (r.okLapZone != null) checks.push(['耐震搭接位置', r.okLapZone]);
      if (r.okLapLength != null) checks.push(['耐震搭接長度', r.okLapLength]);
      if (r.okLapClassA === false) checks.push(['Class A 搭接條件', false]);
    }

    const failedItems = checks
      .filter(([, ok]) => ok === false)
      .map(([label]) => label);
    const manualReviewRequirements = collectColumnManualReviewRequirements(r);
    const manualReviewItems = manualReviewRequirements.map(item => item.label);
    const readiness = window.RCUI.assessFormalAttachment({
      project: getColumnProjectInfo(),
      failedItems,
      reviewItems: r.bond?.active && r.bond.ok === null ? [...manualReviewRequirements, BondConfinement.label] : manualReviewRequirements,
      reviewResolutions: columnReviewResolutions.filter(item => item.id !== BondConfinement.label)
    });
    window.lastColumnAttachmentReadiness = readiness;
    const { status, summary } = readiness;
    const missingMetadata = readiness.metadata.missingItems;
    const firstFailures = failedItems.slice(0, 4).join('、');
    const moreFailures = failedItems.length > 4 ? `等 ${failedItems.length} 項` : '';

    window.RCUI.renderAttachmentReadiness('columnAttachmentReadiness', {
      status,
      label: status === 'review' ? '待人工複核' : undefined,
      summary,
      items: [
        { label: '不符項目', value: `${failedItems.length} 項`, tone: failedItems.length ? 'fail' : 'ok' },
        { label: '人工複核', value: readiness.unresolvedReviewItems.length
          ? `待完成 ${readiness.unresolvedReviewItems.length} 項`
          : (readiness.resolvedReviewItems.length ? `已完成 ${readiness.resolvedReviewItems.length} 項` : '無'),
          tone: readiness.unresolvedReviewItems.length ? 'warn' : 'ok' },
        { label: '案件識別資料', value: missingMetadata.length ? `由主文承接（未填 ${missingMetadata.length} 項）` : '已填', tone: 'neutral' },
        { label: '輸出邊界', value: '判讀提示僅留頁面；已完成複核紀錄寫入計算書', tone: 'neutral' }
      ],
      notes: [
        '此面板的判讀提示僅供公司內部整理附件，不會寫入計算書或列印 PDF；已完成的可追溯複核紀錄會列入計算書。',
        failedItems.length ? `優先處理：${firstFailures}${moreFailures}。` : '',
        readiness.unresolvedReviewItems.length ? `需人工確認：${readiness.unresolvedReviewItems.join('、')}。` : '',
        readiness.resolvedReviewItems.length ? `已留下可追溯複核紀錄：${readiness.resolvedReviewItems.join('、')}。` : '',
        missingMetadata.length ? `未填的${missingMetadata.join('、')}可由主文承接，不影響附件列印或核可。` : ''
      ]
    });
    renderColumnReviewResolutionPanel(readiness);
    return readiness;
  }

  const COLUMN_FORCE_CANDIDATE_FIELDS = [
    { key: 'P', label: 'Pu', unit: 'tf' },
    { key: 'Mx', label: 'Mux', unit: 'tf·m' },
    { key: 'My', label: 'Muy', unit: 'tf·m' },
    { key: 'Vx', label: 'Vux', unit: 'tf' },
    { key: 'Vy', label: 'Vuy', unit: 'tf' }
  ];

  function describeColumnForceImportBasis(meta = {}) {
    if (meta.loadBasis === 'factored' || meta.factored) return '已確認係數化';
    if (meta.loadBasis === 'unfactored') return '未係數化';
    return '尚未確認資料基準';
  }

  function renderColumnForceCandidate(payload) {
    if (!payload || !['column-rect', 'column-circ'].includes(payload.target)) return;
    const candidates = COLUMN_FORCE_CANDIDATE_FIELDS
      .filter(field => Number.isFinite(Number(payload.forces?.[field.key])))
      .map(field => ({ ...field, value: Number(payload.forces[field.key]) }));
    if (!candidates.length) return;

    const card = $('columnForceCandidateCard');
    const summary = $('columnForceCandidateSummary');
    const list = $('columnForceCandidateList');
    const confirm = $('columnForceCandidateConfirm');
    const apply = $('columnForceCandidateApply');
    const discard = $('columnForceCandidateDiscard');
    if (!card || !summary || !list || !confirm || !apply || !discard) return;

    const meta = payload.meta || {};
    summary.textContent = `來源：${meta.source || '—'}｜工況：${meta.caseName || '—'}｜資料基準：${describeColumnForceImportBasis(meta)}`;
    list.replaceChildren();
    candidates.forEach(field => {
      const item = document.createElement('div');
      item.className = 'force-candidate-item';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = field.label;
      const value = document.createElement('span');
      value.className = 'value';
      value.textContent = `${field.value.toFixed(2)} ${field.unit}`;
      item.append(label, value);
      list.appendChild(item);
    });
    confirm.checked = false;
    apply.disabled = true;
    confirm.onchange = () => { apply.disabled = !confirm.checked; };
    discard.onclick = () => {
      window.ForcePickerReceive?.discardPending();
      card.style.display = 'none';
    };
    apply.onclick = () => {
      if (!confirm.checked) return;
      const result = window.ForcePickerReceive?.applyPending({ forceKeys: candidates.map(field => field.key) });
      if (!result?.payload) return;
      adoptedColumnForceImport = {
        meta: { ...(result.payload.meta || {}) },
        fields: candidates.map(field => ({ ...field })),
        adoptionBasis: 'factored',
        adoptedAt: new Date().toISOString()
      };
      card.style.display = 'none';
      calcColumn();
    };
    card.style.display = '';
  }

  function initColumnForceCandidateReview() {
    renderColumnForceCandidate(window.ForcePickerReceive?.getPending());
  }
  document.addEventListener('force-picker-candidate-ready', event => {
    renderColumnForceCandidate(event.detail);
  });

  function serializeColumnForceImport() {
    if (!adoptedColumnForceImport) return null;
    return {
      meta: { ...(adoptedColumnForceImport.meta || {}) },
      fields: adoptedColumnForceImport.fields.map(field => ({ ...field })),
      adoptionBasis: adoptedColumnForceImport.adoptionBasis || 'factored',
      adoptedAt: adoptedColumnForceImport.adoptedAt
    };
  }

  function restoreColumnForceImport(raw) {
    const allowed = new Map(COLUMN_FORCE_CANDIDATE_FIELDS.map(field => [field.key, field]));
    const fields = Array.isArray(raw?.fields)
      ? raw.fields.map(field => {
          const reference = allowed.get(field?.key);
          const value = Number(field?.value);
          return reference && Number.isFinite(value) ? { ...reference, value } : null;
        }).filter(Boolean)
      : [];
    adoptedColumnForceImport = fields.length ? {
      meta: raw?.meta && typeof raw.meta === 'object' ? { ...raw.meta } : {},
      fields,
      adoptionBasis: raw?.adoptionBasis || 'factored',
      adoptedAt: typeof raw?.adoptedAt === 'string' ? raw.adoptedAt : new Date().toISOString()
    } : null;
  }

  function buildColumnForceImportReportGroup(r) {
    if (!adoptedColumnForceImport) return null;
    const current = { P: r.Pu, Mx: r.Mux, My: r.Muy, Vx: r.Vu_in, Vy: r.Vuy_in };
    const adjusted = adoptedColumnForceImport.fields.some(field => Math.abs(field.value - Number(current[field.key])) > 1e-9);
    const meta = adoptedColumnForceImport.meta || {};
    const adoptedAt = new Date(adoptedColumnForceImport.adoptedAt).toLocaleString('zh-TW');
    const combination = meta.combination || {};
    const tuplePreserved = combination.validationStatus === 'verified' &&
      combination.tuplePreserved === true && !!combination.name;
    const forceUnits = { P:'tf', Mx:'tf·m', My:'tf·m', M:'tf·m', MNeg:'tf·m', Vx:'tf', Vy:'tf', V:'tf', T:'tf·m' };
    const adoptedValues = adoptedColumnForceImport.fields.map(field => {
      const value = Math.abs(field.value) < 1e-9 ? 0 : field.value;
      return `${field.label}=${value > 0 ? '+' : ''}${value.toFixed(2)} ${field.unit}`;
    }).join('；');
    const signedTupleValues = tuplePreserved && combination.values && typeof combination.values === 'object'
      ? Object.entries(combination.values).filter(([, value]) => Number.isFinite(Number(value))).map(([key, rawValue]) => {
          const value = Math.abs(Number(rawValue)) < 1e-9 ? 0 : Number(rawValue);
          return `${key}=${value > 0 ? '+' : ''}${value.toFixed(2)} ${forceUnits[key] || ''}`.trim();
        }).join('；')
      : '';
    return {
      group: '上游內力採用記錄',
      keepTogether: true,
      items: [
        { label: '資料狀態', value: adjusted ? '已確認採用後人工調整' : '已確認採用' },
        { label: '來源', value: meta.source || '—' },
        { label: '工況', value: meta.caseName || '—' },
        { label: '上游資料基準', value: describeColumnForceImportBasis(meta) },
        { label: '來源驗證狀態', value: tuplePreserved ? '已驗證來源（同一載重組合）' : '未驗證來源' },
        ...(tuplePreserved ? [
          { label: '設計方法', value: combination.method || '—' },
          { label: '採用組合', value: combination.name },
          { label: '來源配對狀態', value: signedTupleValues ? '同一載重組合的完整有號內力已保留' : '舊版資料未提供來源完整有號內力' },
          ...(signedTupleValues ? [{ label: '來源完整有號內力', value: signedTupleValues }] : []),
        ] : []),
        { label: '採用判定', value: adoptedColumnForceImport.adoptionBasis === 'factored' ? '人工確認作為係數化設計外力' : '人工確認採用' },
        { label: tuplePreserved ? '採用需求欄位' : '採用欄位（來源未驗證）', value: adoptedValues },
        { label: '確認時間', value: adoptedAt }
      ]
    };
  }

  function buildColumnReviewResolutionReportGroup(readiness) {
    const resolved = readiness?.resolvedReviews || [];
    if (!resolved.length) return null;
    const items = [
      { label: '文件狀態', value: '計算內容已完成複核；附件核可由計算書預覽視窗決定' }
    ];
    resolved.forEach(({ requirement, resolution }) => {
      items.push(
        { label: `${requirement.label}—狀態`, value: '已完成可追溯複核' },
        { label: `${requirement.label}—依據`, value: `${COLUMN_REVIEW_BASIS_LABELS[resolution.basis] || resolution.basis}／${resolution.reference}` },
        { label: `${requirement.label}—複核`, value: `${resolution.reviewer}／${formatColumnReviewDate(resolution.reviewedAt)}` }
      );
    });
    return { group: '人工複核採用記錄', keepTogether: true, items };
  }

  function buildColumnReport(options = {}) {
    if (!BondConfinement.allowOutput($('fy').value, showColumnProjectStatus)) return null;
    const projectSnapshot = collectColumnProjectData();
    const r = window.colLast;
    if (!r) { showColumnProjectStatus('幾何錯誤或尚未完成計算，無法輸出計算書。', 'fail'); return null; }
    const isDesignMode = (currentMode === 'design');
    const proj = getColumnProjectInfo();
    const attachmentReadiness = updateColumnAttachmentReadiness(r)
      || window.RCUI.assessFormalAttachment({ project: proj, calculated: false });
    const typeLabel = ({rect:'矩形 (箍筋)',circle:'圓形 (螺箍筋)',circleTied:'圓形 (箍筋)'})[r.colType];

    const importedForceGroup = buildColumnForceImportReportGroup(r);
    const reviewResolutionGroup = buildColumnReviewResolutionReportGroup(attachmentReadiness);
    const inputs = [
      { group:'幾何', items:[
        { label:'柱型', value: typeLabel },
        ...((r.colType==='circle' || r.colType==='circleTied')
          ? [{ label:'直徑 D', value: r.b, unit:'cm' }]
          : [{ label:'b × h', value: `${r.b} × ${r.h}`, unit:'cm' }]),
        { label:'淨高 ℓu', value: r.lu, unit:'cm' },
        { label:'有效長度因數 k', value: r.k },
        { label:'保護層（至箍筋外緣）', value: r.cover, unit:'cm' },
        { label:'主筋中心至表面', value: `${r.cover} + ${fmt(r.transverseDbForBars,3)} + 主筋 db/2`, unit:'cm' }
      ]},
      { group:'材料', items:[
        { label:"混凝土 fc'", value: r.fc, unit:'kgf/cm²' },
        { label:'鋼筋 fy', value: r.fy, unit:'kgf/cm²' },
        ...(r.colType==='circle'
          ? [{ label:'螺箍筋 fyt', value: r.spiralFy, unit:'kgf/cm²' }]
          : [
              { label:'箍筋 fyt', value: r.tieFy, unit:'kgf/cm²' },
              ...(r.colType==='rect' ? [{ label:'繫筋 fyt,ct', value: r.crossTieFy, unit:'kgf/cm²' }] : [])
            ]),
        { label:'β₁', value: r.beta1.toFixed(4) }
      ]},
      { group:'配筋', items:[
        { label:'主筋', value: `${r.nBar}-${r.barNo}`, unit:`(Ast=${r.Ast.toFixed(2)} cm²)` },
        ...(r.colType==='rect' ? [
          { label:'配筋模式', value: r.manualLayout ? '手動指定' : '自動均布' },
          { label:'每側位置數', value: `b 邊 ${r.nFaceB}, h 邊 ${r.nFaceH}`, unit:'(含 4 角)' },
          ...(r.nPerBundle > 1 ? [{
            label:'束筋', value: `${r.nPerBundle} 根/位置`,
            unit: `db_eq = √${r.nPerBundle}·db = ${r.dbEq.toFixed(2)} cm (規範 25.6.1.4)`
          }] : [])
        ] : []),
        ...(r.colType==='circle'
          ? [{ label:'螺箍筋', value: `${r.spiralBar} @ ${r.spiralS} cm`, unit:`(fyt=${r.spiralFy})` }]
          : r.colType==='circleTied'
            ? [{ label:'圓形閉合箍筋', value: `${r.tieNo} @ ${r.tieS} cm`, unit:`(fyt=${r.tieFy})` }]
            : [{ label:'箍筋', value: `${r.tieNo} @ ${r.tieS} cm`, unit:`(X=${r.legsX}, Y=${r.legsY} 肢, fyt=${r.tieFy})` }]),
        ...(r.colType==='rect' ? [{
          label:'繫筋', value: `${r.crossTieNo} @ ${r.crossTieS} cm`,
          unit:`(nct,x=${r.nctX}, nct,y=${r.nctY}, fyt,ct=${r.crossTieFy})`
        }] : []),
        { label:'ρg', value: `${(r.rhog*100).toFixed(2)}%` }
      ]},
      { group:'外力', keepTogether:true, items:[
        { label:'Pu', value: r.Pu.toFixed(2), unit:'tf' },
        { label:'Mux', value: r.Mux.toFixed(2), unit:'tf·m' },
        { label:'Muy', value: r.Muy.toFixed(2), unit:'tf·m', },
        { label:'Vux', value: r.Vu_in.toFixed(2), unit:'tf' },
        { label:'Vuy', value: r.Vuy_in.toFixed(2), unit:'tf' },
        ...(r.seismic ? [
          { label:'Ve 來源', value: r.veDemand.source },
          { label:'Mpr 軸力範圍', value: r.veDemand.hasPuRange ? `${r.veDemand.PuMin.toFixed(2)} ~ ${r.veDemand.PuMax.toFixed(2)}` : `目前 Pu=${r.Pu.toFixed(2)}`, unit:'tf' },
          { label:'Vd,x / Vd,y', value: `${r.designVxTf.toFixed(2)} / ${r.designVyTf.toFixed(2)}`, unit:'tf' }
        ] : [])
      ]},
      ...(importedForceGroup ? [importedForceGroup] : []),
      ...(reviewResolutionGroup ? [reviewResolutionGroup] : []),
      ...(r.seismic && r.scwb ? [{
        group:'耐震接頭',
        items:[
          { label:'X 向 ΣMnc / ΣMnb', value:`${r.scwb.x.colSum.toFixed(2)} / ${r.scwb.x.beamSum.toFixed(2)}`, unit:'tf·m' },
          { label:'Y 向 ΣMnc / ΣMnb', value:r.scwb.y.active ? `${r.scwb.y.colSum.toFixed(2)} / ${r.scwb.y.beamSum.toFixed(2)}` : '—', unit:r.scwb.y.active ? 'tf·m' : '' }
        ]
      }] : []),
      ...(r.beamJointImport ? [{ group:'梁頁匯入資料', items:[
        { label:'來源梁端', value:r.beamJointImport.targetLabel || '—' },
        { label:'送入欄位', value:Object.keys(r.beamJointImport.columnFields || {}).map(id => BEAM_COLUMN_JOINT_LABELS[id] || id).join('，') },
        { label:'Mnb', value:(r.beamJointImport.values?.mnbControl ?? 0).toFixed(2), unit:'tf·m' },
        { label:'梁 Mpr 控制剪力', value:(r.beamJointImport.values?.veCap ?? 0).toFixed(2), unit:'tf' },
        { label:'Mpr 鋼筋強度倍率', value:(r.beamJointImport.values?.mprFactor ?? 0).toFixed(2) }
      ]}] : []),
      ...(() => {
        const group = LoadCombo.toReportGroup(lcColCfg.prefix, '採用載重組合');
        return group ? [group] : [];
      })()
    ];

    const combineReportChecks = (...values) => {
      const checked = values.filter(v => v === true || v === false);
      if (!checked.length) return null;
      return checked.some(v => v === false) ? false : true;
    };
    const reportJudgeText = (ok) => ok === true ? '符合' : (ok === false ? '不符' : '待複核');
    const geometrySummaryOk = combineReportChecks(r.okRhog, r.okNbar, r.okBarsPerSide, r.okLateralSupport, r.isShort);
    const pmSummaryOk = combineReportChecks(r.pmOk, Math.abs(r.Mcy || 0) > 1e-9 ? r.biaxialSurfaceOk : null);
    const shearSummaryOk = combineReportChecks(r.okShearStrength, r.okShearAvMin, r.okShearSize);
    const seismicDetailSummaryOk = r.seismic
      ? combineReportChecks(
          r.scwb?.x?.active ? r.scwb.x.ok : null,
          r.scwb?.y?.active ? r.scwb.y.ok : null,
          r.okSeismicTieSpacing,
          r.okFirstHoop,
          r.okOutsideTieSpacing,
          r.confinementOk
        )
      : null;
    const transverseSummaryOk = r.seismic
      ? combineReportChecks(r.okLateralSupport, r.okSeismicTieSpacing, r.okFirstHoop, r.okOutsideTieSpacing, r.confinementOk)
      : r.okLateralSupport;
    const columnLapNeedsManualReview = r.seismic && (r.okLapZone == null || r.okLapLength == null);
    const manualReviewItems = collectColumnManualReviewItems(r);
    const resolvedReviewSet = new Set(attachmentReadiness.resolvedReviewItems || []);
    const anchorNeedsManualReview = manualReviewItems.includes('柱端錨定');
    const anchorReviewResolved = anchorNeedsManualReview && resolvedReviewSet.has('柱端錨定');
    const lapReviewResolved = columnLapNeedsManualReview && resolvedReviewSet.has('搭接 / 施工圖');
    const anchorSummaryOk = anchorNeedsManualReview
      ? (anchorReviewResolved ? true : null)
      : (r.columnDevelopmentHasInput ? r.okColumnDevelopment : null);
    const automaticLapSummaryOk = r.seismic ? combineReportChecks(r.okLapZone, r.okLapLength) : null;
    const lapSummaryOk = r.seismic
      ? (automaticLapSummaryOk === false ? false : (columnLapNeedsManualReview ? (lapReviewResolved ? true : null) : automaticLapSummaryOk))
      : null;
    const anchorSummaryValue = anchorNeedsManualReview
      ? (anchorReviewResolved ? '已複核' : (r.columnDevelopmentHasInput ? '人工複核' : '未輸入'))
      : (r.columnDevelopmentHasInput ? reportJudgeText(anchorSummaryOk) : '未輸入');
    const engineeringSummaryItems = [
      ...(r.bond?.active ? [{label:BondConfinement.label, sub:r.bond.clause + '，' + r.bond.detail, value:r.bond.status, ok:r.bond.ok}] : []),
      { label:'配筋與幾何',
        formula:'ρg、主筋根數、淨距 / 側撐、長細比',
        sub:`ρg=${(r.rhog*100).toFixed(2)}%；主筋=${r.nBar}-${r.barNo}；kℓu/r=${r.klr.toFixed(1)} / ${r.klrLim.toFixed(1)}；側撐=${reportJudgeText(r.okLateralSupport)}`,
        value: reportJudgeText(geometrySummaryOk), ok: geometrySummaryOk },
      { label:'P-M 強度',
        formula:'φPn,max、P-M 互制；有 Muy 時另列 P-Mx-My 角度掃描',
        sub:`Pu=${r.Pu.toFixed(2)} tf；Mux/Muy=${r.Mux.toFixed(2)} / ${r.Muy.toFixed(2)} tf·m；φMn@Pu=${(r.phiMnAtPu||0).toFixed(2)} tf·m${Math.abs(r.Mcy || 0) > 1e-9 ? `；雙向比=${r.biaxialSurfaceRatio.toFixed(3)}` : ''}`,
        value: reportJudgeText(pmSummaryOk), ok: pmSummaryOk },
      { label:'剪力檢核',
        formula:'φVn ≥ Vd、10.6.2 Av,min、22.5.1.2 斷面尺度上限',
        sub:`Vd,x/y=${r.designVxTf.toFixed(2)} / ${r.designVyTf.toFixed(2)} tf；φVn,x/y=${(r.phiVn_kgf/1000).toFixed(2)} / ${(r.phiVn_y_kgf/1000).toFixed(2)} tf；Av.min=${reportJudgeText(r.okShearAvMin)}；斷面上限=${reportJudgeText(r.okShearSize)}`,
        value: reportJudgeText(shearSummaryOk), ok: shearSummaryOk },
      { label:'柱端錨定',
        formula:'直線錨定依 25.4.2；彎鉤、機械錨定或其他端部構造列人工複核',
        sub:`${r.columnDevTopText}；${r.columnDevBottomText}`,
        value: anchorSummaryValue, ok: anchorSummaryOk,
        note: anchorNeedsManualReview
          ? (anchorReviewResolved ? '人工複核已完成；依據與複核人詳見「人工複核採用記錄」。' : '須由配筋圖、產品認可資料或專案文件確認後作最終判定。')
          : '已納入自動規範判定。' },
      ...(r.seismic ? [{ label:'耐震細節',
        formula:'強柱弱梁、18.4.5.3 間距、首支箍筋、18.4.5.5 外間距、表 18.4.5.4 圍束筋量',
        sub:`SCWB=${r.scwbOk === true ? '符合' : (r.scwbOk === false ? '不符' : '未檢核')}；間距=${reportJudgeText(r.okSeismicTieSpacing)}；首支=${reportJudgeText(r.okFirstHoop)}；外間距=${reportJudgeText(r.okOutsideTieSpacing)}；圍束=${reportJudgeText(r.confinementOk)}`,
        value: reportJudgeText(seismicDetailSummaryOk), ok: seismicDetailSummaryOk }] : []),
      ...(r.seismic ? [{ label:'搭接 / 施工圖',
        formula:'18.4.4.3 搭接位置、25.5.2 搭接長度與 Class A 條件',
        sub:`位置=${reportJudgeText(r.okLapZone)}；長度=${reportJudgeText(r.okLapLength)}；等級=${r.lapSpliceClass}${r.lapSpliceClassRequested === 'A' ? ` (${r.lapClassANote})` : ''}`,
        value: lapSummaryOk === false ? '不符' : (columnLapNeedsManualReview ? (lapReviewResolved ? '已複核' : '人工複核') : reportJudgeText(lapSummaryOk)), ok: lapSummaryOk,
        note: columnLapNeedsManualReview
          ? (lapReviewResolved ? '人工複核已完成；依據與複核人詳見「人工複核採用記錄」。' : '搭接位置或搭接長度未完整輸入，須由施工圖確認。')
          : '已納入自動規範判定。' }] : [])
    ];
    const checks = [
      { group:'工程檢核總表', items: engineeringSummaryItems },
      { group:'幾何規範', items:[
        { label:'0.01 ≤ ρg ≤ 上限',
          formula: r.seismic?'規範 18.4.4.1 (ρg ≤ 0.06)':'規範 10.6 (ρg ≤ 0.08)',
          sub:`ρg = Ast/Ag = ${r.Ast.toFixed(2)}/${r.Ag.toFixed(0)} = ${r.rhog.toFixed(4)}`,
          value:`${(r.rhog*100).toFixed(2)}%`, ok:r.okRhog },
        { label:'最少主筋根數',
          formula: r.colType==='circle'?'圓柱 ≥ 6':'矩形 ≥ 4',
          sub:`配置 ${r.nBar} 根`, value:`${r.nBar}`, ok:r.okNbar },
        { label:'每側位置數 ≤ 邊長限制',
          formula:`規範 25.7.2.1 — 淨距 ≥ max(1.5·db_eq, 4 cm) = ${r.sClearCol.toFixed(2)} cm`,
          sub: r.barsPerSideDetail || '—',
          value: r.okBarsPerSide ? '符合' : '不符', ok: r.okBarsPerSide },
        ...(r.colType==='rect' && r.lsB && r.lsH ? [{
          label:'縱筋橫向支撐',
          formula: `規範 25.7.2.3${r.seismic?' / 18.4.5.2':''} — 未支撐筋淨距 ≤ 15 cm${r.seismic?`，hx ≤ ${r.seismicHxLimit.toFixed(0)} cm`:''}`,
          sub: `b 邊 pitch=${r.lsB.pitch.toFixed(2)}, 淨距=${r.lsB.unsupClear.toFixed(2)} cm, hx=${r.lsB.hx.toFixed(2)} cm；h 邊 pitch=${r.lsH.pitch.toFixed(2)}, 淨距=${r.lsH.unsupClear.toFixed(2)} cm, hx=${r.lsH.hx.toFixed(2)} cm；建議肢數 X≥${r.legsXMin}, Y≥${r.legsYMin} (實配 X=${r.legsX}, Y=${r.legsY})`,
          value: r.okLateralSupport === true ? '符合' : (r.okLateralSupport === false ? '不符' : '人工核可'),
          ok: r.okLateralSupport,
          note: r.seismicHighHxTrigger ? '18.4.5.2(f)：每支周邊縱筋或束筋需由箍筋轉角或繫筋彎轉段側撐' : (r.tieOverride ? '工程師核可自訂模式' : '依規範自動配置')
        }] : []),
        ...(r.seismic ? [{
          label:'耐震橫向鋼筋量',
          formula: r.colType==='rect'
            ? '表 18.4.5.4 — 直線型閉合箍筋 Ash/sbc'
            : '表 18.4.5.4 — 螺箍筋或圓形閉合箍筋 ρs',
          sub: r.colType==='rect'
            ? `X=${r.ashRatioX.toFixed(4)}, Y=${r.ashRatioY.toFixed(4)}，需求=${r.ashRatioReq.toFixed(4)}${r.confinementHighTrigger?'；高軸力/高強度加嚴式控制或參與':''}`
            : `ρs=${r.rhoS.toFixed(4)}，需求=${r.rhoSReq.toFixed(4)}${r.confinementHighTrigger?'；高軸力/高強度加嚴式控制或參與':''}`,
          value: r.confinementOk ? '符合' : '不符',
          ok: r.confinementOk,
          note: r.fytLimitOk ? 'fyt ≤ 7000 kgf/cm²' : 'fyt 超過表 18.4.5.4 可採上限'
        }] : []),
        ...(r.seismic ? [{
          label:'首支箍筋位置',
          formula:'規範 18.4.5.3 — 首支箍筋距構材接合面 ≤ so/2',
          sub: r.firstHoopDist == null ? `未輸入；上限 ${r.seismicFirstHoopLimit.toFixed(1)} cm，需由施工詳圖人工確認。` : `首支=${r.firstHoopDist.toFixed(1)} cm；上限=${r.seismicFirstHoopLimit.toFixed(1)} cm`,
          value: r.firstHoopDist == null ? '未輸入' : `${r.firstHoopDist.toFixed(1)} cm`,
          ok: r.okFirstHoop
        },{
          label:'ℓo 外橫向筋間距',
          formula:'規範 18.4.5.5 — ℓo 外間距 ≤ min(6db, 15 cm)',
          sub: `${r.outsideTieSInput == null ? '未輸入，採 ℓo 內 s 檢核' : '輸入值'} ${r.outsideTieS.toFixed(1)} cm；上限=${r.seismicMidSpacingLimit.toFixed(1)} cm`,
          value: `${r.outsideTieS.toFixed(1)} / ${r.seismicMidSpacingLimit.toFixed(1)}`,
          unit:'cm',
          ok: r.okOutsideTieSpacing
        },{
          label:'搭接位置',
          formula:'規範 18.4.4.3 — 搭接僅容許於構材中央 1/2 淨高內，且需被 18.4.5.2 / 18.4.5.3 橫向鋼筋圍封',
          sub: r.lapSpliceStart == null && r.lapSpliceEnd == null
            ? `未輸入；允許區 ${r.lapMiddleStart.toFixed(1)}~${r.lapMiddleEnd.toFixed(1)} cm，需施工詳圖確認。`
            : `搭接 ${r.lapSpliceStart?.toFixed(1) ?? '—'}~${r.lapSpliceEnd?.toFixed(1) ?? '—'} cm；允許 ${r.lapMiddleStart.toFixed(1)}~${r.lapMiddleEnd.toFixed(1)} cm`,
          value: r.okLapZone === true ? '符合' : (r.okLapZone === false ? '不符' : '未輸入'),
          ok: r.okLapZone
        },{
          label:'搭接長度',
          formula:'規範 25.5.2 — 甲級 = 1.0ψgℓd(a)，乙級 = 1.3ψgℓd(a)，下限 30 cm；Class A 需 As≥2As,req 且同區搭接量≤50%',
          sub: r.lapLengthReq == null ? DevLength.LAP_GRADE_REVIEW : `ψg＝${r.lapPsiG}；` + (r.lapSpliceLength == null
            ? `未輸入；${r.lapSpliceClass} 需求 ${r.lapLengthReq.toFixed(1)} cm，需施工詳圖確認。`
            : `輸入 ${r.lapSpliceLength.toFixed(1)} cm；${r.lapSpliceClass} 需求 ${r.lapLengthReq.toFixed(1)} cm`)
            + (r.lapSpliceClassRequested === 'A' ? `；${r.okLapClassA === true ? 'Class A成立' : 'Class A未成立，按 Class B'} (${r.lapClassANote})` : ''),
          value: r.lapLengthReq == null ? '待確認' : r.lapSpliceLength == null ? '未輸入' : `${r.lapSpliceLength.toFixed(1)} / ${r.lapLengthReq.toFixed(1)}`,
          unit: r.lapSpliceLength == null ? '' : 'cm',
          ok: r.okLapLength
        }] : []),
        { label:'長細比 k·ℓu/r',
          formula: r.colType==='circle'?'r = 0.25·D':'r = 0.3·min(b,h)',
          sub:`r = ${r.r.toFixed(2)} cm,  k·ℓu/r = ${r.k}·${r.lu}/${r.r.toFixed(2)} = ${r.klr.toFixed(1)}; 上限 = min(40, 34−12·M1/M2) = ${r.klrLim.toFixed(1)}`,
          value:`${r.klr.toFixed(1)} / ${r.klrLim.toFixed(1)}`, note: r.isShort?'短柱 δns=1':'長柱 須放大', ok: r.isShort }
      ]},
      ...(r.seismic && r.scwb ? [{
        group:'耐震接頭檢核', items:[
          { label:'強柱弱梁 X 向',
            formula:'規範 18.4.3.2 — ΣMnc ≥ 1.2ΣMnb',
            sub:`ΣMnc = ${r.scwb.x.colTop.toFixed(2)} + ${r.scwb.x.colBot.toFixed(2)} = ${r.scwb.x.colSum.toFixed(2)} tf·m；ΣMnb = ${r.scwb.x.beamSum.toFixed(2)} tf·m${r.scwb.x.explicitBeam?'':' (採快速值)'}`,
            value:r.scwb.x.active ? `${r.scwb.x.colSum.toFixed(2)} / ${r.scwb.x.demand.toFixed(2)}` : '未檢核',
            unit:r.scwb.x.active ? 'tf·m' : '',
            ok:r.scwb.x.ok },
          { label:'強柱弱梁 Y 向',
            formula:'規範 18.4.3.2 — ΣMnc ≥ 1.2ΣMnb',
            sub:r.scwb.y.active ? `ΣMnc = ${r.scwb.y.colTop.toFixed(2)} + ${r.scwb.y.colBot.toFixed(2)} = ${r.scwb.y.colSum.toFixed(2)} tf·m；ΣMnb = ${r.scwb.y.beamSum.toFixed(2)} tf·m` : '未輸入 Y 向梁端 Mnb，未檢核。',
            value:r.scwb.y.active ? `${r.scwb.y.colSum.toFixed(2)} / ${r.scwb.y.demand.toFixed(2)}` : '—',
            unit:r.scwb.y.active ? 'tf·m' : '',
            ok:r.scwb.y.ok }
        ]
      }] : []),
      ...(r.seismic ? [{
        group:'耐震剪力檢核', items:[
          { label:'設計剪力 Ve',
            formula:'規範 18.4.6.1 — Ve 由柱端 Mpr 推估，且不小於分析剪力；可輸入梁 Mpr 控制剪力上限。',
            sub:`Mpr,x=${r.veDemand.MprX.toFixed(2)} tf·m (Pu=${r.veDemand.PuAtMprX.toFixed(2)}) → 2Mpr/ℓu=${r.veDemand.columnX.toFixed(2)} tf；Mpr,y=${r.veDemand.MprY.toFixed(2)} tf·m (Pu=${r.veDemand.PuAtMprY.toFixed(2)}) → ${r.veDemand.columnY.toFixed(2)} tf；手動下限=${r.veDemand.manual.toFixed(2)} tf`,
            value:`${r.designVxTf.toFixed(2)} / ${r.designVyTf.toFixed(2)}`, unit:'tf',
            ok:null },
          { label:'塑鉸區 Vc',
            formula:'規範 18.4.6.2.1 — Ve,dir ≥ 0.5Vd,dir 且 Pu < Agfc′/20 時該方向 Vc=0',
            sub:`Pu=${r.Pu.toFixed(2)} tf；Agfc′/20=${(r.Ag*r.fc/20/1000).toFixed(2)} tf；X=${r.forceVc0X?'Vc=0':'Vc可計入'}，Y=${r.forceVc0Y?'Vc=0':'Vc可計入'}`,
            value:r.forceVc0 ? '部分方向 Vc=0' : 'Vc 可計入',
            ok:null }
        ]
      }] : []),
      { group:'細長效應 (非搖擺架構)', items:[
        { label:'Cm',
          formula:'Cm = 0.6 + 0.4·(M1/M2) ≥ 0.4',
          sub:`= 0.6 + 0.4·${r.m1m2} = ${r.Cm.toFixed(3)}`,
          value: r.Cm.toFixed(3), ok:null },
        { label:'EI 簡化',
          formula:'EI = 0.4·Ec·Ig / (1+βdns)',
          sub:`Ec=12000·√${r.fc}=${r.Ec.toFixed(0)} kgf/cm² (規範 19.2.2), Ig_x=${r.Ig_x.toFixed(0)} cm⁴, βdns=${r.betaDns}`,
          value:`${(0.4*r.Ec*r.Ig_x/(1+r.betaDns)).toExponential(3)}`, unit:'kgf·cm²', ok:null },
        { label:'Pc (Euler) X',
          formula:'Pc = π²·EI / (k·ℓu)²',
          sub:`= π²·EI_x/(${r.k}·${r.lu})² = ${r.Pc.toFixed(1)} tf`,
          value: r.Pc.toFixed(1), unit:'tf', ok: (r.Pu < 0.75*r.Pc) },
        { label:'δns,x 放大係數',
          formula:'δns = Cm / (1 − Pu/(0.75·Pc)) ≥ 1.0',
          sub: r.isShort ? '短柱 δns = 1.0' : `= ${Number(r.CmUsedX ?? r.Cm).toFixed(3)} / (1 − ${r.Pu}/(0.75·${r.Pc.toFixed(1)})) = ${isFinite(r.deltaNS)?r.deltaNS.toFixed(3):'∞'}`,
          value: isFinite(r.deltaNS)?r.deltaNS.toFixed(3):'∞', ok: isFinite(r.deltaNS)&&r.deltaNS<=1.4 },
        { label:'δns,y 放大係數',
          formula:'同 X 方向，Ig 用 h·b³/12',
          sub:`Pc_y=${r.Pc_y.toFixed(1)} tf → δns,y = ${isFinite(r.deltaNS_y)?r.deltaNS_y.toFixed(3):'∞'}`,
          value: isFinite(r.deltaNS_y)?r.deltaNS_y.toFixed(3):'∞', ok: isFinite(r.deltaNS_y)&&r.deltaNS_y<=1.4 },
        { label:'放大彎矩 Mc, Mcy',
          formula:'Mc = δns·max(Mu, M2,min)，M2,min = Pu(1.5+0.03h) (6.6.4.5.4)',
          sub:`Mc = ${r.deltaNS.toFixed(3)}·${Number(r.M2usedX ?? r.Mux).toFixed(2)} = ${isFinite(r.Mc)?r.Mc.toFixed(2):'∞'} tf·m;  Mcy = ${r.deltaNS_y.toFixed(3)}·${Number(r.M2usedY ?? r.Muy).toFixed(2)} = ${isFinite(r.Mcy)?r.Mcy.toFixed(2):'∞'} tf·m${(r.m2minGovernsX||r.m2minGovernsY)?'（M2,min 控制，Cm=1.0）':''}`,
          value:`${isFinite(r.Mc)?r.Mc.toFixed(2):'∞'} / ${isFinite(r.Mcy)?r.Mcy.toFixed(2):'∞'}`, unit:'tf·m', ok:null }
      ]},
      { group:'P-M 互制檢核', items:[
        { label:'φPn,max 上限',
          formula:`${r.colType==='circle'?'0.85':'0.80'}·φ·Po`,
          sub:`Po = (0.85·${r.fc}·(${r.Ag.toFixed(0)}−${r.Ast.toFixed(2)}) + ${r.fy}·${r.Ast.toFixed(2)})/1000 = ${r.Po.toFixed(1)} tf`,
          value: r.phiPnMax.toFixed(1), unit:'tf', ok: r.Pu<=r.phiPnMax },
        { label:'(Pu, Mu) 落於封包內',
          formula:'應變相容掃描 c = 0.05h ~ 5h',
          sub:`Pu=${r.Pu} tf, Mux=${r.Mux} tf·m  →  φMn@Pu = ${(r.phiMnAtPu||0).toFixed(2)} tf·m`,
          value: r.pmOk?'封包內':'超出', ok:r.pmOk },
        { label:'φMny @ Pu (Y 軸彎矩容量)',
          formula:'交換 b↔h 重算 P-M 互制曲線',
          sub: r.Muy>0 ? `Muy=${r.Muy.toFixed(2)} tf·m` : '未輸入 Muy',
          value: (r.phiMnyAtPu||0).toFixed(2), unit:'tf·m', ok:null },
        { label:'雙向 P-Mx-My 角度掃描',
          formula:'纖維斷面角度掃描，於 Pu 水平面建立 Mx-My 容量邊界',
          sub:`需求 (Mc,Mcy)=(${r.Mc.toFixed(2)}, ${r.Mcy.toFixed(2)}) tf·m；容量交會=(${r.biaxialSurface.capMx.toFixed(2)}, ${r.biaxialSurface.capMy.toFixed(2)}) tf·m；角度=${r.biaxialSurface.angleSteps}，纖維=${r.biaxialSurface.fiberCount}`,
          value: isFinite(r.biaxialSurfaceRatio) ? `${r.biaxialSurfaceRatio.toFixed(3)} ≤ 1` : '—',
          ok: Math.abs(r.Mcy || 0) > 1e-9 ? r.biaxialSurfaceOk : null },
        { label:'Bresler 參考值',
          formula: r.breslerMethod==='Bresler reciprocal'
            ? '1/φPn = 1/φPnx + 1/φPny − 1/φPo  (Pu/φPo ≥ 0.1)'
            : (r.breslerMethod==='載重輪廓 α=1'
              ? 'Mux/φMnx + Muy/φMny ≤ 1  (Pu/φPo < 0.1)'
              : '單向 (Muy=0)'),
          sub: r.breslerRatio!=null
            ? (r.breslerMethod==='Bresler reciprocal'
              ? `φPnx=${(r.phiPnAtMu||0).toFixed(1)}, φPny=${(r.phiPnAtMuy||0).toFixed(1)}, φPo=${(r.phiFactorComp*r.Po).toFixed(1)} → Pu/φPn = ${r.breslerRatio.toFixed(3)}`
              : `${r.Mux.toFixed(2)}/${(r.phiMnAtPu||0).toFixed(2)} + ${r.Muy.toFixed(2)}/${(r.phiMnyAtPu||0).toFixed(2)} = ${r.breslerRatio.toFixed(3)}`)
            : '未啟用',
          value: r.breslerRatio!=null ? `${r.breslerRatio.toFixed(3)} ≤ 1` : '—',
          ok: null,
          note:'Bresler 僅供與傳統近似法比對，不作為主要雙軸判定。' }
      ]},
      { group:'剪力檢核 (X / Y 向)', items:[
        { label:'有效深度 d_x / d_y',
          formula:'由實際主筋座標推算（主筋中心 = 保護層（至箍筋外緣）+ 橫向鋼筋 db + 主筋 db/2），取可逆彎矩下較小有效深度',
          sub:`d_x = min(${r.shearDepth.dTop.toFixed(2)}, ${r.shearDepth.dBottom.toFixed(2)}) = ${r.d_x.toFixed(2)} cm；d_y = min(${r.shearDepth.dLeft.toFixed(2)}, ${r.shearDepth.dRight.toFixed(2)}) = ${r.d_y.toFixed(2)} cm`,
          value:`${r.d_x.toFixed(2)} / ${r.d_y.toFixed(2)}`, unit:'cm', ok:null },
        { label:'φVc (含軸力)',
          formula:'表 22.5.5.1 — Vc = (0.53λ√fc′ + Nu/(6Ag))bw d，且 Nu/(6Ag) ≤ 0.05fc′、Vc ≤ 1.33λ√fc′bw d',
          sub:`vc=${r.vcBaseStress.toFixed(2)} + ${r.vcNuTerm.toFixed(2)} = ${r.vcStress.toFixed(2)} kgf/cm²；原始 X=${(r.phiVc_kgf/1000).toFixed(2)} tf，Y=${((r.phiVc_y_kgf||0)/1000).toFixed(2)} tf；${r.forceVc0?'耐震塑鉸區已依方向調整有效 φVc':'Vc 可計入'}`,
          value:`${((r.phiVc_eff||0)/1000).toFixed(2)} / ${((r.phiVc_y_eff||0)/1000).toFixed(2)}`, unit:'tf',
          ok:null },
        { label:'Av,min 最少剪力鋼筋',
          formula:'規範 10.6.2 — Vd > φ·0.265λ√fc′bw d 時，Σ(Av·fyt/s) ≥ max(0.2λ√fc′bw, 3.5bw)',
          sub:`X: ${r.avMinRequiredX?'需':'免'}，供給=${r.avMinProvidedFytPerLenX.toFixed(0)}，需求=${r.avMinDemandFytPerLenX.toFixed(0)} kgf/cm；Y: ${r.avMinRequiredY?'需':'免'}，供給=${r.avMinProvidedFytPerLenY.toFixed(0)}，需求=${r.avMinDemandFytPerLenY.toFixed(0)} kgf/cm`,
          value:`${r.okShearAvMinX?'OK':'NG'} / ${r.okShearAvMinY?'OK':'NG'}`,
          ok:r.okShearAvMin },
        { label:'φVnx ≥ Vd,x',
          formula:'φVn = φVc + φVs；Vs = 主要橫向筋 2 肢 + 繫筋肢數',
          sub:`${r.shearMainLabel} Vs_main = 2·${r.shearMainAb.toFixed(2)}·${r.shearMainFy}·${r.d_x.toFixed(1)}/${r.shearMainS} = ${((r.Vs_tie_x||0)/1000).toFixed(2)} tf；繫筋 Vs_ct = ${r.shearNctX||0}·${(r.crossTieAb||0).toFixed(2)}·${r.crossTieFy}·${r.d_x.toFixed(1)}/${r.crossTieS||r.shearMainS} = ${((r.Vs_ct_x||0)/1000).toFixed(2)} tf  →  φVnx = ${(r.phiVn_kgf/1000).toFixed(2)} tf`,
          value:`${(r.phiVn_kgf/1000).toFixed(2)} / ${r.designVxTf.toFixed(2)}`, unit:'tf',
          ok:(r.phiVn_kgf/1000) >= r.designVxTf },
        { label:'φVny ≥ Vd,y',
          formula:'同理，legsY 方向',
          sub:`${r.shearMainLabel} Vs_main,y = 2·${r.shearMainAb.toFixed(2)}·${r.shearMainFy}·${r.d_y.toFixed(1)}/${r.shearMainS} = ${((r.Vs_tie_y||0)/1000).toFixed(2)} tf；繫筋 Vs_ct,y = ${r.shearNctY||0}·${(r.crossTieAb||0).toFixed(2)}·${r.crossTieFy}·${r.d_y.toFixed(1)}/${r.crossTieS||r.shearMainS} = ${((r.Vs_ct_y||0)/1000).toFixed(2)} tf  →  φVny = ${(r.phiVn_y_kgf/1000).toFixed(2)} tf`,
          value:`${(r.phiVn_y_kgf/1000).toFixed(2)} / ${r.designVyTf.toFixed(2)}`, unit:'tf',
          ok:(r.phiVn_y_kgf/1000) >= r.designVyTf },
        { label:'斷面尺度上限',
          formula:'規範 22.5.1.2 — Vu ≤ φ(Vc + 2.12λ√fc′bw d)',
          sub:`X 上限=${(r.shearSectionLimitX/1000).toFixed(2)} tf；Y 上限=${(r.shearSectionLimitY/1000).toFixed(2)} tf`,
          value:`${(r.shearSectionLimitX/1000).toFixed(2)} / ${(r.shearSectionLimitY/1000).toFixed(2)}`,
          unit:'tf',
          ok:r.okShearSize }
      ]},
      { group:'設計建議 (反算)', items:[
        { label:'Ast 需求', formula:'純壓+撓曲反算', sub:'', value: r.AstReq.toFixed(2), unit:'cm²', ok:(r.Ast>=r.AstReq) },
        { label:'建議組合', formula:'#6~#11 偶數根', sub:'', value: r.bestCombo, ok:null },
        { label:'箍筋建議間距', formula: r.seismic?'規範 18.4.5.3 — min(最小尺度/4, 主筋直徑倍率, so, 剪力/Av.min)':'規範 10.7 — min(16db_min, 48dt, 最小尺度, 剪力/Av.min)', sub: r.sSuggReason==='規範間距' ? `${r.codeTieSpacingReason}；採用 s=${r.adoptedTieSpacing.toFixed(1)} cm` : `${r.codeTieSpacingReason}；${r.sSuggReason} 上限=${r.shearSpacingLimitAuto.toFixed(1)} cm；採用 s=${r.adoptedTieSpacing.toFixed(1)} cm`, value: r.sSugg.toFixed(1), unit:'cm', ok:null }
      ]},
      { group:'握裹 / 搭接長度 (規範 25 章)', items:
        DevLength.reportItems({ fc:r.fc, fy:r.fy, db:r.columnDevDb || r.lapDb || r.db, lambda:1.0, psit:1.0, psie:1.0, condition:r.columnDevCondition, member:'column' }, '主筋拉力 ℓd').concat(BondConfinement.reportRows(r.bond))
          .concat([
            { label:'柱頂錨定型式 / 長度',
              formula: r.columnDevTopType === 'straight' ? '可用直線錨定長度 ≥ ℓd,req' : `${r.columnDevTopTypeLabel}；非直線 ℓd 自動檢核，須依配筋圖、產品資料或專案文件人工複核`,
              sub: r.columnDevTopText,
              value: r.columnDevTopType === 'straight' ? (r.columnDevTop == null ? '未輸入' : `${r.columnDevTop.toFixed(1)} / ${r.columnDevReq.toFixed(1)}`) : r.columnDevTopTypeLabel,
              unit: r.columnDevTopType === 'straight' && r.columnDevTop != null ? 'cm' : '',
              ok: r.okColumnDevTop,
              note: r.columnDevTopType === 'straight'
                ? (r.columnDevTop == null ? (anchorReviewResolved ? '已完成人工複核；詳見「人工複核採用記錄」' : '未輸入時不作通過判定') : '依 25.4.2 直線開發長度判定')
                : (anchorReviewResolved ? '已完成人工複核；詳見「人工複核採用記錄」' : '人工複核項，不納入自動 OK 判定') },
            { label:'柱底錨定型式 / 長度',
              formula: r.columnDevBottomType === 'straight' ? '可用直線錨定長度 ≥ ℓd,req' : `${r.columnDevBottomTypeLabel}；非直線 ℓd 自動檢核，須依配筋圖、產品資料或專案文件人工複核`,
              sub: r.columnDevBottomText,
              value: r.columnDevBottomType === 'straight' ? (r.columnDevBottom == null ? '未輸入' : `${r.columnDevBottom.toFixed(1)} / ${r.columnDevReq.toFixed(1)}`) : r.columnDevBottomTypeLabel,
              unit: r.columnDevBottomType === 'straight' && r.columnDevBottom != null ? 'cm' : '',
              ok: r.okColumnDevBottom,
              note: r.columnDevBottomType === 'straight'
                ? (r.columnDevBottom == null ? (anchorReviewResolved ? '已完成人工複核；詳見「人工複核採用記錄」' : '未輸入時不作通過判定') : '依 25.4.2 直線開發長度判定')
                : (anchorReviewResolved ? '已完成人工複核；詳見「人工複核採用記錄」' : '人工複核項，不納入自動 OK 判定') }
          ])
      }
    ];

    const reportMethods = [
      { item:'P-M 強度', level:'規範判定', ref:'22.2 / 22.4', note:'採應變相容、φ 強度折減與 φPn,max 上限；雙向彎矩另以角度掃描複核。' },
      { item:'剪力與 Av,min', level:'規範判定', ref:'22.5 / 10.6.2', note:'剪力通過須同時符合 φVn、Av,min 與斷面尺度上限。' },
      { item:'柱端錨定', level:anchorNeedsManualReview ? (anchorReviewResolved ? '人工複核（已完成）' : '人工複核') : '規範判定', ref:anchorNeedsManualReview ? '25章 / 配筋圖 / 產品資料' : '25.4.2', note:anchorNeedsManualReview ? (anchorReviewResolved ? '端部構造已依可追溯文件完成複核；詳見「人工複核採用記錄」。' : '彎鉤、機械錨定或其他端部構造未以直線 ℓd 自動判定；須由設計者確認端部構造、產品認可資料與施工詳圖。') : '直線錨定長度已與 ℓd,req 比對。' },
      ...(r.seismic ? [{ item:'耐震搭接', level:columnLapNeedsManualReview ? (lapReviewResolved ? '人工複核（已完成）' : '人工複核') : '規範判定 / 施工圖複核', ref:'18.4.4.3 / 25.5.2', note:columnLapNeedsManualReview ? (lapReviewResolved ? '搭接區段已依可追溯施工圖完成複核；詳見「人工複核採用記錄」。' : '搭接位置或長度未完整輸入，報告僅列為待施工圖確認，不作通過判定。') : '搭接位置與長度可自動比對；Class A 另檢核 As≥2As,req 與同區搭接量≤50%，最終仍須與施工詳圖一致。' }] : []),
      { item:'細長效應', level:'工程近似', ref:'6.6.4', note:'採 δns / δs 簡化放大；複雜二階分析或 sway 分量分離需另行專案判定。' }
    ];

    const coverageStatus = (ok, pendingText='待複核') => ok === true ? '符合' : (ok === false ? '不符' : pendingText);
    const reportCoverage = [
      {
        item:'幾何與主筋配置',
        ref: r.seismic ? '10.6 / 18.4.2 / 18.4.4 / 25.7.2' : '10.6 / 25.7.2',
        applies:'所有 RC 柱；耐震模式另套 18.4 章加嚴項',
        level:'規範判定',
        evidence:`ρg=${(r.rhog*100).toFixed(2)}%；主筋=${r.nBar}-${r.barNo}；側撐=${reportJudgeText(r.okLateralSupport)}；kℓu/r=${r.klr.toFixed(1)}/${r.klrLim.toFixed(1)}`,
        status:coverageStatus(geometrySummaryOk),
        ok:geometrySummaryOk,
        gap:r.tieOverride ? '繫筋肢數採工程師核可自訂，需保留專案核可紀錄與施工圖。' : '未納入施工容許差與現場續接配置差異。'
      },
      {
        item:'單軸 / 雙軸 P-M 強度',
        ref:'21.2.2 / 22.2 / 22.4.2',
        applies:'受軸力與單向或雙向彎矩之柱',
        level:'規範判定',
        evidence:`引擎=${r.pmEngine || 'local'}；φPn,max=${r.phiPnMax.toFixed(1)} tf；φMnx@Pu=${(r.phiMnAtPu||0).toFixed(2)} tf·m；雙向比=${isFinite(r.biaxialSurfaceRatio) ? r.biaxialSurfaceRatio.toFixed(3) : '—'}`,
        status:coverageStatus(pmSummaryOk),
        ok:pmSummaryOk,
        gap:'雙向以纖維角度掃描作主要判定；Bresler 僅列為傳統近似對照。'
      },
      {
        item:'剪力強度與 Av,min',
        ref:'10.6.2 / 22.5 / 22.5.1.2',
        applies:'所有柱 X/Y 主軸剪力檢核',
        level:'規範判定',
        evidence:`Vd,x/y=${r.designVxTf.toFixed(2)}/${r.designVyTf.toFixed(2)} tf；φVn,x/y=${(r.phiVn_kgf/1000).toFixed(2)}/${(r.phiVn_y_kgf/1000).toFixed(2)} tf；Av.min=${reportJudgeText(r.okShearAvMin)}`,
        status:coverageStatus(shearSummaryOk),
        ok:shearSummaryOk,
        gap:'未納入扭矩、剪扭耦合與特殊節點核心剪力；需由專案模型另行確認。'
      },
      {
        item:'橫向鋼筋間距與圍束',
        ref: r.seismic ? '18.4.5.2 / 18.4.5.3 / 表 18.4.5.4 / 18.4.5.5' : '10.7 / 25.7.2.3',
        applies: r.seismic ? 'SMRF 柱塑鉸區與 ℓo 外區段' : '一般柱箍筋與縱筋側撐',
        level:'規範判定',
        evidence:r.seismic
          ? `採用 s=${r.adoptedTieSpacing.toFixed(1)} cm；控制=${r.codeTieSpacingLimit.toFixed(1)} cm (${r.codeTieSpacingReason})；間距=${reportJudgeText(r.okSeismicTieSpacing)}；側撐=${reportJudgeText(r.okLateralSupport)}${r.seismicHighHxTrigger ? `；hx=${r.seismicHx.toFixed(1)} cm > ${r.seismicHxLimit.toFixed(0)} cm` : ''}；首支=${reportJudgeText(r.okFirstHoop)}；外區=${reportJudgeText(r.okOutsideTieSpacing)}；圍束=${reportJudgeText(r.confinementOk)}；fyt=${r.colType==='circle' ? r.spiralFy : r.tieFy}`
          : `採用 s=${r.adoptedTieSpacing.toFixed(1)} cm；控制=${r.codeTieSpacingLimit.toFixed(1)} cm (${r.codeTieSpacingReason})；側撐=${reportJudgeText(r.okLateralSupport)}；fyt=${r.colType==='circle' ? r.spiralFy : r.tieFy}`,
        status:coverageStatus(transverseSummaryOk, r.seismic ? '待複核' : '已揭露'),
        ok:transverseSummaryOk,
        gap:r.seismic ? (r.okLateralSupport === false ? '18.4.5.2 側撐未滿足；需調整繫筋 / 箍筋轉角或由施工圖確認。' : '首支箍筋、外區間距與搭接圍束仍須與施工詳圖一致。') : '一般柱未列塑鉸區專項；若專案要求韌性設計請啟用耐震模式。'
      },
      {
        item:'強柱弱梁',
        ref:'18.4.3.2',
        applies:r.seismic ? 'SMRF 梁柱接頭；需 X/Y 梁端 Mnb' : '未啟用耐震模式',
        level:r.seismic ? '規範判定 / 梁值需指定' : '未適用',
        evidence:r.seismic ? `X=${r.scwb?.x?.active ? `${r.scwb.x.colSum.toFixed(2)}/${r.scwb.x.demand.toFixed(2)} tf·m` : '未輸入'}；Y=${r.scwb?.y?.active ? `${r.scwb.y.colSum.toFixed(2)}/${r.scwb.y.demand.toFixed(2)} tf·m` : '未輸入'}` : '未啟用 SMRF 耐震檢核',
        status:r.seismic ? coverageStatus(r.scwb?.ok, '未檢核') : '未適用',
        ok:r.seismic ? r.scwb?.ok : null,
        gap:r.seismic ? '梁端 Mnb 應由梁設計、接頭設計資料或專案文件提供；未輸入時僅可用快速估算。' : '未啟用耐震模式。'
      },
      {
        item:'耐震設計剪力與 Vc 歸零',
        ref:'18.4.6.1 / 18.4.6.2.1',
        applies:r.seismic ? 'SMRF 柱設計剪力' : '未啟用耐震模式',
        level:r.seismic ? '規範判定 / 專案輸入' : '未適用',
        evidence:r.seismic ? `Ve,x/y=${r.designVxTf.toFixed(2)}/${r.designVyTf.toFixed(2)} tf；Vc=${r.forceVc0 ? '部分方向歸零' : '可計入'}；來源=${r.veDemand.source}` : '未啟用 SMRF 耐震檢核',
        status:r.seismic ? '已納入剪力檢核' : '未適用',
        ok:null,
        gap:r.seismic ? '梁端 Mpr 控制上限與設計軸力範圍需依梁頁或專案資料輸入。' : '未啟用耐震模式。'
      },
      {
        item:'柱端錨定',
        ref:anchorNeedsManualReview ? '25章 / 配筋圖 / 產品資料' : '25.4.2',
        applies:'柱頂、柱底主筋錨定',
        level:anchorNeedsManualReview ? (anchorReviewResolved ? '人工複核（已完成）' : '人工複核') : '規範判定',
        evidence:`頂端：${r.columnDevTopText}；底端：${r.columnDevBottomText}`,
        status:anchorSummaryValue,
        ok:anchorSummaryOk,
        gap:anchorNeedsManualReview
          ? (anchorReviewResolved
              ? '已完成複核；採用依據、文件編號、複核人與時間列於人工複核採用記錄。'
              : (r.columnDevelopmentHasInput ? '非直線錨定須由配筋圖、產品認可資料或專案文件判定。' : '未提供柱端錨定資訊，報告不作通過判定。'))
          : '仍需與施工圖端部構造一致。'
      },
      {
        item:'耐震搭接',
        ref:'18.4.4.3 / 25.5.2',
        applies:r.seismic ? 'SMRF 柱主筋搭接位置與長度' : '未啟用耐震模式',
        level:r.seismic ? (columnLapNeedsManualReview ? (lapReviewResolved ? '人工複核（已完成）' : '人工複核') : '規範判定 / 施工圖複核') : '未適用',
        evidence:r.seismic ? `位置=${reportJudgeText(r.okLapZone)}；長度=${reportJudgeText(r.okLapLength)}；等級=${r.lapSpliceClass}${r.lapSpliceClassRequested === 'A' ? ` (${r.lapClassANote})` : ''}` : '未啟用 SMRF 耐震檢核',
        status:r.seismic ? (lapSummaryOk === false ? '不符' : (columnLapNeedsManualReview ? (lapReviewResolved ? '已複核' : '待複核') : coverageStatus(lapSummaryOk))) : '未適用',
        ok:r.seismic ? lapSummaryOk : null,
        gap:r.seismic ? (columnLapNeedsManualReview ? (lapReviewResolved ? '已完成複核；採用依據、圖號、複核人與時間列於人工複核採用記錄。' : '搭接位置或長度未完整輸入，須由施工圖確認。') : '仍須與施工圖實際搭接區段一致。') : '未啟用耐震模式。'
      },
      {
        item:'細長效應與二階邊界',
        ref:'6.6.4',
        applies:'所有需考量有效長度與非搖擺 / 搖擺放大之柱',
        level:'工程近似',
        evidence:`δns,x/y=${isFinite(r.deltaNS) ? r.deltaNS.toFixed(3) : '∞'}/${isFinite(r.deltaNS_y) ? r.deltaNS_y.toFixed(3) : '∞'}；Mc/Mcy=${isFinite(r.Mc) ? r.Mc.toFixed(2) : '∞'}/${isFinite(r.Mcy) ? r.Mcy.toFixed(2) : '∞'} tf·m`,
        status:r.isShort ? '短柱，δns=1' : '已簡化放大',
        ok:null,
        gap:'尚未分離 sway / non-sway 彎矩分量；複雜二階分析、P-Delta 模型與施工階段效應需另行專案判定。'
      }
    ];
    // 計算過程 (依 showSteps 勾選；只收集有內容的卡)
    const stepsArr = [];
    if ($('showSteps') && $('showSteps').checked) {
      const grab = (id, label, gate) => {
        if (gate === false) return;
        const el = $(id);
        const txt = (el?.textContent || '').trim();
        if (txt && !txt.startsWith('未啟用') && !txt.startsWith('未套用')) {
          stepsArr.push({ group: label, body: txt });
        }
      };
      grab('stepsGeomBody',    '幾何與長細');
      grab('stepsPMBody',      'P-M 互制');
      grab('stepsShearBody',   '剪力');
      grab('stepsTiesBody',    '橫向鋼筋');
      grab('stepsSeismicBody', '耐震 (SMRF)', r.seismic);
    }

    // === 斷面 / PM 示意圖 dataURL ===
    const diagrams = [];
    try {
      // 重繪斷面到報告專用大尺寸 canvas
      const secURL = renderColumnSectionForReport(r);
      if (secURL) diagrams.push({
        title:`柱斷面 (含主筋與${r.colType==='circle' ? '螺箍筋' : (r.colType==='circleTied' ? '圓形閉合箍筋' : '箍筋')})`, dataURL: secURL,
        caption: (r.colType==='circle'||r.colType==='circleTied')
          ? `D=${r.b} cm, ${r.nBar}-${r.barNo}, 保護層（至箍筋外緣）${r.cover} cm`
          : `${r.b}×${r.h} cm, ${r.nBar}-${r.barNo}, 保護層（至箍筋外緣）${r.cover} cm` });
      // PM 曲線快照
      const pmCv = $('pmCanvas');
      if (pmCv && pmCv.toDataURL) diagrams.push({ title:'P-M 互制曲線 (繞 X 軸)',
        dataURL: pmCv.toDataURL('image/png'), width: 360,
        caption:'紅點為 (Mu, Pu) 設計點' });
      const pmYCv = $('pmCanvasY');
      if (pmYCv && pmYCv.toDataURL && (r.colType==='rect')) diagrams.push({
        title:'P-M 互制曲線 (繞 Y 軸)',
        dataURL: pmYCv.toDataURL('image/png'), width: 360 });
    } catch(e) { console.warn('diagram capture failed', e); }

    // 保留方法與條文覆蓋資料供頁面診斷及回歸測試使用，但不傳入計算書。
    window.lastColumnReportDiagnostics = { methods: reportMethods, coverage: reportCoverage };

    const reportConfig = {
      title: isDesignMode ? '柱設計計算書' : '柱檢核計算書',
      outputSource:{ tool:'柱 Column 設計／檢核', version:'V3.6' },
      textExport:true,
      autoPrint:options && options.autoPrint === true,
      subtitle: isDesignMode ? 'RC Column Design Report' : 'RC Column Check Report',
      project: proj,
      calculationFingerprint: projectSnapshot.calculationFingerprint,
      documentState: attachmentReadiness.documentState,
      documentClass: attachmentReadiness.documentClass,
      summary:false,
      inputs, checks, steps: stepsArr, diagrams,
      symbols:[
        { sym:"fc'", desc:'混凝土抗壓強度' },
        { sym:'fy',  desc:'鋼筋降伏強度' },
        { sym:'fyt', desc:'橫向鋼筋降伏強度' },
        { sym:'Ag',  desc:'毛斷面積 b·h' },
        { sym:'Ast', desc:'總主筋面積' },
        { sym:'ρg',  desc:'主筋比 Ast/Ag' },
        { sym:'Po',  desc:'純壓標稱強度' },
        { sym:'φPn,max', desc:'軸壓強度上限 (0.80/0.85·φ·Po)' },
        { sym:'εt',  desc:'最外受拉鋼筋應變' },
        { sym:'r',   desc:'迴轉半徑' },
        { sym:'k',   desc:'有效長度因數' }
      ],
      notes:[
        ...(r.beamJointImport
          ? [`梁柱接頭資料由 RC 梁頁匯入：${r.beamJointImport.targetLabel || '梁端'}，Mnb=${(r.beamJointImport.values?.mnbControl ?? 0).toFixed(2)} tf·m，梁 Mpr 控制剪力=${(r.beamJointImport.values?.veCap ?? 0).toFixed(2)} tf。`]
          : []),
      ]
    };
    window.lastColumnReportConfig = reportConfig;
    return openReport(reportConfig);
  }

  function updateBanner(r) {
    const tab = document.querySelector('.section-tabs button.active')?.dataset.tab || 'geom';
    const banner = $('bannerStatus');
    const key = $('bannerKey');
    let checks = [], kv = [];
    const manualReviewItems = collectColumnManualReviewItems(r);
    const resolvedReviewSet = new Set(window.lastColumnAttachmentReadiness?.resolvedReviewItems || []);
    const unresolvedManualReviewItems = manualReviewItems.filter(item => !resolvedReviewSet.has(item));
    const resolvedManualReviewItems = manualReviewItems.filter(item => resolvedReviewSet.has(item));
    const anchorReviewResolved = resolvedReviewSet.has('柱端錨定');
    if (tab === 'geom') {
      // 幾何分頁：僅描述斷面分類 (短柱 / 長柱)，不視為合規檢核
      const isShortChk = r.klr <= 22;
      banner.className = 'banner-status';
      banner.innerHTML = isShortChk
        ? `📐 短柱 (k·ℓu/r = ${r.klr.toFixed(1)} ≤ 22)<div data-ui="banner-detail">可忽略細長效應，直接以斷面強度設計</div>`
        : `📐 長柱 (k·ℓu/r = ${r.klr.toFixed(1)} > 22)<div data-ui="banner-detail">需考慮 δns / δs 細長放大效應</div>`;
      key.innerHTML = [
        { label:'Ag', val:`${r.Ag.toFixed(0)} cm²` },
        { label:'k·ℓu/r', val:`${r.klr.toFixed(1)}` },
        { label:'Ast,min (1%)', val:`${(0.01*r.Ag).toFixed(1)} cm²` },
        { label:'Ast,max (8%)', val:`${(0.08*r.Ag).toFixed(1)} cm²` },
      ].map(item => `<div class="k"><span class="k-label">${item.label}</span><span class="k-val">${item.val}</span></div>`).join('');
      return;
    } else if (tab === 'pm') {
      const McShow = isFinite(r.Mc) ? r.Mc : r.Mux;
      checks.push(['(Pu, Mc) 落於 P-M 封包內', r.pmOk]);
      if (Math.abs(r.Mcy || 0) > 1e-9) checks.push(['P-Mx-My 角度掃描', r.biaxialSurfaceOk]);
      checks.push(['Ast ≥ Ast 需求', r.Ast >= r.AstReq]);
      kv.push({ label:'φMn @ Pu', val:`${(r.phiMnAtPu||0).toFixed(2)} tf·m`, ok:null });
      kv.push({ label:'Mc (放大後)', val:`${McShow.toFixed(2)} tf·m`, ok:null });
      if (Math.abs(r.Mcy || 0) > 1e-9) kv.push({ label:'P-Mx-My 比值', val:`${isFinite(r.biaxialSurfaceRatio)?r.biaxialSurfaceRatio.toFixed(3):'—'}`, ok:r.biaxialSurfaceOk });
      kv.push({ label:'Ast 配置', val:`${r.Ast.toFixed(2)} cm²`, ok:null });
      kv.push({ label:'Ast 需求', val:`${r.AstReq.toFixed(2)} cm²`, ok:r.Ast >= r.AstReq });
    } else if (tab === 'shear') {
      checks.push(['φVn ≥ Vd,x/Vd,y', r.okShearStrength]);
      checks.push(['10.6.2 Av,min', r.okShearAvMin]);
      checks.push(['22.5.1.2 斷面上限', r.okShearSize]);
      kv.push({ label:'φVn', val:`${r.phiVn.toFixed(2)} tf`, ok:null });
      kv.push({ label:'Vd,x', val:`${(r.designVxTf ?? r.Vu).toFixed(2)} tf`, ok:null });
      kv.push({ label:'Vd,y', val:`${((r.designVyTf ?? r.Vuy) || 0).toFixed(2)} tf`, ok:null });
    } else if (tab === 'ties') {
      checks.push(['ρg 範圍', r.okRhog]);
      if (r.seismic && (r.okLateralSupport === true || r.okLateralSupport === false)) checks.push(['18.4.5.2 側撐', r.okLateralSupport]);
      if (r.seismic) checks.push(['18.4.5.3 間距', r.okSeismicTieSpacing]);
      if (r.seismic) checks.push(['18.4.5.3 首支', r.okFirstHoop]);
      if (r.seismic && (r.okLapZone === true || r.okLapZone === false)) checks.push(['18.4.4.3 搭接', r.okLapZone]);
      if (r.seismic && (r.okLapLength === true || r.okLapLength === false)) checks.push(['25.5.2 搭接長度', r.okLapLength]);
      if (r.seismic) checks.push(['18.4.5.5 外間距', r.okOutsideTieSpacing]);
      if (r.seismic) checks.push(['表 18.4.5.4 圍束筋量', r.confinementOk]);
      kv.push({ label:'ρg', val:`${(r.rhog*100).toFixed(2)}%`, ok:r.okRhog });
    } else if (tab === 'seismic') {
      if (!r.seismic) {
        banner.className = 'banner-status warn';
        banner.textContent = '⚠ 未啟用耐震模式 (SMRF)';
        key.innerHTML = '';
        return;
      }
      checks.push(['(Pu, Mu) 在封包內', r.pmOk]);
      if (Math.abs(r.Mcy || 0) > 1e-9) checks.push(['P-Mx-My 角度掃描', r.biaxialSurfaceOk]);
      if (r.scwb?.active) checks.push(['強柱弱梁', r.scwb.ok]);
      checks.push(['Ve 設計剪力', true]);
      checks.push(['ρg ≤ 0.06', r.rhog <= 0.06]);
      if ((r.okLateralSupport === true || r.okLateralSupport === false)) checks.push(['18.4.5.2 側撐', r.okLateralSupport]);
      checks.push(['18.4.5.3 間距', r.okSeismicTieSpacing]);
      checks.push(['18.4.5.3 首支', r.okFirstHoop]);
      if ((r.okLapZone === true || r.okLapZone === false)) checks.push(['18.4.4.3 搭接', r.okLapZone]);
      if ((r.okLapLength === true || r.okLapLength === false)) checks.push(['25.5.2 搭接長度', r.okLapLength]);
      checks.push(['18.4.5.5 外間距', r.okOutsideTieSpacing]);
      checks.push(['表 18.4.5.4 圍束筋量', r.confinementOk]);
    } else {
      const McShow = isFinite(r.Mc) ? r.Mc : r.Mux;
      checks.push(['ρg 範圍', r.okRhog]);
      if (r.columnDevelopmentHasInput) checks.push([r.columnDevelopmentManual ? '25章錨定人工複核' : '25.4.2 錨定', r.columnDevelopmentManual && anchorReviewResolved ? true : r.okColumnDevelopment]);
      checks.push(['(Pu, Mc) 在封包內', r.pmOk]);
      if (Math.abs(r.Mcy || 0) > 1e-9) checks.push(['P-Mx-My 角度掃描', r.biaxialSurfaceOk]);
      checks.push(['φVn ≥ Vd,x/Vd,y', r.okShearStrength]);
      checks.push(['10.6.2 Av,min', r.okShearAvMin]);
      checks.push(['22.5.1.2 斷面上限', r.okShearSize]);
      if (r.seismic && r.scwb?.active) checks.push(['強柱弱梁', r.scwb.ok]);
      if (r.seismic && (r.okLateralSupport === true || r.okLateralSupport === false)) checks.push(['18.4.5.2 側撐', r.okLateralSupport]);
      if (r.seismic) checks.push(['18.4.5.3 間距', r.okSeismicTieSpacing]);
      if (r.seismic) checks.push(['18.4.5.3 首支', r.okFirstHoop]);
      if (r.seismic && (r.okLapZone === true || r.okLapZone === false)) checks.push(['18.4.4.3 搭接', r.okLapZone]);
      if (r.seismic && (r.okLapLength === true || r.okLapLength === false)) checks.push(['25.5.2 搭接長度', r.okLapLength]);
      if (r.seismic) checks.push(['18.4.5.5 外間距', r.okOutsideTieSpacing]);
      if (r.seismic) checks.push(['表 18.4.5.4 圍束筋量', r.confinementOk]);
      kv.push({ label:'φMn @ Pu', val:`${(r.phiMnAtPu||0).toFixed(2)} tf·m`, ok:null });
      kv.push({ label:'Mc (放大後)', val:`${McShow.toFixed(2)} tf·m`, ok:null });
      kv.push({ label:'φVn', val:`${r.phiVn.toFixed(2)} tf`, ok:null });
      kv.push({ label:'Vd,x/Vd,y', val:`${(r.designVxTf ?? r.Vu).toFixed(2)} / ${((r.designVyTf ?? r.Vuy) || 0).toFixed(2)} tf`, ok:null });
    }
    if (['rebar','summary'].includes(tab) && r.bond?.active) {
      checks.push([BondConfinement.label,r.bond.ok]);
      if (r.bond.ok === null) unresolvedManualReviewItems.push(BondConfinement.label);
    }
    const pendingManualReview = tab === 'summary' && unresolvedManualReviewItems.length > 0;
    const bannerChecks = pendingManualReview
      ? [...checks, [`人工複核：${unresolvedManualReviewItems.join('、')}`, null]]
      : (tab === 'summary' && resolvedManualReviewItems.length
          ? [...checks, [`已複核：${resolvedManualReviewItems.join('、')}`, true]]
          : checks);
    const allOk = bannerChecks.length > 0 && bannerChecks.every(c => c[1] === true);
    const anyFail = bannerChecks.some(c => c[1] === false);
    banner.className = 'banner-status ' + (anyFail ? 'fail' : allOk ? 'ok' : 'warn');
    const icon = anyFail ? '✗' : allOk ? '✓' : '⚠';
    const txt = anyFail
      ? 'NG — 不符合規範'
      : pendingManualReview
        ? `部分項目需人工複核：${unresolvedManualReviewItems.join('、')}`
        : allOk
          ? (resolvedManualReviewItems.length ? '複核完成 — 可核可' : 'OK — 符合規範')
          : '部分項目待檢核';
    banner.innerHTML = `${icon} ${txt}` + (bannerChecks.length ? `<div data-ui="banner-detail">${bannerChecks.map(c => `${c[1]===true?'✓':c[1]===false?'✗':'·'} ${c[0]}`).join(' ｜ ')}</div>` : '');
    key.innerHTML = kv.map(item => {
      const cls = item.ok === true ? 'ok' : item.ok === false ? 'fail' : '';
      return `<div class="k ${cls}"><span class="k-label">${item.label}</span><span class="k-val">${item.val}</span></div>`;
    }).join('');
  }

  // === 斷面示意圖 ===
  // 為計算書報告產生大尺寸斷面圖 (含主筋、箍筋)；回傳 PNG dataURL
  function renderColumnSectionForReport(r) {
    if (!r) return null;
    const cv = document.createElement('canvas');
    cv.width = 480; cv.height = 360;
    drawColumnSectionTo(cv, r, /*forceLayout*/ true);
    return cv.toDataURL('image/png');
  }

  function drawColumnSection() {
    const cv = $('colSectionCanvas');
    if (!cv) return;
    const r = window.colLast;
    if (!r) {
      const ctx2 = cv.getContext('2d');
      ctx2.clearRect(0,0,cv.width,cv.height);
      return;
    }
    drawColumnSectionTo(cv, r, false);
  }

  function drawColumnSectionTo(cv, r, forceLayout) {
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    ctx.clearRect(0,0,W,H);
    const margin = 50;
    const isCirc = (r.colType === 'circle' || r.colType === 'circleTied');
    const activeTab = document.querySelector('.section-tabs button.active')?.dataset.tab || 'geom';
    const geomOnly = forceLayout ? false : (activeTab === 'geom');
    if (!forceLayout) {
      const headHint = $('colSectionHeadHint');
      if (headHint) headHint.textContent = geomOnly ? '幾何尺寸 / 保護層' : '含主筋 / 箍筋 / 束筋';
    }

    if (!isCirc) {
      const b = r.b, h = r.h, cover = r.cover;
      const scale = Math.min((W - margin*2) / b, (H - margin*2) / h);
      const drawW = b * scale;
      const drawH = h * scale;
      const x0 = (W - drawW) / 2;
      const y0 = (H - drawH) / 2;

      // 混凝土
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(x0, y0, drawW, drawH);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.strokeRect(x0, y0, drawW, drawH);

      // 保護層線 (虛線)
      ctx.setLineDash([3,3]);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + cover*scale, y0 + cover*scale,
                     drawW - 2*cover*scale, drawH - 2*cover*scale);
      ctx.setLineDash([]);

      // 箍筋外框 (cover 內側)
      const tieDb = r.tieDb || 1.27;
      const tieX0 = x0 + cover*scale;
      const tieY0 = y0 + cover*scale;
      const tieW  = drawW - 2*cover*scale;
      const tieH  = drawH - 2*cover*scale;
      if (!geomOnly) {
        ctx.strokeStyle = '#0ea5e9';
        ctx.lineWidth = Math.max(1.5, tieDb * scale * 0.8);
        ctx.strokeRect(tieX0, tieY0, tieW, tieH);
      }

      // 主筋位置 (束筋已展開為個別鋼筋；面內部往內、角隅沿對角線)
      if (!geomOnly && r.columnLayout) {
        const positions = getRebarPositions(r.columnLayout, b, h, cover, r.transverseDbForBars);
        positions.forEach(p => {
          const cx = x0 + p.x * scale;
          const cy = y0 + p.y * scale;
          const pr = ((p.db || r.db || 2.54) / 2) * scale;
          // 顏色：角隅深色、面內部紅色、束筋次根稍淡
          const isCorner = (p.kind === 'corner');
          ctx.fillStyle = isCorner ? '#1e293b' : '#dc2626';
          ctx.globalAlpha = (p.bundleIdx === 0) ? 1.0 : 0.78;
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          ctx.arc(cx, cy, pr, 0, Math.PI*2);
          ctx.fill();
          ctx.stroke();
        });
        ctx.globalAlpha = 1.0;
      }

      // 內部 cross-tie 簡示 (依 legsX / legsY)
      if (!geomOnly) {
        const legsX = r.legsX || 2;
        const legsY = r.legsY || 2;
        // X 向 (繞 y 軸) cross-tie 為水平線：legsX-2 條
        ctx.strokeStyle = '#0ea5e9';
        ctx.lineWidth = Math.max(1, tieDb * scale * 0.6);
        ctx.setLineDash([6,3]);
        for (let i = 1; i <= legsY - 2; i++) {
          const xx = tieX0 + tieW * i / (legsY - 1);
          ctx.beginPath();
          ctx.moveTo(xx, tieY0);
          ctx.lineTo(xx, tieY0 + tieH);
          ctx.stroke();
        }
        for (let i = 1; i <= legsX - 2; i++) {
          const yy = tieY0 + tieH * i / (legsX - 1);
          ctx.beginPath();
          ctx.moveTo(tieX0, yy);
          ctx.lineTo(tieX0 + tieW, yy);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // 尺寸標註
      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`b = ${b} cm`, x0 + drawW/2, y0 - 14);
      ctx.save();
      ctx.translate(x0 - 14, y0 + drawH/2);
      ctx.rotate(-Math.PI/2);
      ctx.fillText(`h = ${h} cm`, 0, 0);
      ctx.restore();

      // 端線
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, y0 - 8); ctx.lineTo(x0 + drawW, y0 - 8);
      ctx.moveTo(x0, y0 - 4); ctx.lineTo(x0, y0 - 12);
      ctx.moveTo(x0 + drawW, y0 - 4); ctx.lineTo(x0 + drawW, y0 - 12);
      ctx.moveTo(x0 - 8, y0); ctx.lineTo(x0 - 8, y0 + drawH);
      ctx.moveTo(x0 - 4, y0); ctx.lineTo(x0 - 12, y0);
      ctx.moveTo(x0 - 4, y0 + drawH); ctx.lineTo(x0 - 12, y0 + drawH);
      ctx.stroke();

      // cover 標註
      ctx.fillStyle = '#64748b';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`保護層（至箍筋外緣）${cover} cm`, W / 2, H - 14);
    } else {
      // 圓形柱
      const D = r.b, cover = r.cover;
      const scale = Math.min((W - margin*2) / D, (H - margin*2) / D);
      const cx = W / 2;
      const cy = H / 2;
      const Rpx = (D/2) * scale;
      // 混凝土
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath(); ctx.arc(cx, cy, Rpx, 0, Math.PI*2); ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, Rpx, 0, Math.PI*2); ctx.stroke();
      // 保護層
      ctx.setLineDash([3,3]);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, Rpx - cover*scale, 0, Math.PI*2); ctx.stroke();
      ctx.setLineDash([]);
      if (!geomOnly) {
        // 箍筋/螺箍
        ctx.strokeStyle = '#0ea5e9';
        ctx.lineWidth = Math.max(1.5, (r.tieDb || 1.27) * scale * 0.8);
        const Rtie = Rpx - cover*scale;
        ctx.beginPath(); ctx.arc(cx, cy, Rtie, 0, Math.PI*2); ctx.stroke();
        // 主筋均布
        const nBar = r.nBar;
        const Rbar = Rpx - longBarCenterInset(cover, r.transverseDbForBars, r.db || 2.54) * scale;
        const baseR = (r.db || 2.54)/2 * scale;
        ctx.fillStyle = '#1e293b';
        for (let i = 0; i < nBar; i++) {
          const ang = (i / nBar) * Math.PI * 2 - Math.PI/2;
          const bx = cx + Rbar * Math.cos(ang);
          const by = cy + Rbar * Math.sin(ang);
          ctx.beginPath(); ctx.arc(bx, by, baseR, 0, Math.PI*2); ctx.fill();
        }
      }
      // 標註
      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`D = ${D} cm`, cx, cy - Rpx - 14);
      ctx.font = '10px sans-serif';
      ctx.fillText(`保護層（至箍筋外緣）${cover} cm`, W / 2, H - 14);
    }

    // hint 文字 (報告版本不寫入 DOM)
    if (forceLayout) return;
    const hint = $('colSectionHint');
    if (hint) {
      if (geomOnly) {
        hint.textContent = isCirc
          ? `D = ${r.b} cm, 保護層（至箍筋外緣）${r.cover} cm`
          : `${r.b} × ${r.h} cm, 保護層（至箍筋外緣）${r.cover} cm`;
      } else if (!isCirc && r.columnLayout) {
        const L = r.columnLayout;
        const totalPos = 4 + Math.max(0,L.topN-2)+Math.max(0,L.botN-2)+Math.max(0,L.leftN-2)+Math.max(0,L.rightN-2);
        const cb = L.cornerBundle;
        const bundleNote = (layoutMaxBundle(L) > 1)
          ? `, 含束筋 (角隅 ${cb}, 內部 max ${Math.max(L.topBundle,L.botBundle,L.leftBundle,L.rightBundle)})`
          : '';
        hint.textContent = `${r.b}×${r.h} cm, 共 ${r.nBar} 根-${r.barNo} (${totalPos} 位置${bundleNote}), 保護層（至箍筋外緣）${r.cover} cm`;
      } else {
        hint.textContent = `D=${r.b} cm, 共 ${r.nBar} 根-${r.barNo}, 保護層（至箍筋外緣）${r.cover} cm`;
      }
    }
  }

  function drawPM(canvasId, curve, Pu, Mu, phiPnMax) {
    const cv = $(canvasId);
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    if (!curve || curve.length === 0) return;

    const margin = 50;
    const points = curve.map(p => ({
      P: p.P * p.phi > phiPnMax ? phiPnMax : p.P * p.phi,
      M: Math.abs(p.M) * p.phi
    }));
    const Mmax = Math.max(...points.map(p => p.M), Mu) * 1.15;
    const Pmax = Math.max(...points.map(p => p.P), Pu) * 1.15;
    const Pmin = Math.min(...points.map(p => p.P), 0) * 1.15;

    const xScale = (W - 2 * margin) / Mmax;
    const yScale = (H - 2 * margin) / (Pmax - Pmin);
    const x0 = margin;
    const y0 = H - margin + Pmin * yScale;

    // 軸線
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(margin, margin); ctx.lineTo(margin, H - margin);
    ctx.moveTo(margin, y0); ctx.lineTo(W - margin, y0);
    ctx.stroke();

    // 曲線
    ctx.strokeStyle = '#0e7490';
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = x0 + p.M * xScale;
      const y = y0 - p.P * yScale;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // 設計點
    const px = x0 + Mu * xScale, py = y0 - Pu * yScale;
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1e293b';
    ctx.font = '11px Consolas';
    ctx.fillText(`(${Mu}, ${Pu})`, px + 8, py - 6);

    // 標籤
    ctx.fillStyle = '#64748b';
    ctx.font = '11px Consolas';
    ctx.fillText('M (tf·m)', W - margin - 50, y0 + 20);
    ctx.save();
    ctx.translate(margin - 30, margin + 20);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('P (tf)', 0, 0);
    ctx.restore();
  }

  bindColumnProjectStorage();
  bindColumnReviewResolutionPanel();
  document.querySelectorAll('.btn-calc').forEach(b => b.addEventListener('click', calcColumn));
  document.querySelectorAll('input, select').forEach(el => {
    el.addEventListener('input', calcColumn);
    el.addEventListener('change', calcColumn);
  });
  document.getElementById('btnReport')?.addEventListener('click', buildColumnReport);
  document.getElementById('btnReportSummary')?.addEventListener('click', buildColumnReport);
  document.getElementById('btnPrintReport')?.addEventListener('click', () => buildColumnReport({ autoPrint:true }));
  document.getElementById('btnPrintReportSummary')?.addEventListener('click', () => buildColumnReport({ autoPrint:true }));
  document.getElementById('pmShowDetails')?.addEventListener('change', e => {
    const box = document.getElementById('pmDetailsBox');
    if (box) box.style.display = e.target.checked ? '' : 'none';
  });

  const scoreColumnTuple = tuple => {
    const base = window.colLast?.columnEvaluatorBase;
    if (!base || !window.ColumnEvaluator?.limitStateScore) return NaN;
    const value = key => Number(tuple?.values?.[key]);
    const Pu = value('P'), Mx = value('Mx'), My = value('My');
    if (![Pu, Mx, My].every(Number.isFinite)) return NaN;
    return ColumnEvaluator.limitStateScore(base, { Pu, Mx, My }, {
      capacityAtPu: computeBiaxialSurfaceAtPu,
    });
  };

  const lcColCfg = {
    prefix: 'lcCol',
    tupleMode: 'select',
    forces: [
      { key:'P',  label:'軸力 Pu',  unit:'tf' },
      { key:'Mx', label:'Mux',     unit:'tf·m' },
      { key:'My', label:'Muy',     unit:'tf·m' },
      { key:'V',  label:'剪力 Vu',  unit:'tf' },
    ],
    limitStates: [
      { key:'pm-capacity', label:'P-Mx-My 容量利用率', criterionLabel:'逐列依 Pu 重算 δns／δs、放大彎矩與雙向容量面；軸力越界或二階不穩定時失敗關閉', scorer:scoreColumnTuple },
      { key:'compression', label:'最大軸壓 P+', criterion:'positive', forceKey:'P' },
      { key:'tension', label:'最大軸拉 P−', criterion:'negative', forceKey:'P' },
      { key:'shear', label:'剪力 |V|', criterion:'abs', forceKey:'V' },
    ],
    targetIds: { P:'Pu', Mx:'Mux', My:'Muy', V:'Vu' },
    targetReportMeta: {
      Pu:{ label:'軸力需求 Pu（有號）', unit:'tf', signed:true },
      Mux:{ label:'強軸彎矩需求 |Mux|', unit:'tf·m' },
      Muy:{ label:'弱軸彎矩需求 |Muy|', unit:'tf·m' },
      Vu:{ label:'剪力需求 |Vu|', unit:'tf' },
    },
    targetAdapter: ({ forceKey, value, targets }) => [{
      id:targets[0],
      value:forceKey === 'P' ? value : Math.abs(value),
    }],
  };
  window.rcColumnLoadComboConfig = lcColCfg;
  document.getElementById('lcColPanel').innerHTML = LoadCombo.buildPanel(lcColCfg);
  LoadCombo.bind(lcColCfg);

  function attachFormulaTips() {
    if (!window.FormulaInfo) return;
    FormulaInfo.attach({
      'r-Po':       '純壓強度 Po = 0.85·fc·(Ag−Ast) + fy·Ast',
      'r-phiPnMax': 'φPn,max = φ·α·Po\nα = 0.80 (箍筋柱) 或 0.85 (螺箍柱)',
      'r-phiMnAtPu':'依 Pu 在 P-M 互制曲線上插值得到的 φMn',
      'r-deltaNS':  '非搖擺 δns = Cm / (1 − Pu/(0.75·Pc))\nPc = π²EI / (kℓu)²',
      'r-deltaS':   '搖擺架構 δs = 1 / (1 − ΣPu/(0.75·ΣPc))',
      'r-rhoS':     '螺箍配筋比 ρs = 4·Asp / (Dch·s)',
      'r-rhoSReq':  'ρs,min = max(0.45·(Ag/Ach−1)·fc/fyt, 0.12·fc/fyt；必要時含高軸力式)',
      'r-klr':      '細長比 k·ℓu/r；r = 0.3·min(b,h) 或 0.25·D',
      'r-biaxialSurface':'P-Mx-My 角度掃描利用率\n以纖維斷面在 Pu 水平面建立 Mx-My 容量邊界',
      'r-bresler':  'Bresler 倒數法\n1/Pn = 1/Pnx + 1/Pny − 1/Po',
      's-tieS':     'ℓo 內箍筋間距上限\nmin(b/4, 6db, 15)',
      's-lo':       'ℓo = max(ℓu/6, max(b,h), 45 cm)',
      's-midSpacing':'ℓo 外箍筋 ≤ min(6db, 15)',
      's-scwb':     '強柱弱梁 ΣMnc ≥ 1.2·ΣMnb (規範 18.4.3.2)'
    });
  }
  window.addEventListener('load', () => {
    // 支援 ?colType=circle|circleTied 自動切換柱型 (由 ForcePicker 帶入)
    const urlColType = new URLSearchParams(location.search).get('colType');
    if (urlColType) {
      const sel = document.getElementById('colType');
      if (sel && [...sel.options].some(o => o.value === urlColType)) {
        sel.value = urlColType;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    syncColumnShapeDimensions();
    syncDesignFields();
    const beamJointImported = applyBeamColumnJointImport();
    applyPanel(beamJointImported ? 'loads' : 'geom');
    attachFormulaTips();
  });
  // colType / seismicMode 變更 → 重套面板顯隱
  ['colType','seismicMode'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => {
      const cur = document.querySelector('.section-tabs button.active')?.dataset.tab || 'geom';
      applyPanel(cur);
    });
  });
