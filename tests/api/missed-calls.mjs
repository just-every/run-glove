import assert from 'node:assert/strict'
import { installation, business } from './harness.mjs'
import { caller, phoneAccount } from '../fixtures/twilio-calls.mjs'

// COMM-009: a firm that has only a phone number. Strangers ring through, and a
// call nobody took waits at the desk until somebody deals with it.

const phones = ['+13125550201', '+13125550202'], stranger = '+13125550777'

export async function firm(t, at) {
  const account = phoneAccount({ accountSid: 'AC' + '5'.repeat(32), authToken: '6'.repeat(32), number: '+13125550300' })
  const h = await installation({ at, edge: account }); t.after(() => h.close())
  const b = await business(h, { name: 'Lakeside Plumbing & Heat', currency: 'USD', timezone: 'America/Chicago' })
  const send = async request => h.mf.dispatchFetch(request.url, { method: request.method, headers: Object.fromEntries(request.headers), body: await request.text() })
  const version = async () => (await h.state()).business[0].version
  let calls = 0
  return {
    h, b, account, send, version,
    clock: value => h.request('/__test/clock', { method: 'POST', body: { at: value } }),
    connect: async (values = {}, opts) => h.command('voice.connect', { version: await version(), provider: 'twilio', accountSid: account.accountSid, authToken: account.authToken, number: '+1 (312) 555-0300', ...values }, opts),
    save: async (values = {}, opts) => h.command('voice.configure', { version: await version(), enabled: true, approved: true, phones, mode: 'order', screen: true, ...values }, opts),
    call: (from = stranger) => caller(send, h.origin, account, { from, id: ++calls }),
    setup: async (check = false) => { const answer = await h.request(`/api/glove/voice/setup${check ? '?check=1' : ''}`); assert.equal(answer.status, 200, await answer.clone().text()); return answer.json() },
    desk: async (person = b.office) => (await person.state()).missedCalls,
  }
}
const step = (setup, id) => setup.steps.find(s => s.id === id)

