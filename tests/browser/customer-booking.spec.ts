import { test, expect } from '@playwright/test'
import { deskPage, origin, phoneScreen } from './desk-fixture'
import { closeHarnessContext, gotoHarness, harnessRoute } from './harness-route'
// @ts-expect-error Real Worker, D1 and native authenticated public doors.
import { installation } from '../api/harness.mjs'

test('BOOK-002 customer catalogue books a no-deposit service exactly once into live, qualified Dispatch capacity', async ({ browser }) => {
  const h = await installation({ at: '2030-01-01T12:00:00.000Z' })
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } })
  let desk: Awaited<ReturnType<typeof deskPage>> | undefined
  try {
    await h.command('business.save', { name: 'Harbour Service', timezone: 'America/Chicago' })
    const service = await h.command('service.save', { code: 'TUNE-UP', name: 'Seasonal tune-up', unitPrice: '125.00', tax: 'FREE', requiredSkills: ['hvac'] })
    const depositService = await h.command('service.save', { code: 'INSTALL', name: 'Deposit installation', unitPrice: '500.00', tax: 'FREE' })
    await h.command('service.save', { code: 'PRIVATE', name: 'Unpublished service', unitPrice: '100.00' })
    const published = await h.command('service.onlineBooking', { id: service.id, version: service.version, enabled: true })
    const depositPublished = await h.command('service.onlineBooking', { id: depositService.id, version: depositService.version, enabled: true })
    await h.command('service.deposit', { serviceId: depositService.id, version: depositPublished.version, deposit: { kind: 'amount', value: '50.00' } })

    const hours = ['wed', 'thu'].map(day => ({ day, start: '08:00', end: '10:00' }))
    const qualified = await h.command('technician.save', { name: 'Qualified technician', skills: ['hvac'], zips: ['78701'], hours })
    await h.command('technician.save', { name: 'Wrong trade', skills: ['plumbing'], zips: ['78701'] })
    await h.command('technician.save', { name: 'Wrong service area', skills: ['hvac'], zips: ['78702'] })
    const fullDate = '2030-01-02', openDate = '2030-01-03'
    const address = '12 Synthetic Avenue, Austin, TX', zip = '78701'
    const competingAddress = '99 Other Street, Austin, TX'
    h.maps.places.set(address, { lat: 30.26, lng: -97.74 })
    h.maps.places.set(competingAddress, { lat: 30.30, lng: -97.74 })
    h.maps.routeAnswer = (body: any) => body.origins.flatMap((_: unknown, i: number) => body.destinations.map((_: unknown, j: number) => ({ originIndex: i, destinationIndex: j, status: {}, condition: 'ROUTE_EXISTS', distanceMeters: 1000, duration: '900s' })))
    await h.command('maps.connect', { key: 'synthetic-booking-maps' })
    const other = await h.command('customer.save', { name: 'Private competing customer' })
    const site = await h.command('site.save', { customerId: other.id, address: competingAddress, zip })
    const job = await h.command('job.create', { customerId: other.id, siteId: site.id, title: 'Existing competing repair' })
    await h.command('visit.book', { jobId: job.id, technicianId: qualified.id, date: fullDate, start: '08:00', end: '10:00' })
    const before = await h.state()
    const requestPath = '/api/glove/public/booking'
    const page = await context.newPage()
    let reservation: Record<string, unknown> | undefined
    await harnessRoute(page, `${origin}${requestPath}/**`, async route => {
      const request = route.request(), url = new URL(request.url())
      expect(request.headers().authorization).toBeUndefined()
      expect(request.headers().cookie).toBeUndefined()
      expect(url.search).toBe('')
      const body = request.postDataJSON()
      if (url.pathname.endsWith('/reserve')) reservation = body
      const response = await h.request(url.pathname, { method: request.method(), as: '', ...(body ? { body } : {}) })
      const data = await response.json()
      expect(JSON.stringify(data)).not.toMatch(/Qualified technician|Wrong trade|Wrong service area|Private competing customer|Existing competing repair|technicianId/)
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), json: data })
    })
    await gotoHarness(page, `${origin}/book`)
    await expect(page.getByRole('heading', { name: 'Book a service visit' })).toBeVisible()
    const servicePicker = page.getByLabel('Service', { exact: true })
    await expect(servicePicker.getByRole('option')).toHaveText(['Choose a service', 'Seasonal tune-up'])
    await servicePicker.selectOption({ label: 'Seasonal tune-up' })
    await page.getByLabel('Service address').fill(address)
    await page.getByLabel('ZIP code').fill(zip)
    await page.getByLabel('Visit date').fill(fullDate)
    await page.getByRole('button', { name: 'Check times' }).click()
    await expect(page.getByRole('status')).toContainText('No arrival windows available')
    await expect(page.getByRole('radio')).toHaveCount(0)

    await page.getByLabel('Visit date').fill(openDate)
    await page.getByRole('button', { name: 'Check times' }).click()
    await expect(page.getByRole('radio')).toHaveCount(2)
    const eight = page.getByRole('radio', { name: '8:00 AM – 9:00 AM' })
    const nine = page.getByRole('radio', { name: '9:00 AM – 10:00 AM' })
    await expect(nine).toBeVisible()
    await phoneScreen(page, 390, 'customer-booking')
    await eight.check()
    await page.getByLabel('Your name').fill('Online Customer')
    await page.getByLabel('Email for this visit').fill('booking@example.test')

    await h.command('visit.book', { jobId: job.id, technicianId: qualified.id, date: openDate, start: '08:00', end: '08:30' })
    const refused = page.waitForResponse(response => response.url().endsWith('/reserve'))
    await page.getByRole('button', { name: 'Book visit' }).click()
    expect((await refused).status()).toBe(409)
    await expect(page.getByRole('alert')).toContainText('That arrival window is no longer available')
    await expect(eight).toHaveCount(0)
    const afterRefusal = await h.state()
    expect(afterRefusal.customers).toHaveLength(before.customers.length)
    expect(afterRefusal.sites).toHaveLength(before.sites.length)
    expect(afterRefusal.jobs).toHaveLength(before.jobs.length)

    await nine.check()
    await page.getByRole('button', { name: 'Book visit' }).click()
    await expect(page.getByRole('heading', { name: 'Your visit is booked' })).toBeVisible()
    await expect(page.getByRole('status')).toContainText('Arrival window 9:00 AM – 10:00 AM')
    const replay = await h.request(`${requestPath}/reserve`, { method: 'POST', as: '', body: reservation })
    expect(replay.status).toBe(200)
    const denied = await h.request(`${requestPath}/reserve`, { method: 'POST', as: '', body: { ...reservation, serviceId: depositService.id, submissionId: crypto.randomUUID() } })
    expect(denied.status).toBe(404)

    const afterBooking = await h.state()
    const bookedJobs = afterBooking.jobs.filter((row: any) => row.title === service.name)
    expect(bookedJobs).toHaveLength(1)
    const visits = afterBooking.visits.filter((visit: any) => visit.jobId === bookedJobs[0].id)
    expect(visits).toHaveLength(1)
    expect(visits[0]).toMatchObject({ technicianId: qualified.id, arrivalWindow: { start: '09:00', end: '10:00' }, notice: { kind: 'confirmation' } })
    expect(afterBooking.notices.filter((notice: any) => notice.visitId === visits[0].id && notice.message.includes('arrange the customer confirmation'))).toHaveLength(1)
    expect(afterBooking.payments).toHaveLength(before.payments.length)

    desk = await deskPage(browser, h, 1440)
    await gotoHarness(desk.page, `${origin}/app#dispatch`)
    await desk.page.getByLabel('Day', { exact: true }).fill(openDate)
    const board = desk.page.getByRole('region', { name: 'Board', exact: true })
    const card = board.getByRole('button', { name: /Seasonal tune-up, Qualified technician, .*09:00 to 10:00/ })
    await expect(card).toHaveCount(1)
    await expect(card).toBeVisible()
    await phoneScreen(desk.page, 1440, 'customer-booking-dispatch', board)
    await h.command('service.onlineBooking', { id: service.id, version: published.version, enabled: false })
    const catalogue = await h.request(`${requestPath}/catalogue`, { as: '' })
    expect((await catalogue.json()).services).toEqual([])
  } finally {
    if (desk) await closeHarnessContext(desk.context)
    await closeHarnessContext(context)
    await h.close()
  }
})
