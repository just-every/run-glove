import { test, expect } from '@playwright/test'
import { action, deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness, reloadHarness, unrouteHarness } from './harness-route'
// @ts-expect-error Native Worker, sessions and D1 public-door fixture.
import { installation, business, assertTrail } from '../api/harness.mjs'
// @ts-expect-error Existing approved service invoice fixture.
import { paidInvoice } from '../fixtures/payment-journey.mjs'

test('PLAN-002 Office records maintenance plan acceptance once and takes cash when a customer declines', async ({ browser }) => {
  const h = await installation({ at: '2026-11-09T12:00:00Z' })
  const desks: Awaited<ReturnType<typeof deskPage>>[] = []
  try {
    const b = await business(h, { currency: 'USD' })
    const serviceSite = await h.command('site.save', { customerId: b.customer.id, address: '24 Service Lane' })
    const offer = await h.command('plan.save', { name: 'Comfort Club', price: '228.00', termMonths: 12, includedVisits: 2, visitServiceId: b.service.id, repairDiscountPercent: '15' })
    const accepted = await paidInvoice(h, { ...b, site: serviceSite }, '2026-10-20')
    const declined = await paidInvoice(h, b, '2026-10-21')

    for (const width of [1440, 390]) {
      const desk = await deskPage(browser, h, width, b.office.cookie)
      desks.push(desk)
      await gotoHarness(desk.page, `${origin}/app#invoices/${accepted.id}`)
      const enrollment = desk.page.getByRole('region', { name: 'Maintenance plan enrollment' })
      await expect(enrollment).toContainText(serviceSite.address)
      await enrollment.getByLabel('Maintenance plan', { exact: true }).selectOption(offer.id)
      await expect(enrollment).toContainText('$228.00 for 12 months · 2 included visits')
      await expect(enrollment.getByRole('button', { name: 'Record plan acceptance' })).toBeDisabled()
      await enrollment.getByRole('checkbox', { name: 'Customer accepted this plan' }).check()
    }
    // Two checkout tabs can submit separate commands for the same acceptance.
    const results = await Promise.all(desks.map(({ page }) => action(page, page.getByRole('button', { name: 'Record plan acceptance' }))))
    expect(results[0].id).toBe(results[1].id)
    const agreements = async () => (await h.request(`/api/glove/agreements?customerId=${b.customer.id}`, { as: b.office.cookie }).then(r => r.json())).agreements
    const enrolled = await agreements()
    expect(enrolled).toHaveLength(1)
    expect(enrolled[0]).toMatchObject({
      id: results[0].id, invoiceId: accepted.id, customerId: b.customer.id, siteId: serviceSite.id, planId: offer.id,
      via: 'invoice checkout', soldBy: { id: b.office.id, role: 'office' },
      entitlements: { included: 2, left: 2, used: 0, due: ['2026-11-09', '2027-05-09'] },
    })
    const { activity } = await assertTrail(h, ['agreement.sold'])
    expect(activity.filter((e: { kind: string }) => e.kind === 'agreement.sold')).toHaveLength(1)

    const [desktop, phone] = desks
    await reloadHarness(desktop.page)
    await expect(desktop.page.getByRole('region', { name: 'Payments and balance' }).getByRole('link', { name: offer.name })).toHaveAttribute('href', `/document?kind=agreement&id=${enrolled[0].id}`)

    await gotoHarness(phone.page, `${origin}/app#invoices/${declined.id}`)
    const payments = phone.page.getByRole('region', { name: 'Payments and balance' })
    await payments.getByLabel('Maintenance plan', { exact: true }).selectOption(offer.id)
    await payments.getByRole('button', { name: 'Continue without a plan' }).click()
    await expect(payments).toContainText('Continuing without a maintenance plan.')
    for (const [page, invoice, reference] of [[desktop.page, accepted, 'Cash receipt A'], [phone.page, declined, 'Cash receipt B']] as const) {
      const panel = page.getByRole('region', { name: 'Payments and balance' })
      await panel.getByLabel('Payment method', { exact: true }).selectOption('cash')
      await panel.getByLabel('Payment amount', { exact: true }).fill(invoice.revisions[0].totals.total)
      await panel.getByLabel('Receipt or check reference', { exact: true }).fill(reference)
      const payment = await action(page, panel.getByRole('button', { name: 'Record payment', exact: true }))
      expect(payment).toMatchObject({ invoiceId: invoice.id, method: 'cash', reference })
      await expect(panel).toContainText('Amount due $0.00')
    }
    expect(await agreements()).toEqual(enrolled)
  } finally {
    for (const { page, context } of desks) {
      await unrouteHarness(page)
      await closeHarnessContext(context)
    }
    await h.close()
  }
})
