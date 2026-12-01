import { expect, test, type BrowserContext } from '@playwright/test'
import { action, deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness, reloadHarness } from './harness-route'
// @ts-expect-error The API harness runs the real Worker against fresh D1.
import { acceptedQuote, business, installation } from '../api/harness.mjs'

test('FIELD-007 an owner sets certification, a technician records two visits, and the owner reviews equipment and period totals', async ({ browser }) => {
  const h = await installation()
  const contexts: BrowserContext[] = []
  try {
    const b = await business(h)
    const condenser = await h.command('equipment.save', { siteId: b.site.id, type: 'AC condenser', serial: 'C-608' })
    const dates = ['2026-10-27', '2026-11-03']
    const visits = []
    for (const date of dates) {
      const quote = await acceptedQuote(h, b, `Condenser service ${date}`)
      const job = await b.dispatcher.run('job.create', { quoteId: quote.id, equipmentIds: [condenser.id] })
      visits.push(await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date, start: '09:00', end: '10:00' }))
    }

    const { context: deskContext, page: owner } = await deskPage(browser, h, 1440)
    contexts.push(deskContext)
    await gotoHarness(owner, `${origin}/app#team`)
    const tech = owner.locator('.technician-row').filter({ hasText: b.priya.name })
    const certification = tech.getByLabel('EPA 608 certification number', { exact: true })
    await expect(certification).toHaveValue('')
    await certification.fill('608-UNIV-0042')
    await action(owner, tech.getByRole('button', { name: 'Save certification', exact: true }))
    await reloadHarness(owner)
    await expect(certification).toHaveValue('608-UNIV-0042')

    const { context: phoneContext, page: phone } = await deskPage(browser, h, 390, b.priyaPerson.cookie, 'technician')
    contexts.push(phoneContext)
    for (const [index, visit] of visits.entries()) {
      await gotoHarness(phone, `${origin}/app?job=${visit.jobId}`)
      await phone.clock.setFixedTime(new Date(visit.startAt))
      await phone.getByRole('button', { name: 'Record arrival', exact: true }).click()
      await expect(phone.getByText(/^Arrival recorded at/)).toBeVisible()
      const equipment = phone.getByRole('region', { name: 'Equipment', exact: true })
      const [added, recovered] = index === 0 ? ['2.5', '0.5'] : ['0.75', '1.25']
      await equipment.getByLabel('Unit', { exact: true }).selectOption(condenser.id)
      const refrigerant = equipment.getByLabel('Refrigerant type', { exact: true })
      await expect(refrigerant).toHaveValue('')
      await refrigerant.fill('R-410A')
      await equipment.getByLabel('Added (lb)', { exact: true }).fill(added)
      await equipment.getByLabel('Recovered (lb)', { exact: true }).fill(recovered)
      await equipment.getByRole('button', { name: 'Record refrigerant', exact: true }).click()
      await expect(equipment.getByText(`R-410A · ${added} lb added · ${recovered} lb recovered`, { exact: true })).toBeVisible()
    }

    await gotoHarness(owner, `${origin}/app#customers`)
    await owner.getByRole('button', { name: b.customer.name, exact: true }).click()
    const equipment = owner.getByRole('region', { name: 'Equipment', exact: true })
    await equipment.getByRole('button', { name: 'Service history', exact: true }).click()
    await expect(equipment.getByText('Refrigerant on this unit: 3.25 lb added, 1.75 lb recovered')).toBeVisible()

    await gotoHarness(owner, `${origin}/app#reports`)
    await owner.getByLabel('Report', { exact: true }).selectOption('refrigerant')
    await owner.getByLabel('From', { exact: true }).fill(dates[0])
    await owner.getByLabel('To', { exact: true }).fill(dates[1])
    const totals = owner.getByRole('table', { name: 'Refrigerant totals', exact: true })
    await expect(totals.getByRole('row', { name: /Period total/ }).getByRole('cell')).toHaveText(['Period total', '3.25', '1.75'])
    const byEquipment = owner.getByRole('table', { name: 'Refrigerant by equipment', exact: true })
    await expect(byEquipment.getByRole('cell')).toHaveText(['AC condenser · Serial C-608', '3.25', '1.75'])
    const entries = owner.getByRole('table', { name: 'Refrigerant visit entries', exact: true })
    await expect(entries.getByRole('row', { name: /2026-10-27/ }).getByRole('cell')).toHaveText([dates[0], 'AC condenser · Serial C-608', 'R-410A', b.priya.name, '608-UNIV-0042', '2.5', '0.5'])
    await expect(entries.getByRole('row', { name: /2026-11-03/ }).getByRole('cell')).toHaveText([dates[1], 'AC condenser · Serial C-608', 'R-410A', b.priya.name, '608-UNIV-0042', '0.75', '1.25'])

    await owner.getByLabel('To', { exact: true }).fill(dates[0])
    await expect(totals.getByRole('row', { name: /Period total/ }).getByRole('cell')).toHaveText(['Period total', '2.5', '0.5'])
    await expect(entries.getByRole('row', { name: /2026-11-03/ })).toHaveCount(0)
    await owner.setViewportSize({ width: 390, height: 1050 })
    await expect(totals).toBeVisible()
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  } finally {
    try { await Promise.all(contexts.map(closeHarnessContext)) } finally { await h.close() }
  }
})
