import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, reloadHarness, restartHarness } from './harness-route'
import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
// @ts-expect-error Real Worker, D1 and native authenticated public doors.
import { installation } from '../api/harness.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
async function proof(page: Page, screen: string) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    if (process.env.GLOVE_SCREENSHOTS) {
      await mkdir(process.env.GLOVE_SCREENSHOTS, { recursive: true })
      await page.screenshot({ path: join(process.env.GLOVE_SCREENSHOTS, `${width}-due-offer-${screen}.png`), fullPage: true })
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
}

test('AGENT-007 and PLAN-010 dispatch offers suggested times, follows up once, and a customer chooses a remaining slot', async ({ browser }) => {
  const at = '2030-01-01T05:30:00.000Z'
  const h = await installation({ at })
  const context = await browser.newContext()
  try {
    await h.command('business.save', { name: 'Synthetic Glove Service', timezone: 'America/Chicago' })
    const service = await h.command('service.save', { code: 'synthetic-glove-1', name: 'Seasonal inspection', unitPrice: '100.00', tax: 'FREE' })
    const plan = await h.command('plan.save', { name: 'Seasonal Care', price: '200.00', termMonths: 12, includedVisits: 1, visitServiceId: service.id })
    const office = await h.person('Synthetic Browser Office', 'office')
    const dispatch = await h.person('Synthetic Browser Dispatcher', 'dispatcher')
    const branch = await h.command('branch.save', { name: 'East', timezone: 'America/New_York', prefix: 'EAST', zips: [] })
    const tech = await h.command('technician.save', { name: 'Synthetic private technician', branchId: branch.id })
    const customer = await h.command('customer.save', { name: 'Synthetic private member', billingAddress: 'Private billing address', contact: 'Private contact' })
    const site = await h.command('site.save', { customerId: customer.id, address: '12 Synthetic Street', accessNotes: 'Private gate code', branchId: branch.id })
    const agreement = await office.run('agreement.sell', { customerId: customer.id, siteId: site.id, planId: plan.id, via: 'phone', startDate: '2029-12-01' })
    const waiting = await h.command('customer.save', { name: 'Awaiting reply member' })
    const waitingSite = await h.command('site.save', { customerId: waiting.id, address: '23 Synthetic Street', branchId: branch.id })
    const waitingAgreement = await office.run('agreement.sell', { customerId: waiting.id, siteId: waitingSite.id, planId: plan.id, via: 'phone', startDate: '2029-12-01' })
    const other = await h.command('customer.save', { name: 'Synthetic other customer' })
    const otherSite = await h.command('site.save', { customerId: other.id, address: '99 Other Street', branchId: branch.id })
    const competing = await h.command('job.create', { customerId: other.id, siteId: otherSite.id, title: 'Private competing repair' })
    const slots = [
      { date: '2030-01-20', start: '09:00', end: '09:30', technicianId: tech.id },
      { date: '2030-01-20', start: '09:30', end: '10:00', technicianId: tech.id },
    ]
    const unanswered = await dispatch.run('agreement.offer', { agreementId: waitingAgreement.id, index: 0, slots })
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date(at))
    await page.setViewportSize({ width: 1440, height: 1000 })
    if (!process.env.GLOVE_OPEN) throw new Error('Private rer dev owner entry required.')
    await gotoHarness(page, process.env.GLOVE_OPEN)
    await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
    if (new URL(page.url()).pathname === '/setup') {
      await page.getByRole('checkbox').check()
      await finishHarnessSetup(page)
    }
    // Serve the built documents; forward API transport to the real isolated Worker.
    const transports: { path: string; search: string; authorization?: string; body: string | null }[] = []
    await harnessRoute(page, `${origin}/api/glove/**`, async route => {
      const req = route.request(), url = new URL(req.url()), authorization = req.headers()['authorization']
      transports.push({ path: url.pathname, search: url.search, authorization, body: req.postData() })
      const response = await h.request(url.pathname + url.search, { method: req.method(), as: url.pathname === '/api/glove/public/booking' ? '' : dispatch.cookie, headers: authorization ? { authorization } : {}, ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(page, `${origin}/app#dispatch`)
    const due = page.getByRole('region', { name: 'Due agreement visits', exact: true })
    const waitingOffers = due.getByRole('region', { name: 'Booking offers for Awaiting reply member visit 1', exact: true })
    await waitingOffers.getByRole('button', { name: 'Record as sent outside Glove', exact: true }).click()
    await expect(waitingOffers).toContainText('Recorded as sent outside Glove by Synthetic Browser Dispatcher')
    const offers = due.getByRole('region', { name: 'Booking offers for Synthetic private member visit 1', exact: true })
    await offers.getByText('Offer customer times', { exact: true }).click()
    await expect(offers.getByLabel('Offer date', { exact: true })).toHaveValue('2030-01-01')
    await offers.getByLabel('Offer date', { exact: true }).fill(slots[0].date)
    await offers.getByRole('button', { name: 'Suggest available times', exact: true }).click()
    const suggested = offers.getByRole('group', { name: 'Suggested times', exact: true })
    await expect(suggested.getByRole('checkbox')).toHaveCount(5)
    for (const choice of (await suggested.getByRole('checkbox').all()).slice(2)) await choice.uncheck()
    await offers.getByRole('button', { name: 'Create booking link', exact: true }).click()
    const field = offers.getByRole('textbox', { name: 'Booking link (shown once)', exact: true })
    await expect(field).toBeVisible()
    const href = await field.inputValue()
    const link = { token: new URLSearchParams(new URL(href).hash.slice(1)).get('token'), jobId: (await h.state()).bookingOffers.find((o: any) => o.id !== unanswered.id).jobId }
    await expect(due.getByText('Booking offer needs follow-up', { exact: true })).toHaveCount(0)
    const open = async () => {
      if (page.url() === href) await reloadHarness(page)
      else await gotoHarness(page, href)
      await expect(page.getByRole('heading', { name: 'Seasonal inspection', exact: true })).toBeVisible({ timeout: 30_000 })
    }
    await open()
    const region = page.getByRole('region', { name: 'Choose an included visit', exact: true })
    await expect(region).toContainText('12 Synthetic Street')
    await expect(region.getByRole('listitem')).toHaveCount(2)
    for (const item of await region.getByRole('listitem').all()) await expect(item).toContainText('America/New_York')
    await expect(region.getByRole('button', { name: 'Book 9:00 AM – 9:30 AM', exact: true })).toBeVisible()
    await expect(region.getByRole('button', { name: 'Book 9:30 AM – 10:00 AM', exact: true })).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/Private|Synthetic other customer|99 Other Street|Synthetic private member|Synthetic private technician/)
    expect(transports.at(-1)).toMatchObject({ path: '/api/glove/public/booking', search: '', authorization: `Bearer ${link.token}`, body: null })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await proof(page, 'open')
    await h.command('visit.book', { jobId: competing.id, ...slots[0] })
    await region.getByRole('button', { name: 'Book 9:00 AM – 9:30 AM', exact: true }).click()
    await expect(region.getByRole('alert')).toContainText('That slot is no longer available')
    await expect(region.getByRole('listitem')).toHaveCount(1)
    await expect(region.getByRole('button', { name: 'Book 9:30 AM – 10:00 AM', exact: true })).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/Private competing|Synthetic other customer|99 Other Street/)
    expect((await h.state()).visits.filter((v: any) => v.jobId === link.jobId)).toHaveLength(0)
    await proof(page, 'remaining')
    // Another booking consumes the last offer after it was displayed.
    const competingAgain = await h.command('job.create', { customerId: other.id, siteId: otherSite.id, title: 'Private second repair' })
    const occupied = await h.command('visit.book', { jobId: competingAgain.id, ...slots[1] })
    await region.getByRole('button', { name: 'Book 9:30 AM – 10:00 AM', exact: true }).click()
    await expect(region.getByRole('button', { name: /^Book / })).toHaveCount(0)
    await expect(region).toContainText(/Contact the business for more times; your included visit remains due/)
    expect((await h.request('/api/glove/due-visits').then((r: Response) => r.json())).visits.find((v: any) => v.agreementId === agreement.id).booked).toBe(false)
    await proof(page, 'no-open-times')
    await restartHarness(h)
    await open()
    await expect(region).toContainText('your included visit remains due')
    await h.command('visit.cancel', { visitId: occupied.id, version: occupied.version, reason: 'Customer can choose the reopened time' })
    await open()
    await region.getByRole('button', { name: 'Book 9:30 AM – 10:00 AM', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Your visit is booked', exact: true })).toBeVisible()
    await expect(region.getByRole('status')).toContainText('9:30 AM – 10:00 AM (America/New_York)')
    expect((await h.state()).visits.filter((v: any) => v.jobId === link.jobId)).toHaveLength(1)
    await proof(page, 'booked')
    await reloadHarness(page)
    await expect(page.getByRole('alert')).toContainText('This booking link is unavailable')
    await expect(page.getByRole('button', { name: /^Book / })).toHaveCount(0)
    await h.setTime('2030-01-03T05:30:00Z')
    await page.clock.setFixedTime(new Date('2030-01-03T05:30:00Z'))
    await gotoHarness(page, `${origin}/app#dispatch`)
    const flags = due.getByText('Booking offer needs follow-up', { exact: true })
    await expect(flags).toHaveCount(1)
    const followUpRow = due.getByRole('listitem').filter({ hasText: 'Booking offer needs follow-up' })
    await expect(followUpRow).toContainText('Awaiting reply member')
    await expect(followUpRow).toContainText('Awaiting booking')
  } finally {
    await closeHarnessContext(context)
    await h.close()
  }
})
