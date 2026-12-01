import { expect, test } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute } from './harness-route'
// @ts-expect-error Shared production Worker, native sessions and D1 harness.
import { business, installation } from '../api/harness.mjs'

test('owner uploads the Service Fusion workbook and reviews, commits and undoes the move-in', async ({ browser }) => {
  const origin = process.env.GLOVE_BASE_URL
  const entry = process.env.GLOVE_OPEN
  if (!origin || !entry) throw new Error('Private owner entry required.')
  const h = await installation()
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } })
  try {
    await business(h)
    const page = await context.newPage()
    try {
      await gotoHarness(page, entry)
      await page.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
    } catch { throw new Error('Private owner entry failed.') }
    if (new URL(page.url()).pathname === '/setup') {
      await page.getByRole('checkbox').check()
      await finishHarnessSetup(page)
    }
    await harnessRoute(page, `${origin}/api/glove/**`, async route => {
      const request = route.request(), url = new URL(request.url())
      const response = await h.request(url.pathname + url.search, { method: request.method(), ...(request.postData() ? { body: JSON.parse(request.postData()!) } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(page, `${origin}/app#move-in`)
    await page.getByLabel('Move-in source', { exact: true }).selectOption('servicefusion')
    await page.getByLabel('Export files', { exact: true }).setInputFiles('tests/fixtures/service-fusion-movein/Customer List.xlsx')
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    const batch = page.getByRole('region', { name: 'Service Fusion move-in', exact: true })
    await expect(batch.getByRole('heading', { name: 'Rejected (5)' })).toBeVisible()
    await expect(batch).toContainText('Customer List.xlsx row 14: Repeats row 2 exactly.')
    await batch.getByRole('button', { name: 'Commit exactly this preview' }).click()
    await expect(batch).toContainText('Committed')
    await batch.getByLabel('Why undo this move-in').fill('Rehearsal complete')
    await batch.getByRole('button', { name: 'Undo move-in' }).click()
    await expect(batch).toContainText('Undone')
  } finally {
    await closeHarnessContext(context)
    await h.close()
  }
})
