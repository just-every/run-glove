import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { installation, business } from '../api/harness.mjs'
import { decide, installerKey, officeAgent } from './agent-office.mjs'
import { connectMail } from './mail-providers.mjs'

// GLOVE-08, GLOVE-09, PLAN-005: a grounds firm tells its agent which visits were done. The agent
// finishes each of those and no other, over the real /mcp door with only its own grant.
const line = (description, unitPrice) => ({ description, quantity: '1', unitPrice })
const monday = '2026-11-02T00:00:00Z', thursday = '2026-11-12T06:00:00Z'

async function grounds(t, options = {}) {
  const key = installerKey(), h = await installation({ at: monday, installerKeys: key.keys, ...options })
  t.after(() => h.close())
  const b = await business(h, { name: 'Banksia Grounds' })
  let hour = 6
  /** A job at the customer's site; with a first date it repeats every week with Tom, each job at its own hour. */
  const job = async (title, lines) => h.command('job.create', { customerId: b.customer.id, siteId: b.site.id, title, lines })
  const weekly = async (title, lines, { date = '2026-11-12', ...extra } = {}) => {
    const { id, version } = await job(title, lines), start = `${String(++hour).padStart(2, '0')}:00`, end = `${String(hour).padStart(2, '0')}:45`
    return h.command('series.create', { jobId: id, version, date, rule: { unit: 'week' }, technicianId: b.tom.id, start, end, horizonDays: 28, ...extra })
  }
  const visitsOf = async jobId => (await h.state()).visits.filter(v => v.jobId === jobId).sort((x, y) => x.startAt.localeCompare(y.startAt))
  const on = async (jobId, date) => (await visitsOf(jobId)).find(v => v.local.date === date)
  /** The clock moves past the session’s life, so the owner and Tom sign in again. Their work stays their own. */
  const at = async time => {
    await h.setTime(time); await h.signIn()
    const as = await h.signIn(b.tomPerson.session.operator.email)
    return { run: (type, payload, options = {}) => h.command(type, payload, { as, ...options }) }
  }
  const history = async jobId => (await (await h.request(`/api/glove/jobs/${jobId}/timeline`)).json()).events
  return { h, b, key, job, weekly, visitsOf, on, history, at }
}

