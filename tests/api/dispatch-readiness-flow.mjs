import assert from 'node:assert/strict'
import { installation } from './harness.mjs'
import { readinessDate, readinessFixture } from '../fixtures/dispatch-readiness.mjs'
import { scenario } from '../fixtures/scenario.mjs'

const path = '/api/glove/dispatch-readiness'

export async function dispatchReadinessFlow(t) {
  await scenario(t, 'AGENT-002 checks five next-day visits against van stock, purchase orders and recorded access', fiveVisits)
  await scenario(t, 'AGENT-002 selects tomorrow per branch and refuses reads outside the person’s branch', branchScope)
}

async function fiveVisits(t) {
  const h = await installation()
  t.after(() => h.close())
  const f = await readinessFixture(h)
  const read = async () => {
    const response = await h.request(path, { as: f.dispatcher.cookie })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const before = await h.state(), outbound = h.outbound.attempts
  const first = await read()
  assert.equal(first.date, readinessDate, 'UTC has already rolled over, but the business is still on the previous day')
  assert.equal(first.timezone, 'America/Chicago')
  assert.deepEqual(first.visits.map(v => [v.id, v.ready, v.access, v.shortParts.map(p => p.name), v.openOrders.map(o => o.number)]), [
    [f.booked[0].visit.id, true, 'confirmed', [], []],
    [f.booked[1].visit.id, true, 'confirmed', [], []],
    [f.booked[2].visit.id, false, 'confirmed', [f.capacitor.name], []],
    [f.booked[3].visit.id, false, 'awaiting reply', [], []],
    [f.booked[4].visit.id, false, 'confirmed', [], [f.order.number]],
  ])
  assert.deepEqual(await h.state(), before, 'reading the board changes no records')
  assert.equal(h.outbound.attempts, outbound, 'reading the board sends no mail, text or supplier order')
  assert.equal((await h.request(path, { as: '' })).status, 401)
  assert.equal((await h.request(path, { as: f.priyaPerson.cookie })).status, 403)
  const awaiting = first.visits[3]
  await f.priyaPerson.run('visit.recordAccess', { visitId: awaiting.id, version: awaiting.version, status: 'confirmed' }, { error: 'FORBIDDEN' })
  const audit = await h.request(`/api/glove/jobs/${awaiting.jobId}/timeline`).then(r => r.json())
  const accessEvent = audit.events.find(e => e.kind === 'visit.accessRecorded')
  assert.deepEqual([accessEvent.actorId, accessEvent.actorRole, accessEvent.subjectId], [f.dispatcher.id, 'dispatcher', awaiting.id])

  await f.office.run('stock.transfer', { fromId: f.warehouse.id, toId: f.van.id, serviceId: f.capacitor.id, quantity: '1' })
  const receive = (order, quantity) => f.office.run('po.receive', { poId: order.id, version: order.version, lines: [{ lineId: order.lines[0].id, quantity }] })
  const partial = await receive(f.order, '1')
  let rows = (await read()).visits
  assert.equal(rows[2].ready, true)
  assert.equal(rows[4].ready, false)
  assert.equal(rows[4].openOrders[0].status, 'partly received')
  await receive(partial, '1')
  await f.reply(3, 'RESCHEDULE')
  await f.dispatcher.run('visit.recordAccess', { visitId: awaiting.id, version: awaiting.version, status: 'confirmed' }, { error: 'STALE' })
  await f.recordAccess(3, 'confirmed')
  rows = (await read()).visits
  assert.deepEqual(rows.map(v => v.ready), [true, true, true, false, true])
  assert.equal(rows[3].bookingResponse, 'reschedule', 'a request to reschedule needs attention even when access is confirmed')

  const windowVisit = before.visits.find(v => v.id === f.booked[0].visit.id)
  await f.dispatcher.run('visit.change', {
    visitId: windowVisit.id, version: windowVisit.version, window: { start: '07:30', end: '09:00' },
    reason: 'Customer arrival window changed; planned start stays the same',
  })
  const windowRow = (await read()).visits.find(v => v.id === windowVisit.id)
  assert.deepEqual([windowRow.start, windowRow.access, windowRow.bookingResponse, windowRow.ready],
    ['08:00', 'unrecorded', null, false], 'changing the arrival window alone invalidates both confirmations')
  await f.reply(0, 'CONFIRM')
  assert.equal((await read()).visits.find(v => v.id === windowVisit.id).bookingResponse, null,
    'a reply before a current booking text is sent cannot confirm the changed window')

  const [confirmed, cancelled] = [f.booked[1], f.booked[2]].map(x => before.visits.find(v => v.id === x.visit.id))
  await f.dispatcher.run('visit.change', { visitId: confirmed.id, version: confirmed.version, date: readinessDate, start: '14:00', end: '15:00', reason: 'Customer asked the desk for a later time' })
  await f.dispatcher.run('visit.cancel', { visitId: cancelled.id, version: cancelled.version, reason: 'Customer cancelled' })
  rows = (await read()).visits
  assert.equal(rows.some(v => v.id === cancelled.id), false)
  const moved = rows.find(v => v.id === confirmed.id)
  assert.deepEqual([moved.access, moved.bookingResponse, moved.ready], ['unrecorded', null, false], 'the moved booking requires fresh access and booking evidence')
}

async function branchScope(t) {
  const h = await installation()
  t.after(() => h.close())
  const b = await h.command('business.save', { name: 'Readiness business', currency: 'USD', timezone: 'America/Chicago', paymentTermsDays: 14 })
  const branch = await h.command('branch.save', { name: 'Pacific branch', prefix: 'PAC', timezone: 'America/Los_Angeles', zips: [] })
  const dispatcher = await h.person('Pacific dispatcher', 'dispatcher')
  await h.command('branch.limit', { operatorId: dispatcher.id, branchId: branch.id })
  const book = async (title, date, branchId) => {
    const customer = await h.command('customer.save', { name: title, branchId })
    const site = await h.command('site.save', { customerId: customer.id, address: '100 Service Street', branchId })
    const tech = await h.command('technician.save', { name: title, branchId })
    const job = await h.command('job.create', { customerId: customer.id, siteId: site.id, title })
    return h.command('visit.book', { jobId: job.id, technicianId: tech.id, date, start: '10:00', end: '11:00' })
  }
  const main = await book('Main visit', '2026-11-03')
  const pacific = await book('Pacific visit', readinessDate, branch.id)
  await h.setTime('2026-11-02T06:30:00.000Z')
  const own = await h.request(path, { as: dispatcher.cookie })
  assert.equal(own.status, 200)
  const board = await own.json()
  assert.deepEqual([board.date, board.timezone, board.visits.map(v => v.id)], [readinessDate, branch.timezone, [pacific.id]])
  assert.equal((await h.request(`${path}?branch=main`, { as: dispatcher.cookie })).status, 404)
  await dispatcher.run('visit.recordAccess', { visitId: main.id, version: main.version, status: 'confirmed' }, { error: 'NOT_FOUND' })
  assert.equal((await h.request(`${path}?branch=unknown`)).status, 404)
  const owner = await h.request(path).then(r => r.json())
  assert.deepEqual([owner.date, owner.timezone, owner.visits.map(v => v.id)], ['2026-11-03', b.timezone, [main.id]])
  assert.deepEqual(await h.request(`${path}?branch=${branch.id}`).then(r => r.json()), board)
}