/** The owner's one setup: account and number, phones, hours, and what is still missing. */
export async function phoneSetup(t) {
  const { h, b, account, connect, save, setup, call, version, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z') // Monday, 10:00 in Chicago
  let page = await setup()
  assert.equal(page.line, null); assert.equal(page.ready, false)
  assert.equal(step(page, 'account').state, 'todo')
  for (const person of [b.office, b.dispatcher, b.agent, b.priyaPerson]) {
    assert.equal((await h.request('/api/glove/voice/setup', { as: person.cookie })).status, 403)
    await person.run('voice.connect', {}, { error: 'FORBIDDEN' })
  }
  await save({}, { error: 'CONSENT' })
  for (const wrong of [{ accountSid: 'AC1' }, { authToken: 'short' }, { number: '911' }]) await connect(wrong, { error: 'INPUT' })
  await connect()
  page = await setup()
  assert.deepEqual(page.line, { number: account.number, accountSid: account.accountSid, forTexts: false, connected: true })
  assert.equal(account.reads.length, 0, 'opening the page asks the provider nothing')
  // The check names the one thing still to do at the provider, and changes nothing there.
  assert.equal(step(await setup(true), 'address').state, 'todo')
  account.line.voice_url = page.address
  account.line.voice_method = 'GET'; assert.match(step(await setup(true), 'address').text, /GET/)
  account.line.voice_method = 'POST'; account.line.trunk_sid = 'TK1'; assert.match(step(await setup(true), 'address').text, /trunk/)
  account.line.trunk_sid = null; assert.equal(step(await setup(true), 'address').state, 'done')
  // Nothing in Glove can answer or list a call while Glove is down, so the check says what Twilio then does.
  const outage = step(await setup(true), 'outage')
  assert.equal(outage.state, 'todo'); assert.match(outage.text, /Callers then hear an error/); assert.match(outage.next, /Primary handler fails/)
  account.line.voice_fallback_url = page.address
  const circle = step(await setup(true), 'outage'); assert.equal(circle.state, 'todo'); assert.match(circle.text, /leads back to Glove itself.*Callers then hear an error/)
  account.line.voice_fallback_url = 'https://handler.example.test/rings-the-owner'; assert.equal(step(await setup(true), 'outage').state, 'done')
  account.account.type = 'Trial'; assert.equal(step(await setup(true), 'trial').state, 'todo'); account.account.type = 'Full'
  account.unavailable = true; assert.equal(step(await setup(true), 'address').state, 'unknown'); account.unavailable = false
  await connect({ authToken: 'f'.repeat(32) }); assert.equal(step(await setup(true), 'key').state, 'todo', 'a key the provider refuses is named')
  await connect(); assert.equal(step(await setup(true), 'key'), undefined)
  // Before any phone is chosen a call is not taken, and the page says so.
  assert.ok((await call().arrive()).hungUp)
  assert.equal(step(await setup(), 'phones').state, 'todo')

  for (const number of ['911', '112', '000', '+1911', '+13129110000', '+19115550100', '+19005550100', '+449012345678', '0312 555 0201', account.number]) await save({ phones: [number] }, { error: 'INPUT' })
  await save({ phones: [phones[0], '+1 312-555-0201'] }, { error: 'INPUT' })
  await save({ outside: 'onCall', onCall: '+13125550209' }, { error: 'INPUT' })
  await save({ limits: { atOnce: 500 } }, { error: 'INPUT' })
  await save({ recording: true }, { error: 'RECORDING_POLICY' })
  const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri'].map(day => ({ day, start: '08:00', end: '17:00' }))
  await save({ mode: 'together', hours: weekdays, outside: 'message' })
  assert.equal(step(await setup(), 'phones').text, 'Ringing is on, for 2 phones in your hours.')
  let ringing = call(), heard = await ringing.arrive()
  assert.deepEqual(heard.rings.map(r => r.number), phones, 'both phones ring together')
  assert.equal(heard.shows, account.number); assert.equal(heard.limit, 3600)
  assert.equal(step(await setup(), 'tried').state, 'done')
  assert.equal((await setup()).lastCall.state, 'ringing')
  // A switched-off mobile's voicemail stops the others ringing: they get their turn one by one.
  const early = call('+13125550779'); await early.arrive(); await early.pickUp(0, { press: null })
  assert.deepEqual((await early.stepEnds('completed', { seconds: 3, bridged: false })).rings.map(r => r.number), [phones[0]])
  assert.deepEqual((await early.stepEnds('completed', { seconds: 3, bridged: false })).rings.map(r => r.number), [phones[1]])
  assert.ok((await early.stepEnds()).said)
  const rangOut = call('+13125550780'); await rangOut.arrive()
  assert.ok((await rangOut.stepEnds()).said, 'phones that all rang out are not rung again')
  await ringing.pickUp(1); await ringing.stepEnds('completed', { seconds: 95, bridged: true })
  page = await setup(true)
  assert.deepEqual([page.ready, page.ringsNow, page.lastCall.state, page.lastCall.durationSeconds], [true, true, 'answered', 95])

  await clock('2030-03-12T01:00:00.000Z') // Monday, 20:00 in Chicago
  heard = await call('+13125550778').arrive()
  assert.equal(heard.said, 'Lakeside Plumbing & Heat is closed right now, but we have noted that you rang.')
  assert.equal((await call('anonymous').arrive()).said, 'Lakeside Plumbing & Heat is closed right now. We cannot see your number, so please call us again.')
  assert.equal(heard.rings.length, 0)
  assert.equal((await desk()).waiting.find(c => c.caller === '+13125550778').reason, 'closed')
  assert.equal((await setup()).ringsNow, false)
  await save({ hours: weekdays, outside: 'onCall', onCall: '+13125550209' })
  assert.deepEqual((await call().arrive()).rings.map(r => r.number), ['+13125550209'])
  assert.equal(step(await setup(), 'phones').text, 'Ringing is on, for 2 phones in your hours, and for the on-call phone outside them.')
  // The on-call phone stays saved while something else is chosen, and rings only when it is chosen again.
  await save({ hours: weekdays, outside: 'message' })
  assert.equal((await setup()).voice.onCall, '+13125550209')
  assert.equal((await call('+13125550782').arrive()).rings.length, 0)
  await connect({ number: '+13125550209' }); assert.equal((await setup()).line.number, '+13125550209', 'a saved phone that does not ring may become the business number')
  await save({ hours: weekdays, outside: 'message' }); assert.equal((await setup()).voice.onCall, null)
  await connect(); await save({ hours: weekdays, outside: 'onCall', onCall: '+13125550209' })
  await connect({ number: '+13125550209' }, { error: 'INPUT' })
  await save({ hours: weekdays, outside: 'message', onCall: null }); assert.equal((await setup()).voice.onCall, null)
  await save({ hours: weekdays, outside: 'ring' })
  assert.deepEqual((await call().arrive()).rings.map(r => r.number), [phones[0]])
  assert.equal(step(await setup(), 'phones').text, 'Ringing is on, for 2 phones, at every hour of the day and night.')

  // An agent may suggest how calls ring; the numbers, the key and turning calls on stay with the owner.
  await h.command('voice.propose', { mode: 'together', phones }, { error: 'FORBIDDEN' })
  await b.office.run('voice.propose', { mode: 'together' }, { error: 'FORBIDDEN' })
  await h.command('voice.propose', { mode: 'together', screen: true, hours: weekdays, outside: 'message', note: 'Ring both phones in the day.' })
  page = await setup()
  assert.equal(page.proposal.note, 'Ring both phones in the day.'); assert.equal(page.voice.mode, 'order', 'a suggestion changes nothing')
  await h.command('voice.dismissProposal', { version: await version() })
  assert.equal((await setup()).proposal, null)

  // Pause and Stop hold what agents do, never the firm's phone.
  await h.command('agents.pause', { paused: true })
  assert.deepEqual((await call('+13125550781').arrive()).rings.map(r => r.number), [phones[0]], 'phones ring while agents are paused')
  await h.command('agents.pause', { paused: false })

  // A new key for the same number keeps the phones ringing; another number waits for the owner.
  await connect(); page = await setup()
  assert.deepEqual([page.voice.enabled, step(page, 'tried').state], [true, 'done'])
  await connect({ number: '+13125550301' }); page = await setup()
  assert.deepEqual([page.voice.enabled, step(page, 'tried').state], [false, 'todo'])
  // A set-up from before the hours and the press-1 question rings on, and the page says what that means.
  await connect(); await save({ screen: false })
  assert.match(step(await setup(), 'phones').text, /^Ringing is on, for 2 phones, at every hour of the day and night\. .*voicemail can take one that way, and that caller is not under Missed calls\.$/)
  await save()
  for (const path of ['/api/glove/voice/setup?check=1', '/api/glove/state', '/api/glove/export']) assert.ok(!(await (await h.request(path)).text()).includes(account.authToken), `${path} never shows the key`)
  const forOffice = JSON.stringify(await b.office.state())
  for (const secret of [account.accountSid, ...phones]) assert.ok(!forOffice.includes(secret), 'the desk does not read the settings')
  await h.command('voice.connect', { version: await version(), provider: null })
  assert.equal((await setup()).line, null)
  assert.equal((await call().arrive()).status, 401, 'a disconnected number is no longer believed')
}

/** Every caller rings; nobody becomes a customer by calling; nobody can run up the bill. */
export async function strangersRing(t) {
  const { h, b, account, send, connect, save, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect(); await save()
  const customers = (await h.state()).customers.length
  const ringing = call(); let heard = await ringing.arrive()
  assert.deepEqual(heard.rings.map(r => r.number), [phones[0]])
  assert.equal((await desk()).waiting.length, 0, 'a ringing call is not missed yet')
  // A mobile's voicemail picks up and presses nothing: the next phone still rings.
  await ringing.pickUp(0, { press: null })
  heard = await ringing.stepEnds('completed', { seconds: 9, bridged: false })
  assert.deepEqual(heard.rings.map(r => r.number), [phones[1]])
  heard = await ringing.stepEnds()
  assert.equal(heard.said, 'Sorry, nobody at Lakeside Plumbing & Heat can take your call right now, but we have noted that you rang.')
  assert.ok(heard.hungUp)
  let [line] = (await desk()).waiting
  assert.deepEqual([line.caller, line.at, line.customer, line.count, line.why], [stranger, '2030-03-11T15:00:00.000Z', null, 1, 'Picked up, perhaps by a voicemail, but nobody pressed 1'])
  assert.equal((await h.state()).customers.length, customers, 'nobody becomes a customer by calling')

  await clock('2030-03-11T15:05:00.000Z')
  const withheld = call('anonymous'); assert.equal((await withheld.arrive()).rings.length, 1)
  assert.equal((await withheld.nobodyAnswers()).said, 'Sorry, nobody at Lakeside Plumbing & Heat can take your call right now. We cannot see your number, so please call us again.', 'nobody is told to wait for a call back that cannot come')
  assert.deepEqual((await desk()).waiting.filter(c => c.caller === null).map(c => [c.count, c.why]), [[1, 'Nobody answered']], 'a withheld number is listed without one')
  // The caller gives up first: the provider may report that, or nothing at all.
  const gaveUp = call('+13125550779'); await gaveUp.arrive(); await gaveUp.stepEnds('canceled', { parent: 'completed' })
  const silent = call('+13125550780'); await silent.arrive()
  await clock('2030-03-11T15:10:00.000Z')
  const waiting = (await desk()).waiting
  assert.equal(waiting.find(c => c.caller === '+13125550779').reason, 'hungUp')
  assert.ok(waiting.some(c => c.caller === '+13125550780'), 'a call the provider never finished reporting still waits')
  // A taken call the provider only half reports is not listed as missed.
  const taken = call('+13125550781'); await taken.arrive(); await taken.pickUp(); await taken.hangUp(0, 42)
  assert.ok(!(await desk()).waiting.some(c => c.caller === '+13125550781'))
  assert.equal((await h.state()).conversations.find(c => c.providerCallId === taken.sid).durationSeconds, 42)
  // The owner sees whose phone had it, and that nothing has come into Glove for that caller.
  const takenNow = async () => (await (await h.request('/api/glove/voice/setup')).json()).taken.map(({ caller, minutes, phone, customers, jobsSince }) => ({ caller, minutes, phone, customers, jobsSince }))
  assert.deepEqual(await takenNow(), [{ caller: '+13125550781', minutes: .7, phone: phones[0], customers: [], jobsSince: [] }])
  assert.equal((await h.state()).takenWithoutJob, 1)
  assert.equal((await b.office.state()).takenWithoutJob, undefined, 'who took a call is for the owner')

  // The caller rings again and gets through: nobody has to call back.
  const again = call(); await again.arrive(); await again.pickUp(); await again.stepEnds('completed', { seconds: 30, bridged: true })
  assert.ok(!(await desk()).waiting.some(c => c.caller === stranger))

  // Forged, foreign or altered callbacks change nothing.
  const before = (await h.state()).version
  const forged = caller(send, h.origin, { ...account, authToken: '7'.repeat(32) }, { id: 'forged' })
  assert.equal((await forged.arrive()).status, 401)
  assert.equal((await call().arrive({ To: '+13125550999' })).status, 401)
  const probe = call('+13125550782'); await probe.arrive(); const real = probe.now
  probe.now = { ...real, action: real.action.replace('step=0', 'step=5') }
  assert.equal((await probe.stepEnds()).status, 401)
  probe.now = { ...real, action: `${real.action}&phones=%2B13125550666` }
  assert.equal((await probe.stepEnds()).status, 401, 'nothing sent with a call chooses who rings')
  probe.now = real; await probe.nobodyAnswers()
  assert.ok((await h.state()).version > before)

  // Blocked callers, the firm's own number and too many calls hear a busy tone.
  line = (await desk()).waiting.find(c => c.caller === '+13125550782')
  await b.office.run('call.block', { callId: line.id, version: line.version })
  heard = await call('+13125550782').arrive(); assert.ok(heard.rejected); assert.equal(heard.rings.length, 0)
  assert.ok(!(await desk()).waiting.some(c => c.caller === '+13125550782'))
  assert.equal((await desk()).settled.find(c => c.caller === '+13125550782').settled.how, 'blocked')
  await b.office.run('call.unblock', { number: '+13125550782' }, { error: 'FORBIDDEN' })
  await h.command('call.unblock', { number: '+13125550782' })
  assert.equal((await call('+13125550782').arrive()).rings.length, 1)
  assert.ok((await call(account.number).arrive()).rejected, 'a phone that forwards back never rings in a circle')
  await clock('2030-03-11T16:00:00.000Z')
  await save({ limits: { atOnce: 1, minutes: 5, perDay: 10 } })
  assert.equal((await h.state()).conversations.filter(c => c.provider === 'twilio').length, 8, 'eight have rung today')
  const only = call('+13125550783'); assert.equal((await only.arrive()).limit, 300)
  assert.ok((await call('+13125550784').arrive()).rejected, 'one call at once')
  await only.nobodyAnswers()
  const tenth = call('+13125550785'); assert.equal((await tenth.arrive()).rings.length, 1); await tenth.nobodyAnswers()
  assert.ok((await call('+13125550786').arrive()).rejected, 'the day’s limit holds')
  const turnedAway = (await desk()).waiting
  assert.deepEqual(['+13125550784', '+13125550786'].map(number => turnedAway.find(c => c.caller === number).reason), ['busy', 'limit'], 'callers turned away still wait to be called back')
}

/** The desk calls back, notes, links, adds a customer or a job, closes, and can undo a close. */
export async function deskCallsBack(t) {
  const { h, b, connect, save, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect(); await save()
  const miss = async from => { const c = call(from); await c.arrive(); await c.nobodyAnswers() }
  await miss(); await clock('2030-03-11T15:20:00.000Z'); await miss()
  let [line] = (await desk()).waiting
  assert.deepEqual([line.count, line.firstAt, line.at], [2, '2030-03-11T15:00:00.000Z', '2030-03-11T15:20:00.000Z'], 'one caller is one line')
  for (const person of [b.priyaPerson, b.agent]) { assert.equal((await person.state()).missedCalls, undefined); await person.run('call.close', { callId: line.id, version: line.version, how: 'noNeed' }, { error: 'FORBIDDEN' }) }
  const use = (extra = {}) => ({ callId: line.id, version: line.version, ...extra })
  const stale = await b.office.run('call.note', { ...use(), version: 99, note: 'Late' }, { error: 'STALE' })
  assert.ok(!JSON.stringify(stale).includes(phones[0]), 'a refusal does not show whose phones ring')
  line = await b.office.run('call.note', use({ note: 'Left a message with their neighbour.' }))
  assert.equal(line.notes[0].by.name, 'Olu Office')
  await b.office.run('job.create', { callId: line.id, siteId: b.site.id, customerId: b.customer.id, title: 'Leak' }, { error: 'CALL' })
  line = await b.office.run('call.close', use({ how: 'noNeed' }))
  assert.equal((await desk()).waiting.length, 0, 'closing the line closes every call it stands for')
  await b.office.run('call.reopen', use())
  ;[line] = (await desk()).waiting
  assert.equal(line.count, 2, 'calls closed together come back together')
  line = await b.office.run('call.customer', use({ name: 'Rosa Lind', address: '9 Elm St, Chicago, IL 60601' }))
  assert.equal(line.customer.name, 'Rosa Lind'); assert.equal(line.count, 2)
  let state = await h.state()
  const rosa = state.customers.find(c => c.id === line.customer.id), site = state.sites.find(s => s.customerId === rosa.id)
  assert.equal(rosa.phone, stranger)
  await b.office.run('job.create', { callId: line.id, customerId: rosa.id, siteId: site.id, title: 'Leak under the sink' })
  assert.equal((await desk()).waiting.length, 0)
  let settled = (await desk()).settled[0]
  assert.deepEqual([settled.settled.how, settled.job.id], ['job', (await h.state()).jobs.find(j => j.customerId === rosa.id).id])

  // The same caller next week is known, and a second person at the desk sees who settled it.
  await clock('2030-03-12T15:00:00.000Z'); await miss()
  ;[line] = (await desk(b.dispatcher)).waiting
  assert.equal(line.customer.id, rosa.id)
  await b.dispatcher.run('call.close', use({ how: 'maybe' }), { error: 'INPUT' })
  line = await b.dispatcher.run('call.close', use({ how: 'calledBack', note: 'Booked for Thursday.' }))
  assert.deepEqual([line.state, line.settled.how, line.settled.by], ['settled', 'calledBack', 'Sam Ortiz'])
  await b.office.run('call.close', use({ how: 'noNeed' }), { error: 'CALL_STATE' })
  line = await b.office.run('call.reopen', use())
  assert.equal((await desk()).waiting[0].id, line.id)
  await b.office.run('call.close', use({ how: 'noNeed' }))

  // A number that is already somebody's is offered, never assumed; a withheld call can be linked by hand.
  await h.command('customer.save', { name: 'Ana Ortega', phone: '(312) 555-0790' }); await h.command('customer.save', { name: 'Luis Ortega', phone: '312-555-0790' })
  await miss('+13125550790')
  line = (await desk()).waiting.find(c => c.caller === '+13125550790')
  assert.equal(line.customer, null); assert.deepEqual(line.candidates.map(c => c.name).sort(), ['Ana Ortega', 'Luis Ortega'])
  await b.office.run('call.customer', use({ name: 'Someone' }), { error: 'DUPLICATE' })
  line = await b.office.run('call.link', use({ customerId: line.candidates[0].id }))
  assert.ok(line.customer)
  await miss('anonymous'); line = (await desk()).waiting.find(c => c.caller === null)
  await b.office.run('call.block', use(), { error: 'CALL_STATE' })
  await b.office.run('call.link', use({ customerId: rosa.id }))

  // Somebody limited to a branch sees a stranger's call once it is linked to a customer of that branch, and blocks nobody.
  const north = await h.command('branch.save', { name: 'North', prefix: 'NOR', timezone: 'America/Chicago', zips: [] })
  const limited = await h.person('Nora North', 'office')
  await h.command('branch.limit', { operatorId: limited.id, branchId: north.id })
  const local = await limited.run('customer.save', { name: 'North Bakery', phone: '+13125550795' })
  await miss('+13125550796')
  assert.equal((await desk(limited)).waiting.length, 0)
  line = (await desk()).waiting.find(c => c.caller === '+13125550796')
  await limited.run('call.close', use({ how: 'noNeed' }), { error: 'NOT_FOUND' })
  await b.office.run('call.link', use({ customerId: local.id }))
  ;[line] = (await desk(limited)).waiting
  assert.equal(line.customer.name, 'North Bakery')
  await limited.run('call.block', use(), { error: 'FORBIDDEN' })
  await limited.run('call.close', use({ how: 'calledBack' }))

  // Erasing the person takes every call from their number with them, and the firm's phones keep ringing.
  await miss('+13125550791'); line = (await desk()).waiting.find(c => c.caller === '+13125550791')
  await b.office.run('call.block', use())
  const theirs = await h.command('customer.save', { name: 'Kit Moss', phone: '(312) 555-0791' })
  const preview = await h.command('privacy.preview', { customerId: theirs.id, version: theirs.version })
  await h.command('privacy.erase', { customerId: theirs.id, version: theirs.version, confirm: 'ERASE', fingerprint: preview.fingerprint })
  const left = await (await h.request('/api/glove/export')).text()
  assert.ok(!left.includes('3125550791') && !JSON.parse(left).conversations.some(c => c.id === line.id), 'neither the number nor the call of the erased person is kept')
  assert.equal((await call('+13125550791').arrive()).rings[0].number, phones[0])
}
