import { test, expect } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, reloadHarness } from './harness-route'
// @ts-expect-error The real installation harness is a JavaScript fixture.
import { business, installation } from '../api/harness.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'

test('AGENT-003 Dispatch prepares and independently approves a named branch warehouse move', async ({ browser }) => {
  test.setTimeout(90_000)
  const date = '2026-10-22', at = `${date}T10:20:00.000Z`
  const h = await installation({ at })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  try {
    const b = await business(h, { timezone: 'UTC' })
    const branch = await h.command('branch.save', { name: 'East', prefix: 'EAS', timezone: 'UTC', zips: [] })
    await h.command('branch.limit', { operatorId: b.dispatcher.id, branchId: branch.id })
    const tech = await h.command('technician.save', { name: 'East technician', branchId: branch.id })
    const customer = await h.command('customer.save', { name: 'East customer' })
    const site = await h.command('site.save', { customerId: customer.id, address: '12 East Street', branchId: branch.id })
    const part = await h.command('service.save', { kind: 'material', code: 'HEATER-50', name: '50-gallon heater', unitCost: '300.00', unitPrice: '450.00' })
    const job = await b.dispatcher.run('job.create', { customerId: customer.id, siteId: site.id, title: 'Backordered heater install' })
    const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: tech.id, date, start: '11:00', end: '12:00' })

    await page.clock.install({ time: new Date(at) })
    if (!process.env.GLOVE_OPEN) throw new Error('A private owner entry from rer dev is required.')
    try { await gotoHarness(page, process.env.GLOVE_OPEN); await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev')) }
    catch { throw new Error('Owner entry failed; obtain a fresh entry privately.') }
    if (new URL(page.url()).pathname === '/setup') { await page.getByRole('checkbox').check(); await finishHarnessSetup(page) }

    let as = h.owner()
    await harnessRoute(page, `${origin}/api/glove/**`, async route => {
      const request = route.request(), url = new URL(request.url())
      const res = await h.request(url.pathname + url.search, { as, method: request.method(), ...(request.postData() ? { body: JSON.parse(request.postData()!) } : {}) })
      await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) })
    })
    await gotoHarness(page, `${origin}/app#stock`)
    const newLocation = page.getByRole('form', { name: 'Add a van or warehouse' })
    await newLocation.getByLabel('Kind').selectOption('warehouse')
    await newLocation.getByLabel('Branch').selectOption(branch.id)
    await newLocation.getByLabel('Location name').fill('East warehouse')
    await newLocation.getByRole('button', { name: 'Add location' }).click()
    await expect(page.getByText('Warehouse · East')).toBeVisible()
    const warehouse = (await h.state()).stock.find((l: { name: string }) => l.name === 'East warehouse')
    const count = (quantity: string) => b.office.run('stock.count', { locationId: warehouse.id, serviceId: part.id, quantity })
    await count('1')
    await b.office.run('po.save', { jobId: job.id, locationId: warehouse.id, supplier: 'Supply house', lines: [{ serviceId: part.id, quantity: '1' }] })

    as = b.dispatcher.cookie
    await gotoHarness(page, `${origin}/app#dispatch`)
    await reloadHarness(page)
    const watch = page.getByRole('region', { name: 'Visits waiting on parts' })
    await expect(watch.getByText(/11:15 AM – 12:15 PM\. Parts available for pickup at East warehouse/)).toBeVisible()
    await watch.getByRole('button', { name: 'Prepare stocked move' }).click()
    const proposal = page.getByRole('region', { name: 'Agent-prepared dispatch proposal' })
    await expect(proposal.getByText('Warehouse pickup at East warehouse')).toBeVisible()
    await expect(proposal.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
    expect((await h.state()).visits.find((v: { id: string }) => v.id === visit.id)).toEqual(visit)

    as = h.owner()
    await reloadHarness(page)
    await page.getByLabel('Branch', { exact: true }).selectOption(branch.id)
    await count('0')
    await proposal.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(proposal.getByRole('alert')).toContainText('The proposed location no longer has enough parts.')
    expect((await h.state()).visits.find((v: { id: string }) => v.id === visit.id)).toEqual(visit)

    await count('1')
    await proposal.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(proposal).toHaveCount(0)
    await expect(watch.getByText('Approved stocked slot backed by East warehouse.')).toBeVisible()
    expect((await h.state()).visits.find((v: { id: string }) => v.id === visit.id)).toMatchObject({ technicianId: tech.id, local: { date, start: '11:15', end: '12:15' } })
  } finally {
    try { await closeHarnessContext(context) } finally { await h.close() }
  }
})
