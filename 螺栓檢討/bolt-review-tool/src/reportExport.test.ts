import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { TextEncoder } from 'node:util'
import { JSDOM } from 'jsdom'
import {
  assessProductCompleteness,
  evaluateCandidateProducts,
  evaluateLayoutVariants,
  evaluateProjectBatch,
} from './calc'
import {
  defaultProducts,
  defaultProject,
  normalizeReportSettings,
} from './defaults'
import {
  CURRENT_CALC_ENGINE_VERSION,
  ENGINEERING_USE_DISCLAIMER,
  PUBLIC_TOOL_VERSION,
  REPORT_SOURCE_TOOL,
} from './appMeta'
import { getEvaluationFieldStates } from './evaluationCatalog'
import { buildStandaloneReportHtml } from './reportExport'
import { verifyAnchorReportHtmlSeals } from './reportHtmlSeal'
import { normalizeUnitPreferences } from './units'

const CALCULATION_BOOK_CONTENT_BOUNDARY = JSON.parse(readFileSync(
  new URL('../../../結構工具箱/tools/calculation-book-content-boundary.json', import.meta.url),
  'utf8',
)) as { forbiddenCategories: Record<string, string[]> }
const PAGE_ONLY_REPORT_STATUS_NEEDLES = [...new Set(
  Object.values(CALCULATION_BOOK_CONTENT_BOUNDARY.forbiddenCategories).flat(),
)]

function expectNoPageOnlyReportStatus(text: string) {
  for (const needle of PAGE_ONLY_REPORT_STATUS_NEEDLES) {
    expect(text).not.toContain(needle)
  }
}

async function openStandaloneReportHtml(html: string) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'https://anchor-report.test/',
    beforeParse(window) {
      Object.defineProperty(window, 'TextEncoder', { value: TextEncoder })
    },
  })
  await new Promise<void>((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve()
    else dom.window.addEventListener('load', () => resolve(), { once: true })
  })
  return dom
}

async function checkSealedOverlay(html: string, selector: string) {
  const verified = { content: { status: 'verified' }, approval: { status: 'verified' } }
  expect(verifyAnchorReportHtmlSeals(html)).toMatchObject(verified)
  const dom = await openStandaloneReportHtml(html)
  try {
    const { document } = dom.window
    const verify = () => dom.window.__verifyAnchorReportSeals()
    expect(verify()).toMatchObject(verified)
    const zone = document.querySelector(selector)!
    const width = zone.getAttribute('width')!
    expect(Number(width)).toBeGreaterThan(0)
    zone.setAttribute('width', String(Number(width) + 1))
    expect(verify()).toMatchObject({ content: { status: 'failed' }, approval: { status: 'verified' } })
    zone.setAttribute('width', width)
    expect(verify()).toMatchObject(verified)
  } finally {
    dom.window.close()
  }
}

