import { test, expect } from '@playwright/test'
import { deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness, unrouteHarness } from './harness-route'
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
      await expect(panel).toContainText('Monday, November 2, 2026 · 2 ready · 3 need attention')
      await expect(panel.getByRole('listitem')).toHaveCount(5)
      for (const i of [0, 1]) {
        await expect(row(i).getByText('Ready', { exact: true })).toBeVisible()
        await expect(row(i)).toContainText('Customer confirmed this booking.')
      }
      await expect(row(2)).toContainText('Short on parts. Run capacitor')
      await expect(row(3)).toContainText('Awaiting access confirmation')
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
      await expect(page.getByRole('heading', { name: f.booked[3].job.title, exact: true })).toBeVisible()

      await gotoHarness(page, `${origin}/app#dispatch`)
      await expect(panel).toContainText('2 ready · 3 need attention')
      await f.reply(3, 'CONFIRM')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(panel).toContainText('3 ready · 2 need attention')
    } finally {
      await unrouteHarness(page)
      await closeHarnessContext(context)
    }
  } finally { await h.close() }
})
