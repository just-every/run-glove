import assert from 'node:assert/strict'
import { firm } from './missed-calls.mjs'

// COMM-009: what a number says about who rang. Several customers can share one,
// and a business customer's people ring from their own.

const shared = '+13125550820', contact = '+13125550861'

export async function whoseNumber(t) {
  const { h, b, connect, save, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect(); await save()
  const miss = async from => { const c = call(from); await c.arrive(); await c.nobodyAnswers() }
  const lines = async (caller, person) => (await desk(person)).waiting.filter(row => row.caller === caller)
  const use = ({ id, version }, extra = {}) => ({ callId: id, version, ...extra })

  // Ana is missed; Luis, who shares the number, gets through. Ana still waits, and the desk is told why.
  const ana = await h.command('customer.save', { name: 'Ana Ortega', phone: shared }), luis = await h.command('customer.save', { name: 'Luis Ortega', phone: '312-555-0820' })
  await miss(shared)
  await clock('2030-03-11T16:00:00.000Z')
  const luisRings = call(shared); await luisRings.arrive(); await luisRings.pickUp(); await luisRings.stepEnds('completed', { seconds: 60, bridged: true })
  let [first, ...others] = await lines(shared)
  assert.deepEqual([first.count, first.sharedNumber, first.gotThroughSince, others.length], [1, true, '2030-03-11T16:00:00.000Z', 0])

  // Each call is its own line: saying it was Ana says nothing about the next one, and dealing with one leaves the other.
  await clock('2030-03-11T17:00:00.000Z'); await miss(shared)
  assert.equal((await lines(shared)).length, 2)
  first = await b.office.run('call.link', use(first, { customerId: ana.id }))
  await clock('2030-03-11T18:00:00.000Z'); await miss(shared)
  assert.deepEqual((await lines(shared)).map(row => row.customer?.name ?? null), ['Ana Ortega', null, null])
  const second = (await lines(shared))[1]; await b.office.run('call.link', use(second, { customerId: luis.id }))
  first = await b.office.run('call.close', use(first, { how: 'calledBack' }))
  assert.deepEqual((await lines(shared)).map(row => row.customer?.name ?? null), ['Luis Ortega', null])
  assert.equal((await b.office.run('call.reopen', use(first))).state, 'waiting', 'somebody who got through on a shared number may have been the other')

  // Somebody limited to a branch reads the same, though the other customer is not theirs to see.
  const north = await h.command('branch.save', { name: 'North', prefix: 'NOR', timezone: 'America/Chicago', zips: [] }), nora = await h.person('Nora North', 'office')
  await h.command('branch.limit', { operatorId: nora.id, branchId: north.id })
  const bakery = await nora.run('customer.save', { name: 'North Bakery', phone: '+13125550850' }); await h.command('customer.save', { name: 'The baker at home', phone: '+13125550850' })
  await miss('+13125550850'); await b.office.run('call.link', use((await lines('+13125550850'))[0], { customerId: bakery.id }))
  await clock('2030-03-11T19:00:00.000Z')
  const home = call('+13125550850'); await home.arrive(); await home.pickUp(); await home.stepEnds('completed', { seconds: 60, bridged: true })
  for (const person of [b.office, nora]) assert.equal((await lines('+13125550850', person)).length, 1)
}

/** One of a business customer's people rings from their own number: the desk is shown the customer, and still chooses. */
export async function contactRings(t) {
  const { h, b, connect, save, call, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect(); await save()
  const harbor = await h.command('customer.save', { name: 'Harbor Property', phone: '+13125550860', contacts: [{ name: 'Nina Park', role: 'Caretaker', phone: '(312) 555-0861' }, { name: 'No phone' }] })
  const ringing = call(contact); await ringing.arrive(); await ringing.nobodyAnswers()
  const [line] = (await desk()).waiting
  assert.deepEqual([line.customer, line.candidates], [null, [{ id: harbor.id, name: 'Harbor Property', contact: 'Nina Park' }]])
  const refused = await b.office.run('call.customer', { callId: line.id, version: line.version, name: 'Nina Park' }, { error: 'DUPLICATE' })
  assert.equal(refused.details.customerId, harbor.id)
  assert.equal((await b.office.run('call.link', { callId: line.id, version: line.version, customerId: harbor.id })).customer.name, 'Harbor Property')
}
