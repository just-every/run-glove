import { expect, test } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, reloadHarness } from './harness-route'
// @ts-expect-error Shared native Worker fixture is JavaScript.
import { acceptedQuote, business, installation } from '../api/harness.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

test('CUST-002 a technician opens the condenser history from an assigned visit after an offline reload at 390px', async ({ browser }) => {
  const h = await installation({ at: '2026-11-10T00:00:00Z' })
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, isMobile: true, hasTouch: true })
  const phone = await context.newPage()
  try {
    const b = await business(h)
    const manufacturerWarrantyUntil = inDays(30), laborWarrantyUntil = inDays(-30)
    const condenser = await b.office.run('equipment.save', {
      siteId: b.site.id, type: 'AC condenser', make: 'Trane', model: 'XR14', serial: 'C-7788',
      manufacturerWarrantyUntil, laborWarrantyUntil,
    })
    const furnace = await b.office.run('equipment.save', { siteId: b.site.id, type: 'Furnace', make: 'Carrier' })
    const otherSite = await h.command('site.save', { customerId: b.customer.id, address: '2 Other St' })
    const otherUnit = await b.office.run('equipment.save', { siteId: otherSite.id, type: 'Boiler', serial: 'OTHER-SITE-41' })
    await h.command('form.save', {
      name: 'Condenser inspection', equipmentTypes: ['AC condenser'],
      questions: [{ label: 'Suction pressure', type: 'reading', min: '110', max: '140', unit: 'psi', required: true }],
    })
    const quote = await acceptedQuote(h, b, 'Autumn condenser service')
    const oldJob = await b.dispatcher.run('job.create', { quoteId: quote.id, equipmentIds: [condenser.id] })
    const oldVisit = await b.dispatcher.run('visit.book', { jobId: oldJob.id, technicianId: b.priya.id, date: '2026-11-03', start: '09:00', end: '10:00' })
    await b.priyaPerson.run('visit.arrive', { visitId: oldVisit.id, deviceTime: '2026-11-03T09:00:00+11:00' })
    const inspection = oldJob.forms.find((f: { equipmentId: string }) => f.equipmentId === condenser.id)
    await b.priyaPerson.run('visit.capture', {
      visitId: oldVisit.id, deviceTime: '2026-11-03T09:10:00+11:00', kind: 'form',
      formId: inspection.id, answers: { [inspection.questions[0].id]: '152' },
    })
    for (const item of oldJob.checklist.filter((i: { required: boolean }) => i.required)) {
      await b.priyaPerson.run('visit.capture', { visitId: oldVisit.id, deviceTime: '2026-11-03T09:20:00+11:00', kind: 'checklist', itemId: item.id, result: 'done' })
    }
    await b.priyaPerson.run('visit.complete', {
      visitId: oldVisit.id, deviceTime: '2026-11-03T09:50:00+11:00',
      summary: 'Serviced the condenser', signoff: { absentReason: 'Customer out' },
    })

    const currentJob = await b.dispatcher.run('job.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Return trip' })
    await b.dispatcher.run('visit.book', { jobId: currentJob.id, technicianId: b.priya.id, date: '2026-11-10', start: '11:00', end: '12:00' })
    const otherJob = await b.dispatcher.run('job.create', { customerId: b.customer.id, siteId: otherSite.id, title: 'Other site boiler service' })
    const otherVisit = await b.dispatcher.run('visit.book', { jobId: otherJob.id, technicianId: b.tom.id, date: '2026-11-10', start: '11:00', end: '12:00' })
    await b.tomPerson.run('visit.capture', { visitId: otherVisit.id, deviceTime: '2026-11-10T11:00:00+11:00', kind: 'note', equipmentId: otherUnit.id, text: 'Other site boiler reading' })

    if (!process.env.GLOVE_OPEN) throw new Error('Private local owner entry required')
    await gotoHarness(phone, process.env.GLOVE_OPEN)
    await phone.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
    if (new URL(phone.url()).pathname === '/setup') {
      await phone.getByRole('checkbox').check()
      await finishHarnessSetup(phone)
    }
    const stateURL = `${origin}/api/glove/state`
    let offline = false
    await harnessRoute(phone, stateURL, async route => {
      if (offline) { await route.abort('internetdisconnected'); return }
      const response = await h.request('/api/glove/state', { as: b.priyaPerson.cookie })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(phone, `${origin}/app`)
    const assigned = phone.getByRole('button', { name: /Return trip/ })
    await expect(assigned).toBeVisible()
    await phone.waitForFunction(async () => {
      if (!navigator.serviceWorker.controller) return false
      const urls = ['/app', ...performance.getEntriesByType('resource')
        .filter(e => ['script', 'link', 'css'].includes((e as PerformanceResourceTiming).initiatorType) && new URL(e.name).origin === location.origin)
        .map(e => e.name)]
      const kept = await Promise.all(urls.map(url => caches.match(url, { cacheName: 'glove-shell-v1', ignoreVary: true })))
      return kept.every(response => response?.ok)
    }, undefined, { timeout: 15_000 })

    offline = true
    await context.setOffline(true)
    await reloadHarness(phone)
    await expect(phone.getByText(/^No signal: showing your day as of/)).toBeVisible()
    await assigned.click()
    const equipment = phone.getByRole('region', { name: 'Equipment', exact: true })
    await equipment.getByRole('button', { name: 'Service history for AC condenser Trane XR14 (C-7788)', exact: true }).click()
    const history = equipment.getByRole('region', { name: 'AC condenser Trane XR14 service history', exact: true })
    await expect(equipment.getByText(`Manufacturer warranty expiring ${manufacturerWarrantyUntil}`, { exact: true })).toBeVisible()
    await expect(equipment.getByText(`Labor warranty expired ${laborWarrantyUntil}`, { exact: true })).toBeVisible()
    await expect(history.getByText('Autumn condenser service')).toBeVisible()
    await expect(history.getByText('2026-11-03 Priya N. (completed)', { exact: true })).toBeVisible()
    await expect(history.getByText('Suction pressure: 152 psi — out of range 110–140 psi', { exact: true })).toBeVisible()
    await expect(phone.getByText(/Other site boiler|OTHER-SITE-41|2 Other St/)).toHaveCount(0)
    const cached = await phone.evaluate(() => localStorage.getItem('glove.day') ?? '')
    for (const record of [otherSite, otherUnit, otherJob, otherVisit]) expect(cached).not.toContain(record.id)

    await equipment.getByRole('button', { name: 'Service history for Furnace Carrier', exact: true }).click()
    await expect(history).toHaveCount(0)
    await expect(equipment.getByText('No service history available for this unit.', { exact: true })).toBeVisible()
  } finally {
    await closeHarnessContext(context)
    await h.close()
  }
})
