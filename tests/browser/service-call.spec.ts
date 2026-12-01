import { test, expect } from '@playwright/test'
import { action, deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness, unrouteHarness } from './harness-route'
// @ts-expect-error The fixture drives production Worker commands with native sessions.
import { installation, business } from '../api/harness.mjs'

test('BOOK-005: log an inbound call, create its service job and book a visit once', async ({ browser }) => {
  const at = '2026-11-02T12:00:00.000Z', date = '2026-11-03'
  const h = await installation({ at })
  try {
    const b = await business(h)
    const { context, page } = await deskPage(browser, h, 1440, b.dispatcher.cookie)
    try {
      await page.clock.install({ time: new Date(at) })
      await gotoHarness(page, `${origin}/app#customers/${b.customer.id}`)
      const conversation = page.getByRole('region', { name: 'Customer conversation' })
      const summary = 'Kitchen sink is leaking\nUse the rear entrance'
      const title = 'Kitchen sink is leaking Use the rear entrance'
      await conversation.getByLabel('What was said (optional)', { exact: true }).fill(summary)
      const call = await action(page, conversation.getByRole('button', { name: 'Log call', exact: true }))
      const entry = conversation.getByRole('listitem').filter({ hasText: title })
      await entry.getByRole('button', { name: 'Create job from call' }).click()
      const form = entry.getByRole('form', { name: 'Service job from call' })
      await expect(form).toContainText(b.customer.name)
      await expect(form.getByLabel('What the call is for')).toHaveValue(title)
      await expect(form.getByLabel('Service call site')).toHaveValue(b.site.id)
      const job = await action(page, form.getByRole('button', { name: 'Create service call' }))
      expect(job).toMatchObject({ customerId: b.customer.id, siteId: b.site.id, quoteId: null, title, lines: [], serviceCall: { callId: call.id } })
      await expect(page).toHaveURL(new RegExp(`#jobs/${job.id}$`))
      await expect(page.getByText('Service call without a quote · prices are approved on its invoice')).toBeVisible()
      const jobConversation = page.getByRole('region', { name: 'Job conversation' })
      const original = jobConversation.getByRole('listitem').filter({ hasText: title })
      await expect(original).toContainText('Original call for this job')

      await gotoHarness(page, `${origin}/app#dispatch`)
      await page.getByLabel('Day', { exact: true }).fill(date)
      await page.getByRole('button', { name: 'Book visit', exact: true }).first().click()
      const booking = page.locator('form.book-form')
      await booking.getByLabel('Job', { exact: true }).selectOption(job.id)
      await booking.getByLabel('Technician', { exact: true }).selectOption(b.priya.id)
      await booking.getByLabel('Date', { exact: true }).fill(date)
      await booking.getByLabel('Starts', { exact: true }).fill('09:00')
      await booking.getByLabel('Ends', { exact: true }).fill('10:00')
      await booking.getByLabel('Arrival window from (optional)', { exact: true }).fill('08:00')
      await booking.getByLabel('Arrival window until (optional)', { exact: true }).fill('10:00')
      const visit = await action(page, booking.getByRole('button', { name: 'Book visit', exact: true }))
      expect(visit).toMatchObject({ jobId: job.id, technicianId: b.priya.id, status: 'booked', arrivalWindow: { start: '08:00', end: '10:00' } })
      await expect(page.getByRole('button', { name: new RegExp(`${job.number} ${title},`) })).toBeVisible()

      await gotoHarness(page, `${origin}/app#customers/${b.customer.id}`)
      await expect(entry.getByRole('button', { name: 'Create job from call' })).toHaveCount(0)
      const link = entry.getByRole('link', { name: `Open job ${job.number}` })
      await expect(link).toHaveAttribute('href', `#jobs/${job.id}`)
      await link.click()
      await expect(original).toContainText('Original call for this job')
      const refused = await b.dispatcher.run('job.create', { callId: call.id, siteId: b.site.id }, { error: 'DUPLICATE' })
      expect(refused.details.jobId).toBe(job.id)
      expect((await h.state()).jobs.map((row: { id: string }) => row.id)).toEqual([job.id])
    } finally {
      await unrouteHarness(page)
      await closeHarnessContext(context)
    }
  } finally { await h.close() }
})
