import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { installation, business } from '../api/harness.mjs'
import { agentCompany } from './agent-company.mjs'
import { decide, installerKey, officeAgent, officeCalls } from './agent-office.mjs'

// GLOVE-10, PLAN-001, PLAN-012, DATA-002: what a saved policy does to an agent's price, reads and bookings, and who is named
// for what Glove books or approves by itself afterwards. Both kinds of key, over the real doors.
const line = (description, unitPrice) => ({ description, quantity: '1', unitPrice })
const selects = page => [...page.matchAll(/<select[^>]*data-policy-class="([^"]+)"[^>]*>(.*?)<\/select>/gs)].map(([, cls, options]) => [cls, options.match(/value="([^"]*)" selected/)?.[1]])
const asks = { approver: ['role:owner'], wait: 'P30D' }
/** What the page's own script posts for the answers it shows. */
const posted = answers => ({ schema: 'rer-agent-policy/1', catalogue: 'rer-agent-classes/1', rules: answers.map(([cls, value]) => ({ id: cls, class: cls, do: value, ...(value === 'approval' ? asks : {}) })), reviewers: ['role:owner'], spend: { none: true } })

export async function agentReportsOneVisit(t) {
  const key = installerKey(), h = await installation({ at: '2026-12-15T22:00:00Z', installerKeys: key.keys }); t.after(() => h.close())
  const b = await business(h, { name: 'Fernhill Grounds' }), rounds = {}
  let hour = 6
  for (const [name, title] of [['Banksia Lodge', 'Mow the front lawns'], ['Quill Court', 'Trim the hedges'], ['Wattle House', 'Sweep the car park']]) {
    const customer = await h.command('customer.save', { name }), site = await h.command('site.save', { customerId: customer.id, address: `${++hour} ${name} Rd, Balmain NSW 2041` })
    const { id, version } = await h.command('job.create', { customerId: customer.id, siteId: site.id, title, lines: [line(title, '120.00')] })
    const billing = name === 'Quill Court' ? { billing: { mode: 'fixed-monthly', lines: [line('Hedges, a month', '300.00')] } } : {}
    rounds[name] = { customer, title, job: await h.command('series.create', { jobId: id, version, date: '2026-12-16', rule: { unit: 'week' }, technicianId: b.tom.id, start: `0${hour}:00`, end: `0${hour}:45`, horizonDays: 28, ...billing }) }
  }
  const mine = rounds['Banksia Lodge'], others = [rounds['Quill Court'], rounds['Wattle House']]
  const page = async (path = '/agents') => (await h.request(path)).text()
  const save = async document => { const response = await h.request('/agents/api/policy', { method: 'PUT', body: { document } }); assert.equal(response.status, 200, await response.text()) }
  const timeline = async jobId => (await (await h.request(`/api/glove/jobs/${jobId}/timeline`)).json()).events
  const actor = e => [e.actorName ?? e.actor?.name, e.actorRole ?? e.actor?.role]
  const price = (agent, invoiceId, expected) => agent.call('glove.invoices.approve', { invoiceId, revision: 1 }, expected)
  const bills = []

  for (const { kind, date, name, next } of [{ kind: 'own', date: '2026-12-23', name: 'Own work for Olivia Owner', next: '2027-01-20' }, { kind: 'installer', date: '2026-12-30', name: 'Office agent for Olivia Owner', next: '2027-01-27' }]) {
    await h.setTime(`${date}T06:00:00Z`); await h.signIn()
    const made = kind === 'own' && await (await h.request('/agents/api/keys', { method: 'POST', body: { name: 'Own work', access: 'work', days: 30 } })).json()
    const agent = made ? officeCalls(h, made.key.token) : await officeAgent(h, key, `${date}T06:00:00Z`)
    const before = await h.state(), visit = before.visits.find(v => v.jobId === mine.job.id && v.local.date === date), seen = new Set(before.visits.map(v => v.id))
    const told = new Map(await Promise.all(others.map(async other => [other, new Set((await timeline(other.job.id)).map(e => e.id))])))
    const args = { visitId: visit.id, date, note: 'Tom rang: lawns mown' }, once = randomUUID(), done = await agent.call('glove.visits.finish', args, { key: once })
    bills.push({ agent, id: done.invoice.id })

    // One visit is finished and one draft made. An earlier day nobody finished and the later days stay as they were.
    const after = await h.state(), unchanged = state => state.visits.filter(v => seen.has(v.id) && v.id !== visit.id)
    assert.deepEqual(unchanged(after), unchanged(before))
    assert.deepEqual([done.invoice.status, done.job.earlierNotFinished.map(row => row.date), after.invoices.length], ['draft', ['2026-12-16'], before.invoices.length + 1])
    assert.match(done.alsoHappened[1], new RegExp(`: ${next}\\. The history names Glove for that, not you\\.$`))
    for (const other of others) assert.ok(![other.customer.id, other.customer.name, other.title, other.job.id].some(value => JSON.stringify(done).includes(value)), 'the answer says nothing of another customer')

    // Every round still books its next date, by Glove. No other customer's history names the agent or this customer.
    const added = after.visits.filter(v => !seen.has(v.id))
    assert.deepEqual([added.length, new Set(added.map(v => `${v.local.date} ${v.assignments[0].by.name} ${v.assignments[0].by.role} ${v.assignments[0].grantId}`))], [3, new Set([`${next} Glove system null`])])
    for (const other of others) {
      const fresh = (await timeline(other.job.id)).filter(e => !told.get(other).has(e.id))
      assert.deepEqual(fresh.map(e => [e.kind, ...actor(e)]), [['series.generated', 'Glove', 'system']])
      assert.ok(!['Own work', 'Office agent', 'Olivia', mine.customer.name, mine.job.id, visit.id, done.invoice.id].some(value => JSON.stringify(fresh).includes(value)), JSON.stringify(fresh))
    }
    const history = await timeline(mine.job.id), finished = history.find(e => e.kind === 'visit.markedDone' && e.subjectId === visit.id)
    assert.deepEqual([actor(finished), actor(history.find(e => e.kind === 'invoice.prepared' && e.subjectId === done.invoice.id))], [[name, 'agent'], [name, 'agent']])
    const kept = (await (await h.request('/api/glove/export')).json()).timeline.map(e => ({ ...e, data: typeof e.data === 'string' ? JSON.parse(e.data) : e.data }))
    const changed = kept.find(e => e.kind === 'visit.markedDone' && e.subject_id === visit.id).data.recordChanges
    assert.deepEqual(changed.filter(c => ['jobs', 'visits'].includes(c.kind)).map(c => c.id).filter(id => id !== mine.job.id), [visit.id], 'the agent’s own event lists only what its call changed')
    for (const v of added) assert.equal(kept.filter(e => e.data?.recordChanges?.some(c => c.id === v.id)).map(e => e.actor_role).join(), 'system', 'each booked date is listed once, under Glove')

    // The same call again, a new key and the scheduled check add no visit, no bill and no approval.
    assert.ok((await agent.call('glove.visits.finish', args, { key: once })).repeat)
    assert.equal((await agent.call('glove.visits.finish', args, { outcome: 'refused', code: 'visit_finished' })).invoice.number, done.invoice.number)
    await h.scheduled(`${date}T06:15:00Z`)
    const settled = await h.state()
    assert.deepEqual([settled.visits, settled.invoices], [after.visits, after.invoices])
  }

  // Before a policy is saved a price waits.
  for (const { agent, id } of bills) await price(agent, id, { outcome: 'pending' })

  // The owner saves Everyday work and, as the guide says, Commitments with it as Ask first. Prices still wait, and so
  // does every read and booking until the owner says yes.
  const answers = selects(await page())
  assert.deepEqual(answers.map(([cls]) => cls).sort(), ['commitment', 'external', 'money', 'sensitive', 'standard'])
  await save(posted(answers.map(([cls, value]) => [cls, ['standard', 'commitment'].includes(cls) ? 'approval' : value])))
  const count = (await h.state()).visits.length, day = { jobId: mine.job.id, technicianId: b.tom.id, date: '2026-12-31', start: '13:00', end: '14:00' }
  for (const { agent, id } of bills) {
    await price(agent, id, { outcome: 'pending' })
    // An approved read is fetched with the requestState of the answer that asked, and only that one.
    const read = more => agent.rpc('tools/call', { name: 'glove.work.read', arguments: {}, ...more }), { body: { result: waits } } = await read()
    await decide(h, waits._meta['com.runeditrun/error'].approval.id)
    assert.equal((await read({ requestState: waits.requestState })).body.result.structuredContent.today, '2026-12-30')
    assert.equal((await read()).body.result._meta['com.runeditrun/error'].code, 'approval_required')
  }
  const [{ agent }] = bills, book = randomUUID(), booking = await agent.call('glove.visits.book', day, { key: book, outcome: 'pending' })
  assert.deepEqual([(await h.state()).visits.length, (await h.state()).invoices.map(i => i.status)], [count, ['draft', 'draft']])
  await decide(h, booking.approval.id)
  assert.equal((await agent.call('glove.visits.book', day, { key: book })).record.date, '2026-12-31')

  // A policy saved without an answer of its own about prices keeps the hold.
  const { document } = await (await h.request('/agents/api/policy')).json(), everything = { id: 'all', class: '*', do: 'autonomous' }
  await save({ ...document, rules: [everything] })
  await price(agent, bills[0].id, { outcome: 'pending' })
  // A saved Allow is respected, and nothing rewrites it.
  await save(posted(answers.map(([cls, value]) => [cls, cls === 'commitment' ? 'autonomous' : value])))
  for (const { agent, id } of bills) assert.equal((await price(agent, id)).record.status, 'approved')
  assert.equal((await (await h.request('/agents/api/policy')).json()).document.rules.find(rule => rule.class === 'commitment').do, 'autonomous')

  // The month ends, and an agent's call comes before the scheduled check. Another customer's monthly draft is then Glove's
  // own in the invoice as in its history, while the bill of the visit the agent finished stays the agent's.
  await h.setTime('2027-01-02T06:00:00Z'); await h.signIn()
  const [quill, wattle] = others, swept = (await h.state()).visits.find(v => v.jobId === wattle.job.id && v.local.date === '2026-12-30')
  const last = await agent.call('glove.visits.finish', { visitId: swept.id, date: '2026-12-30', note: 'Tom: swept' }), { invoices } = await h.state()
  assert.deepEqual([invoices.find(i => i.id === last.invoice.id), invoices.find(i => i.jobId === quill.job.id)].map(i => [i.status, i.revisions[0].preparedBy.name]), [['draft', 'Own work for Olivia Owner'], ['draft', 'Glove recurring billing']])
  assert.deepEqual((await timeline(quill.job.id)).filter(e => e.kind.startsWith('invoice.')).map(e => [e.kind, ...actor(e)]), [['invoice.prepared', 'Glove', 'system']])
  assert.ok(!JSON.stringify(last).includes(quill.customer.id))
}

