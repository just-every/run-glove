import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { installation, business } from '../api/harness.mjs'
import { agentCompany } from './agent-company.mjs'
import { caller, phoneAccount } from './twilio-calls.mjs'

// COMM-009 through the agent door: an agent sees the calls nobody took, writes
// down what a person learned and closes them, and may suggest how the phones
// ring. Whose phones ring, the key and blocked callers stay with people.

const phones = ['+13125550201', '+13125550202'], onCall = '+13125550209', stranger = '+13125550777'
const evening = [{ day: 'mon', start: '08:00', end: '17:00' }, { day: 'sat', start: '09:00', end: '12:00' }]
const suggested = { mode: 'together', screen: true, hours: evening, outside: 'onCall', limits: { atOnce: 3, minutes: 30, perDay: 60 }, note: 'Ring both phones in the day.' }

export async function agentDealsWithMissedCalls(t) {
  const start = '2036-03-10T15:00:00.000Z', signed = await agentCompany()
  const account = phoneAccount({ accountSid: 'AC' + '5'.repeat(32), authToken: '6'.repeat(32), number: '+13125550300' })
  const h = await installation({ at: start, edge: account, bindings: signed.bindings }); t.after(() => h.close())
  const b = await business(h, { name: 'Lakeside Plumbing & Heat', currency: 'USD', timezone: 'America/Chicago' })
  const { tool, settings, adopt, at } = await signed.connect(h, start)
  const done = async (name, args, who) => { const answer = await tool(name, args, who); assert.ok(answer.result, `${name}: ${JSON.stringify(answer)}`); return answer.result }
  const write = (name, args = {}, who) => done(name, { idempotency_key: randomUUID(), ...args }, who)
  const refused = async (name, args, code, who) => { const answer = await tool(name, { ...(name.endsWith('.read') ? {} : { idempotency_key: randomUUID() }), ...args }, who); assert.equal(answer.code, code, `${name}: ${JSON.stringify(answer)}`); return answer }
  const version = async () => (await h.state()).business[0].version
  const setup = async () => (await h.request('/api/glove/voice/setup')).json()
  const activity = async kind => JSON.parse(await (await h.request('/api/glove/export')).text()).timeline.filter(e => e.kind === kind)
  const send = async request => h.mf.dispatchFetch(request.url, { method: request.method, headers: Object.fromEntries(request.headers), body: await request.text() })
  let rung = 0
  const miss = async from => { const call = caller(send, h.origin, account, { from, id: `agent-${++rung}` }); await call.arrive(); await call.nobodyAnswers() }

  // Before the owner set anything up, the agent reads what is missing.
  const before = await done('glove.phone.read')
  assert.deepEqual([before.number, before.settings, before.ready, before.steps.find(step => step.id === 'account').state], [null, null, false, 'todo'])
  await h.command('voice.connect', { version: await version(), provider: 'twilio', accountSid: account.accountSid, authToken: account.authToken, number: account.number })
  await h.command('voice.configure', { version: await version(), enabled: true, approved: true, phones, mode: 'order', screen: true, hours: [{ day: 'mon', start: '00:00', end: '23:59' }], outside: 'onCall', onCall })

  // A stranger rings twice: one line in the work list, with how long they have waited.
  await miss(stranger); await at('2036-03-10T17:00:00.000Z'); await miss(stranger)
  const work = await done('glove.work.read'), [line] = work.missedCalls.waiting
  assert.deepEqual([work.missedCalls.total, line.caller, line.count, line.waitingHours, line.customer, line.why], [1, stranger, 2, 2, null, 'Nobody answered'])
  assert.match(work.missedCalls.next, /cannot call or text.*office person/s)
  assert.deepEqual((await done('glove.calls.read', { status: 'waiting' })).calls.map(call => call.id), [line.id])
  assert.equal((await done('glove.calls.read', { search: 'nobody by this name' })).total, 0)

  // A note, once however often the call is repeated, and as the agent's own words.
  const callId = line.id, key = randomUUID(), noted = await write('glove.calls.note', { idempotency_key: key, callId, note: 'Olu rang back; they will call again.' })
  assert.deepEqual([noted.record.id, noted.record.state, noted.record.notes.map(note => note.text)], [callId, 'waiting', ['Olu rang back; they will call again.']])
  const again = await write('glove.calls.note', { idempotency_key: key, callId, note: 'Olu rang back; they will call again.' })
  assert.match(again.repeat.message, /Nothing was recorded/)
  await refused('glove.calls.note', { idempotency_key: key, callId, note: 'Something else' }, 'idempotency_conflict')
  assert.equal((await done('glove.calls.read', { id: callId })).calls[0].notes.length, 1)
  const [written] = await activity('call.noted')
  assert.match(written.summary, / for .+ added a note to the missed call from \+13125550777$/)
  // The desk changed the call since the agent read it.
  await refused('glove.calls.note', { callId, note: 'Late', expected_revision: line.version }, 'revision_conflict')

  // Who it was: a number somebody already has is refused, never assumed; a new customer is added with the number.
  const known = await h.command('customer.save', { name: 'Ana Ortega', phone: '(312) 555-0790' }); await h.command('customer.save', { name: 'Luis Ortega', phone: '312-555-0790' })
  await miss('+13125550790')
  const other = (await done('glove.calls.read', { search: '5550790' })).calls[0]
  assert.deepEqual([other.customer, other.candidates.map(row => row.name).sort()], [null, ['Ana Ortega', 'Luis Ortega']])
  assert.ok(other.candidates.some(row => row.id === known.id))
  assert.match((await refused('glove.calls.customer', { callId: other.id, name: 'Someone' }, 'duplicate')).name, / Ortega$/)
  assert.equal((await write('glove.calls.link', { callId: other.id, customerId: known.id })).record.customer.name, 'Ana Ortega')
  const { record: added } = await write('glove.calls.customer', { callId, name: 'Rosa Lind', address: '9 Elm St, Chicago, IL 60601' })
  const rosa = (await h.state()).customers.find(row => row.id === added.customer.id)
  assert.deepEqual([rosa.name, rosa.phone, added.count], ['Rosa Lind', stranger, 2])

  // Closed, off the list, and put back when it was a mistake.
  await refused('glove.calls.close', { callId, how: 'job' }, 'invalid_arguments')
  const closing = randomUUID(), { record: closed } = await write('glove.calls.close', { idempotency_key: closing, callId, how: 'calledBack', note: 'Olu spoke with Rosa.' })
  assert.deepEqual([closed.state, closed.settled.how, closed.notes.at(-1).text], ['settled', 'calledBack', 'Olu spoke with Rosa.'])
  assert.ok((await write('glove.calls.close', { idempotency_key: closing, callId, how: 'calledBack', note: 'Olu spoke with Rosa.' })).repeat)
  assert.equal((await activity('call.closed')).length, 1, 'the same key closes once')
  await refused('glove.calls.close', { callId, how: 'noNeed' }, 'call_state')
  assert.deepEqual((await done('glove.work.read')).missedCalls.waiting.map(call => call.id), [other.id])
  assert.equal((await done('glove.calls.read', { status: 'settled' })).calls[0].id, callId)
  assert.equal((await write('glove.calls.reopen', { callId })).record.state, 'waiting')

  // A job made from the call closes it: the call names its customer first, and one call makes one job.
  await miss('+13125550795')
  const third = (await done('glove.calls.read', { search: '5550795' })).calls[0], site = (await h.state()).sites.find(row => row.customerId === rosa.id)
  const leak = { callId: third.id, siteId: site.id, title: 'Leak under the sink' }
  await refused('glove.jobs.create', leak, 'call')
  await write('glove.calls.link', { callId: third.id, customerId: rosa.id })
  const { record: job } = await write('glove.jobs.create', leak)
  const answered = (await done('glove.calls.read', { id: third.id })).calls[0]
  assert.deepEqual([answered.state, answered.settled.how, answered.job.id], ['settled', 'job', job.id])
  await refused('glove.jobs.create', leak, 'duplicate')

  // How the day went, in the firm's own dates: every call, and what became of the people nobody reached.
  const helped = caller(send, h.origin, account, { from: '+13125550796', id: 'agent-helped' })
  await helped.arrive(); await helped.pickUp(); await helped.stepEnds('completed', { seconds: 60 })
  const day = await done('glove.calls.read', { from: '2036-03-10' })
  assert.deepEqual([day.from, day.to, day.firstCallOn, day.calls, day.answered, day.missed], ['2036-03-10', '2036-03-10', '2036-03-10', 5, 1, 4])
  assert.deepEqual([day.missedBecause, day.missedCallers, day.jobsFromMissedCalls, day.byDay], [{ unanswered: 4 }, { total: 3, stillWaiting: 2, job: 1 }, [job.number], [{ date: '2036-03-10', calls: 5, missed: 4 }]])
  assert.deepEqual(day.whoWasMissed.map(line => [line.caller, line.count, line.customer?.name ?? null, line.became, line.job?.number ?? null, line.lastNote]).sort(), [
    [stranger, 2, 'Rosa Lind', 'stillWaiting', null, 'Olu spoke with Rosa.'], ['+13125550790', 1, 'Ana Ortega', 'stillWaiting', null, null], ['+13125550795', 1, 'Rosa Lind', 'job', job.number, null]])
  assert.match(day.means, /took the call, not that the caller was helped.*Closed is not helped either.*does not know what a call was worth/)
  // Who took it, and that nothing was written down for that caller since, without the phone it rang on.
  assert.deepEqual(day.taken.map(({ at: _at, ...line }) => line), [{ caller: '+13125550796', minutes: 1, takenBy: 'another of the firm’s phones', customers: [], jobsSince: [], open: true }])
  assert.match(day.takenMeans, /nobody has written down what was promised: ask whoever took it.*a job for one says nothing about the others/)
  assert.doesNotMatch(day.notCounted, /branch/); assert.match(day.notCounted, /busy tone are recorded only up to 10 calls from one number/)
  assert.equal((await refused('glove.calls.read', { from: '2036-03-10', to: '2036-03-01' }, 'input')).message, 'from (2036-03-10) is after to (2036-03-01). Without to, the period ends today.')
  assert.equal((await done('glove.calls.read', { from: '2036-03-01', to: '2036-03-09' })).calls, 0)
  // The day after is outside the hours: the on-call phone took it, and the agent hears that much.
  await at('2036-03-11T09:00:00.000Z')
  const night = caller(send, h.origin, account, { from: '+13125550797', id: 'agent-night' })
  await night.arrive(); await night.pickUp(); await night.stepEnds('completed', { seconds: 60 })
  assert.deepEqual((await done('glove.calls.read', { from: '2036-03-11' })).taken.map(line => [line.caller, line.takenBy]), [['+13125550797', 'the on-call phone']])
  await refused('glove.calls.read', { from: 'last week' }, 'invalid_arguments')

  // The owner's agent reads the setup without the phones, and suggests another. Nothing rings differently.
  const read = await done('glove.phone.read')
  assert.deepEqual([read.number, read.settings.phones, read.settings.onCallPhone, read.settings.mode, read.settings.outside, read.suggestion], [account.number, 2, true, 'order', 'onCall', null])
  const atTwilio = read.steps.find(step => step.id === 'address')
  assert.deepEqual([read.ready, atTwilio.state, atTwilio.next], [true, 'unknown', undefined], 'nothing is left to do, and the owner is not sent to check again')
  assert.match(atTwilio.text, /rings anybody while Glove cannot be reached, is not shown to you, and ready does not count either.*owner’s Calls page asks Twilio each time it is opened/)
  for (const extra of [{ phones: ['+13125550666'] }, { onCall: '+13125550666' }, { authToken: '7'.repeat(32) }, { number: '+13125550666' }, { enabled: true }, { approved: true }]) await refused('glove.phone.propose', { ...suggested, ...extra }, 'undeclared_arguments')
  await refused('glove.phone.propose', { ...suggested, hours: [] }, 'input')
  const { record: suggestion } = await write('glove.phone.propose', suggested)
  assert.deepEqual([suggestion.mode, suggestion.hours, suggestion.note], ['together', evening, suggested.note])
  const page = await setup()
  assert.deepEqual([page.proposal.id, page.proposal.mode, page.voice.mode, page.voice.phones], [suggestion.id, 'together', 'order', phones], 'the owner sees the suggestion and nothing has changed')
  assert.equal((await done('glove.phone.read')).suggestion.id, suggestion.id)

  // Only sponsors who deal with calls, and only for their own branch. The setup is for the owner's agent alone.
  const member = person => ({ id: randomUUID(), email: `${person.name.toLowerCase().replace(/[^a-z]/g, '')}@example.test`, name: person.name, role: 'member', invite: 1 })
  const people = Object.fromEntries(['office', 'dispatcher', 'agent', 'priyaPerson'].map(key => [key, member(b[key])]))
  await settings(Object.values(people)); await adopt()
  const as = key => ({ sub: people[key].id, email: people[key].email, consent: randomUUID(), act: { sub: `agent-of-${key}`, name: 'Desk agent' } })
  const [office, dispatcher, technician, clerk] = ['office', 'dispatcher', 'priyaPerson', 'agent'].map(as)
  assert.equal((await done('glove.work.read', {}, office)).missedCalls.total, 2)
  assert.equal((await write('glove.calls.note', { callId, note: 'From the dispatcher’s agent' }, dispatcher)).record.notes.at(-1).text, 'From the dispatcher’s agent')
  for (const who of [office, dispatcher, technician, clerk]) {
    await refused('glove.phone.read', {}, 'forbidden', who)
    await refused('glove.phone.propose', suggested, 'forbidden', who)
  }
  await refused('glove.calls.read', {}, 'forbidden', technician)
  await refused('glove.calls.close', { callId, how: 'noNeed' }, 'forbidden', technician)
  assert.equal((await done('glove.work.read', {}, clerk)).missedCalls, undefined)
  await refused('glove.calls.read', {}, 'forbidden', clerk)
  await refused('glove.calls.close', { callId, how: 'noNeed' }, 'not_found', clerk)
  await refused('glove.jobs.create', { ...leak, callId }, 'not_found', clerk)
  const branch = await h.command('branch.save', { name: 'North Shore', prefix: 'NTH', zips: [], timezone: 'America/Chicago' })
  await h.command('branch.limit', { operatorId: b.office.id, branchId: branch.id })
  assert.equal((await done('glove.calls.read', {}, office)).total, 0, 'another branch’s calls stay out of sight')
  assert.match((await done('glove.calls.read', { from: '2036-03-10' }, office)).notCounted, /sponsor’s branch only: a stranger’s call/)
  await refused('glove.calls.note', { callId, note: 'No' }, 'not_found', office)

  // No tool blocks a caller, and no other way an agent works does: only a signed-in person.
  for (const name of ['glove.calls.block', 'glove.calls.unblock', 'glove.phone.configure', 'glove.calls.text']) await refused(name, { callId }, 'tool_not_found')
  const { version: now } = (await done('glove.calls.read', { id: callId })).calls[0]
  const { token } = await h.command('token.issue', { name: 'Desk program', role: 'office' })
  for (const [type, payload] of [['call.block', { callId, version: now }], ['call.unblock', { number: stranger }]]) {
    const answer = await h.request('/api/glove/commands', { method: 'POST', as: '', headers: { authorization: `Bearer ${token}` }, body: { commandId: randomUUID(), type, payload } })
    assert.deepEqual([answer.status, (await answer.json()).error.code], [403, 'FORBIDDEN'], type)
  }
  assert.deepEqual((await setup()).blocked, [])

  // Pause stops every one of these tools, also a repeated call; Stop ends the agent.
  const calls = [['glove.calls.read', {}], ['glove.phone.read', {}], ['glove.calls.note', { callId, note: 'x' }], ['glove.calls.link', { callId, customerId: known.id }], ['glove.calls.customer', { callId, name: 'x' }],
    ['glove.calls.close', { callId, how: 'noNeed' }], ['glove.calls.reopen', { callId }], ['glove.phone.propose', suggested], ['glove.calls.note', { idempotency_key: key, callId, note: 'Olu rang back; they will call again.' }]]
  await h.command('agents.pause', { paused: true })
  const held = (await h.state()).version
  for (const [name, args] of calls) await refused(name, args, 'agents_paused')
  assert.equal((await h.state()).version, held, 'a paused agent changes nothing')
  await h.command('agents.pause', { paused: false })

  // Nothing the door keeps or answers names whose phones ring, the account or its key.
  const kept = async () => (await Promise.all(['audit', 'calls', 'approvals', 'reviews', 'events'].map(async table => JSON.stringify((await h.db.prepare(`SELECT * FROM agent_door_${table}`).all()).results)))).join('\n')
  const shown = JSON.stringify([before, work, read, suggestion, await done('glove.phone.read'), await done('glove.calls.read')]) + await kept()
  for (const secret of [...phones, onCall, account.accountSid, account.authToken]) assert.ok(!shown.includes(secret), 'an agent never learns this')
  assert.equal(account.reads.length, 0, 'an agent’s read asks the phone provider nothing')

  // Erasing the caller takes them out of what the door kept too.
  const preview = await h.command('privacy.preview', { customerId: rosa.id, version: (await h.state()).customers.find(row => row.id === rosa.id).version })
  await h.command('privacy.erase', { customerId: rosa.id, version: preview.version ?? (await h.state()).customers.find(row => row.id === rosa.id).version, confirm: 'ERASE', fingerprint: preview.fingerprint })
  const left = await kept()
  assert.deepEqual([stranger, callId, third.id, 'Rosa'].filter(value => left.includes(value)), [])

  const stopped = await h.request('/agents/api/agents/bookkeeper/revoke', { method: 'POST', body: {} })
  assert.equal(stopped.status, 200, await stopped.clone().text())
  for (const [name, args] of calls) assert.ok(!(await tool(name, { idempotency_key: name.endsWith('.read') ? undefined : randomUUID(), ...args })).result, `${name} after Stop`)
}
