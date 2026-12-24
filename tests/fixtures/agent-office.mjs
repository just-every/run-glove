import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { installation, business } from '../api/harness.mjs'
import { connectMail, textOf } from './mail-providers.mjs'

// An office agent with the grant the owner's installer issues, over the real
// /mcp door: the same business, records and refusals as the screens.
export function installerKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { keys: { install: publicKey.export({ format: 'jwk' }) }, privateKey }
}
const encoded = value => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Ask for a grant as `rer agent-grant issue` does, then call tools with it. */
export async function officeAgent(h, { privateKey }, now, scope = 'office:read office:write', name = 'Office agent') {
  const iat = Math.floor(new Date(now).getTime() / 1000), aud = `${h.origin}/api/rer/agent-grants`
  const input = `${encoded({ alg: 'ES256', typ: 'rer-agent-installer-grant+jwt', kid: 'install' })}.${encoded({ v: 1, aud, job: 'office', scope, agent: { id: name.toLowerCase().replaceAll(' ', '-'), name }, expires_in: 60 * 86400, iat, exp: iat + 60, jti: randomUUID() })}`
  const jws = `${input}.${sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
  const issued = await h.request('/api/rer/agent-grants', { method: 'POST', as: '', body: { request: jws } })
  assert.equal(issued.status, 201, await issued.clone().text())
  const { grant } = await issued.json()
  return { grant, ...officeCalls(h, grant.token) }
}
/** Tool calls over /mcp with one bearer token. */
export function officeCalls(h, token) {
  const rpc = async (method, params) => {
    const response = await h.request('/mcp', { method: 'POST', as: '', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method, params } })
    return { status: response.status, body: await response.json() }
  }
  const call = async (tool, args = {}, { key = tool.endsWith('.read') ? undefined : randomUUID(), outcome = 'done', code } = {}) => {
    const { body } = await rpc('tools/call', { name: tool, arguments: { ...args, ...(key ? { idempotency_key: key } : {}) } })
    const meta = body.result?._meta ?? {}, failure = meta['com.runeditrun/error'], approval = meta['com.runeditrun/approval'] ?? failure?.approval
    assert.equal(approval ? 'pending' : body.result && !failure ? 'done' : 'refused', outcome, `${tool}: ${JSON.stringify(body)}`)
    if (code) assert.equal(failure.code, code, JSON.stringify(body))
    // A refusal's sentence is in the answer's text; its metadata holds the code and details.
    return { ...(failure ? { ...JSON.parse(body.result.content[0].text), ...failure } : body.result.structuredContent), approval, decision: meta['com.runeditrun/decision'] }
  }
  return { rpc, call }
}
/** The owner answers one waiting request on /agents. */
export async function decide(h, id, action = 'approve') {
  const { approval } = await (await h.request(`/agents/api/approvals/${id}`)).json()
  const response = await h.request(`/agents/api/approvals/${id}/${action}`, { method: 'POST', body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } })
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return { ...body.approval, asked: approval }
}

export async function agentRunsTheOffice(t) {
  const at = '2026-11-02T00:00:00Z', key = installerKey(), h = await installation({ at, installerKeys: key.keys })
  t.after(() => h.close())
  const b = await business(h, { paymentTermsDays: 3 })
  await connectMail(h, 'postmark')
  const agent = await officeAgent(h, key, at), { call } = agent
  assert.deepEqual(agent.grant.scopes, ['office:read', 'office:write'])

  // A new customer, their site, and what they allowed and where they said it.
  const { record: saved } = await call('glove.customers.update', { name: 'Rosa Quill', email: 'rosa@quill.example', phone: '+61400111222' })
  const { record: renamed } = await call('glove.customers.update', { id: saved.id, contact: 'Rosa' })
  assert.equal(renamed.email, 'rosa@quill.example', 'a change keeps the fields it leaves out')
  const { record: placed } = await call('glove.sites.update', { customerId: saved.id, address: '3 Fern St, Balmain NSW 2041' })
  for (const [channel, purpose] of [['email', 'visits'], ['email', 'payments'], ['text', 'visits']]) await call('glove.customers.permission', { customerId: saved.id, channel, purpose, allowed: true, source: 'Phone call 2 November' })
  const [{ permissions, sites: [site] }] = (await call('glove.customers.read', { id: saved.id })).customers
  assert.deepEqual([permissions.email.payments.reference, permissions.text.visits.source, site.id], ['Phone call 2 November', 'Phone call 2 November', placed.sites[0].id])
  assert.match((await (await h.request('/api/glove/export')).json()).timeline.findLast(e => e.kind === 'sms.consent').summary, /^Office agent for Olivia Owner recorded visits text consent$/)

  // "No texts" is kept for a number written as people write it; a "yes" still needs one that can be texted.
  const { record: quiet } = await call('glove.customers.update', { name: 'Hugo Still', phone: '0412 555 010' })
  const wish = { customerId: quiet.id, channel: 'text', purpose: 'visits', source: 'Phone call 2 November' }
  assert.equal((await call('glove.customers.permission', { ...wish, allowed: false })).record.permissions.text.visits.enabled, false)
  await call('glove.customers.permission', { ...wish, allowed: true }, { outcome: 'refused', code: 'input' })

  // A request nobody has answered comes first, with how long it has waited; quoting it answers it.
  const asked = await h.command('enquiry.create', { customerId: saved.id, siteId: site.id, source: 'website', description: 'Lights flicker when the oven is on' })
  await h.setTime('2026-11-02T05:30:00Z')
  const { enquiries } = await call('glove.work.read')
  assert.deepEqual([enquiries.total, enquiries.new.map(row => [row.id, row.customerId, row.siteId, row.source, row.waitingHours])], [1, [[asked.id, saved.id, site.id, 'website', 5]]])
  assert.match(enquiries.next, /glove\.quotes\.prepare.*office person/s)
  await h.setTime(at)
  // Work asked for by phone joins the same queue. Somebody rang back; another came to nothing. Neither is waiting any more.
  const { record: rang } = await call('glove.requests.record', { customerId: saved.id, siteId: site.id, source: 'phone', description: 'Two more sockets in the garage' })
  assert.deepEqual([rang.status, rang.source, (await call('glove.work.read')).enquiries.total], ['new', 'phone', 2])
  // Nobody has spoken with them yet: the request cannot be closed over their head, and it stays listed until it is quoted, booked or closed.
  await call('glove.requests.close', { enquiryId: rang.id, reason: 'Too small' }, { outcome: 'refused', code: 'customer_waiting' })
  assert.deepEqual((({ status, contacts }) => [status, contacts.map(row => row.note)])((await call('glove.requests.contacted', { enquiryId: rang.id, note: 'Priya rang back on 2 November; Rosa will think about it' })).record), ['contacted', ['Priya rang back on 2 November; Rosa will think about it']])
  const open = async () => { const { enquiries: { new: waiting, answered } } = await call('glove.work.read'); return [waiting.map(row => row.id), answered.map(row => [row.id, row.lastContact.note])] }
  assert.deepEqual(await open(), [[asked.id], [[rang.id, 'Priya rang back on 2 November; Rosa will think about it']]])
  assert.equal((await call('glove.requests.close', { enquiryId: rang.id, reason: 'Chose somebody else' })).record.status, 'lost')
  assert.deepEqual(await open(), [[asked.id], []])
  await call('glove.requests.contacted', { enquiryId: rang.id, note: 'Rang again' }, { outcome: 'refused', code: 'enquiry_state' })

  // Quote: prepared alone, its price held for the owner, then sent and answered.
  const { record: quote } = await call('glove.quotes.prepare', { customerId: saved.id, siteId: site.id, enquiryId: asked.id, title: 'Switchboard upgrade', lines: [{ description: 'New switchboard', quantity: '1', unitPrice: '900.00' }] })
  assert.equal((await call('glove.work.read')).enquiries.total, 0)
  // Drafted is not sent: the customer has still heard nothing.
  await call('glove.requests.close', { enquiryId: asked.id, reason: 'Too busy' }, { outcome: 'refused', code: 'customer_waiting' })
  await call('glove.quotes.send', { quoteId: quote.id }, { outcome: 'refused', code: 'not_approved' })
  const priceKey = randomUUID(), held = await call('glove.quotes.approve', { quoteId: quote.id, revision: 1 }, { key: priceKey, outcome: 'pending' })
  assert.equal((await h.state()).quotes.find(q => q.id === quote.id).status, 'draft')
  const answered = await decide(h, held.approval.id)
  assert.equal(answered.asked.summary.amount.value, 990, JSON.stringify(answered.asked.summary))
  assert.equal((await call('glove.quotes.approve', { quoteId: quote.id, revision: 1 }, { key: priceKey })).record.status, 'approved')
  const sendKey = randomUUID(), sent = await call('glove.quotes.send', { quoteId: quote.id }, { key: sendKey })
  assert.deepEqual([sent.email.to, sent.record.status], ['rosa@quill.example', 'sent'])
  await call('glove.quotes.send', { quoteId: quote.id }, { key: sendKey })
  await call('glove.quotes.send', { quoteId: quote.id }, { outcome: 'refused', code: 'already_sent' })
  assert.equal(h.email.sent.filter(m => textOf(m).includes('Switchboard upgrade')).length, 1, 'a repeated call emails nobody twice')
  // The customer asks for changes on their link: they wait again, in their own words, and cannot be closed.
  await h.setTime('2026-11-02T05:40:00Z')
  const link = await h.command('quote.link', { quoteId: quote.id, version: (await h.state()).quotes.find(q => q.id === quote.id).version })
  assert.equal((await h.request('/api/glove/public/quote', { as: '', method: 'POST', headers: { authorization: `Bearer ${link.token}` }, body: { action: 'changes', name: 'Rosa Quill', message: 'Could it be done on a Saturday?' } })).status, 200)
  assert.deepEqual((await call('glove.work.read')).enquiries.new.map(row => [row.id, row.wantsUpdatedQuote, row.asked]), [[asked.id, quote.id, 'Could it be done on a Saturday?']])
  await call('glove.requests.close', { enquiryId: asked.id, reason: 'Never answered' }, { outcome: 'refused', code: 'customer_waiting' })
  await call('glove.quotes.answer', { quoteId: quote.id, revision: 1, accepted: true, method: 'phone', customerName: 'Rosa Quill', note: 'Rang the office on 2 November' })

  // The job, a clash told in the screen's words, the visit, and the bill.
  const { record: job } = await call('glove.jobs.create', { quoteId: quote.id })
  const { record: visit } = await call('glove.visits.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-11-04', start: '09:00', end: '11:00' })
  const { record: other } = await call('glove.jobs.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Filter change', lines: [{ description: 'Filter change', quantity: '1', unitPrice: '80.00' }] })
  const clash = await call('glove.visits.book', { jobId: other.id, technicianId: b.priya.id, date: '2026-11-04', start: '10:00', end: '11:00' }, { outcome: 'refused', code: 'conflict_review' })
  assert.ok(clash.conflicts.length && clash.message)
  // The day after, nobody has said that the visit was done: the work list names it instead of losing it.
  await h.setTime('2026-11-05T01:00:00Z')
  const late = await call('glove.work.read')
  assert.deepEqual([late.pastVisitsNotFinished.total, late.pastVisitsNotFinished.first.map(row => row.id), late.nextVisitsTotal], [1, [visit.id], 0])
  await h.setTime('2026-11-04T00:30:00Z')
  await b.priyaPerson.run('visit.arrive', { visitId: visit.id, deviceTime: '2026-11-03T22:00:00Z' })
  const label = await h.command('service.save', { code: 'LABEL', name: 'Circuit label', unitPrice: '0.00', tax: 'GST' })
  await b.priyaPerson.run('visit.capture', { visitId: visit.id, deviceTime: '2026-11-03T23:00:00Z', kind: 'material', description: label.name, serviceId: label.id, quantity: '6' })
  await b.priyaPerson.run('visit.complete', { visitId: visit.id, deviceTime: '2026-11-04T00:00:00Z', summary: 'Done', findings: 'One old cable left', signoff: { absentReason: 'Customer away' } })
  // The agent bills from what the technician recorded, so it reads that too.
  const [{ recorded }] = (await call('glove.visits.read', { id: visit.id })).visits
  assert.deepEqual([recorded.summary, recorded.findings, recorded.parts.map(part => [part.description, part.quantity])], ['Done', 'One old cable left', [['Circuit label', '6']]])
  assert.deepEqual((await call('glove.work.read')).unbilled.jobs.map(row => row.id), [job.id])
  const { record: invoice } = await call('glove.invoices.prepare', { jobId: job.id })

  // The owner may let the agent do more. A rule that does not reach this price leaves it waiting; one that does decides it.
  const { document } = await (await h.request('/agents/api/policy')).json()
  const small = await h.request('/agents/api/policy', { method: 'PUT', body: { document: { ...document, rules: [{ id: 'small-prices', class: 'commitment', max: { amount: 5000, currency: 'AUD' }, do: 'autonomous' }, ...document.rules] } } })
  assert.equal(small.status, 200, await small.text())
  await call('glove.invoices.approve', { invoiceId: invoice.id, revision: 1 }, { outcome: 'pending' })
  const rules = [{ id: 'prices', class: 'commitment', max: { amount: 200000, currency: 'AUD' }, do: 'autonomous' }, { id: 'larger-prices', class: 'commitment', do: 'approval', approver: ['role:owner'], wait: 'P1D' }, { id: 'received', class: 'money', max: { amount: 50000, currency: 'AUD' }, do: 'autonomous' }]
  const chosen = await h.request('/agents/api/policy', { method: 'PUT', body: { document: { ...document, rules: [...rules, ...document.rules] } } })
  assert.equal(chosen.status, 200, await chosen.text())
  assert.equal((await call('glove.invoices.approve', { invoiceId: invoice.id, revision: 1 })).record.status, 'approved')
  // Asked again with a new key, as after a lost answer, a bill is emailed once and a payment recorded once.
  await call('glove.invoices.send', { invoiceId: invoice.id })
  await call('glove.invoices.send', { invoiceId: invoice.id }, { outcome: 'refused', code: 'already_sent' })
  assert.equal(h.email.sent.filter(m => textOf(m).includes(`invoice ${invoice.number}`)).length, 1)
  assert.equal((await call('glove.payments.record', { invoiceId: invoice.id, amount: '400.00', method: 'bank transfer', reference: 'QUILL 1' })).record.balanceDue, '590.00')
  await call('glove.payments.record', { invoiceId: invoice.id, amount: '400.00', method: 'bank transfer', reference: 'Quill 1' }, { outcome: 'refused', code: 'already_recorded' })
  const larger = await call('glove.payments.record', { invoiceId: invoice.id, amount: '590.00', method: 'cash', reference: 'Receipt 7' }, { key: 'larger-payment', outcome: 'pending' })
  await decide(h, larger.approval.id, 'reject')
  await call('glove.payments.record', { invoiceId: invoice.id, amount: '590.00', method: 'cash', reference: 'Receipt 7' }, { key: 'larger-payment', outcome: 'refused', code: 'approval_rejected' })
  assert.equal((await call('glove.invoices.dispute', { invoiceId: invoice.id, disputed: true, reason: 'Says one breaker is missing' })).record.reminders, 'Stopped: invoice disputed')
  await h.setTime('2026-11-09T00:00:00Z')
  const work = await call('glove.work.read')
  assert.deepEqual([work.invoices.overdue.map(row => row.id), work.invoices.disputed.map(row => row.id)], [[invoice.id], [invoice.id]])
  await h.setTime('2026-11-04T01:00:00Z')

  // Work nobody finished on a phone: one call marks it done and drafts its bill, and tells the customer nothing.
  const mailed = h.email.sent.length
  const { record: tap } = await call('glove.jobs.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Bathroom fit-out', lines: [{ description: 'Fit-out, per day', quantity: '1.5', unitPrice: '1695.30' }] })
  const { record: fitting } = await call('glove.visits.book', { jobId: tap.id, technicianId: b.tom.id, date: '2026-11-04', start: '13:00', end: '15:00' })
  const { record: next } = await call('glove.visits.book', { jobId: tap.id, technicianId: b.tom.id, date: '2026-11-06', start: '13:00', end: '15:00' })
  assert.deepEqual((await call('glove.jobs.finish', { jobId: tap.id }, { outcome: 'refused', code: 'visits_booked' })).visits.map(row => row.visitId), [next.id], 'work still to come is not marked done')
  await call('glove.visits.cancel', { visitId: next.id, reason: 'Finished in one visit' })
  const { record: bill } = await call('glove.jobs.finish', { jobId: tap.id, note: 'Mei confirmed it is finished' })
  assert.deepEqual([bill.status, bill.jobId, bill.totals.total], ['draft', tap.id, '2797.25'])
  assert.deepEqual([(await call('glove.jobs.read', { id: tap.id })).jobs[0].status, (await call('glove.visits.read', { id: fitting.id })).visits[0].status, h.email.sent.length], ['completed', 'completed', mailed])
  // The bill does not say how to pay. The agent and the owner are told before the yes; bank details added while it waits do not spoil it.
  assert.match(bill.notices.join(), /does not say how to pay.*Document templates/)
  const billKey = randomUUID(), asking = await call('glove.invoices.approve', { invoiceId: bill.id, revision: 1 }, { key: billKey, outcome: 'pending' })
  await h.command('document.template', { kind: 'invoice', version: (await h.state()).business[0].version, heading: 'Invoice', terms: 'Bank transfer: BSB 062-000, account 1234 5678', footer: '' })
  assert.match((await decide(h, asking.approval.id)).asked.summary.items.join(), /emails nobody.*does not say how to pay/)
  assert.equal((await call('glove.invoices.approve', { invoiceId: bill.id, revision: 1 }, { key: billKey })).record.status, 'approved')
  // Tom's own record of the visit still arrives, and takes the office's place on it.
  const tom = b.tomPerson
  await tom.run('visit.arrive', { visitId: fitting.id, deviceTime: '2026-11-04T00:50:00Z' })
  await tom.run('visit.complete', { visitId: fitting.id, deviceTime: '2026-11-04T00:55:00Z', summary: 'Fitted and tested', signoff: { absentReason: 'Customer away' } })
  const { visits, jobs } = await h.state()
  assert.deepEqual([visits.find(v => v.id === fitting.id).completion.summary, visits.find(v => v.id === fitting.id).completion.office, jobs.find(j => j.id === tap.id).status], ['Fitted and tested', undefined, 'completed'])

  // A round billed after each visit; approving its own future invoices is a commitment the policy sees.
  const { record: round } = await call('glove.rounds.create', { jobId: other.id, rule: { unit: 'week', interval: 2 }, date: '2026-12-07', start: '09:00', end: '10:00', technicianId: b.tom.id, until: '2027-01-18', billing: { mode: 'per-visit' } })
  assert.deepEqual([round.round.billing.mode, (await call('glove.visits.read', { jobId: other.id, status: 'booked' })).total], ['per-visit', 4])
  const automatic = await call('glove.rounds.billing', { jobId: other.id, from: '2026-12-07', reason: 'Flat price', billing: { mode: 'fixed-after-visit', lines: [{ description: 'Filter change', quantity: '1', unitPrice: '80.00' }], autoApprove: true } })
  assert.deepEqual(automatic.decision.classes.map(item => item.class), ['commitment'])
  const { record: ended } = await call('glove.rounds.end', { jobId: other.id, from: '2026-12-08', reason: 'Closing the unit' })
  assert.deepEqual(ended.round.ended.cancelled.map(row => row.date), ['2026-12-21', '2027-01-04', '2027-01-18'])
  assert.equal((await call('glove.visits.read', { jobId: other.id, status: 'booked' })).total, 1)

  // A part that was agreed and is also recorded on site stands on the draft twice, and the draft says so.
  const { record: pump } = await call('glove.jobs.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Label the board', lines: [{ description: 'Labels as agreed', quantity: '6', unitPrice: '2.00', serviceId: label.id }] })
  const { record: labels } = await call('glove.visits.book', { jobId: pump.id, technicianId: b.priya.id, date: '2026-11-04', start: '14:00', end: '15:00' })
  await b.priyaPerson.run('visit.arrive', { visitId: labels.id, deviceTime: '2026-11-04T00:40:00Z' })
  await b.priyaPerson.run('visit.capture', { visitId: labels.id, deviceTime: '2026-11-04T00:45:00Z', kind: 'material', description: label.name, serviceId: label.id, quantity: '6' })
  await b.priyaPerson.run('visit.complete', { visitId: labels.id, deviceTime: '2026-11-04T00:50:00Z', summary: 'Done', signoff: { absentReason: 'Customer away' } })
  const { record: twice } = await call('glove.invoices.prepare', { jobId: pump.id })
  assert.deepEqual([twice.lines.length, twice.notices.filter(notice => notice.includes('twice'))], [2, ['Circuit label is on this bill twice: as an agreed line and as a part recorded on site. Check that both were used.']])

  // Pause stops the next call; a narrower grant cannot write; the sponsor's own role still limits the agent.
  await h.command('agents.pause', { paused: true })
  await call('glove.customers.update', { id: saved.id, contact: 'R' }, { outcome: 'refused', code: 'agents_paused' })
  await h.command('agents.pause', { paused: false })
  const reader = await officeAgent(h, key, '2026-11-04T01:00:00Z','office:read', 'Reader')
  await reader.call('glove.work.read')
  assert.equal((await reader.rpc('tools/call', { name: 'glove.customers.update', arguments: { name: 'No', idempotency_key: 'reader-write' } })).status, 403)

  // The owner lets their own agent in with a key made at /agents/keys. It is shown once and works under the same policy.
  await h.signIn()
  const makeKey = async (access, as) => { const response = await h.request('/agents/api/keys', { method: 'POST', ...(as ? { as } : {}), body: { name: `Own ${access}`, access, days: 30 } }); return { status: response.status, ...(await response.json()) } }
  assert.equal((await makeKey('look', b.office.cookie)).status, 403, 'only the owner makes a key')
  const [looking, working] = [await makeKey('look'), await makeKey('work')], own = token => officeCalls(h, token), looks = own(looking.key.token), works = own(working.key.token)
  for (const path of ['/agents/keys', '/agents/api/keys']) assert.ok(!(await (await h.request(path)).text()).includes(working.key.token), 'a key is shown once')
  assert.ok((await looks.rpc('tools/list')).body.result.tools.every(tool => tool.annotations.readOnlyHint), 'a key that only looks opens no tool that writes')
  await looks.call('glove.work.read')
  assert.equal((await looks.rpc('tools/call', { name: 'glove.customers.update', arguments: { name: 'No', idempotency_key: 'look-write' } })).status, 403)
  const { record: drafted } = await works.call('glove.quotes.prepare', { customerId: b.customer.id, siteId: b.site.id, title: 'Duct clean', lines: [{ description: 'Duct clean', quantity: '1', unitPrice: '2900.00' }] })
  await works.call('glove.quotes.approve', { quoteId: drafted.id, revision: 1 }, { outcome: 'pending' })
  await h.command('agents.pause', { paused: true })
  await works.call('glove.customers.update', { id: b.customer.id, contact: 'Mei' }, { outcome: 'refused', code: 'agents_paused' })
  await h.command('agents.pause', { paused: false })
  assert.equal((await h.request(`/agents/api/agents/${encodeURIComponent(working.key.agent)}/revoke`, { method: 'POST', body: {} })).status, 200)
  assert.deepEqual([(await works.rpc('tools/list')).status, (await own(`rerk_${'a'.repeat(64)}`).rpc('tools/list')).status, (await looks.rpc('tools/list')).status], [401, 401, 200], 'a stopped and a made-up key open nothing')

  // Erasing the customer also removes them from every call, approval and receipt the door kept.
  await call('glove.payments.record', { invoiceId: invoice.id, amount: '590.00', method: 'cash', reference: 'Receipt 7' }, { outcome: 'pending' })
  const kept = async () => (await Promise.all(['audit', 'calls', 'approvals', 'reviews', 'events'].map(async table => JSON.stringify((await h.db.prepare(`SELECT * FROM agent_door_${table}`).all()).results)))).join('\n')
  const personal = [saved.id, invoice.id, 'Rosa', 'rosa@quill.example', '+61400111222', '3 Fern St', 'Switchboard upgrade', 'QUILL 1']
  const beforeErasure = await kept()
  assert.ok(personal.every(value => beforeErasure.includes(value)))
  const { version } = (await h.state()).customers.find(c => c.id === saved.id)
  const { fingerprint } = await h.command('privacy.preview', { customerId: saved.id, version })
  await h.command('privacy.erase', { customerId: saved.id, version, fingerprint, confirm: 'ERASE' })
  const afterErasure = await kept()
  assert.deepEqual(personal.filter(value => afterErasure.includes(value)), [])
  assert.ok(afterErasure.includes(b.customer.id), 'another customer’s work stays')
  assert.equal((await agent.rpc('tools/call', { name: 'glove.customers.update', arguments: { id: saved.id, name: 'Rosa Quill', idempotency_key: 'after-erasure' } })).status, 409)
  assert.ok(!(await kept()).includes(saved.id), 'a later call about them keeps nothing')
}
