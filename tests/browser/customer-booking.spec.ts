import { expect, test } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute } from './harness-route'
// @ts-expect-error Real production Worker, D1, native sessions and public HTTP doors.
import { installation } from '../api/harness.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
const publicPath = '/api/glove/public/booking'

test('BOOK-002 customers choose a no-deposit service and book live capacity exactly once', async ({ browser }) => {
  const at = '2030-01-02T15:00:00Z'
  const h = await installation({ at })
  const desk = await browser.newContext({ viewport: { width: 1440, height: 1050 } })
  const guest = await browser.newContext({ viewport: { width: 390, height: 850 } })
  try {
    await h.command('business.save', { name: 'Pacheco HVAC', timezone: 'America/Chicago' })
    const service = await h.command('service.save', { code: 'TUNE', name: 'AC tune-up', unitPrice: '149.00', requiredSkills: ['hvac'] })
    const deposit = await h.command('service.save', { code: 'INSTALL', name: 'New installation', unitPrice: '2800.00' })
    await h.command('booking.configure', { serviceId: deposit.id, version: deposit.version, mode: 'deposit' })
    await h.command('service.save', { code: 'PRIVATE', name: 'Desk-only repair', unitPrice: '89.00' })
    const qualified = await h.command('technician.save', { name: 'Luis Ortega', skills: ['hvac'], zips: ['78701'], hours: [
      { day: 'wed', start: '09:00', end: '10:00' }, { day: 'thu', start: '10:00', end: '11:00' },
    ] })
    await h.command('technician.save', { name: 'Unqualified technician', skills: ['electrical'], zips: ['78701'] })
    await h.command('technician.save', { name: 'Out-of-area technician', skills: ['hvac'], zips: ['78744'] })
    const customer = await h.command('customer.save', { name: 'Existing customer' })
    const site = await h.command('site.save', { customerId: customer.id, address: '12 Service St, Austin TX 78701' })
    const repair = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: 'Existing repair' })

    const ownerPage = await desk.newPage()
    await ownerPage.clock.setFixedTime(new Date(at))
    if (!process.env.GLOVE_OPEN) throw new Error('Private rer dev owner entry required.')
    try {
      await gotoHarness(ownerPage, process.env.GLOVE_OPEN)
      await ownerPage.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
    } catch { throw new Error('Private owner entry failed.') }
    if (new URL(ownerPage.url()).pathname === '/setup') {
      await ownerPage.getByRole('checkbox').check()
      await finishHarnessSetup(ownerPage)
    }
    await harnessRoute(ownerPage, `${origin}/api/glove/**`, async route => {
      const req = route.request(), url = new URL(req.url())
      const response = await h.request(url.pathname + url.search, {
        method: req.method(), ...(req.postData() ? { body: req.postDataJSON() } : {}),
      })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(ownerPage, `${origin}/app#team`)
    await ownerPage.getByLabel('Service to configure').selectOption(service.id)
    await ownerPage.getByLabel('Online booking mode').selectOption('instant')
    await ownerPage.getByLabel('Visit length in minutes').fill('60')
    const configured = ownerPage.waitForResponse(r => r.url().endsWith('/api/glove/commands') && r.request().postDataJSON().type === 'booking.configure')
    await ownerPage.getByRole('button', { name: 'Save online booking settings' }).click()
    expect((await configured).ok()).toBe(true)
    await expect(ownerPage.getByRole('link', { name: 'public booking page' })).toHaveAttribute('href', '/book')

    const page = await guest.newPage()
    const reserveStatuses: number[] = []
    let retryTogether = false
    await harnessRoute(page, `${origin}${publicPath}/**`, async route => {
      const req = route.request(), url = new URL(req.url())
      const send = () => h.request(url.pathname + url.search, {
        method: req.method(), as: '', ...(req.postData() ? { body: req.postDataJSON(), headers: { origin: req.headers().origin === origin ? h.origin : 'https://wrong.example' } } : {}),
      })
      const responses = retryTogether && url.pathname.endsWith('/reserve') ? await Promise.all([send(), send()]) : [await send()]
      if (url.pathname.endsWith('/reserve')) reserveStatuses.push(...responses.map(r => r.status))
      const [response, replay] = responses
      const body = Buffer.from(await response.arrayBuffer())
      if (replay) expect(Buffer.from(await replay.arrayBuffer())).toEqual(body)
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
    await expect(booking.getByRole('heading', { name: 'Your visit is booked' })).toBeVisible()
    await expect(booking.getByRole('status')).toContainText('Arrival window 10:00 AM – 11:00 AM (America/Chicago)')
    expect(reserveStatuses.slice(1).sort()).toEqual([200, 201])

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
    try { await Promise.all([closeHarnessContext(guest), closeHarnessContext(desk)]) }
    finally { await h.close() }
  }
})
