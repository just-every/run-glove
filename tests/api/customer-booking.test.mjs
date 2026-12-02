import { scenario } from '../fixtures/scenario.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { installation } from './harness.mjs'

const path = '/api/glove/public/booking'
const at = '2030-01-02T15:00:00Z'
const date = '2030-01-09'
const address = '100 Main Street, Austin TX 78701'
const post = (h, action, body, headers) => h.request(`${path}/${action}`, { method: 'POST', as: '', body, headers })
const errorCode = async (response, status, code) => {
  assert.equal(response.status, status, await response.clone().text())
  assert.equal((await response.json()).error.code, code)
}

test('BOOK-002 checks tax, verified address and fresh calendar capacity before booking', async t => {
  await scenario(t, 'BOOK-002 checks tax, verified address and fresh calendar capacity before booking', bookCurrentCapacity)
  await scenario(t, 'BOOK-002 bounds anonymous provider requests and isolates installations', boundPublicProviderRequests)
})

async function bookCurrentCapacity() {
  const h = await installation({ at })
  try {
    await h.command('business.save', {
      name: 'Austin Service', timezone: 'America/Chicago',
      taxSettings: { jurisdictions: [{ id: 'austin', name: 'Austin', rate: '8.25', zips: ['78701'] }] },
    })
    const service = await h.command('service.save', { code: 'TUNE', name: 'Tune-up', unitPrice: '100.00', requiredSkills: ['hvac'] })
    const config = { id: service.id, version: service.version, enabled: true, durationMinutes: 60 }
    const dispatcher = await h.person('Austin Dispatcher', 'dispatcher')
    await dispatcher.run('service.onlineBooking', config, { error: 'FORBIDDEN' })
    await h.command('role.save', { name: 'Publication', permissions: ['service.onlineBooking'] }, { error: 'INPUT' })
    await h.command('service.onlineBooking', config)
    const tech = await h.command('technician.save', { name: 'Austin Tech', skills: ['hvac'], hours: [{ day: 'wed', start: '09:00', end: '10:00' }] })
    await h.command('calendar.connect', {
      technicianId: tech.id, provider: 'microsoft', calendarId: 'synthetic-calendar',
      clientId: 'synthetic-client', clientSecret: 'synthetic-secret', refreshToken: 'synthetic-refresh', confirm: true,
    })
    await h.command('maps.connect', { key: 'synthetic-maps-key' })
    const body = { serviceId: service.id, address, date }
    const before = await h.state()
    await errorCode(await post(h, 'availability', { ...body, address: '100 Main Street, Austin TX 78702' }), 400, 'BOOKING_ADDRESS')
    await errorCode(await post(h, 'availability', body), 400, 'BOOKING_ADDRESS')
    h.maps.places.set(address, { lat: 30.27, lng: -97.74 })
    const available = await post(h, 'availability', body)
    assert.equal(available.status, 200, await available.clone().text())
    const { slots } = await available.json()
    assert.deepEqual(slots.map(({ start, end }) => [start, end]), [['09:00', '10:00']])
    const reserve = { ...body, slotId: slots[0].id, name: 'Online Customer', email: 'online@example.test', submissionId: randomUUID() }
    h.calendarSync.busy = [{ start: '2030-01-09T15:00:00Z', end: '2030-01-09T16:00:00Z' }]
    await errorCode(await post(h, 'reserve', reserve), 409, 'SLOT_TAKEN')
    assert.deepEqual(await h.state(), before, 'rejected bookings and availability reads leave business records unchanged')
    h.calendarSync.status = 503
    assert.deepEqual(await (await post(h, 'availability', body)).json(), { slots: [] })
    h.calendarSync.status = 200
    h.calendarSync.busy = []
    const confirmed = await post(h, 'reserve', reserve)
    assert.equal(confirmed.status, 201, await confirmed.clone().text())
    const result = await confirmed.json()
    assert.deepEqual(await (await post(h, 'reserve', reserve)).json(), result)
    const after = await h.state()
    assert.equal(after.visits.length, 1)
    assert.equal(after.visits[0].technicianId, tech.id)
    assert.deepEqual(after.technicians[0].calendarSync, before.technicians[0].calendarSync, 'a single-day calendar read never replaces the desk snapshot')
    assert.equal(after.technicians[0].calendarOutcome?.state, 'pending')
    assert.deepEqual(after.payments, before.payments)
    assert.equal(after.jobs[0].totals.gst, '8.25')
  } finally { await h.close() }
}