describe('buildStandaloneReportHtml', () => {
  it('renders a standalone HTML report with core sections', async () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const batchReview = evaluateProjectBatch(defaultProject, product!)
    const candidateProductReviews = evaluateCandidateProducts(defaultProject, [
      product!,
    ])
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews,
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(defaultProject.ui),
      reportSettings: normalizeReportSettings({
        companyName: '測試工程顧問有限公司',
        projectCode: 'ANCHOR-001',
        designer: '王設計',
        checker: '李複核',
        issueDate: '2026-07-20',
        documentApproved: true,
        documentApprovedAt: '2026-07-20T10:00:00.000Z',
      }),
    })

    expect(html).toContain('<!doctype html>')
    expect(html).toContain(defaultProject.name)
    expect(html).toContain('載重組合批次檢核')
    expect(html).toContain('φ / ψ 採用總表')
    expect(html).toContain('文件追溯與版本')
    expect(html).toContain('data-document-state="formal-attachment"')
    expect(html).toContain('文件狀態：正式附件')
    expect(html).toContain('工作頁核可狀態：正式附件')
    expect(html).not.toContain('id="reportAttachmentApproval"')
    expect(html).toMatch(/data-content-sha256="[0-9a-f]{64}"/)
    expect(html).toMatch(/data-approval-sha256="[0-9a-f]{64}"/)
    expect(verifyAnchorReportHtmlSeals(html)).toMatchObject({
      content: { status: 'verified' },
      approval: { status: 'verified' },
    })
    const contentTampered = html.replace('載重組合批次檢核', '載重組合批次檢核（遭修改）')
    expect(verifyAnchorReportHtmlSeals(contentTampered)).toMatchObject({
      content: { status: 'failed' },
      approval: { status: 'verified' },
    })
    const approvalTampered = html.replace(
      'data-approved-at="2026-07-20T10:00:00.000Z"',
      'data-approved-at="2026-07-20T10:01:00.000Z"',
    )
    expect(verifyAnchorReportHtmlSeals(approvalTampered)).toMatchObject({
      content: { status: 'verified' },
      approval: { status: 'failed' },
    })
    const opened = await openStandaloneReportHtml(html)
    const openedVerification = (opened.window as unknown as {
      __verifyAnchorReportSeals: () => {
        approval: { expected: string; actual: string }
      }
    }).__verifyAnchorReportSeals()
    expect(openedVerification.approval.actual).toBe(openedVerification.approval.expected)
    expect(opened.window.document.body.dataset).toMatchObject({
      contentIntegrity: 'verified',
      approvalIntegrity: 'verified',
    })
    expect(opened.window.document.querySelector('.anchor-integrity-alert')).toBeNull()
    opened.window.close()

    const openedContentTamper = await openStandaloneReportHtml(contentTampered)
    expect(openedContentTamper.window.document.body.dataset).toMatchObject({
      contentIntegrity: 'failed',
      approvalIntegrity: 'verified',
    })
    expect(openedContentTamper.window.document.querySelector('.anchor-integrity-alert')?.textContent)
      .toContain('內容完整性異常')
    openedContentTamper.window.close()

    const openedApprovalTamper = await openStandaloneReportHtml(approvalTampered)
    expect(openedApprovalTamper.window.document.body.dataset).toMatchObject({
      contentIntegrity: 'verified',
      approvalIntegrity: 'failed',
    })
    expect(openedApprovalTamper.window.document.querySelector('.anchor-integrity-alert')?.textContent)
      .toContain('核可完整性異常')
    openedApprovalTamper.window.close()
    expect(html).toContain('王設計')
    expect(html).toContain('李複核')
    expect(html).not.toContain('DRAFT /')
    expect(html).toContain(CURRENT_CALC_ENGINE_VERSION)
    expect(html).toContain(`產出工具 = ${REPORT_SOURCE_TOOL}`)
    expect(html).toContain(`工具版本 = ${PUBLIC_TOOL_VERSION}`)
    expect(html).toContain('輸出時間 =')
    expect(html).toContain('計算指紋 = —')
    expect(html).not.toContain(ENGINEERING_USE_DISCLAIMER)
    expect(html).not.toContain('離線狀態')
    expectNoPageOnlyReportStatus(html)
  })

  it('renders audit trail metadata when provided', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const batchReview = evaluateProjectBatch(defaultProject, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(defaultProject, [
        product!,
      ]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(defaultProject.ui),
      reportSettings: normalizeReportSettings(defaultProject.report),
      auditEntry: {
        id: 'audit-1',
        createdAt: '2026-04-22T10:00:00.000Z',
        hash: 'abcdef1234567890abcdef1234567890',
        source: 'manual',
        ruleProfileId: defaultProject.ruleProfileId,
        projectName: defaultProject.name,
        productLabel: `${product!.brand} ${product!.model}`,
        summary: {
          overallStatus: batchReview.summary.overallStatus,
          governingMode: batchReview.summary.governingMode,
          governingDcr:
            batchReview.summary.governingDcr ?? batchReview.summary.maxDcr,
          maxDcr: batchReview.summary.maxDcr,
          controllingLoadCaseName: batchReview.controllingLoadCaseName,
          updatedAt: '2026-04-22T10:00:00.000Z',
        },
      },
      auditTrail: [
        {
          id: 'audit-1',
          createdAt: '2026-04-22T10:00:00.000Z',
          hash: 'abcdef1234567890abcdef1234567890',
          source: 'manual',
          ruleProfileId: defaultProject.ruleProfileId,
          projectName: defaultProject.name,
          productLabel: `${product!.brand} ${product!.model}`,
          summary: {
            overallStatus: batchReview.summary.overallStatus,
            governingMode: batchReview.summary.governingMode,
            governingDcr:
              batchReview.summary.governingDcr ?? batchReview.summary.maxDcr,
            maxDcr: batchReview.summary.maxDcr,
            controllingLoadCaseName: batchReview.controllingLoadCaseName,
            updatedAt: '2026-04-22T10:00:00.000Z',
          },
        },
      ],
    })

    expect(html).toContain('審查留痕')
    expect(html).toContain('計算指紋 = CF-ABCDEF123456')
    expect(html).toContain('ABCDEF123456')
    expect(html).toContain('手動留存')
  })

  it('escapes potentially unsafe text in report fields', () => {
    const product = {
      ...defaultProducts[0],
      brand: 'A&B <Test>',
      model: '"Quoted"',
    }
    const project = {
      ...defaultProject,
      name: '案例 <script>alert(1)</script>',
      selectedProductId: product.id,
    }
    const batchReview = evaluateProjectBatch(project, product)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product]),
      review: batchReview.activeReview,
      selectedProduct: product,
      completeness: assessProductCompleteness(product),
      evaluationFieldStates: getEvaluationFieldStates(product),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('A&amp;B &lt;Test&gt;')
  })

  it('can include an auto-print script for standalone report windows', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const batchReview = evaluateProjectBatch(defaultProject, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(defaultProject, [
        product!,
      ]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(defaultProject.ui),
      reportSettings: normalizeReportSettings(defaultProject.report),
      autoPrint: true,
    })

    expect(html).toContain('window.print()')
  })

  it('renders candidate layout comparison sections when variants are provided', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      candidateLayoutVariants: [
        {
          id: 'layout-wide',
          name: '加大邊距方案',
          layout: {
            ...defaultProject.layout,
            edgeLeftMm: 160,
            edgeRightMm: 160,
            edgeBottomMm: 160,
            edgeTopMm: 160,
          },
          updatedAt: new Date().toISOString(),
        },
      ],
    }
    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      layoutVariantReviews: evaluateLayoutVariants(
        project,
        product!,
        project.candidateLayoutVariants ?? [],
      ),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('候選配置比選')
    expect(html).toContain('配置 × 載重組合矩陣')
    expect(html).toContain('加大邊距方案')
  })

  it('renders seismic route readiness matrix in standalone reports', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      loads: {
        ...defaultProject.loads,
        considerSeismic: true,
        seismicDesignMethod: 'overstrength' as const,
        overstrengthFactor: 2,
      },
      loadCases: [
        {
          ...(defaultProject.loadCases?.[0] ?? {
            id: 'load-case-1',
            name: 'LC1',
          }),
          loads: {
            ...(defaultProject.loadCases?.[0]?.loads ?? defaultProject.loads),
            considerSeismic: true,
            seismicDesignMethod: 'overstrength' as const,
            overstrengthFactor: 2,
          },
        },
      ],
    }
    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('route-matrix')
    expect(html).toContain('Ωo 放大路徑')
    expect(html).toContain('readiness')
  })

  it('includes anchor reinforcement overlay labels in standalone reports when enabled', async () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      name: 'A "B" & C\'s <試算>\u00a0圖',
      layout: {
        ...defaultProject.layout,
        anchorReinforcementEnabled: true,
        anchorReinforcementAreaMm2: 4000,
        anchorReinforcementYieldMpa: 420,
      },
    }
    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('補強鋼筋 As=4000 fy=420')
    expect(html).toContain('綠 = 錨栓補強鋼筋')
    await checkSealedOverlay(html, '.reinforcement-zone')
  })

  it('shows the effective bearing area in standalone reports when A1 is derived from b1 × h1', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      layout: {
        ...defaultProject.layout,
        basePlateBearingEnabled: true,
        basePlateLoadedAreaMm2: 0,
        basePlateLoadedWidthMm: 200,
        basePlateLoadedHeightMm: 200,
        basePlateSupportAreaMm2: 90000,
      },
    }
    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('A1 40,000')
    expect(html).toContain('b1 × h1')
    expect(html).toContain('矩形承壓區之 Sx / Sy 假設')
  })

  it('renders base-plate bearing overlay layers in standalone reports', async () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      layout: {
        ...defaultProject.layout,
        basePlateBearingEnabled: true,
        basePlateLoadedAreaMm2: 40000,
        basePlateLoadedWidthMm: 200,
        basePlateLoadedHeightMm: 200,
        basePlateSupportAreaMm2: 90000,
      },
      loads: {
        ...defaultProject.loads,
        tensionKn: -200,
        momentXKnM: 15,
      },
      loadCases: [
        {
          ...(defaultProject.loadCases?.[0] ?? {
            id: 'load-case-1',
            name: 'LC1',
          }),
          loads: {
            ...(defaultProject.loadCases?.[0]?.loads ?? defaultProject.loads),
            tensionKn: -200,
            momentXKnM: 15,
          },
        },
      ],
    }

    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('bearing-zone')
    expect(html).toContain('bearing-contact-zone')
    expect(html).toContain('A1 / 接觸承壓區')
    await checkSealedOverlay(html, '.bearing-zone')
  })

  it('shows custom section modulus metadata in standalone reports', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      layout: {
        ...defaultProject.layout,
        basePlateBearingEnabled: true,
        basePlateLoadedAreaMm2: 40000,
        basePlateLoadedWidthMm: 200,
        basePlateLoadedHeightMm: 200,
        basePlateSectionType: 'custom' as const,
        basePlateSectionModulusXmm3: 800000,
        basePlateSectionModulusYmm3: 760000,
        basePlateSupportAreaMm2: 90000,
      },
      loads: {
        ...defaultProject.loads,
        tensionKn: -200,
        momentXKnM: 20,
      },
      loadCases: [
        {
          ...(defaultProject.loadCases?.[0] ?? {
            id: 'load-case-1',
            name: 'LC1',
          }),
          loads: {
            ...(defaultProject.loadCases?.[0]?.loads ?? defaultProject.loads),
            tensionKn: -200,
            momentXKnM: 20,
          },
        },
      ],
    }

    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('自訂 Sx / Sy')
    expect(html).toContain('Sx 800,000 mm³')
    expect(html).toContain('Sy 760,000 mm³')
  })

  it('shows presentation labels for result rows in standalone reports', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      layout: {
        ...defaultProject.layout,
        basePlateBearingEnabled: true,
        basePlateLoadedWidthMm: 200,
        basePlateLoadedHeightMm: 200,
        basePlateSupportAreaMm2: 90000,
      },
      loads: {
        ...defaultProject.loads,
        tensionKn: -200,
        momentXKnM: 20,
      },
      loadCases: [
        {
          ...(defaultProject.loadCases?.[0] ?? {
            id: 'load-case-1',
            name: 'LC1',
          }),
          loads: {
            ...(defaultProject.loadCases?.[0]?.loads ?? defaultProject.loads),
            tensionKn: -200,
            momentXKnM: 20,
          },
        },
      ],
    }

    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('應力（MPa）')
  })

  it('includes derived base plate cantilever and column offset metadata in standalone reports', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      layout: {
        ...defaultProject.layout,
        basePlateBearingEnabled: true,
        basePlateBendingEnabled: true,
        basePlateLoadedAreaMm2: 40000,
        basePlateLoadedWidthMm: 200,
        basePlateLoadedHeightMm: 200,
        basePlateSupportAreaMm2: 90000,
        basePlatePlanWidthMm: 320,
        basePlatePlanHeightMm: 420,
        basePlateThicknessMm: 25,
        basePlateSteelYieldMpa: 250,
        columnSectionType: 'i_h' as const,
        columnDepthMm: 200,
        columnFlangeWidthMm: 200,
        columnCentroidOffsetXmm: 20,
      },
      loads: {
        ...defaultProject.loads,
        tensionKn: -300,
      },
      loadCases: [
        {
          ...(defaultProject.loadCases?.[0] ?? {
            id: 'load-case-1',
            name: 'LC1',
          }),
          loads: {
            ...(defaultProject.loadCases?.[0]?.loads ?? defaultProject.loads),
            tensionKn: -300,
          },
        },
      ],
    }

    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('B × N')
    expect(html).toContain('柱偏移')
    expect(html).toContain('AISC DG1 自動推算')
  })

  it('includes seismic route state and recommendation in standalone reports', () => {
    const product = defaultProducts.find(
      (item) => item.id === defaultProject.selectedProductId,
    )
    expect(product).toBeDefined()

    const project = {
      ...defaultProject,
      loads: {
        ...defaultProject.loads,
        considerSeismic: true,
        seismicDesignMethod: 'standard' as const,
        designEarthquakeTensionKn: 30,
        overstrengthFactor: 2,
      },
      loadCases: [
        {
          ...(defaultProject.loadCases?.[0] ?? {
            id: 'load-case-1',
            name: 'LC1',
          }),
          loads: {
            ...(defaultProject.loadCases?.[0]?.loads ?? defaultProject.loads),
            considerSeismic: true,
            seismicDesignMethod: 'standard' as const,
            designEarthquakeTensionKn: 30,
            overstrengthFactor: 2,
          },
        },
      ],
    }
    const batchReview = evaluateProjectBatch(project, product!)
    const html = buildStandaloneReportHtml({
      batchReview,
      candidateProductReviews: evaluateCandidateProducts(project, [product!]),
      review: batchReview.activeReview,
      selectedProduct: product!,
      completeness: assessProductCompleteness(product!),
      evaluationFieldStates: getEvaluationFieldStates(product!),
      unitPreferences: normalizeUnitPreferences(project.ui),
      reportSettings: normalizeReportSettings(project.report),
    })

    expect(html).toContain('耐震路徑建議')
    expect(html).toContain('Ωo 放大路徑')
    expect(html).toContain('建議路徑')
  })
})
