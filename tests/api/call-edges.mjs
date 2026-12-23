import assert from 'node:assert/strict'
import { firm } from './missed-calls.mjs'

// COMM-009: whose number is whose, how a busy night or one insistent caller
// leaves room for everybody else, and a call that ends at an awkward moment.

const phones = ['+13125550201', '+13125550202']
const numbers = heard => heard.rings.map(ring => ring.number)

/** The same number however it was typed, and never another country's that ends alike. */
export async function numbersAsWritten(t) {
  const { h, b, account, version, save, connect, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect()
  for (const [typed, saved] of [['+61 (0)412 345 678', '+61412345678'], ['+44 07700 900123', '+447700900123'], ['+39 06 1234 5678', '+390612345678'], ['+353 (0)86 123 4567', '+353861234567']]) {
    await save({ phones: [typed] })
    assert.deepEqual((await h.state()).business[0].voice.phones, [saved], typed)
  }
  for (const number of ['+13129765550', '+979123456789', '+33899123456']) await save({ phones: [number] }, { error: 'INPUT' })
  await save()

  const miss = async from => { const c = call(from); await c.arrive(); await c.nobodyAnswers(); return (await desk()).waiting.find(line => line.caller === from) }
  const customer = (name, phone) => h.command('customer.save', { name, phone })
  const kim = await customer('Kim Doyle', '312.555.0410 ext 4'), sven = await customer('Sven Holm', '+44 (0)7700 900123')
  assert.equal((await miss('+13125550410')).customer.id, kim.id)
  assert.equal((await miss('+447700900123')).customer.id, sven.id)
  // A foreign number with the same ending is offered to a person, never linked by itself, and stays when the customer is erased.
  const ana = await customer('Ana Ruiz', '(312) 555-0420'), alike = await miss('+523125550420')
  assert.equal(alike.customer, null); assert.deepEqual(alike.candidates.map(c => c.id), [ana.id])
  const preview = await h.command('privacy.preview', { customerId: ana.id, version: ana.version })
  await h.command('privacy.erase', { customerId: ana.id, version: ana.version, confirm: 'ERASE', fingerprint: preview.fingerprint })
  assert.ok((await desk()).waiting.some(line => line.id === alike.id), 'erasing one person keeps another’s call')

  // Without a branch limit a stranger's call is seen; limited to any branch, the main one too, it is not.
  const main = await h.person('Mia Main', 'office')
  await h.command('branch.limit', { operatorId: main.id, branchId: 'main' })
  const unknown = await miss('+13125550430')
  const seen = (await desk(main)).waiting
  assert.ok(!seen.some(line => line.id === unknown.id)); assert.ok(seen.some(line => line.customer?.id === kim.id))
  await main.run('call.close', { callId: unknown.id, version: unknown.version, how: 'noNeed' }, { error: 'NOT_FOUND' })

  // A caller who has got through since is not waiting, so nothing is put back on the desk.
  const closed = await b.office.run('call.close', { callId: unknown.id, version: unknown.version, how: 'noNeed' })
  await clock('2030-03-11T15:10:00.000Z')
  const later = call('+13125550430'); await later.arrive()
  const talking = (await h.state()).conversations.find(c => c.providerCallId === later.sid)
  await b.office.run('job.create', { callId: talking.id, siteId: b.site.id, customerId: b.customer.id, title: 'Too soon' }, { error: 'CALL' })
  assert.ok(!('receipts' in talking || 'initialResponse' in talking), 'the owner’s page does not carry what the provider was told')
  await later.pickUp(); await later.stepEnds('completed', { seconds: 40, bridged: true })
  await b.office.run('call.reopen', { callId: closed.id, version: closed.version }, { error: 'CALL_STATE' })

  // Calls that ring through the number for texts stay on when its key is entered again.
  await h.command('voice.connect', { version: await version(), provider: null })
  const texts = async fromNumber => h.command('sms.connect', { provider: 'twilio', version: await version(), accountSid: account.accountSid, authToken: account.authToken, fromNumber, registration: 'a2p10dlc', registered: true, live: true })
  await texts(account.number); await save()
  await texts(account.number)
  assert.deepEqual(numbers(await call('+13125550440').arrive()), [phones[0]])
  await texts('+13125550399')
  assert.equal((await h.state()).business[0].voice.enabled, false, 'another number waits for the owner to turn calls on')
}

/** A busy night, one insistent caller and calls that end at an awkward moment. */
export async function awkwardCalls(t) {
  const { h, connect, save, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z') // Monday, 10:00 in Chicago
  const late = [{ day: 'mon', start: '18:00', end: '24:00' }], state = async c => (await h.state()).conversations.find(row => row.providerCallId === c.sid)
  await connect(); await save({ hours: late, limits: { atOnce: 5, minutes: 60, perDay: 10 } })
  for (let i = 0; i < 10; i++) assert.ok((await call(`+1312555060${i}`).arrive()).said.includes('is closed'))
  assert.ok((await call('+13125550610').arrive()).rejected, 'callers outside hours are limited too')
  await clock('2030-03-12T04:59:30.000Z') // 23:59:30 on Monday
  const open = call('+13125550611')
  assert.deepEqual(numbers(await open.arrive()), [phones[0]], 'the firm is open until midnight, and the closed hours used up none of the day')
  await open.nobodyAnswers()
  await clock('2030-03-12T05:00:30.000Z')
  assert.equal((await call('+13125550612').arrive()).rings.length, 0, 'at midnight it closes')

  await clock('2030-03-14T15:00:00.000Z'); await save({ limits: { atOnce: 5, minutes: 60, perDay: 40 } })
  const insistent = '+13125550620'
  for (let i = 0; i < 10; i++) { const c = call(insistent); assert.equal((await c.arrive()).rings.length, 1); await c.stepEnds('canceled', { parent: 'completed' }) }
  assert.ok((await call(insistent).arrive()).rejected, 'one number cannot use up the day')
  assert.equal((await desk()).waiting.filter(line => line.caller === insistent).length, 1)
  for (let i = 0; i < 12; i++) assert.ok((await call(insistent).arrive()).rejected)
  assert.equal((await h.state()).conversations.filter(c => c.caller === insistent && c.reason === 'limit').length, 10, 'one caller who keeps ringing leaves room for the others who hear a busy tone')

  // The caller hangs up in the second somebody presses 1: they never spoke, so the call still waits.
  const nearly = call('+13125550621'); await nearly.arrive(); await nearly.pickUp()
  await nearly.stepEnds('completed', { seconds: 1, bridged: false, parent: 'completed' })
  assert.equal((await desk()).waiting.find(line => line.caller === '+13125550621').reason, 'hungUp')
  const reported = call('+13125550622'); await reported.arrive(); await reported.pickUp(); await reported.hangUp(0, 1)
  await reported.stepEnds('completed', { seconds: 1, bridged: false, parent: 'completed' })
  assert.equal((await state(reported)).outcome, 'missed')

  // Without the press-1 question the end of a talk can be reported before its beginning.
  await save({ screen: false, limits: { atOnce: 5, minutes: 60, perDay: 40 } })
  const turned = call('+13125550623'); await turned.arrive(); await turned.hangUp(0, 75); await turned.pickUp()
  const row = await state(turned)
  assert.deepEqual([row.outcome, row.durationSeconds], ['answered', 75])

  // A name pasted with a control character still makes a sentence the provider can read.
  const [business] = (await h.state()).business
  await h.command('business.save', { ...business, name: 'Lakeside\u0007Plumbing' })
  const sorry = call('+13125550624'); await sorry.arrive(); await sorry.nobodyAnswers()
  assert.match(sorry.now.said, /^Sorry, nobody at Lakeside Plumbing can/)
}
