import { test, expect } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, reloadHarness } from './harness-route'
// @ts-expect-error Production Worker, native sessions and D1 fixture.
import { business, installation } from '../api/harness.mjs'
// @ts-expect-error Shared invoice setup through the production command door.
import { paidInvoice } from '../fixtures/payment-journey.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'

test('REPORT-001 Today shows cash and checks after refunds on the business date with Stripe disconnected', async ({ browser }) => {
  // Both sides of New York midnight are on the same UTC date.
  const h = await installation({ at: '2026-11-10T04:59:00.000Z' })
  const context = await browser.newContext(), page = await context.newPage()
  try {
    const b = await business(h, { currency: 'USD', timezone: 'America/New_York' })
    const source = await paidInvoice(h, b, '2026-10-20')
    const target = await paidInvoice(h, b, '2026-10-21')
    await b.office.run('payment.record', { invoiceId: target.id, version: target.version, method: 'cash', amount: '7.25', reference: 'Previous business day' })
    await h.setTime('2026-11-10T05:01:00.000Z')

    if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
    try {
      await gotoHarness(page, process.env.GLOVE_OPEN)
      await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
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

    const tile = page.getByRole('region', { name: 'Cash and checks today', exact: true })
    const stripe = page.getByRole('region', { name: 'Paid today (Stripe test mode)', exact: true })
    const assertCollections = async (total: string, cash: string, check: string) => {
      await expect(tile.locator('.tile-figure')).toHaveText(total)
      await expect(tile).toContainText(`Cash ${cash} · Checks ${check}`)
      await expect(stripe).toHaveCount(0)
    }
    const panel = page.getByRole('region', { name: 'Payments and balance', exact: true })
    const send = async (name: string) => {
      const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/glove/commands' && r.request().method() === 'POST')
      await panel.getByRole('button', { name, exact: true }).click()
      const body = await (await response).json()
      expect(body.ok, JSON.stringify(body.error)).toBe(true)
      await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
      return body.result
    }
    const record = async (method: string, amount: string) => {
      await panel.getByLabel('Payment method', { exact: true }).selectOption(method)
      await panel.getByLabel('Payment amount', { exact: true }).fill(amount)
      await panel.getByLabel('Receipt or check reference', { exact: true }).fill(`Desk ${method} receipt`)
      return send('Record payment')
    }

    await gotoHarness(page, `${origin}/app#today`)
    await assertCollections('$0.00', '$0.00', '$0.00')
    await gotoHarness(page, `${origin}/app#invoices/${source.id}`)
    const cash = await record('cash', '80.25')
    await record('check', '180.80')
    await gotoHarness(page, `${origin}/app#today`)
    await assertCollections('$261.05', '$80.25', '$180.80')

    await gotoHarness(page, `${origin}/app#invoices/${source.id}`)
    await panel.getByLabel('Original payment', { exact: true }).selectOption(cash.id)
    await panel.getByLabel('Refund amount', { exact: true }).fill('20.10')
    await panel.getByLabel('Refund reason', { exact: true }).fill('Cash returned to customer')
    await send('Refund through original method')
    await gotoHarness(page, `${origin}/app#today`)
    await reloadHarness(page)
    await assertCollections('$240.95', '$60.15', '$180.80')

    await h.command('payment.credit', { invoiceId: target.id, version: target.version, amount: '12.34', reference: 'Service adjustment' })
    await reloadHarness(page)
    await assertCollections('$240.95', '$60.15', '$180.80')
    await gotoHarness(page, `${origin}/app#invoices/${target.id}`)
    await panel.getByLabel('Credit from invoice', { exact: true }).selectOption(source.id)
    await panel.getByLabel('Credit to apply', { exact: true }).fill('10.01')
    await send('Apply customer credit')
    await gotoHarness(page, `${origin}/app#today`)
    await reloadHarness(page)
    await assertCollections('$240.95', '$60.15', '$180.80')
    expect(h.stripePayments.calls).toHaveLength(0)
  } finally {
    try { await closeHarnessContext(context) } finally { await h.close() }
  }
})
