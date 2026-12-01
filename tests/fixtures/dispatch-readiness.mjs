import assert from 'node:assert/strict'
import { business } from '../api/harness.mjs'

export const readinessAt = '2026-11-02T00:30:00.000Z'
export const readinessDate = '2026-11-02'

export async function readinessFixture(h) {
  const b = await business(h, { currency: 'USD', timezone: 'America/Chicago' })
  const { accountSid, authToken, fromNumber } = h.twilio
  const connection = await h.command('sms.connect', { version: (await h.state()).business[0].version, provider: 'twilio', accountSid, authToken, fromNumber, registration: 'a2p10dlc', registered: true, live: true })
  const sms = await h.command('sms.configure', { version: connection.version, enabled: true, approved: true })
  await h.command('reminder.configure', {
    version: sms.version, enabled: true, approved: true, visitHours: [], paymentDays: [], quoteDays: [],
    templates: { confirmation: 'Booked {{customer}} on {{date}} at {{time}}.', moved: 'Moved to {{date}} at {{time}}.', cancelled: 'Cancelled {{date}}.', visitReminder: 'Visit on {{date}} at {{time}}.', paymentReminder: 'Payment for {{number}}.', quoteFollowup: 'Follow-up for {{number}}.' },
  })
  const capacitor = await h.command('service.save', { code: 'CAP-45', name: 'Run capacitor', kind: 'material', unit: 'each', unitPrice: '38.00', unitCost: '12.00' })
  const van = await b.office.run('stock.location', { kind: 'van', name: 'Priya’s van', technicianId: b.priya.id })
  const warehouse = await b.office.run('stock.location', { kind: 'warehouse', name: 'Main warehouse' })
  await b.office.run('stock.count', { locationId: van.id, serviceId: capacitor.id, quantity: '1' })
  await b.office.run('stock.count', { locationId: warehouse.id, serviceId: capacitor.id, quantity: '2' })

  const booked = []
  for (const [i, title, needsPart, tech, startHour] of [
    [1, 'Morning capacitor replacement', true, b.priya, 8],
    [2, 'Airflow inspection', false, b.tom, 9],
    [3, 'Second capacitor replacement', true, b.priya, 10],
    [4, 'Thermostat check', false, b.tom, 11],
    [5, 'Heat pump repair', false, b.priya, 13],
  ]) {
    const phone = `+1312555012${i}`
    const customer = await h.command('customer.save', { name: `Readiness customer ${i}`, phone })
    await h.command('sms.consent', { customerId: customer.id, version: customer.version, purpose: 'visits', enabled: true, address: phone, source: 'Customer signed at booking', wording: 'Send visit notices by text.', timezone: 'America/Chicago' })
    const site = await h.command('site.save', { customerId: customer.id, address: `${i} Main Street` })
    const job = await b.dispatcher.run('job.create', { customerId: customer.id, siteId: site.id, title, ...(needsPart ? { lines: [{ serviceId: capacitor.id, description: capacitor.name, quantity: '1', unitPrice: capacitor.unitPrice }] } : {}) })
    const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: tech.id, date: readinessDate, start: `${String(startHour).padStart(2, '0')}:00`, end: `${String(startHour + 1).padStart(2, '0')}:00` })
    booked.push({ phone, job, visit })
  }

  const draft = await b.office.run('po.save', { supplier: 'Supply Co', locationId: warehouse.id, jobId: booked[4].job.id, lines: [{ serviceId: capacitor.id, quantity: '2' }] })
  const order = await b.office.run('po.send', { poId: draft.id, version: draft.version, method: 'portal', reference: 'SUP-5' })

  const noticeAt = '2026-11-01T21:00:00.000Z'
  await h.setTime(noticeAt)
  await h.scheduled(noticeAt)
  assert.deepEqual([...h.twilio.messages.values()].map(m => m.to).sort(), booked.map(v => v.phone))
  const reply = async (index, text) => {
    const r = h.twilio.inbound(h.origin, booked[index].phone, text)
    const result = await h.mf.dispatchFetch(r.url, { method: r.method, headers: Object.fromEntries(r.headers), body: await r.text() })
    assert.equal(result.status, 200)
  }
  for (const i of [0, 1, 2, 4]) await reply(i, 'CONFIRM')
  await h.setTime(readinessAt)
  const recordAccess = async (index, status) => {
    const visit = (await h.state()).visits.find(v => v.id === booked[index].visit.id)
    return b.dispatcher.run('visit.recordAccess', { visitId: visit.id, version: visit.version, status })
  }
  for (const i of [0, 1, 2, 4]) await recordAccess(i, 'confirmed')
  await recordAccess(3, 'awaiting reply')
  return { ...b, booked, capacitor, van, warehouse, order, reply, recordAccess }
}
