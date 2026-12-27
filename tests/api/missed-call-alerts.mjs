import assert from 'node:assert/strict'
import { firm } from './missed-calls.mjs'
import { decrypt, phoneKeys } from '../fixtures/push-service.mjs'

// COMM-009: the alert that a call was missed, through the command, provider,
// scheduled and state doors, with the push service faked at the network edge.

/** Whoever deals with missed calls chooses the alert for a device; it says one fixed line, once a call, while they still may. */
export async function missedCallAlerts(t) {
  const { h, b, connect, save, call, clock, desk } = await firm(t, '2030-03-11T15:00:00.000Z')
  await connect(); await save()
  const url = name => `https://push.example.test/send/${name}`, keys = {}, sent = name => h.pushes.sent.filter(p => p.endpoint === url(name)).length
  const choose = async (person, name, opts) => { keys[name] ??= await phoneKeys(); return person.run('call.alertOn', { endpoint: url(name), keys: keys[name].keys, device: name }, opts) }
  const events = async kind => (await h.db.prepare('SELECT id,command_id AS commandId,summary,data FROM glove_events WHERE kind=? ORDER BY sequence').bind(kind).all()).results
  /** The caller is answered before the push service is, so wait until every device told of this call has its outcome. */
  const told = async sid => {
    for (let i = 0; i < 100; i++) {
      const alerted = (await events('call.alerted')).at(-1), outcomes = alerted ? (await events('push.outcome')).filter(e => e.commandId === alerted.commandId) : []
      const about = alerted && (await h.state()).conversations.find(c => alerted.id === `${c.id}:alert`)
      if (about?.providerCallId === sid && outcomes.length === JSON.parse(alerted.data).devices) return outcomes.length
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.fail('no alert was recorded for this call')
  }
  const miss = async from => { const c = call(from); await c.arrive(); await c.nobodyAnswers(); return c }
  const owner = { run: h.command }, answering = await h.command('role.save', { name: 'Answering service', permissions: ['call.note'] }), filing = await h.command('role.save', { name: 'Filing', permissions: ['customer.save'] })
  const ann = await h.person('Ann Answers', `custom:${answering.id}`), fay = await h.person('Fay Files', `custom:${filing.id}`), vic = await h.person('Vic Viewer', 'viewer')

  // It starts off, and only the people who see the missed calls can turn it on, each for their own device.
  await choose(b.office, 'office', { error: 'PUSH' })
  await h.command('push.setup', {})
  for (const person of [b.priyaPerson, b.agent, fay, vic]) { assert.ok(!(await person.state()).actor.commands.includes('call.alertOn')); await choose(person, 'nobody', { error: 'FORBIDDEN' }) }
  keys.priya = await phoneKeys(); await b.priyaPerson.run('push.subscribe', { endpoint: url('priya'), keys: keys.priya.keys })
  await miss('+13125550701')
  for (const [person, name] of [[owner, 'owner'], [b.office, 'office'], [b.dispatcher, 'dispatcher'], [ann, 'ann']]) await choose(person, name)
  const mine = await (await h.request('/api/glove/push', { as: b.office.cookie })).json()
  assert.deepEqual(mine.devices.map(d => [d.device, d.thisSession, d.lastOutcome]), [['office', true, null]])

  // Answered: nobody is told. Missed: each chosen device once, also when the provider says it twice, at the same time and later.
  const answered = call('+13125550702'); await answered.arrive(); await answered.pickUp(); await answered.stepEnds('completed', { seconds: 60 })
  const missed = call('+13125550703'); await missed.arrive(); await missed.stepEnds()
  const last = missed.now; await Promise.all([missed.stepEnds(), missed.stepEnds()])
  assert.equal(await told(missed.sid), 4)
  missed.now = last; await missed.stepEnds()
  const readAlert = async (push, name) => JSON.parse(await decrypt(push.body, keys[name]))
  const notice = await readAlert(h.pushes.sent.find(p => p.endpoint === url('owner')), 'owner')
  assert.deepEqual(Object.keys(notice).sort(), ['body', 'title', 'view'])
  assert.equal(notice.view, 'missed-calls')
  assert.ok(notice.title.trim() && notice.body.trim())
  assert.doesNotMatch(JSON.stringify(notice), /\d|twilio/i)
  assert.equal(sent('priya'), 0, 'a technician’s phone hears of visits only')

  // A push service that fails loses nothing: the call waits, the others hear of it, and nobody tries again.
  h.pushes.status[url('office')] = 500; h.pushes.status[url('dispatcher')] = 410
  assert.equal(await told((await miss('+13125550704')).sid), 4)
  assert.ok((await desk()).waiting.some(line => line.caller === '+13125550704'))
  const [office] = (await (await h.request('/api/glove/push', { as: b.office.cookie })).json()).devices
  assert.match(office.lastOutcome, /500/)
  assert.deepEqual((await (await h.request('/api/glove/push', { as: b.dispatcher.cookie })).json()).devices, [])
  assert.deepEqual((await events('push.outcome')).map(e => JSON.parse(e.data).status).sort(), [201, 201, 201, 201, 201, 201, 410, 500])
  h.pushes.status = {}

  // Whoever turned it off, lost the permission, changed role or signed out is told of nothing more.
  await choose(b.dispatcher, 'dispatcher')
  await b.dispatcher.run('call.alertOff', { endpoint: url('dispatcher') })
  await h.command('role.save', { ...answering, permissions: ['customer.save'] })
  assert.equal(await told((await miss('+13125550705')).sid), 2, 'the owner and the office')
  await h.command('role.save', { id: answering.id, version: answering.version + 1, name: answering.name, permissions: ['call.note'] })
  await h.command('role.set', { operatorId: b.office.id, role: 'viewer' })
  await choose(b.dispatcher, 'dispatcher')
  assert.equal((await h.request('/auth/signout', { method: 'POST', as: b.dispatcher.cookie, body: {} })).status, 204)
  assert.equal(await told((await miss('+13125550706')).sid), 1, 'only the owner; a permission given back does not turn it on again')

  // Somebody limited to a branch hears only of a call that is on their own list.
  const north = await h.command('branch.save', { name: 'North', prefix: 'NOR', timezone: 'America/Chicago', zips: [] }), nora = await h.person('Nora North', 'office')
  await h.command('branch.limit', { operatorId: nora.id, branchId: north.id })
  await nora.run('customer.save', { name: 'North Bakery', phone: '+13125550795' })
  await choose(nora, 'nora')
  assert.equal(await told((await miss('+13125550707')).sid), 1, 'a stranger’s call is not theirs to see')
  assert.equal(await told((await miss('+13125550795')).sid), 2)

  // The provider may never report the end. The scheduled round finds that call once, and a late report adds nothing.
  await clock('2030-03-11T16:00:00.000Z')
  const silent = call('+13125550708'); await silent.arrive()
  await h.scheduled('2030-03-11T16:01:00.000Z')
  await clock('2030-03-11T16:15:00.000Z'); await h.scheduled('2030-03-11T16:15:00.000Z')
  assert.equal(await told(silent.sid), 1)
  await h.scheduled('2030-03-11T16:30:00.000Z'); await silent.nobodyAnswers()

  // Every push there was, counted at the end so that a second one could not hide.
  await h.command('push.setup', { off: true }); await miss('+13125550709')
  assert.deepEqual(['owner', 'office', 'dispatcher', 'ann', 'nora', 'priya', 'nobody'].map(sent), [7, 3, 2, 2, 1, 0, 0])
  for (const push of h.pushes.sent) {
    const name = push.endpoint.split('/').at(-1)
    assert.deepEqual(await readAlert(push, name), notice, 'the same notice regardless of caller, device or time')
  }
  assert.equal((await events('call.alerted')).length, 7)
  assert.doesNotMatch(JSON.stringify([await events('call.alerted'), await events('push.outcome')]), /31255507|push\.example/)
  assert.ok(!(await b.priyaPerson.state()).events.some(e => e.kind === 'call.alerted'))
  assert.equal((await desk({ state: h.state })).waiting.length, 9, 'every missed call still waits')
}
