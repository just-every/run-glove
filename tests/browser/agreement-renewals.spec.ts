import { expect, test } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, reloadHarness } from './harness-route'
// @ts-expect-error Production Worker, D1 and HTTP doors with a controlled clock.
import { installation } from '../api/harness.mjs'

test('PLAN-003 Office finds upcoming renewals, records authorization and notice, and cancels a renewal', async ({ browser }) => {
  const at = '2030-02-25T18:00:00Z'
  const h = await installation({ at })
  const context = await browser.newContext({ viewport: { width: 390, height: 850 } })
  try {
    await h.command('business.save', { name: 'Renewal Heating', timezone: 'America/Chicago' })
    const office = await h.person('Renewal Office', 'office')
    const service = await h.command('service.save', { code: 'TUNE', name: 'Tune-up', unitPrice: '120.00', tax: 'FREE' })
    const plan = await h.command('plan.save', { name: 'Comfort Club', price: '180.00', termMonths: 2, includedVisits: 2, visitServiceId: service.id })
    const customer = await h.command('customer.save', { name: 'Renewal Member' })
    const site = await h.command('site.save', { customerId: customer.id, address: '10 Service Street' })
    await h.command('agreement.sell', { customerId: customer.id, siteId: site.id, planId: plan.id, via: 'phone', startDate: '2030-01-01' })
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date(at))
    const { GLOVE_OPEN: entry, GLOVE_BASE_URL: origin } = process.env
    if (!entry || !origin) throw new Error('Private rer dev owner entry required.')
    try {
      await gotoHarness(page, entry)
      await page.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
    } catch { throw new Error('Private owner entry failed.') }
    if (new URL(page.url()).pathname === '/setup') { await page.getByRole('checkbox').check(); await finishHarnessSetup(page) }
    await harnessRoute(page, `${origin}/api/glove/**`, async route => {
      const req = route.request(), url = new URL(req.url())
      const response = await h.request(url.pathname + url.search, { method: req.method(), as: office.cookie, ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(page, `${origin}/app#customers`)
    const upcoming = page.getByRole('region', { name: 'Upcoming renewals' })
    await expect(upcoming).toContainText('Comfort Club · Mar 1, 2030 · Authorization and notice needed')
    await expect(upcoming).toContainText(site.address)
    await upcoming.getByRole('button', { name: 'Renewal Member' }).click()
    const agreements = page.getByRole('region', { name: 'Agreements', exact: true })
    await expect(agreements).toContainText(site.address)
    await agreements.getByRole('button', { name: 'Record renewal' }).click()
    const form = agreements.getByRole('form', { name: 'Record renewal' })
    await form.getByLabel('Authorization date').fill('2030-02-24')
    await form.getByLabel('Authorization details').fill('Approved the same terms by phone')
    await form.getByLabel('Notice date').fill('2030-02-20')
    await form.getByLabel('Notice details').fill('Terms mailed on paper')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await form.getByRole('button', { name: 'Schedule renewal' }).click()
    await expect(upcoming).toContainText('Comfort Club · Mar 1, 2030 · Scheduled')
    await reloadHarness(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await upcoming.getByRole('button', { name: 'Renewal Member' }).click()
    await agreements.getByText('Authorization and notice', { exact: true }).click()
    await expect(agreements).toContainText('Terms mailed on paper')
    await agreements.getByRole('button', { name: 'Cancel renewal' }).click()
    await agreements.getByLabel('Cancellation reason').fill('Customer declined the next term')
    await agreements.getByRole('button', { name: 'Confirm cancellation' }).click()
    await expect(upcoming).toHaveCount(0)
    await expect(agreements).toContainText('Customer declined the next term')
    await expect(agreements.getByRole('button', { name: 'End agreement' })).toBeVisible()
  } finally { try { await closeHarnessContext(context) } finally { await h.close() } }
})
