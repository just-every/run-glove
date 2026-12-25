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
  // The call somebody took may have been either's: a job for Luis does not take it off the owner's list, one for each does.
  const page = async () => (await h.request('/api/glove/voice/setup')).json(), today = async () => (await h.state()).takenWithoutJob
  const jobFor = async (customer, title) => { const site = await h.command('site.save', { customerId: customer.id, address: `${title} St 1, Chicago, IL 60601` }); return h.command('job.create', { customerId: customer.id, siteId: site.id, title }) }
  await clock('2030-03-11T16:10:00.000Z')
  const forLuis = await jobFor(luis, 'Tap'); let [talked] = (await page()).taken
  assert.deepEqual([talked.open, talked.jobsSince, await today()], [true, [{ id: forLuis.id, number: forLuis.number, customer: 'Luis Ortega' }], 1])
  await jobFor(ana, 'Drain'); [talked] = (await page()).taken
  assert.deepEqual([talked.open, talked.jobsSince.length, await today()], [false, 2, 0])
  // Whose phone it was: one technician's own by name, nobody's while two share it, and whoever works here before somebody who left.
  const [priya, tom] = await Promise.all([b.priya, b.tom].map(async ({ id }) => (await h.state()).technicians.find(t => t.id === id))), whose = async () => (await page()).taken[0].takenBy
  const left = await h.command('technician.save', { ...priya, phone: '+13125550201' }); assert.equal(await whose(), 'Priya N.')
  await h.command('technician.save', { ...tom, phone: '(312) 555-0201' }); assert.equal(await whose(), null)
  await h.command('technician.save', { ...left, active: false }); assert.equal(await whose(), 'Tom B.')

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
  // With two calls on their list, dealing with one leaves the other, just as for everybody else.
  await clock('2030-03-11T19:30:00.000Z'); await miss('+13125550850'); await b.office.run('call.link', use((await lines('+13125550850'))[1], { customerId: bakery.id }))
  const [older, newer] = await lines('+13125550850', nora), done = await nora.run('call.close', use(newer, { how: 'calledBack' }))
  assert.deepEqual([done.count, done.sharedNumber, (await lines('+13125550850', nora)).map(row => row.id)], [1, true, [older.id]])

  // Also when somebody outside the branch gets the number only after both calls came.
  const mill = await nora.run('customer.save', { name: 'North Mill', phone: '+13125550853' })
  await miss(mill.phone); await clock('2030-03-11T19:40:00.000Z'); await miss(mill.phone)
  assert.deepEqual((await lines(mill.phone, nora)).map(row => row.count), [2])
  await h.command('customer.save', { name: 'The miller at home', phone: mill.phone })
  const [early, late] = await lines(mill.phone, nora); await nora.run('call.close', use(late, { how: 'calledBack' }))
  assert.deepEqual((await lines(mill.phone, nora)).map(row => row.id), [early.id])

  // The number is one customer's alone from now on. Who got through while it was shared may still have been the other.
  await h.command('customer.save', { ...(await h.state()).customers.find(c => c.id === luis.id), phone: '+13125550829' })
  assert.deepEqual((await lines(shared)).map(row => [row.at, row.count]), [['2030-03-11T15:00:00.000Z', 1], ['2030-03-11T17:00:00.000Z', 1], ['2030-03-11T18:00:00.000Z', 1]])
  // And a caller who got through before anybody else had their number is not called back when somebody else gets it.
  const alone = '+13125550855'; await h.command('customer.save', { name: 'Kit Moss', phone: alone })
  await miss(alone); await clock('2030-03-11T20:00:00.000Z')
  const kit = call(alone); await kit.arrive(); await kit.pickUp(); await kit.stepEnds('completed', { seconds: 60, bridged: true })
  assert.deepEqual(await lines(alone), [])
  await h.command('customer.save', { name: 'Kit’s partner', phone: alone }); assert.deepEqual(await lines(alone), [])
}

/** One of a business customer's people rings from their own number: the desk is shown the customer, and still chooses. */
export async function contactRings(t) {
  const { h, b, connect, save, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect(); await save()
  const harbor = await h.command('customer.save', { name: 'Harbor Property', phone: '+13125550860', contacts: [{ name: 'Nina Park', role: 'Caretaker', phone: '(312) 555-0861' }, { name: 'No phone' }] })
  const ringing = call(contact); await ringing.arrive(); await ringing.nobodyAnswers()
  const [line] = (await desk()).waiting
  assert.deepEqual([line.customer, line.candidates], [null, [{ id: harbor.id, name: 'Harbor Property', contact: 'Nina Park' }]])
  const refused = await b.office.run('call.customer', { callId: line.id, version: line.version, name: 'Nina Park' }, { error: 'DUPLICATE' })
  assert.equal(refused.details.customerId, harbor.id)
  assert.equal((await b.office.run('call.link', { callId: line.id, version: line.version, customerId: harbor.id })).customer.name, 'Harbor Property')

  // A busy week with one good customer does not push the stranger nobody wrote down off the owner's list.
  await save({ limits: { atOnce: 5, minutes: 60, perDay: 2000 } })
  const take = async from => { const c = call(from); await c.arrive(); await c.pickUp(); await c.stepEnds('completed', { seconds: 60, bridged: true }) }
  await take('+13125550870'); await clock('2030-03-11T16:00:00.000Z')
  for (let i = 0; i < 51; i++) await take('+13125550860')
  await clock('2030-03-11T17:00:00.000Z')
  const site = await h.command('site.save', { customerId: harbor.id, address: '2 Pier Rd, Chicago, IL 60601' })
  await h.command('job.create', { customerId: harbor.id, siteId: site.id, title: 'Boiler' })
  const { taken, takenOpen } = await (await h.request('/api/glove/voice/setup')).json()
  assert.deepEqual([taken[0].caller, takenOpen, (await h.state()).takenWithoutJob, taken.length], ['+13125550870', 1, 1, 51])
}