export async function agentFinishesReportedVisits(t) {
  const { h, b, key, job, weekly, on, history, at: clock } = await grounds(t)
  await connectMail(h, 'postmark')
  const lawns = await weekly('Mow and edge the lawns', [line('Mow and edge', '120.00')], { date: '2026-11-05' })
  const hedges = await weekly('Trim the hedges', [line('Hedge trim', '80.00')], { billing: { mode: 'per-visit' } })
  const storm = await job('Clear the storm damage', [line('Storm clean-up', '900.00')])
  const book = date => h.command('visit.book', { jobId: storm.id, technicianId: b.priya.id, date, start: '13:00', end: '15:00' })
  const [today, later] = [await book('2026-11-12'), await book('2026-11-16')]
  let tom = await clock(thursday)
  const agent = await officeAgent(h, key, thursday), { call } = agent, mailed = h.email.sent.length
  const before = await h.state(), mown = await on(lawns.id, '2026-11-12'), trimmed = await on(hedges.id, '2026-11-12'), reported = [mown.id, trimmed.id, today.id]

  // The call is found where the work is: in the list of tools, on the work list, and in what the other calls say.
  const tools = Object.fromEntries((await agent.rpc('tools/list')).body.result.tools.map(tool => [tool.name, tool]))
  for (const name of ['visitId', 'date', 'note']) assert.ok(tools['glove.visits.finish'].inputSchema.required.includes(name), name)
  assert.match(tools['glove.jobs.finish'].description, /one date of a round.*glove\.visits\.finish/)
  const work = await call('glove.work.read')
  assert.deepEqual([work.pastVisitsNotFinished.first.map(row => row.date), work.nextVisits.filter(row => row.date === work.today).map(row => row.id).sort()], [['2026-11-05'], [...reported].sort()])
  assert.match(work.pastVisitsNotFinished.next, /glove\.visits\.finish/)
  assert.match((await call('glove.jobs.finish', { jobId: lawns.id }, { outcome: 'refused', code: 'job_state' })).next, /glove\.visits\.finish/)
  assert.deepEqual((await h.state()).visits, before.visits, 'the whole-job call changes nothing on a round')

  // Three visits are reported done. Each call finishes the one it names.
  const lawnKey = randomUUID(), told = 'Tom rang at 4 pm: lawns mown and edged, clippings taken away'
  const first = await call('glove.visits.finish', { visitId: mown.id, date: '2026-11-12', note: told }, { key: lawnKey })
  assert.deepEqual([first.record.id, first.record.status, first.record.reported, first.record.recorded], [mown.id, 'completed', { note: told, agent: 'Office agent', sponsor: 'Olivia Owner', notRecorded: 'This finish recorded no arrival, time or sign-off. completedAt is when Glove was told.' }, undefined])
  assert.deepEqual([first.job.status, first.job.nextVisit.date, first.job.earlierNotFinished.map(row => row.date).join(), first.billing.state, first.billing.by, first.invoice.status, first.invoice.totals.total, first.invoice.round.visitId], ['open', '2026-11-19', '2026-11-05', 'drafted', 'this call', 'draft', '132.00', mown.id])
  assert.match(first.waiting.join(), new RegExp(`${first.invoice.number} is a draft.*approve`))
  assert.match(first.waiting[0], /Still not finished on J-\d+, from before today: 2026-11-05\. Ask whether/)
  assert.equal(first.job.visitsLeft, (await h.state()).visits.filter(v => v.jobId === lawns.id && v.status === 'booked').length)
  assert.deepEqual([first.alsoHappened.length, first.alsoHappened[0], /^Glove booked the round’s next dates.*: 2026-12-/.test(first.alsoHappened[1])], [2, 'Glove told the customer nothing and made no service report.', true], 'no review tool is connected here')
  const second = await call('glove.visits.finish', { visitId: trimmed.id, date: '2026-11-12', note: 'Tom said on the same call that the hedges are done' })
  assert.deepEqual([second.billing.by, second.billing.mode, second.invoice.status, second.invoice.totals.total, second.job.status], ['the invoicing rule', 'per-visit', 'draft', '88.00', 'open'])
  const third = await call('glove.visits.finish', { visitId: today.id, date: '2026-11-12', note: 'Priya texted the office: first day done, branches still to chip on Monday' })
  assert.deepEqual([third.billing.state, third.invoice, third.waiting, third.job.status, third.job.visitsLeft, third.job.nextVisit.id], ['with the job', null, [], 'open', 1, later.id])

  // Nothing else moved: not the unreported visit of last week, no later date, no price, no email, no report, no clock.
  const after = await h.state(), others = state => state.visits.filter(v => !reported.includes(v.id) && before.visits.some(x => x.id === v.id))
  assert.deepEqual(others(after), others(before))
  assert.deepEqual(new Set(after.visits.filter(v => !before.visits.some(x => x.id === v.id)).map(v => `${v.status} ${v.series.occurrence > '2026-11-26'}`)), new Set(['booked true']), 'a round only books its next dates, as after any change')
  assert.deepEqual([after.invoices.map(i => [i.id, i.status, i.revisions.length, i.revisions[0].approval]).sort(), after.payments.length, h.email.sent.length], [[[first.invoice.id, 'draft', 1, null], [second.invoice.id, 'draft', 1, null]].sort(), before.payments.length, mailed])
  for (const kind of ['times', 'captures', 'serviceReports']) assert.deepEqual(after[kind], before[kind], kind)
  for (const id of reported) { const v = after.visits.find(x => x.id === id); assert.deepEqual([v.arrival, v.completion.deviceTime, v.completion.signoff.customerPresent, v.completion.office.role], [null, null, false, 'agent']) }

  // The history names the agent, its sponsor, the visit and what was reported, and claims nothing more.
  const events = (await history(lawns.id)).filter(e => e.subjectId === mown.id && e.kind !== 'visit.booked')
  assert.deepEqual(events.map(e => [e.kind, e.actorName ?? e.actor?.name, e.actorRole ?? e.actor?.role]), [['visit.markedDone', 'Office agent for Olivia Owner', 'agent']])
  assert.equal(events[0].summary, `Visit 2026-11-12 07:00 for Tom B. marked done at the office by Office agent for Olivia Owner. Reported: ${told}. No arrival, time or sign-off was recorded with this`)
  const kept = (await (await h.request('/api/glove/export')).json()).timeline.find(e => e.kind === 'visit.markedDone' && e.subject_id === mown.id), data = typeof kept.data === 'string' ? JSON.parse(kept.data) : kept.data
  assert.deepEqual([data.visitId, data.date, data.reported, data.preparedBy.agent.name, data.preparedBy.for.name], [mown.id, '2026-11-12', told, 'Office agent', 'Olivia Owner'])

  // The same call again answers from the first; the same work under a new key is refused with who did it and its bill.
  const again = await call('glove.visits.finish', { visitId: mown.id, date: '2026-11-12', note: told }, { key: lawnKey })
  assert.deepEqual([again.repeat.message.includes('Nothing was recorded'), again.invoice.id], [true, first.invoice.id])
  const twice = await call('glove.visits.finish', { visitId: mown.id, date: '2026-11-12', note: told }, { outcome: 'refused', code: 'visit_finished' })
  assert.deepEqual([twice.invoice.number, twice.reported, /Do not finish it again/.test(twice.next)], [first.invoice.number, told, true])
  await call('glove.invoices.prepare', { jobId: lawns.id, visitId: mown.id }, { outcome: 'refused', code: 'duplicate' })
  assert.deepEqual((await h.state()).invoices.length, 2)

  // Wrong day, a day still ahead, a skipped and a moved visit: each says what stands and records nothing.
  const past = await on(lawns.id, '2026-11-05'), ahead = await on(lawns.id, '2026-11-19'), skipped = await on(lawns.id, '2026-11-26'), saved = await h.state()
  const no = (visit, date, code, more = {}) => call('glove.visits.finish', { visitId: visit.id, date, note: 'Reported done', ...more }, { outcome: 'refused', code })
  assert.deepEqual((({ date, start }) => [date, start])(await no(past, '2026-11-12', 'visit_date')), ['2026-11-05', '07:00'])
  assert.match((await no(ahead, '2026-11-19', 'visit_ahead')).next, /glove\.visits\.change/)
  assert.match((await no(later, '2026-11-16', 'visit_ahead')).message, /still ahead/)
  await no({ id: 'no-such-visit' }, '2026-11-12', 'not_found')
  assert.deepEqual((await h.state()).visits, saved.visits)
  await call('glove.visits.cancel', { visitId: skipped.id, reason: 'Site closed' })
  assert.match((await no(skipped, '2026-11-26', 'visit_state')).message, /was canceled: Site closed/)
  await call('glove.visits.change', { visitId: ahead.id, date: '2026-11-12', start: '15:00', end: '15:45', reason: 'Done a week early' })
  await no(ahead, '2026-11-19', 'visit_date')
  assert.equal((await call('glove.visits.finish', { visitId: ahead.id, date: '2026-11-12', note: 'Tom did next week’s mow today as well' })).record.occurrence, '2026-11-19')

  // Two agents' calls about one visit at once: one records it, the other is refused, and there is one bill.
  const raced = await Promise.all([1, 2].map(n => agent.rpc('tools/call', { name: 'glove.visits.finish', arguments: { visitId: past.id, date: '2026-11-05', note: `Report ${n}`, idempotency_key: `race-${n}` } })))
  assert.deepEqual(raced.map(({ body }) => body.result._meta['com.runeditrun/error']?.code ?? 'done').map(code => ['visit_finished', 'revision_conflict', 'evidence_unavailable'].includes(code) ? 'refused' : code).sort(), ['done', 'refused'], JSON.stringify(raced))
  assert.equal((await h.state()).invoices.filter(i => i.recurring?.visitId === past.id).length, 1)

  // The last visit of an ordinary job belongs to the whole-job call, which still finishes the job and drafts its one bill.
  tom = await clock('2026-11-16T06:00:00Z')
  const lastOne = await call('glove.visits.finish', { visitId: later.id, date: '2026-11-16', note: 'All chipped' }, { outcome: 'refused', code: 'last_visit' })
  assert.match(lastOne.next, /glove\.jobs\.finish/)
  const { record: whole } = await call('glove.jobs.finish', { jobId: storm.id, note: 'Priya: all chipped and taken away' })
  assert.deepEqual([whole.status, whole.totals.total, (await h.state()).jobs.find(j => j.id === storm.id).status], ['draft', '990.00', 'completed'])

  // Tom records the hedges himself afterwards: his own words take the reported ones' place, and it is still billed once.
  const at = '2026-11-16T06:10:00Z'
  await tom.run('visit.arrive', { visitId: trimmed.id, deviceTime: at })
  await tom.run('visit.complete', { visitId: trimmed.id, deviceTime: at, summary: 'Both sides trimmed', signoff: { absentReason: 'Nobody home' } })
  const [own] = (await call('glove.visits.read', { id: trimmed.id })).visits
  assert.deepEqual([own.recorded.summary, own.reported, own.markedDoneAtOfficeBy, (await h.state()).invoices.filter(i => i.jobId === hedges.id).length], ['Both sides trimmed', undefined, undefined, 1])

  // Denied: a grant that only reads, a role without the permission, and every agent while the owner has them paused.
  const target = await on(hedges.id, '2026-11-19'), billsBefore = (await h.state()).invoices.length
  tom = await clock('2026-11-19T06:00:00Z')
  const args = { visitId: target.id, date: '2026-11-19', note: 'Tom: hedges done' }
  const reader = await officeAgent(h, key, '2026-11-19T06:00:00Z', 'office:read', 'Reader')
  assert.ok(!(await reader.rpc('tools/list')).body.result.tools.some(tool => tool.name === 'glove.visits.finish'))
  assert.equal((await reader.rpc('tools/call', { name: 'glove.visits.finish', arguments: { ...args, idempotency_key: 'reader-finish' } })).status, 403)
  const payload = { ...args, version: target.version }, desk = await h.command('role.save', { name: 'Finishes whole jobs only', permissions: ['job.finish', 'invoice.prepare'] })
  for (const person of [tom, await h.person('Wren Custom', `custom:${desk.id}`)]) await person.run('visit.finish', payload, { error: 'FORBIDDEN' })
  await h.command('agents.pause', { paused: true })
  await call('glove.visits.finish', args, { outcome: 'refused', code: 'agents_paused' })
  await h.command('agents.pause', { paused: false })
  assert.deepEqual([(await on(hedges.id, '2026-11-19')).status, (await on(hedges.id, '2026-11-19')).version, (await h.state()).invoices.length], ['booked', target.version, billsBefore])

  // A company that wants to be asked sees the reported words and the draft. Work the technician finished meanwhile is not done again.
  const { document } = await (await h.request('/agents/api/policy')).json()
  assert.equal((await h.request('/agents/api/policy', { method: 'PUT', body: { document: { ...document, rules: [{ id: 'ask-me', class: 'standard', do: 'approval', approver: ['role:owner'], wait: 'P1D' }, ...document.rules] } } })).status, 200)
  const held = randomUUID(), asking = await call('glove.visits.finish', args, { key: held, outcome: 'pending' }), stale = randomUUID(), lawn = await on(lawns.id, '2026-12-03')
  const asked = (await decide(h, asking.approval.id)).asked.summary
  assert.deepEqual([asked.items[0], asked.amount.value, asked.items.some(item => /other visits? of J-\d+ left as booked/.test(item))], ['Mark only this visit done, as reported: Tom: hedges done', 88, true])
  assert.equal((await call('glove.visits.finish', args, { key: held })).record.status, 'completed')
  tom = await clock('2026-12-03T06:00:00Z')
  const next = await officeAgent(h, key, '2026-12-03T06:00:00Z', 'office:read office:write', 'Next agent'), late = { visitId: lawn.id, date: '2026-12-03', note: 'Lawns done' }
  const waits = await next.call('glove.visits.finish', late, { key: stale, outcome: 'pending' })
  await tom.run('visit.arrive', { visitId: lawn.id, deviceTime: '2026-12-03T05:00:00Z' })
  await tom.run('visit.complete', { visitId: lawn.id, deviceTime: '2026-12-03T05:30:00Z', summary: 'Mown', signoff: { absentReason: 'Nobody home' } })
  const spoiled = await h.request(`/agents/api/approvals/${waits.approval.id}`).then(r => r.json())
  await h.request(`/agents/api/approvals/${waits.approval.id}/approve`, { method: 'POST', body: { revision: spoiled.approval.revision, summary_sha256: spoiled.approval.summary_sha256 } })
  await next.call('glove.visits.finish', late, { key: stale, outcome: 'refused' })
  assert.equal((await on(lawns.id, '2026-12-03')).completion.summary, 'Mown', 'the technician’s own record stands')
}

