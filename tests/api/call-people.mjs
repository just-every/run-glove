import assert from 'node:assert/strict'
import { firm } from './missed-calls.mjs'

// COMM-009, COMM-028: whose a call is. A person's choice holds while the caller
// waits, one person's erasure leaves everybody else's calls and numbers alone,
// and nobody is lost behind the firm's own main number.

const main = '(312) 555-0900', throughMain = '+13125550900'

export async function whoseCall(t) {
  const { h, b, connect, save, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect(); await save()
  const miss = async from => { const c = call(from); await c.arrive(); await c.nobodyAnswers() }
  const line = async (caller, person) => (await desk(person)).waiting.find(row => row.caller === caller)
  const use = ({ id, version }, extra = {}) => ({ callId: id, version, ...extra })
  const erase = async id => {
    const { version } = (await h.state()).customers.find(c => c.id === id), preview = await h.command('privacy.preview', { customerId: id, version })
    await h.command('privacy.erase', { customerId: id, version, confirm: 'ERASE', fingerprint: preview.fingerprint })
  }

  // Said once who rings from a number that is on nobody's record, the next call from it is theirs too, for everybody at the desk.
  const north = await h.command('branch.save', { name: 'North', prefix: 'NOR', timezone: 'America/Chicago', zips: [] })
  const nora = await h.person('Nora North', 'office'), work = '+13125550801'
  await h.command('branch.limit', { operatorId: nora.id, branchId: north.id })
  const bakery = await nora.run('customer.save', { name: 'North Bakery', phone: '+13125550802' })
  await miss(work); await b.office.run('call.link', use(await line(work), { customerId: bakery.id }))
  await clock('2030-03-11T15:10:00.000Z'); await miss(work)
  for (const person of [b.office, nora]) assert.deepEqual([(await line(work, person)).customer.name, (await line(work, person)).count], ['North Bakery', 2])
  await clock('2030-03-11T15:20:00.000Z')
  const again = call(work); await again.arrive(); await again.pickUp(); await again.stepEnds('completed', { seconds: 60, bridged: true })
  for (const person of [b.office, nora]) assert.equal(await line(work, person), undefined, 'a caller who got through waits for nobody')
  // Somebody without a branch limit makes the job in the branch the address belongs to.
  await miss('+13125550803')
  const known = await b.office.run('call.customer', use(await line('+13125550803'), { name: 'Rosa Lind' }))
  const site = await h.command('site.save', { customerId: known.customer.id, address: '9 Elm St, Chicago, IL 60601', branchId: north.id })
  const job = await b.office.run('job.create', { callId: known.id, siteId: site.id, title: 'Leak' })
  assert.equal(job.branchId, north.id); assert.equal(await line('+13125550803'), undefined)

  // Who rang is no business of a role that does not deal with calls.
  const role = await h.command('role.save', { name: 'Quotes only', permissions: ['quote.draft'] }), quinn = await h.person('Quinn Quotes', `custom:${role.id}`)
  for (const [person, reads] of [[b.office, true], [quinn, false]]) for (const path of ['/api/glove/state', '/api/glove/activity']) {
    const { events } = await (await h.request(path, { as: person.cookie })).json()
    assert.equal(events.some(e => e.kind === 'call.linked' && e.summary.includes(work)), reads, `${person.name} ${path}`)
  }

  // A landlord rang about the tenant's flat. Erasing the tenant keeps the landlord's number and the call that waits.
  const tenant = await h.command('customer.save', { name: 'Amy Tenant', phone: '+13125550811' }), landlord = await h.command('customer.save', { name: 'Bob Landlord', phone: '+13125550812' })
  await miss(landlord.phone); let row = await line(landlord.phone)
  assert.equal(row.customer.id, landlord.id)
  row = await b.office.run('call.link', use(row, { customerId: tenant.id })); await b.office.run('call.close', use(row, { how: 'calledBack' }))
  await clock('2030-03-11T15:30:00.000Z'); await miss(landlord.phone)
  await erase(tenant.id)
  assert.equal((await line(landlord.phone)).customer.id, landlord.id)
  assert.equal((await h.state()).customers.find(c => c.id === landlord.id).phone, landlord.phone)
  // Two people share a number: one leaves, and the call neither was linked to still has a number to ring.
  const ana = await h.command('customer.save', { name: 'Ana Ortega', phone: '+13125550820' }); await h.command('customer.save', { name: 'Luis Ortega', phone: '312-555-0820' })
  await miss(ana.phone); await erase(ana.id)
  assert.deepEqual((await line(ana.phone)).candidates.map(c => c.name), ['Luis Ortega'])
  // A number only ever linked to one person goes with them.
  const kit = await h.command('customer.save', { name: 'Kit Moss', phone: '+13125550831' }), cousin = '+13125550832'
  await miss(cousin); await b.office.run('call.close', use(await line(cousin), { how: 'noNeed' }))
  await clock('2030-03-11T15:40:00.000Z'); await miss(cousin)
  await b.office.run('call.link', use(await line(cousin), { customerId: kit.id })); await erase(kit.id)
  assert.ok(!(await (await h.request('/api/glove/export')).text()).includes(cousin.slice(2)))

  // A forwarded main line may give its own number for everybody. Each such call stands alone, and no limit takes them for one caller.
  await h.command('business.save', { ...(await h.state()).business[0], phone: main })
  const passed = async () => (await desk()).waiting.filter(entry => entry.passedOn)
  await miss(throughMain); await clock('2030-03-11T15:50:00.000Z'); await miss(throughMain)
  assert.deepEqual((await passed()).map(entry => [entry.caller, entry.count]), [[null, 1], [null, 1]])
  const taken = call(throughMain); await taken.arrive(); await taken.pickUp(); await taken.stepEnds('completed', { seconds: 60, bridged: true })
  assert.equal((await passed()).length, 2, 'one who gets through takes no other off the list')
  await save({ limits: { atOnce: 5, minutes: 60, perDay: 40 } })
  for (let i = 0; i < 12; i++) { const c = call(throughMain); assert.equal((await c.arrive()).rings.length, 1); await c.stepEnds('canceled', { parent: 'completed' }) }
  await b.office.run('call.block', use((await passed())[0]), { error: 'CALL_STATE' })
  const friend = await h.command('customer.save', { name: 'Test Person', phone: '+13125550841' })
  await b.office.run('call.link', use((await passed())[0], { customerId: friend.id })); await erase(friend.id)
  assert.equal((await h.state()).business[0].phone, main, 'the firm keeps its own number')
}