/**
 * PLAN-012, GLOVE-09: a round's billing rule that approves its own invoices is a decision of its own. The owner, an agent, an
 * agent with the owner's yes and the rule at work are told apart in the rule, the approval, the history and the agent's answers.
 */
export async function standingRuleIsNamed(t) {
  const key = installerKey(), h = await installation({ at: '2026-12-15T22:00:00Z', installerKeys: key.keys }); t.after(() => h.close())
  const b = await business(h, { name: 'Fernhill Grounds' }), rounds = []
  const billing = { mode: 'fixed-after-visit', lines: [line('Round', '80.00')], autoApprove: true }
  for (const [hour, title, own] of [['07', 'Set by the owner', true], ['08', 'Set with an own key'], ['09', 'Set with an installer key'], ['10', 'Set with a yes']]) {
    const customer = await h.command('customer.save', { name: `Customer of ${title}` }), site = await h.command('site.save', { customerId: customer.id, address: `${hour} Banksia Rd, Balmain NSW 2041` })
    const { id, version } = await h.command('job.create', { customerId: customer.id, siteId: site.id, title, lines: [line(title, '80.00')] })
    rounds.push(await h.command('series.create', { jobId: id, version, date: '2026-12-23', rule: { unit: 'week' }, technicianId: b.tom.id, start: `${hour}:00`, end: `${hour}:45`, horizonDays: 28, ...(own ? { billing } : {}) }))
  }
  await h.setTime('2026-12-23T06:00:00Z'); await h.signIn()
  const [owners, ownKeys, installers, agreed] = rounds, made = await (await h.request('/agents/api/keys', { method: 'POST', body: { name: 'Own work', access: 'work', days: 30 } })).json()
  const own = officeCalls(h, made.key.token), installer = await officeAgent(h, key, '2026-12-23T06:00:00Z'), job = async ({ id }) => (await h.state()).jobs.find(row => row.id === id)
  const save = async commitment => { const response = await h.request('/agents/api/policy', { method: 'PUT', body: { document: posted([['standard', 'autonomous'], ['external', 'autonomous'], ['money', 'approval'], ['commitment', commitment], ['sensitive', 'autonomous']]) } }); assert.equal(response.status, 200, await response.text()) }
  const turnOn = (agent, round, more) => agent.call('glove.rounds.billing', { jobId: round.id, from: '2026-12-23', reason: 'Flat price', billing }, more)

  // Letting a round approve its own invoices is a commitment: it waits before a policy is saved, and runs under a saved Allow.
  for (const agent of [own, installer]) await turnOn(agent, ownKeys, { outcome: 'pending' })
  await save('autonomous')
  assert.equal((await turnOn(own, ownKeys)).record.round.billing.setBy, 'Own work for Olivia Owner (agent)')
  await turnOn(installer, installers)
  await save('approval')
  const once = randomUUID(), asked = await turnOn(own, agreed, { key: once, outcome: 'pending' })
  await decide(h, asked.approval.id)
  assert.equal((await turnOn(own, agreed, { key: once })).record.round.billing.setBy, 'Own work for Olivia Owner (agent) with a yes from Olivia Owner')
  const setters = [], { actor: { id: owner } } = await h.state()
  for (const round of rounds) { const { by } = (await job(round)).series.billing.revisions.at(-1); setters.push([by.id === owner, by.name, by.role, by.yes?.map(person => person.name)]) }
  assert.deepEqual(setters, [[true, 'Olivia Owner', 'owner', undefined], [true, 'Own work for Olivia Owner', 'agent', []], [true, 'Office agent for Olivia Owner', 'agent', []], [true, 'Own work for Olivia Owner', 'agent', ['Olivia Owner']]])

  // Asking first from now on stops a new rule, not a saved one. The scheduled check approves under each, as Glove, and names the rule.
  for (const round of rounds) {
    const visit = (await h.state()).visits.find(v => v.jobId === round.id && v.local.date === '2026-12-23')
    const done = await own.call('glove.visits.finish', { visitId: visit.id, date: '2026-12-23', note: 'Tom: done' })
    assert.deepEqual([done.invoice.status, done.invoice.approvedBy], ['draft', null])
    assert.match(done.waiting.join(), /standing billing rule, set by (Olivia Owner|Own work for Olivia Owner|Office agent for Olivia Owner).*This call did not, and nobody looks at it first/)
  }
  await h.scheduled('2026-12-23T06:15:00Z')
  const words = ['Olivia Owner', 'Own work for Olivia Owner (agent)', 'Office agent for Olivia Owner (agent)', 'Own work for Olivia Owner (agent) with a yes from Olivia Owner'], state = await h.state()
  for (const [index, round] of rounds.entries()) {
    const [invoice] = state.invoices.filter(i => i.jobId === round.id), { approval } = invoice.revisions[0], under = `billing rule 1, set by ${words[index]}`
    assert.deepEqual([invoice.status, approval.name, approval.role, approval.autoRule.revision, approval.autoRule.grantedBy], ['approved', 'Glove', 'system', 1, (await job(round)).series.billing.revisions[0].by])
    assert.deepEqual(invoice.approvalAt, approval)
    assert.deepEqual(state.approvals.filter(a => a.subjectId === invoice.id).map(a => [a.approvedBy.name, a.approvedBy.role]), [['Glove', 'system']])
    const { events } = await (await h.request(`/api/glove/jobs/${round.id}/timeline`)).json()
    assert.deepEqual(events.filter(e => ['invoice.approved', 'invoice.autoApproved'].includes(e.kind)).map(e => [e.summary, e.actorName ?? e.actor?.name, e.actorRole ?? e.actor?.role]),
      [[`${invoice.number} revision 1 approved automatically`, 'Glove', 'system'], [`${invoice.number} approved automatically under ${under}`, 'Glove', 'system']])
    assert.deepEqual((await own.call('glove.invoices.read', { id: invoice.id })).invoices[0].approvedBy, { name: 'Glove', at: approval.at, automaticUnder: under })
  }

  // Beside those: the owner approves one invoice, and an agent another under a saved Allow. Each is named for its own decision.
  await h.setTime('2026-12-30T06:00:00Z'); await h.signIn()
  const drafts = []
  for (const round of [owners, ownKeys]) {
    const { version } = await job(round)
    await h.command('series.billing', { jobId: round.id, version, from: '2026-12-30', reason: 'I look at each bill', billing: { ...billing, autoApprove: false } })
    const visit = (await h.state()).visits.find(v => v.jobId === round.id && v.local.date === '2026-12-30')
    drafts.push((await own.call('glove.visits.finish', { visitId: visit.id, date: '2026-12-30', note: 'Tom: done' })).invoice)
  }
  // Unticked, a round's later visits wait for a decision. What was approved before stays approved.
  await h.scheduled('2026-12-30T06:15:00Z')
  const later = await h.state()
  assert.deepEqual(later.invoices.filter(i => drafts.some(draft => draft.id === i.id)).map(i => i.status), ['draft', 'draft'])
  for (const invoice of state.invoices) assert.deepEqual(later.invoices.find(i => i.id === invoice.id), invoice)
  await h.command('invoice.approve', { invoiceId: drafts[0].id, version: later.invoices.find(i => i.id === drafts[0].id).version, revision: 1 })
  await save('autonomous')
  await own.call('glove.invoices.approve', { invoiceId: drafts[1].id, revision: 1 })
  const { invoices: decided } = await h.state()
  assert.deepEqual(drafts.map(draft => decided.find(i => i.id === draft.id).revisions[0].approval).map(approval => [approval.name, approval.autoRule]), [['Olivia Owner', undefined], ['Own work for Olivia Owner', undefined]])
}