async function boundPublicProviderRequests() {
  const h = await installation({ at })
  const other = await installation({ at })
  try {
    await h.command('business.save', { name: 'First business', timezone: 'America/Chicago' })
    const service = await h.command('service.save', { code: 'TUNE', name: 'First tune-up', unitPrice: '100.00' })
    await h.command('service.onlineBooking', { id: service.id, version: service.version, enabled: true })
    await h.command('maps.connect', { key: 'synthetic-maps-key' })
    h.maps.places.set(address, { lat: 30.27, lng: -97.74 })
    await other.command('business.save', { name: 'Second business', timezone: 'America/Chicago' })
    const body = { serviceId: service.id, address, date }
    const source = { 'cf-connecting-ip': '192.0.2.3' }
    const before = await h.state()
    const allowed = await Promise.all(Array.from({ length: 20 }, () => post(h, 'availability', body, source)))
    assert.ok(allowed.every(response => response.status === 200))
    await errorCode(await post(h, 'availability', body, source), 429, 'RATE_LIMIT')
    assert.equal(h.maps.calls.filter(call => call.api === 'geocode').length, 20)
    assert.deepEqual(await h.state(), before)
    await errorCode(await post(other, 'availability', body, source), 404, 'BOOKING_SERVICE')
    assert.deepEqual((await (await other.request(`${path}/catalogue`, { as: '' })).json()).services, [])
    assert.equal((await post(h, 'availability', body, { 'cf-connecting-ip': '192.0.2.4' })).status, 200)
  } finally { await Promise.all([h.close(), other.close()]) }
  // First-run hook: company details open /book once without overwriting owner edits.
  const firstRunContent = {
    name: 'Alder Creek Plumbing', timeZone: 'America/Denver', currency: 'USD',
    email: 'office@aldercreek.example', phone: '406-555-0142', address: '112 Main St, Bozeman MT 59715',
    offers: [{ name: 'Drain clearing', minutes: 60, price: 135, description: 'Main or fixture line clearing.' }],
    people: [{ name: 'Sam Rivera' }],
    hours: { wed: '08:00-17:00' },
  }
  const firstRunPlugin = {
    name: 'first-run-content',
    setup(build) {
      build.onLoad({ filter: /src\/first-run\.json$/ }, () => ({ contents: JSON.stringify({ content: firstRunContent }), loader: 'json' }))
    },
  }
  const seeded = await installation({ at, workerPlugins: [firstRunPlugin] })
  try {
    const catalogueRes = await seeded.request(`${path}/catalogue`, { as: '' })
    assert.equal(catalogueRes.status, 200)
    const catalogue = await catalogueRes.json()
    assert.equal(catalogue.business, 'Alder Creek Plumbing')
    assert.equal(catalogue.timezone, 'America/Denver')
    assert.deepEqual(catalogue.services.map(s => s.name), ['Drain clearing'])
    const availRes = await post(seeded, 'availability', { serviceId: catalogue.services[0].id, address: '400 Oak St, Bozeman MT 59715', date })
    assert.equal(availRes.status, 200, await availRes.clone().text())
    const { slots } = await availRes.json()
    assert.ok(slots.length > 0, 'first-run technician hours produce bookable arrival windows')
    const booked = await post(seeded, 'reserve', { serviceId: catalogue.services[0].id, address: '400 Oak St, Bozeman MT 59715', date, slotId: slots[0].id, name: 'Jordan Lee', email: 'jordan@example.test', submissionId: randomUUID() })
    assert.equal(booked.status, 201, await booked.clone().text())
    const marker = await seeded.db.prepare('SELECT COUNT(*) AS n FROM rer_first_run').first()
    assert.equal(marker.n, 1)
    const state = await seeded.state()
    assert.equal(state.business[0].name, 'Alder Creek Plumbing')
    assert.equal(state.services[0].unitPrice, '135.00')
    assert.equal(state.technicians[0].name, 'Sam Rivera')
  } finally { await seeded.close() }
}
