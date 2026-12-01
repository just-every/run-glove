import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { finishHarnessSetup, gotoHarness, reloadHarness } from './harness-route'
import type { Glove, Rec } from '../../src/ui/api'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

async function readState(page: Page): Promise<Glove> {
  const response = await page.request.get(`${origin}/api/glove/state`)
  expect(response.status()).toBe(200)
  return response.json()
}

async function command(context: BrowserContext, type: string, payload: object): Promise<Rec> {
  const response = await context.request.post(`${origin}/api/glove/commands`, {
    headers: { origin }, data: { commandId: crypto.randomUUID(), type, payload },
  })
  const body = await response.json()
  expect(body.ok, `${type}: ${body.error?.code ?? response.status()}`).toBe(true)
  return body.result
}

test('CUST-002 a technician opens the condenser history from an assigned visit after an offline reload at 390px', async ({ browser }) => {
  const ownerContext = await browser.newContext()
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } })
  const otherContext = await browser.newContext()
  try {
    const owner = await ownerContext.newPage()
    const entry = process.env.GLOVE_OPEN
    if (!entry) throw new Error('Private local owner entry required')
    await gotoHarness(owner, entry)
    await owner.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
    if (new URL(owner.url()).pathname === '/setup') {
      await owner.getByRole('checkbox').check()
      await finishHarnessSetup(owner)
    }
    if (!(await readState(owner)).business.length) {
      await command(ownerContext, 'business.save', { name: 'Glove service company', currency: 'AUD', timezone: 'Australia/Sydney' })
    }

    const tag = crypto.randomUUID().slice(0, 8)
    const key = new URLSearchParams(new URL(entry).hash.slice(1)).get('rer-dev')
    async function technician(phoneContext: BrowserContext, name: string, alias: string) {
      const email = `${alias}-${tag}@dev.localhost`
      const invitation = await owner.request.post(`${origin}/auth/invite`, {
        headers: { origin }, data: { email, displayName: name, role: 'member' },
      })
      expect(invitation.status()).toBe(202)
      const person = (await readState(owner)).operators.find(operator => operator.email === email)!
      await command(ownerContext, 'role.set', { operatorId: person.id, role: 'technician' })
      const tech = await command(ownerContext, 'technician.save', { name, operatorId: person.id })
      expect((await phoneContext.request.post(`${origin}/__dev/key`, { headers: { origin }, data: { key } })).ok()).toBe(true)
      const signIn = await phoneContext.request.get(`${origin}/auth/dev/enter?as=${encodeURIComponent(email)}&returnTo=%2Fapp`, { maxRedirects: 0 })
      expect(signIn.status()).toBe(303)
      return tech
    }
    const priya = await technician(context, 'Priya N.', 'equipment-history-priya')
    const tom = await technician(otherContext, 'Tom R.', 'equipment-history-tom')
    const customer = await command(ownerContext, 'customer.save', { name: `Equipment history customer ${tag}` })
    const site = await command(ownerContext, 'site.save', { customerId: customer.id, address: '14 Service St' })
    const otherSite = await command(ownerContext, 'site.save', { customerId: customer.id, address: '2 Other St' })
    const manufacturerWarrantyUntil = inDays(30), laborWarrantyUntil = inDays(-30)
    const condenser = await command(ownerContext, 'equipment.save', {
      siteId: site.id, type: 'AC condenser', make: 'Trane', model: 'XR14', serial: 'C-7788',
      manufacturerWarrantyUntil, laborWarrantyUntil,
    })
    await command(ownerContext, 'equipment.save', { siteId: site.id, type: 'Furnace', make: 'Carrier' })
    const otherUnit = await command(ownerContext, 'equipment.save', { siteId: otherSite.id, type: 'Boiler', serial: 'OTHER-SITE-41' })
    const form = await command(ownerContext, 'form.save', {
      name: 'Condenser inspection', equipmentTypes: ['AC condenser'],
      questions: [{ label: 'Suction pressure', type: 'reading', min: '110', max: '140', unit: 'psi', required: true }],
    })
    const oldDate = inDays(-7), currentDate = inDays(0)
    const oldJob = await command(ownerContext, 'job.create', {
      customerId: customer.id, siteId: site.id, title: 'Autumn condenser service', equipmentIds: [condenser.id],
    })
    const oldVisit = await command(ownerContext, 'visit.book', {
      jobId: oldJob.id, technicianId: priya.id, date: oldDate, start: '09:00', end: '10:00',
    })
    const deviceTime = (minutes: number) => new Date(Date.parse(oldVisit.startAt) + minutes * 60_000).toISOString()
    await command(context, 'visit.arrive', { visitId: oldVisit.id, deviceTime: deviceTime(0) })
    const inspection = oldJob.forms.find((f: { formId: string; equipmentId: string }) => f.formId === form.id && f.equipmentId === condenser.id)
    await command(context, 'visit.capture', {
      visitId: oldVisit.id, deviceTime: deviceTime(10), kind: 'form',
      formId: inspection.id, answers: { [inspection.questions[0].id]: '152' },
    })
    await command(context, 'visit.complete', {
      visitId: oldVisit.id, deviceTime: deviceTime(50), summary: 'Serviced the condenser', signoff: { absentReason: 'Customer out' },
    })

    const currentJob = await command(ownerContext, 'job.create', { customerId: customer.id, siteId: site.id, title: 'Return trip' })
    await command(ownerContext, 'visit.book', { jobId: currentJob.id, technicianId: priya.id, date: currentDate, start: '11:00', end: '12:00' })
    const otherJob = await command(ownerContext, 'job.create', {
      customerId: customer.id, siteId: otherSite.id, title: 'Other site boiler service', equipmentIds: [otherUnit.id],
    })
    const otherVisit = await command(ownerContext, 'visit.book', { jobId: otherJob.id, technicianId: tom.id, date: currentDate, start: '11:00', end: '12:00' })
    const otherCapture = await command(otherContext, 'visit.capture', {
      visitId: otherVisit.id, deviceTime: otherVisit.startAt, kind: 'note', equipmentId: otherUnit.id, text: 'Other site boiler reading',
    })

    const phone = await context.newPage()
    await gotoHarness(phone, `${origin}/app`)
    expect((await readState(phone)).actor).toMatchObject({ id: priya.operatorId, role: 'technician' })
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
    await expect(history.getByText(`${oldDate} Priya N. (completed)`, { exact: true })).toBeVisible()
    await expect(history.getByText('Suction pressure: 152 psi — out of range 110–140 psi', { exact: true })).toBeVisible()
    await expect(phone.getByText(/Other site boiler|OTHER-SITE-41|2 Other St/)).toHaveCount(0)
    const cached = await phone.evaluate(() => localStorage.getItem('glove.day') ?? '')
    expect(JSON.parse(cached).actorId).toBe(priya.operatorId)
    for (const record of [otherSite, otherUnit, otherJob, otherVisit, otherCapture]) expect(cached).not.toContain(record.id)

    await equipment.getByRole('button', { name: 'Service history for Furnace Carrier', exact: true }).click()
    await expect(history).toHaveCount(0)
    await expect(equipment.getByText('No service history available for this unit.', { exact: true })).toBeVisible()
  } finally {
    await Promise.all([ownerContext.close(), context.close(), otherContext.close()])
  }
})
