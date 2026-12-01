import { expect, test } from '@playwright/test'
import { action, deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness, harnessRoute, reloadHarness } from './harness-route'

test('COST-004 saves 4 estimated labor hours and compares 4.5 logged hours after reload', async ({ browser }) => {
  // @ts-expect-error Production Worker with native sessions and persistent D1.
  const { installation, business } = await import('../api/harness.mjs')
  const h = await installation({ at: '2026-11-04T21:00:00Z' })
  try {
    const b = await business(h)
    const job = await b.dispatcher.run('job.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Labor estimate visit' })
    await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-11-05', start: '08:00', end: '12:30' })
    const { context, page } = await deskPage(browser, h, 1440, b.dispatcher.cookie)
    try {
      await gotoHarness(page, `${origin}/app#jobs/${job.id}`)
      const costing = page.getByRole('region', { name: 'Estimate and actual', exact: true })
      const row = (name: string) => costing.getByRole('row', { name, exact: true })
      await expect(row('Estimated labor hours Not set')).toBeVisible()
      await costing.getByLabel('Labor estimate (hours)', { exact: true }).fill('4')
      await action(page, costing.getByRole('button', { name: 'Save labor estimate', exact: true }))
      await expect(row('Estimated labor hours 4.0')).toBeVisible()
      await expect(row('Actual labor hours 0.0')).toBeVisible()

      const phone = await context.newPage()
      await phone.setViewportSize({ width: 390, height: 900 })
      await phone.clock.setFixedTime(new Date('2026-11-04T21:00:00Z'))
      await harnessRoute(phone, `${origin}/api/glove/**`, async route => {
        const req = route.request(), url = new URL(req.url())
        const response = await h.request(url.pathname + url.search, { as: b.priyaPerson.cookie, method: req.method(), ...(req.postData() ? { body: req.postDataJSON() } : {}) })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      })
      await gotoHarness(phone, `${origin}/app`)
      const clock = phone.getByRole('region', { name: 'Time', exact: true })
      await clock.getByRole('button', { name: 'Clock in', exact: true }).click()
      await expect(clock.getByRole('status')).toHaveText(/^On the clock since/)
      await phone.getByRole('button', { name: `${job.number} · ${job.title}` }).click()
      const timers = phone.getByRole('region', { name: 'Timers', exact: true })
      const stop = timers.getByRole('button', { name: 'Stop timer', exact: true })
      await timers.getByRole('button', { name: 'Start job timer', exact: true }).click()
      await expect(stop).toBeVisible()
      await phone.clock.setFixedTime(new Date('2026-11-05T01:30:00Z'))
      const stopped = phone.waitForResponse(response => response.url() === `${origin}/api/glove/commands` && response.request().postDataJSON()?.type === 'timer.stop')
      await stop.click()
      expect((await (await stopped).json()).ok).toBe(true)
      await expect(stop).toHaveCount(0)

      await page.setViewportSize({ width: 390, height: 1000 })
      await reloadHarness(page)
      await expect(row('Estimated labor hours 4.0')).toBeVisible()
      await expect(row('Actual labor hours 4.5')).toBeVisible()
      await expect(costing.getByRole('button', { name: 'Save labor estimate', exact: true })).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    } finally { await closeHarnessContext(context) }
  } finally { await h.close() }
})
