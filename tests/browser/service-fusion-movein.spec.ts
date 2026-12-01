import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { closeHarnessContext, finishHarnessSetup, gotoHarness } from './harness-route'

test('owner uploads the Service Fusion workbook and reviews, commits and undoes the move-in on the running app', async ({ browser }) => {
  const origin = process.env.GLOVE_BASE_URL
  const entry = process.env.GLOVE_OPEN
  if (!origin || !entry) throw new Error('Private owner entry required.')
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } })
  try {
    const page = await context.newPage()
    try {
      await gotoHarness(page, entry)
      await page.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
    } catch { throw new Error('Private owner entry failed.') }
    if (new URL(page.url()).pathname === '/setup') {
      await page.getByRole('checkbox').check()
      await finishHarnessSetup(page)
    }
    const initial = await page.request.get(`${origin}/api/glove/state`)
    expect(initial.ok()).toBe(true)
    if (!(await initial.json()).business.length) {
      const saved = await page.request.post(`${origin}/api/glove/commands`, {
        headers: { origin },
        data: { commandId: randomUUID(), type: 'business.save', payload: { name: 'Synthetic service company', timezone: 'America/New_York', paymentTermsDays: 14 } },
      })
      expect(saved.ok()).toBe(true)
    }
    await gotoHarness(page, `${origin}/app#move-in`)
    const preview = page.getByRole('button', { name: 'Preview', exact: true })
    await page.getByLabel('Move-in source', { exact: true }).selectOption('servicefusion')
    await page.getByLabel('Export files', { exact: true }).setInputFiles({ name: 'Oversized.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.alloc(1_400_001) })
    await expect(page.getByRole('alert')).toContainText('over 1.4 MB')
    await expect(preview).toBeDisabled()
    await page.getByLabel('Export files', { exact: true }).setInputFiles('tests/fixtures/service-fusion-movein/Customer List.xlsx')
    await preview.click()
    const batch = page.getByRole('region', { name: 'Service Fusion move-in', exact: true })
    await expect(batch.getByRole('heading', { name: 'Rejected (5)' })).toBeVisible()
    await expect(batch.getByRole('list', { name: 'Source record review' }).getByText('Atelier "Nord", LLC', { exact: true }).first()).toBeVisible()
    await expect(batch).toContainText('Customer List.xlsx row 14: Repeats row 2 exactly.')
    await batch.getByRole('button', { name: 'Commit exactly this preview' }).click()
    await expect(batch).toContainText('Committed')
    await page.setViewportSize({ width: 1440, height: 900 })
    await gotoHarness(page, `${origin}/app#customers`)
    await expect(page.getByRole('button', { name: 'Atelier "Nord", LLC', exact: true })).toBeVisible()
    await gotoHarness(page, `${origin}/app#move-in`)
    await batch.getByLabel('Why undo this move-in').fill('Rehearsal complete')
    await batch.getByRole('button', { name: 'Undo move-in' }).click()
    await expect(batch).toContainText('Undone')
    await gotoHarness(page, `${origin}/app#customers`)
    await expect(page.getByRole('button', { name: 'Atelier "Nord", LLC', exact: true })).toHaveCount(0)
  } finally {
    await closeHarnessContext(context)
  }
})