/** A policy signed in Business decides prices alone while Glove is linked to it. After that Glove's own policy counts, and its own agents work on. */
export async function businessDecidesPrices(t) {
  const start = '2036-12-23T06:00:00.000Z', signed = await agentCompany(), h = await installation({ at: start, bindings: signed.bindings }); t.after(() => h.close())
  const b = await business(h, { name: 'Fernhill Grounds' }), { tool, company } = await signed.connect(h, start)
  const { result, ...refused } = await tool('glove.quotes.prepare', { customerId: b.customer.id, siteId: b.site.id, title: 'Hedge', lines: [line('Hedge', '80.00')], idempotency_key: randomUUID() })
  assert.ok(result, JSON.stringify(refused))
  const approved = await tool('glove.quotes.approve', { quoteId: result.record.id, revision: 1, idempotency_key: randomUUID() })
  assert.equal(approved.result?.record.status, 'approved', JSON.stringify(approved))
  assert.ok(company.revision > 0)
  const page = await (await h.request('/agents')).text()
  assert.match(page, /Managed in Business/)
  assert.match(page, /<dt>Commitments<\/dt><dd>Allow<\/dd>/)

  // Unlinked, the last signed policy is still stored. It allowed prices, and lapses after at most 15 minutes.
  await h.restart({ without: Object.keys(signed.bindings) }); await h.signIn()
  const { key } = await (await h.request('/agents/api/keys', { method: 'POST', body: { name: 'Own work', access: 'work', days: 30 } })).json(), own = officeCalls(h, key.token)
  const goesOn = async () => {
    const { record } = await own.call('glove.quotes.prepare', { customerId: b.customer.id, siteId: b.site.id, title: 'Hedge', lines: [line('Hedge', '80.00')] })
    return own.call('glove.quotes.approve', { quoteId: record.id, revision: 1 }, { outcome: 'pending' })
  }
  const { approval } = await goesOn()
  // SQL compares the policy's end with the real time, so it is put into the past there as well.
  await h.setTime('2036-12-23T06:20:00.000Z')
  await h.db.prepare("UPDATE agent_door_state SET envelope=json_set(envelope,'$.exp',1) WHERE id=1 AND envelope IS NOT NULL").run()
  await goesOn()
  assert.equal((await decide(h, approval.id)).state, 'executed')
}