/** Every way a round is billed, incomplete work, the end of a round and the connected review tool. */
export async function reportedVisitsFollowTheirBilling(t) {
  const hits = [], address = 'https://reviews.example.com/in'
  const answer = async request => {
    const url = new URL(request.url)
    if (url.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] })
    if (url.hostname !== 'reviews.example.com') return
    hits.push(JSON.parse(await request.text()))
    return new Response(null, { status: 200 })
  }
  const { h, b, key, weekly, visitsOf, on, history, at: clock } = await grounds(t, { edge: { answer } })
  const price = [line('Garden round', '50.00')], flat = mode => ({ billing: { mode, lines: [line('Flat price', '70.00')] } })
  const automatic = await weekly('Approved by the owner’s rule', price, { billing: { ...flat('fixed-after-visit').billing, autoApprove: true } })
  const monthly = await weekly('Monthly', price, flat('fixed-monthly'))
  const needed = await weekly('As needed', price, { billing: { mode: 'as-needed' } })
  const paused = await weekly('Paused', price, { billing: { mode: 'per-visit', paused: true } })
  const closing = await weekly('Billed at the end', price, { billing: { mode: 'on-close' }, until: '2026-11-12' })
  const unpriced = await weekly('No price yet', [], { billing: { mode: 'per-visit', lines: [] } })
  const bare = await weekly('No price and no rule', [])
  const plain = await weekly('No rule', price)
  const checked = await weekly('Checklist', [{ serviceId: b.service.id, description: 'Pump service', quantity: '1', unitPrice: '189.00' }])
  await h.command('tool.connect', { tool: 'reviews', address, secret: 'synthetic-glove-review-secret' })
  const tom = await clock(thursday)
  const { call } = await officeAgent(h, key, thursday), state = () => h.state()
  const args = async (round, more = {}) => ({ visitId: (await on(round.id, '2026-11-12')).id, date: '2026-11-12', note: 'Tom reported it done', ...more })
  const finish = async (round, more, expected) => call('glove.visits.finish', await args(round, more), expected)
  const refused = async (round, more, code) => { const before = await state(), said = await finish(round, more, { outcome: 'refused', code }); const now = await state(); assert.deepEqual([now.visits, now.invoices, now.jobs], [before.visits, before.invoices, before.jobs]); return said }

  // The owner's standing rule approves its fixed price by itself, in the scheduled pass and never inside the agent's call.
  assert.match((await refused(automatic, { invoice: false }, 'billing_rule')).next, /without lines, discount and invoice/)
  await refused(automatic, { lines: [line('My own price', '10.00')] }, 'billing_rule')
  const ruled = await finish(automatic)
  assert.deepEqual([ruled.invoice.status, ruled.invoice.totals.total, ruled.billing.mode], ['draft', '77.00', 'fixed-after-visit'])
  assert.match(ruled.waiting.join(), /standing billing rule, set by Olivia Owner,.*This call did not/)
  assert.match(ruled.alsoHappened.join(), /reviews\.example\.com.*may then ask the customer for a review/)

  const month = await finish(monthly), office = await finish(needed), stopped = await finish(paused)
  assert.deepEqual([month.billing.state, month.billing.on, month.invoice, month.waiting], ['later', '2026-11-30', null, []])
  assert.deepEqual([office.billing.state, office.billing.reason, stopped.billing.state, stopped.billing.reason], ['left', 'The office bills this job as needed.', 'left', 'Invoicing was paused.'])
  assert.match(office.billing.next, /glove\.invoices\.prepare/)
  assert.equal((await call('glove.invoices.prepare', { jobId: needed.id, visitId: office.record.id })).record.totals.total, '55.00')

  // The last visit of a round that has run its course completes the job, whose closing rule then drafts the one bill.
  const closed = await finish(closing)
  assert.deepEqual([closed.job.status, closed.job.visitsLeft, closed.billing.mode, closed.invoice.status], ['completed', 0, 'on-close', 'draft'])
  assert.equal((await history(closing.id)).filter(e => e.kind === 'job.completed').length, 1)

  // A price is asked for, never made up.
  const open = await finish(unpriced)
  assert.deepEqual([open.billing.state, open.invoice, open.record.status], ['needs price', null, 'completed'])
  assert.equal((await call('glove.invoices.prepare', { jobId: unpriced.id, visitId: open.record.id, lines: [line('Green waste', '30.00')] })).record.totals.total, '33.00')
  assert.match((await refused(bare, {}, 'no_lines')).next, /with lines, or with invoice false/)
  await refused(bare, { lines: [line('Green waste', '40.00')], invoice: false }, 'input')
  assert.equal((await finish(bare, { lines: [line('Green waste', '40.00')] })).invoice.totals.total, '44.00')
  const unbilled = await finish(plain, { invoice: false })
  assert.deepEqual([unbilled.billing.state, (await call('glove.work.read')).unbilled.visits.map(row => row.visitId).includes(unbilled.record.id)], ['left', true])

  // Incomplete work: a running timer and an unanswered checklist stop it, and what nobody recorded stays named.
  const visit = await on(checked.id, '2026-11-12')
  await tom.run('clock.in', { deviceTime: '2026-11-12T04:00:00Z' })
  await tom.run('timer.start', { visitId: visit.id, deviceTime: '2026-11-12T05:00:00Z', kind: 'job' })
  await refused(checked, { checklistReason: 'Tom confirmed' }, 'timer_running')
  await tom.run('timer.stop', { visitId: visit.id, deviceTime: '2026-11-12T05:30:00Z' })
  assert.deepEqual((await refused(checked, {}, 'checklist')).open, ['Isolate power', 'Clean filters', 'Check refrigerant pressure'])
  const without = await finish(checked, { checklistReason: 'Tom confirmed all three on the phone' })
  assert.deepEqual([without.record.reported.checklistNotRecorded.length, without.record.reported.reason], [3, 'Tom confirmed all three on the phone'])
  assert.match((await history(checked.id)).find(e => e.kind === 'visit.markedDone').summary, /Checklist not recorded: Isolate power, Clean filters, Check refrigerant pressure \(Tom confirmed all three on the phone\)$/)
  assert.deepEqual((await state()).captures.filter(x => x.jobId === checked.id && x.kind === 'checklist'), [], 'no item is recorded as done')

  // Only the scheduled pass approves, as Glove under the owner's rule; no other draft is approved, and later visits are still booked.
  assert.deepEqual((await state()).invoices.filter(i => i.status !== 'draft'), [])
  await h.setTime('2026-11-12T06:15:00Z'); await h.scheduled('2026-11-12T06:15:00Z')
  assert.deepEqual((await state()).invoices.filter(i => i.status !== 'draft').map(i => [i.id, i.status, i.approvalAt.name, i.approvalAt.autoRule.grantedBy.name, i.approvalAt.autoRule.grantedBy.role]), [[ruled.invoice.id, 'approved', 'Glove', 'Olivia Owner', 'owner']])
  const approved = (await history(automatic.id)).find(e => e.kind === 'invoice.autoApproved')
  assert.deepEqual([approved.actorName ?? approved.actor?.name, approved.actorRole ?? approved.actor?.role], ['Glove', 'system'])
  assert.match(approved.summary, /approved automatically under billing rule 1, set by Olivia Owner$/)
  for (const round of [automatic, monthly, needed, paused, unpriced, bare, plain, checked]) assert.deepEqual((await visitsOf(round.id)).map(v => v.status), ['completed', ...(await visitsOf(round.id)).slice(1).map(() => 'booked')])

  // The review tool hears of each finished visit once, and of none that is still booked.
  for (let i = 0; i < 100 && new Set(hits.map(hit => hit.data.job)).size < 9; i++) { await h.scheduled('2026-11-12T06:15:00Z'); await new Promise(done => setTimeout(done, 50)) }
  const finished = (await state()).visits.filter(v => v.status === 'completed').map(v => v.id).sort()
  assert.deepEqual([...new Set(hits.filter(hit => hit.type === 'job.finished').map(hit => hit.data.job))].sort(), finished)
}
