import { expect, test } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute } from './harness-route'
// @ts-expect-error Production Worker with native sessions and D1.
import { installation } from '../api/harness.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'

test('STOCK-001 the van card shows branch-local remaining demand and refreshes after reconnecting', async ({ browser }) => {
  const now = '2026-11-05T05:30:00Z', date = '2026-11-04'
  const h = await installation({ at: now })
  const context = await browser.newContext({ viewport: { width: 390, height: 1000 } })
  try {
    await h.command('business.save', { name: 'Branch stock service', currency: 'USD', timezone: 'UTC', paymentTermsDays: 14 })
    const branch = await h.command('branch.save', { name: 'West', prefix: 'WST', timezone: 'America/Los_Angeles', zips: [] })
    const person = await h.person('Lee Field', 'technician')
    const tech = await h.command('technician.save', { name: person.name, operatorId: person.id, branchId: branch.id })
    const van = await h.command('stock.location', { kind: 'van', name: 'West van', technicianId: tech.id })
    const filter = await h.command('service.save', { code: 'FILTER', name: 'Air filter', kind: 'material', unitPrice: '19.00', tax: 'FREE' })
    const setCount = (quantity: string) => h.command('stock.count', { locationId: van.id, serviceId: filter.id, quantity })
    await setCount('3')
    const customer = await h.command('customer.save', { name: 'West customer' })
    const site = await h.command('site.save', { customerId: customer.id, address: '12 West Street', branchId: branch.id })
    const book = async (title: string, quantity: string, start: string, end: string) => {
      const job = await h.command('job.create', { customerId: customer.id, siteId: site.id, title, lines: [{ description: filter.name, quantity, unitPrice: '19.00', serviceId: filter.id }] })
      const visit = await h.command('visit.book', { jobId: job.id, technicianId: tech.id, date, start, end })
      return { job, visit }
    }
    const first = await book('First filter job', '2', '09:00', '10:00')
    const second = await book('Second filter job', '1', '13:00', '14:00')

    const page = await context.newPage()
    await page.clock.setFixedTime(new Date(now))
    if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
    await gotoHarness(page, process.env.GLOVE_OPEN)
    await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
    if (new URL(page.url()).pathname === '/setup') {
      await page.getByRole('checkbox').check()
      await finishHarnessSetup(page)
    }
    await harnessRoute(page, `${origin}/api/glove/**`, async route => {
      const req = route.request(), url = new URL(req.url())
      const response = await h.request(url.pathname + url.search, { as: person.cookie, method: req.method(), ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(page, `${origin}/app`)
    const card = page.getByRole('region', { name: van.name, exact: true })
    const firstRow = card.locator('.parts').filter({ hasText: first.job.number })
    const secondRow = card.locator('.parts').filter({ hasText: second.job.number })
    await expect(firstRow).toContainText('Air filter × 2 — on board')
    await expect(secondRow).toContainText('All remaining parts on board')

    await context.setOffline(true)
    await expect(card.getByRole('status')).toHaveText('Parts readiness is unavailable')
    await expect(firstRow).toHaveCount(0)
    await context.setOffline(false)
    await expect(firstRow).toContainText('Air filter × 2 — on board')

    await person.run('visit.arrive', { visitId: first.visit.id, deviceTime: first.visit.startAt })
    await person.run('visit.capture', { visitId: first.visit.id, deviceTime: first.visit.startAt, kind: 'material', serviceId: filter.id, quantity: '1.5' })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(firstRow).toContainText('Air filter × 0.5 — on board')
    await expect(secondRow).toContainText('All remaining parts on board')

    await person.run('visit.complete', { visitId: first.visit.id, deviceTime: first.visit.endAt, summary: 'Filter work complete', signoff: { absentReason: 'Customer away' } })
    await setCount('0.5')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(firstRow).toHaveCount(0)
    await expect(secondRow).toContainText('short (0.5 available for this job)')
  } finally {
    try { await closeHarnessContext(context) } finally { await h.close() }
  }
})
