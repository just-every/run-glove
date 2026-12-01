import { test, expect } from '@playwright/test'
import { action, deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness } from './harness-route'
// @ts-expect-error Production Worker and native sessions with a fake SMS provider.
import { installation } from '../api/harness.mjs'
// @ts-expect-error Shared five-visit fixture populated through the public doors.
import { readinessAt, readinessFixture } from '../fixtures/dispatch-readiness.mjs'

test('AGENT-002 dispatcher sees five visits and can follow each readiness action', async ({ browser }) => {
  const h = await installation()
  try {
    const f = await readinessFixture(h)
    const { context, page } = await deskPage(browser, h, 1440, f.dispatcher.cookie)
    try {
      await page.clock.setFixedTime(new Date(readinessAt))
      await gotoHarness(page, `${origin}/app#dispatch`)
      const panel = page.getByRole('region', { name: 'Ready for Tomorrow' })
      const row = (i: number) => panel.getByRole('listitem').filter({ hasText: f.booked[i].job.title })
      await expect(panel).toContainText('Monday, November 2, 2026')
      await expect(panel.getByRole('status')).toHaveText('2 of 5 visits ready')
      await expect(panel.getByRole('listitem')).toHaveCount(5)
      for (const i of [0, 1]) {
        await expect(row(i).getByText('Ready', { exact: true })).toBeVisible()
        await expect(row(i)).toContainText('Access confirmed')
        await expect(row(i)).toContainText('Customer confirmed this booking.')
      }
      await expect(row(2)).toContainText('Short on parts. Run capacitor')
      await expect(row(3)).toContainText('Awaiting reply about access')
      await expect(row(4)).toContainText(`${f.order.number} (sent)`)
      await expect(panel.getByText('Needs attention', { exact: true })).toHaveCount(3)
      await page.setViewportSize({ width: 390, height: 1050 })
      await panel.scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

      await row(2).getByRole('link', { name: 'Check stock for a transfer' }).click()
      await expect(page.getByRole('heading', { name: 'Stock', exact: true })).toBeVisible()
      await gotoHarness(page, `${origin}/app#dispatch`)
      await row(4).getByRole('link', { name: 'Review purchase orders' }).click()
      await expect(page.getByRole('heading', { name: 'Purchase orders', exact: true })).toBeVisible()
      await gotoHarness(page, `${origin}/app#dispatch`)
      await row(3).getByRole('link', { name: 'Follow up with customer' }).click()
      await expect(page).toHaveURL(new RegExp(`#jobs/${f.booked[3].job.id}$`))
      const { job } = f.booked[3]
      await expect(page.getByRole('heading', { name: `${job.number} · ${job.title}`, exact: true })).toBeVisible()

      await gotoHarness(page, `${origin}/app#dispatch`)
      await expect(panel.getByRole('status')).toHaveText('2 of 5 visits ready')
      await f.reply(3, 'CONFIRM')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(row(3)).toContainText('Customer confirmed this booking.')
      await expect(row(3)).toContainText('Awaiting reply about access')
      await action(page, row(3).getByRole('button', { name: 'Record access confirmed' }))
      await expect(panel.getByRole('status')).toHaveText('3 of 5 visits ready')
      await action(page, row(3).getByRole('button', { name: 'Mark awaiting reply' }))
      await expect(panel.getByRole('status')).toHaveText('2 of 5 visits ready')

      const visit = (await h.state()).visits.find((v: { id: string }) => v.id === f.booked[3].visit.id)
      const phone = f.booked[3].phone
      // Issue a fresh moved-booking notice before replying to it.
      await h.setTime('2026-11-01T21:30:00.000Z')
      await f.dispatcher.run('visit.change', { visitId: visit.id, version: visit.version, start: '11:30', end: '12:30', reason: 'Offer a later time' })
      await h.scheduled('2026-11-01T21:30:00.000Z')
      expect([...h.twilio.messages.values()].filter(m => m.to === phone)).toHaveLength(2)
      await f.reply(3, 'RESCHEDULE')
      await h.setTime(readinessAt)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(row(3)).toContainText('Customer asked to reschedule.')
      await row(3).getByRole('button', { name: 'Open visit' }).click()
      await expect(page.getByRole('heading', { name: job.title, exact: true })).toBeFocused()
    } finally {
      await closeHarnessContext(context)
    }
  } finally { await h.close() }
})
