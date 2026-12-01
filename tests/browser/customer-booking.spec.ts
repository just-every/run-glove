import { expect, test } from '@playwright/test'
import { closeHarnessContext, gotoHarness, harnessRoute } from './harness-route'
import { action, deskPage, origin } from './desk-fixture'
// @ts-expect-error Real production Worker, D1, native sessions and public HTTP doors.
import { installation } from '../api/harness.mjs'

const publicPath = '/api/glove/public/booking'

test('BOOK-002 customers choose a no-deposit service and book live capacity exactly once', async ({ browser }) => {
  const at = '2030-01-02T15:00:00Z'
  const h = await installation({ at })
  let desk: Awaited<ReturnType<typeof deskPage>> | undefined
  const guest = await browser.newContext({ viewport: { width: 390, height: 850 } })
  try {
    await h.command('business.save', { name: 'Pacheco HVAC', timezone: 'America/Chicago' })
    const service = await h.command('service.save', { code: 'TUNE', name: 'AC tune-up', unitPrice: '149.00', requiredSkills: ['hvac'] })
    const deposit = await h.command('service.save', { code: 'INSTALL', name: 'New installation', unitPrice: '2800.00' })
    const publishedDeposit = await h.command('service.onlineBooking', { id: deposit.id, version: deposit.version, enabled: true })
    await h.command('service.deposit', { serviceId: deposit.id, version: publishedDeposit.version, deposit: { kind: 'amount', value: '50.00' } })
    await h.command('service.save', { code: 'PRIVATE', name: 'Desk-only repair', unitPrice: '89.00' })
    const qualified = await h.command('technician.save', { name: 'Luis Ortega', skills: ['hvac'], zips: ['78701'], hours: [
      { day: 'wed', start: '09:00', end: '10:00' }, { day: 'thu', start: '10:00', end: '11:00' },
    ] })
    await h.command('technician.save', { name: 'Unqualified technician', skills: ['electrical'], zips: ['78701'] })
    await h.command('technician.save', { name: 'Out-of-area technician', skills: ['hvac'], zips: ['78744'] })
    const customer = await h.command('customer.save', { name: 'Existing customer' })
    const site = await h.command('site.save', { customerId: customer.id, address: '12 Service St, Austin TX 78701' })
    const repair = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: 'Existing repair' })

    desk = await deskPage(browser, h, 1440)
    const ownerPage = desk.page
    await ownerPage.clock.setFixedTime(new Date(at))
    await gotoHarness(ownerPage, `${origin}/app#team`)
    await ownerPage.getByLabel('Service to configure').selectOption(service.id)
    await ownerPage.getByLabel('Publish online without a deposit').check()
    await ownerPage.getByLabel('Visit length in minutes').fill('60')
    await action(ownerPage, ownerPage.getByRole('button', { name: 'Save online booking settings' }))
    await expect(ownerPage.getByRole('link', { name: 'public booking page' })).toHaveAttribute('href', '/book')

    const page = await guest.newPage()
    const reserveStatuses: number[] = []
    const reserveSubmissions: string[] = []
    let retryTogether = false
    await harnessRoute(page, `${origin}${publicPath}/**`, async route => {
      const req = route.request(), url = new URL(req.url())
      expect(req.headers().authorization).toBeUndefined()
      expect(req.headers().cookie).toBeUndefined()
      expect(url.search).toBe('')
      const send = () => h.request(url.pathname + url.search, {
        method: req.method(), as: '', ...(req.postData() ? { body: req.postDataJSON(), headers: { origin: req.headers().origin === origin ? h.origin : 'https://wrong.example' } } : {}),
      })
      const responses = retryTogether && url.pathname.endsWith('/reserve') ? await Promise.all([send(), send()]) : [await send()]
      if (url.pathname.endsWith('/reserve')) reserveStatuses.push(...responses.map(r => r.status))
      const [response, replay] = responses
      const body = Buffer.from(await response.arrayBuffer())
      expect(body.toString()).not.toMatch(/Luis Ortega|Out-of-area technician|Unqualified technician|Existing customer|Existing repair|technicianId/)
      if (url.pathname.endsWith('/reserve')) reserveSubmissions.push(req.postDataJSON().submissionId)
      if (replay) {
        expect(Buffer.from(await replay.arrayBuffer())).toEqual(body)
        retryTogether = false
        // Lose the browser response after the real Worker has committed.
        await route.abort()
        return
      }
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body })
    })

    await gotoHarness(page, `${origin}/book`)
    const booking = page.getByRole('region', { name: 'Book a service visit' })
    const serviceSelect = booking.getByLabel('Service', { exact: true })
    await expect(serviceSelect.getByRole('option')).toHaveText(['Choose a service', 'AC tune-up'])
    await serviceSelect.selectOption({ label: 'AC tune-up' })
    const address = '15 New Customer Ave, Austin TX 78701'
    await booking.getByLabel('Service address').fill(address)
    await booking.getByLabel('Visit date').fill('2030-01-09')
    const before = await h.state()
    await booking.getByRole('button', { name: 'Check availability' }).click()
    await expect(booking.getByRole('radio')).toHaveCount(1)
    await expect(booking.getByRole('radio', { name: '9:00 AM – 10:00 AM' })).toBeVisible()
    await expect(booking).not.toContainText('Luis Ortega')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await h.state()).toEqual(before)
    const lookup = { address, date: '2030-01-09', serviceId: deposit.id }
    const privateService = await h.request(`${publicPath}/availability`, { method: 'POST', as: '', body: lookup })
    expect(privateService.status).toBe(404)
    const crossOrigin = await h.request(`${publicPath}/availability`, { method: 'POST', as: '', headers: { origin: 'https://wrong.example' }, body: { ...lookup, serviceId: service.id } })
    expect(crossOrigin.status).toBe(403)

    await h.command('visit.book', { jobId: repair.id, technicianId: qualified.id, date: lookup.date, start: '09:00', end: '10:00' })
    const full = await h.state()
    await booking.getByRole('radio', { name: '9:00 AM – 10:00 AM' }).check()
    await booking.getByLabel('Name', { exact: true }).fill('Ellen Brooks')
    await booking.getByLabel('Email', { exact: true }).fill('ellen@example.test')
    await booking.getByRole('button', { name: 'Book visit' }).click()
    await expect(booking.getByRole('alert')).toHaveText(/arrival window is no longer available/)
    await expect(booking.getByRole('status')).toHaveText(/No arrival windows are available/)
    expect(reserveStatuses).toEqual([409])
    expect(await h.state()).toEqual(full)

    await booking.getByLabel('Visit date').fill('2030-01-10')
    await booking.getByRole('button', { name: 'Check availability' }).click()
    await expect(booking.getByRole('radio')).toHaveCount(1)
    await booking.getByRole('radio', { name: '10:00 AM – 11:00 AM' }).check()
    retryTogether = true
    await booking.getByRole('button', { name: 'Book visit' }).click()
    await expect(booking.getByRole('alert')).toContainText('Retry this booking')
    await expect(booking.getByLabel('Visit date')).toBeDisabled()
    await expect(booking.getByLabel('Email', { exact: true })).toBeDisabled()
    await booking.getByRole('button', { name: 'Retry booking' }).click()
    await expect(booking.getByRole('heading', { name: 'Your visit is booked' })).toBeVisible()
    await expect(booking.getByRole('status')).toContainText('Arrival window 10:00 AM – 11:00 AM (America/Chicago)')
    expect(reserveStatuses.slice(1, 3).sort()).toEqual([200, 201])
    expect(reserveStatuses[3]).toBe(200)
    expect(reserveSubmissions[1]).not.toBe(reserveSubmissions[0])
    expect(reserveSubmissions[2]).toBe(reserveSubmissions[1])

    const state = await h.state()
    const jobs = state.jobs.filter((j: any) => j.title === service.name)
    expect(jobs).toHaveLength(1)
    const [job] = jobs
    const visits = state.visits.filter((v: any) => v.jobId === job.id)
    expect(visits).toHaveLength(1)
    expect(visits[0]).toMatchObject({ technicianId: qualified.id, arrivalWindow: { start: '10:00', end: '11:00' } })
    expect(state.sites.find((s: any) => s.id === job.siteId).address).toBe(address)
    expect(state.notices.filter((n: any) => n.visitId === visits[0].id && n.message.includes('arrange the customer confirmation'))).toHaveLength(1)
    expect(state.payments).toEqual(before.payments)
    await gotoHarness(ownerPage, `${origin}/app#dispatch`)
    await ownerPage.getByLabel('Day', { exact: true }).fill('2030-01-10')
    const board = ownerPage.getByRole('region', { name: 'Board', exact: true })
    const card = board.getByRole('button', { name: new RegExp(`${job.number} AC tune-up, Luis Ortega, .*10:00 to 11:00`) })
    await expect(card).toBeVisible()
    await expect(card).toHaveCount(1)
  } finally {
    try { await Promise.all([closeHarnessContext(guest), ...(desk ? [closeHarnessContext(desk.context)] : [])]) }
    finally { await h.close() }
  }
})
