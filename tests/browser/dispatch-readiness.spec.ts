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

      await f.reply(4, 'RESCHEDULE')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(row(4)).toContainText('Customer asked to reschedule.')
      await row(4).getByRole('button', { name: 'Open visit' }).click()
      await expect(page.getByRole('heading', { name: f.booked[4].job.title, exact: true })).toBeFocused()

      // A page left open overnight: the day chosen yesterday holds until then, and the new day opens on itself.
      const day = page.getByLabel('Day', { exact: true }), chosen = new Date(Date.parse(readinessAt) - 3 * 86_400_000).toISOString().slice(0, 10)
      await day.fill(chosen)
      await gotoHarness(page, `${origin}/app#jobs`)
      await gotoHarness(page, `${origin}/app#dispatch`)
      await expect(day).toHaveValue(chosen)
      await page.clock.setFixedTime(new Date(Date.parse(readinessAt) + 86_400_000))
      await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')) })
      await expect(day).toHaveValue('2026-11-02')
      await gotoHarness(page, `${origin}/app#jobs`)
      await gotoHarness(page, `${origin}/app#dispatch`)
      await expect(day).toHaveValue('2026-11-02')
      await expect(page.locator('.day-title')).toContainText('Today')

      // A visit left over from Monday is offered from Thursday on, never on a day that has gone.
      await page.clock.setFixedTime(new Date('2026-11-05T14:00:00.000Z'))
      await gotoHarness(page, `${origin}/app#jobs`)
      await gotoHarness(page, `${origin}/app#dispatch`)
      await day.fill('2026-11-02')
      await page.getByRole('button', { name: new RegExp(`${f.booked[0].job.title}.*Nov 2`) }).first().click()
      await expect(page.getByRole('radio', { name: /^Rebook for Thu Nov 5/ })).toBeVisible()
      await expect(page.getByRole('radio', { name: /^Move to/ })).toHaveCount(0)

      // Their technician has left: no day of theirs is offered, and somebody else has to be chosen by name.
      const [{ technicianId }] = (await h.state()).visits.filter((visit: any) => visit.id === f.booked[0].visit.id)
      await h.command('technician.save', { ...(await h.state()).technicians.find((t: any) => t.id === technicianId), active: false })
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.getByRole('button', { name: 'Close visit', exact: true }).click()
      await page.getByRole('button', { name: new RegExp(`${f.booked[0].job.title}.*Nov 2`) }).first().click()
      await expect(page.getByRole('radio', { name: /^Rebook for/ })).toHaveCount(0)
      await expect(page.getByRole('radio', { name: /^Pick another time/ })).toBeChecked()
      await expect(page.getByLabel('Technician', { exact: true }).last()).toHaveValue('')
    } finally {
      await closeHarnessContext(context)
    }

    // The office makes a job but may not book it: it is told so before it fills in a booking, and the dispatcher is offered it.
    const { customerId, siteId } = f.booked[0].job
    await f.office.run('job.create', { customerId, siteId, title: 'Leaking valve', lines: [] })
    for (const [person, offered] of [[f.office, 0], [f.dispatcher, 1]] as const) {
      const desk = await deskPage(browser, h, 390, person.cookie)
      try {
        await gotoHarness(desk.page, `${origin}/app#dispatch`)
        const waiting = desk.page.getByRole('region', { name: /^Waiting to book/ })
        await expect(waiting.getByRole('listitem', { name: /Leaking valve/ })).toBeVisible()
        await expect(waiting.getByRole('button', { name: 'Book a visit', exact: true })).toHaveCount(offered)
        await expect(desk.page.getByRole('button', { name: 'Book visit', exact: true })).toHaveCount(offered)
        await expect(waiting.getByText('Ask a dispatcher or the owner to book the other jobs.')).toHaveCount(1 - offered)
      } finally {
        await closeHarnessContext(desk.context)
      }
    }
  } finally { await h.close() }
})
