import { describe, expect, it } from 'vitest'
import {
  buildWorkspaceBackup,
  LEGACY_UNVERIFIED_CALC_VERSION,
  mergeWorkspaceBackup,
  parseWorkspaceBackup,
  verifyWorkspaceBackupReplay,
  WORKSPACE_BACKUP_VERSION,
} from './backup'
import { defaultProducts, defaultProject } from './defaults'
import { evaluateProjectBatch } from './calc'

describe('workspace backup helpers', () => {
  it('builds and parses a portable backup payload', async () => {
    const projectWithDocument = {
      ...defaultProject,
      auditTrail: [
        {
          id: 'audit-1',
          createdAt: '2026-04-20T00:00:00.000Z',
          hash: 'abcdef1234567890',
          source: 'manual' as const,
          ruleProfileId: defaultProject.ruleProfileId,
          projectName: defaultProject.name,
          productLabel: 'Generic Cast-in Headed M20',
          summary: {
            overallStatus: 'pass' as const,
            governingMode: '鋼材拉力',
            governingDcr: 0.42,
            maxDcr: 0.42,
            controllingLoadCaseName: 'LC1',
            updatedAt: '2026-04-20T00:00:00.000Z',
          },
        },
      ],
      documents: [
        {
          id: 'doc-1',
          name: 'ETA Example',
          fileName: 'eta-example.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 3,
          kind: 'eta' as const,
          note: 'Table C1',
          verified: true,
          addedAt: '2026-04-20T00:00:00.000Z',
        },
      ],
    }
    const files = [
      {
        id: 'doc-1',
        projectId: projectWithDocument.id,
        fileName: 'eta-example.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 3,
        blob: new Blob(['ETA'], { type: 'application/pdf' }),
        updatedAt: '2026-04-20T00:00:00.000Z',
      },
    ]
    const payload = await buildWorkspaceBackup(
      defaultProducts,
      [projectWithDocument],
      files,
    )
    const parsed = parseWorkspaceBackup(JSON.stringify(payload))

    expect(parsed.schema).toBe('bolt-review-tool-backup')
    expect(parsed.version).toBe(WORKSPACE_BACKUP_VERSION)
    expect(parsed.caseReplay).toHaveLength(1)
    await expect(verifyWorkspaceBackupReplay(parsed)).resolves.toEqual({
      verifiedProjects: 1,
      legacyProjects: 0,
    })
    expect(parsed.products).toHaveLength(defaultProducts.length)
    expect(parsed.projects[0].name).toBe(defaultProject.name)
    expect(parsed.projects[0].documents).toHaveLength(1)
    expect(parsed.projects[0].auditTrail).toHaveLength(1)
    await expect(parsed.files[0].blob.text()).resolves.toBe('ETA')
  })

  it('round-trips per-edge ψc,V conditions through backup and replay verification', async () => {
    const project = {
      ...defaultProject,
      layout: {
        ...defaultProject.layout,
        shearEdgeReinforcement: { right: 'd13_stirrups' as const, top: 'd13' as const },
      },
    }
    const payload = await buildWorkspaceBackup(defaultProducts, [project], [])
    const parsed = parseWorkspaceBackup(JSON.stringify(payload))
    expect(parsed.projects[0].layout.shearEdgeReinforcement).toEqual({
      right: 'd13_stirrups',
      top: 'd13',
    })
    await expect(verifyWorkspaceBackupReplay(parsed)).resolves.toEqual({
      verifiedProjects: 1,
      legacyProjects: 0,
    })
  })

  it('merges imported data and remaps duplicate ids and names', async () => {
    const duplicateProject = {
      ...defaultProject,
      selectedProductId: defaultProducts[0].id,
      auditTrail: [
        {
          id: 'audit-imported',
          createdAt: '2026-04-20T00:00:00.000Z',
          hash: 'abcdef1234567890',
          source: 'manual' as const,
          ruleProfileId: defaultProject.ruleProfileId,
          projectName: defaultProject.name,
          productLabel: 'Generic Cast-in Headed M20',
          summary: {
            overallStatus: 'pass' as const,
            governingMode: '鋼材拉力',
            governingDcr: 0.42,
            maxDcr: 0.42,
            controllingLoadCaseName: 'LC1',
            updatedAt: '2026-04-20T00:00:00.000Z',
          },
        },
      ],
      documents: [
        {
          id: 'doc-1',
          name: 'Catalog',
          fileName: 'catalog.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 7,
          kind: 'catalog' as const,
          note: '',
          verified: false,
          addedAt: '2026-04-20T00:00:00.000Z',
        },
      ],
    }
    const payload = await buildWorkspaceBackup(defaultProducts, [duplicateProject], [
      {
        id: 'doc-1',
        projectId: duplicateProject.id,
        fileName: 'catalog.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 7,
        blob: new Blob(['catalog'], { type: 'application/pdf' }),
        updatedAt: '2026-04-20T00:00:00.000Z',
      },
    ])

    const merged = mergeWorkspaceBackup(
      defaultProducts,
      [defaultProject],
      [],
      parseWorkspaceBackup(JSON.stringify(payload)),
    )

    expect(merged.products).toHaveLength(defaultProducts.length * 2)
    expect(merged.projects).toHaveLength(2)
    expect(merged.projects[1].id).not.toBe(defaultProject.id)
    expect(merged.projects[1].name).not.toBe(defaultProject.name)
    expect(merged.projects[1].selectedProductId).not.toBe('')
    expect(merged.files).toHaveLength(1)
    expect(merged.projects[1].documents?.[0]?.id).toBe(merged.files[0].id)
    expect(merged.projects[1].auditTrail).toHaveLength(0)
    expect(merged.invalidatedAuditEntries).toBe(1)
  })

  it('remaps candidate products before the first preview and keeps their order on re-export', async () => {
    const [selected, second, local] = defaultProducts
    const candidates = [second.id, selected.id, second.id, local.id, 'missing']
    const source = await buildWorkspaceBackup(
      [selected, second],
      [{ ...defaultProject, selectedProductId: selected.id, candidateProductIds: candidates }],
      [],
    )
    const parsed = parseWorkspaceBackup(JSON.stringify(source))
    await expect(verifyWorkspaceBackupReplay(parsed)).resolves.toMatchObject({ verifiedProjects: 1 })
    const merged = mergeWorkspaceBackup(defaultProducts, [defaultProject], [], parsed)
    const [newSelected, newSecond] = merged.products.slice(defaultProducts.length)
    const imported = merged.projects[1]
    expect(imported.selectedProductId).toBe(newSelected.id)
    expect(imported.candidateProductIds).toEqual([newSecond.id, newSelected.id, local.id])
    expect(merged.projects[0].candidateProductIds).toEqual(defaultProject.candidateProductIds)
    expect(parsed.projects[0].candidateProductIds).toEqual(candidates)

    const exported = await buildWorkspaceBackup(merged.products, [imported], [])
    const roundTrip = parseWorkspaceBackup(JSON.stringify(exported))
    expect(roundTrip.projects[0].candidateProductIds).toEqual(imported.candidateProductIds)
    await expect(verifyWorkspaceBackupReplay(roundTrip)).resolves.toMatchObject({ verifiedProjects: 1 })
    roundTrip.projects[0].candidateProductIds = [selected.id]
    await expect(verifyWorkspaceBackupReplay(roundTrip)).rejects.toThrow(/重新計算後指紋不符/)
  })

  it('adds a missing selection once and never interprets an unknown ID as a newly allocated ID', async () => {
    const [selected, second] = defaultProducts
    const source = await buildWorkspaceBackup(
      [selected, second],
      [{
        ...defaultProject,
        selectedProductId: selected.id,
        candidateProductIds: [second.id, selected.id + '-import-1', second.id],
      }],
      [],
    )
    const backup = parseWorkspaceBackup(JSON.stringify(source))
    await expect(verifyWorkspaceBackupReplay(backup)).resolves.toMatchObject({ verifiedProjects: 1 })
    const occupied = [...defaultProducts, { ...second, id: second.id + '-import-1' }]
    const merged = mergeWorkspaceBackup(occupied, [], [], backup)
    const [newSelected, newSecond] = merged.products.slice(occupied.length)
    expect(merged.projects[0].candidateProductIds).toEqual([newSelected.id, newSecond.id])
    expect(mergeWorkspaceBackup([], [], [], backup).projects[0].candidateProductIds).toEqual([selected.id, second.id])
  })

  it('rejects backup with wrong schema marker', () => {
    const payload = JSON.stringify({
      schema: 'other-tool-backup',
      version: 1,
      products: [],
      projects: [],
    })
    expect(() => parseWorkspaceBackup(payload)).toThrow(/schema 不符/)
  })

  it('rejects malformed JSON with helpful message', () => {
    expect(() => parseWorkspaceBackup('{"products":')).toThrow(
      /JSON 格式錯誤/,
    )
  })

  it('rejects unsupported backup versions and incomplete v2 replay data', () => {
    expect(() =>
      parseWorkspaceBackup(
        JSON.stringify({
          schema: 'bolt-review-tool-backup',
          version: 99,
          products: [],
          projects: [],
        }),
      ),
    ).toThrow(/版本不支援/)

    expect(() =>
      parseWorkspaceBackup(
        JSON.stringify({
          schema: 'bolt-review-tool-backup',
          version: WORKSPACE_BACKUP_VERSION,
          products: defaultProducts,
          projects: [defaultProject],
        }),
      ),
    ).toThrow(/缺少 caseReplay/)
  })

  it('rejects a v2 backup when recalculation no longer matches the source', async () => {
    const payload = await buildWorkspaceBackup(
      defaultProducts,
      [defaultProject],
      [],
    )
    const tampered = structuredClone(payload)
    tampered.projects[0].loads.tensionKn += 5
    const parsed = parseWorkspaceBackup(JSON.stringify(tampered))

    await expect(verifyWorkspaceBackupReplay(parsed)).rejects.toThrow(
      /重新計算後指紋不符.*已保留原工作區/,
    )
  })

  it('verifies a pre-fix v2 fingerprint and uses the repaired interaction for current review', async () => {
    const project = structuredClone(defaultProject)
    project.calcEngineVersion = '18f5a943'
    project.updatedAt = '2026-11-21T03:09:00.000Z'
    Object.assign(project.layout, {
      spacingXmm: 170, spacingYmm: 210,
      edgeLeftMm: 250, edgeRightMm: 320, edgeBottomMm: 280, edgeTopMm: 360,
      concreteWidthMm: 740, concreteHeightMm: 850, thicknessMm: 700,
    })
    Object.assign(project.loads, {
      tensionKn: 29.243861573448196, shearXKn: -56.719390943756586, shearYKn: 0,
    })
    const activeLoadCase = project.loadCases?.find((item) => item.id === project.activeLoadCaseId)
    if (!activeLoadCase) throw new Error('Missing active load case')
    activeLoadCase.loads = { ...project.loads }
    const payload = await buildWorkspaceBackup(defaultProducts, [project], [])
    const oldFingerprint = 'f288badc7b1272e331d1c4076bd6b5e579a669bfed3a5c882e1970e53adf5945'
    expect(payload.caseReplay[0].fingerprint).not.toBe(oldFingerprint)
    payload.caseReplay[0].fingerprint = oldFingerprint
    const parsed = parseWorkspaceBackup(JSON.stringify(payload))
    await expect(verifyWorkspaceBackupReplay(parsed)).resolves.toEqual({
      verifiedProjects: 1, legacyProjects: 0, legacyRoundedProjects: 1,
    })
    const product = defaultProducts.find((item) => item.id === parsed.projects[0].selectedProductId)
    if (!product) throw new Error('Missing cast-in M20 test product')
    expect(evaluateProjectBatch(parsed.projects[0], product).summary.overallStatus).toBe('fail')
    const importedLoadCase = parsed.projects[0].loadCases?.[0]
    if (!importedLoadCase) throw new Error('Missing archived load case')
    importedLoadCase.loads.tensionKn += 0.01
    await expect(verifyWorkspaceBackupReplay(parsed)).rejects.toThrow(/重新計算後指紋不符/)
  })

  it('keeps legacy v1 data recoverable but marks it unverified and clears audits', async () => {
    const legacyProject = {
      ...defaultProject,
      auditTrail: [
        {
          id: 'legacy-audit',
          createdAt: '2026-04-20T00:00:00.000Z',
          hash: 'abcdef1234567890',
          source: 'manual' as const,
          ruleProfileId: defaultProject.ruleProfileId,
          projectName: defaultProject.name,
          productLabel: 'Generic Cast-in Headed M20',
          summary: {
            overallStatus: 'pass' as const,
            governingMode: '鋼材拉力',
            maxDcr: 0.42,
            updatedAt: '2026-04-20T00:00:00.000Z',
          },
        },
      ],
    }
    const parsed = parseWorkspaceBackup(
      JSON.stringify({
        schema: 'bolt-review-tool-backup',
        version: 1,
        products: defaultProducts,
        projects: [legacyProject],
        files: [],
      }),
    )

    expect(parsed.legacyUnverified).toBe(true)
    expect(parsed.projects[0].calcEngineVersion).toBe(
      LEGACY_UNVERIFIED_CALC_VERSION,
    )
    expect(parsed.projects[0].auditTrail).toHaveLength(0)
    await expect(verifyWorkspaceBackupReplay(parsed)).resolves.toEqual({
      verifiedProjects: 0,
      legacyProjects: 1,
    })
    const legacyWithoutCandidates = parseWorkspaceBackup(JSON.stringify({
      schema: 'bolt-review-tool-backup',
      version: 1,
      products: defaultProducts,
      projects: [{ ...legacyProject, candidateProductIds: undefined }],
    }))
    const imported = mergeWorkspaceBackup(defaultProducts, [], [], legacyWithoutCandidates).projects[0]
    expect(imported.candidateProductIds).toEqual([imported.selectedProductId])
    expect(imported.calcEngineVersion).toBe(LEGACY_UNVERIFIED_CALC_VERSION)
  })

  it('rejects backup missing required fields per project', () => {
    const payload = JSON.stringify({
      schema: 'bolt-review-tool-backup',
      version: 1,
      products: [
        { id: 'p1', diameterMm: 16 },
      ],
      projects: [
        // 缺 layout
        { id: 'pr1', name: '案 A', loads: { tensionKn: 10 } },
      ],
    })
    expect(() => parseWorkspaceBackup(payload)).toThrow(/缺 layout/)
  })
})
