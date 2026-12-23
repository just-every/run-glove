// PAY-004 through the agent door: a New Zealand window cleaner's month of bank transfers.
// The ledger below was worked out by hand before the matcher saw the statement.
import assert from 'node:assert/strict'
import { randomUUID, webcrypto } from 'node:crypto'
import surface from '../../agent-surface.json' with { type: 'json' }
import { autonomousPolicy, heldPolicy, seconds, signJws } from '../../src/modules/agent-door/conformance/crypto.mjs'
import { createProtocol, errorCode } from '../../src/modules/agent-door/conformance/protocol.mjs'
import { openFromBusiness } from '../fixtures/agent-company.mjs'
import { business, installation } from './harness.mjs'

// Customer and price before 15% GST. Numbers run in this order.
const BILLS = [['Kauri Street Dental', '200.00'], ['Te Aro Apartments', '400.00'], ['Te Aro Apartments', '300.00'], ['Huia Cafe Ltd', '500.00'], ['Moana Motel', '600.00'],
  ['Sione Tuilagi', '120.00'], ['Rimu Law', '160.00'], ['Rimu Books', '160.00'], ['Pohutukawa Preschool', '100.00']]
const HEAD = ['Created date / time : 27 November 2036 / 09:12:44', 'Bank 12; Branch 3000; Account 0000000-00 (Business)', '', 'Date,Unique Id,Tran Type,Cheque Number,Payee,Memo,Amount']
const statement = (...rows) => [...HEAD, ...rows].join('\r\n')
const FIRST = [
  '2036/11/04,2036110401,CREDIT,,KAURI ST DENTAL,windows,230.00',
  '2036/11/05,2036110501,CREDIT,,TE ARO APARTMENTS,INV 2 AND 3,805.00',
  '2036/11/05,2036110502,CREDIT,,POHUTUKAWA PRESCH,,115.00',
  '2036/11/06,2036110601,CREDIT,,HUIA CAFE,part,300.00',
  '2036/11/06,2036110602,DEBIT,,Z ENERGY TARANAKI ST,fuel,-86.40',
]
const SECOND = [
  '2036/11/12,2036111201,CREDIT,,HUIA CAFE,rest,275.00',
  '2036/11/13,2036111301,CREDIT,,MOANA MOTEL,{4},700.00',
  '2036/11/16,2036111601,CREDIT,,S TUILAGI,thx,138.00',
  '2036/11/17,2036111701,CREDIT,,RIMU,WINDOWS,184.00',
  '2036/11/18,2036111801,CREDIT,,KAURI STREET DENTAL,{0},230.00',
  '2036/11/19,2036111901,DEBIT,,KAURI STREET DENTAL,refund paid twice,-230.00',
  '2036/11/20,2036112001,INT,,INTEREST,,0.84',
]

/** Pair this installation through the ordinary signed Business doors. */
async function pairedInstallation() {
  const issuer = 'https://business.example.test', installationId = randomUUID(), kid = randomUUID(), business = 'synthetic'
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey('jwk', publicKey)
  // SQLite compares a policy's expiry with the real time, so the simulated month lies ahead of it.
  let clock ='2036-11-01T20:00:00.000Z'
  const h = await installation({ at: clock, bindings: { RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: 'https://127.0.0.1', subject: installationId, keys: { [kid]: { kty, crv, x, y } } }), RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' } }) } })
  const travel = async at => { clock = at; await h.setTime(at) }
  const pair = async () => {
    const person = { email: 'owner@example.test', sub: randomUUID(), cookie: h.owner() }, iat = seconds(clock)
    const settings = await signJws(privateKey, kid, 'rer-business-settings+jwt', { v: 1, iss: issuer, aud: h.origin, sub: installationId, business, email: person.email, owner_id: person.sub, jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null })
    const bound = await h.request('/api/rer/business-settings', { method: 'POST', body: { settings } })
    assert.equal(bound.status, 200, await bound.text())
    const agent = createProtocol({ fetch: (url, init) => h.mf.dispatchFetch(url, init), origin: h.origin, surface, signer: { issuer, installationId, kid, privateKey }, person, business, consent: randomUUID(), points: [], agentId: randomUUID(), seq: 0, revision: 0, now: () => Date.parse(clock) })
    await agent.adopt(autonomousPolicy())
    return Object.assign(agent, { open: options => openFromBusiness(h, { ...options, signer: { issuer, installationId, kid, privateKey }, ownerId: person.sub, now: Date.parse(clock) }) })
  }
  return { h, travel, pair }
}

export async function bankStatementFlow(t) {
  const { h, travel, pair } = await pairedInstallation(); t.after(() => h.close())
  const b = await business(h, { name: 'Clear View Windows', currency: 'NZD', timezone: 'Pacific/Auckland', abn: '' })
  const customers = {}, bills = []
  await travel('2036-11-02T07:00:00.000Z')
  for (const [i, [name, price]] of BILLS.entries()) {
    const customer = customers[name] ??= await h.command('customer.save', { name })
    const site = await h.command('site.save', { customerId: customer.id, address: `${i + 1} Synthetic Street, Wellington 6011` })
    const job = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: 'Window clean', lines: [{ description: 'Window clean', quantity: '1', unitPrice: price, tax: 'GST' }] })
    const visit = await h.command('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2036-11-02', start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(9 + i).padStart(2, '0')}:00` })
    await b.priyaPerson.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
    await b.priyaPerson.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Cleaned', signoff: { absentReason: 'Customer away' } })
    const draft = await h.command('invoice.prepare', { jobId: job.id })
    bills.push(await h.command('invoice.approve', { invoiceId: draft.id, version: draft.version, revision: 1 }))
  }
  const read = async path => { const response = await h.request(path); assert.equal(response.status, 200); return response.json() }
  const owed = async () => { const rows = (await read('/api/glove/reports/receivables.json?asOf=2036-11-30')).customers.flatMap(row => row.invoices); return bills.map(bill => rows.find(row => row.id === bill.id)?.balance ?? '0.00') }
  const number = i => bills[i].number, named = rows => rows.map(row => row.replace(/\{(\d+)\}/g, (_, i) => number(i)))
  await travel('2036-11-05T02:00:00.000Z')
  // The owner typed the preschool's transfer in by hand, and Glove now calls it a bank transfer.
  await h.command('payment.record', { invoiceId: bills[8].id, version: bills[8].version, amount: '115.00', method: 'bank transfer', reference: 'preschool', receivedOn: '2036-11-05' })
  await h.command('payment.record', { invoiceId: bills[8].id, version: bills[8].version, amount: '1.00', method: 'bank transfer', reference: 'later', receivedOn: '2036-12-05' }, { error: 'INPUT' })

  await travel('2036-11-27T01:00:00.000Z')
  await h.signIn()
  const agent = await pair()
  const call = (tool, args, key = randomUUID()) => agent.tool(`glove.${tool}`, tool.endsWith('match') ? args : { ...args, idempotency_key: key })
  const done = async (tool, args, key) => { const answer = await call(tool, args, key); assert.equal(errorCode(answer), null, JSON.stringify(answer.body).slice(0, 900)); return answer.result.structuredContent }
  const said = (rows, text) => rows.find(row => row.text.includes(text)), paid = row => row.pays.map(pay => [pay.number, pay.amount])

  // Week one: one transfer over two invoices, a part payment, one already typed in, and fuel.
  const first = { content: statement(...FIRST) }, seen = await done('statement.match', first)
  assert.deepEqual([seen.statement.currency, seen.statement.dateOrder, seen.statement.moneyIn, seen.counts], ['NZD', 'YMD', 145000, { clear: 3, question: 0, recorded: 1, money_back: 0, not_customer_money: 1 }], JSON.stringify(seen.lines))
  assert.deepEqual((await owed()).slice(0, 4), ['230.00', '460.00', '345.00', '575.00'], 'matching changes nothing')
  const key = randomUUID(), one = await done('statement.record', first, key)
  assert.deepEqual(one.recorded.map(paid), [[[number(0), 23000]], [[number(1), 46000], [number(2), 34500]], [[number(3), 30000]]])
  assert.equal(said(one.recorded, 'TE ARO').payments.length, 2)
  assert.deepEqual((await done('statement.record', first, key)).recorded, one.recorded, 'a lost answer is given again')
  assert.equal((await done('statement.record', first)).recorded.length, 0)

  // The next export overlaps by two days.
  const second = { content: statement(...FIRST.slice(3), ...named(SECOND)) }, two = await done('statement.record', second)
  assert.deepEqual(two.recorded.map(paid), [[[number(3), 27500]], [[number(4), 69000]], [[number(5), 13800]]])
  assert.deepEqual([said(two.recorded, 'MOANA').left, said(two.recorded, 'MOANA').creditOn], [1000, number(4)])
  assert.deepEqual([two.alreadyRecorded.length, two.moneyBack.length, two.notCustomerMoney.length, two.questions.length], [1, 1, 2, 2])
  assert.deepEqual(said(two.questions, 'RIMU').candidates.map(row => row.pays[0].number), [number(6), number(7)])
  assert.match(said(two.questions, 'KAURI').why, /already paid.*twice/)
  assert.deepEqual(await owed(), ['0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '184.00', '184.00', '0.00'])

  // The owner answers both; company policy holds the step until the owner approves it.
  const answers = [{ line: said(two.questions, 'RIMU').line, bills: [{ number: number(6) }] }, { line: said(two.questions, 'KAURI').line, customer: customers['Kauri Street Dental'].id }]
  await agent.adopt(heldPolicy())
  const held = await call('statement.record', { ...second, answers })
  assert.equal(held.result.resultType, 'input_required')
  assert.equal((await owed())[6], '184.00', 'nothing is recorded before the approval')
  // Coming in is not yet showing who you are. The first yes needs the Business's own word that its owner pressed Open.
  const waiting = `/agents/api/approvals/${held.result._meta['com.runeditrun/approval'].id}`, { revision, summary_sha256 } = (await read(waiting)).approval
  const unproven = await h.request(`${waiting}/approve`, { method: 'POST', as: await agent.open({ proof: false }), body: { revision, summary_sha256 } })
  assert.deepEqual([unproven.status, (await unproven.json()).code], [403, 'person_proof_required'])
  agent.person.cookie = await agent.open()
  const approval = await agent.decideApproval(held)
  assert.equal(approval.body.approval.state, 'executed', JSON.stringify(approval.body))
  await agent.adopt(autonomousPolicy())
  assert.deepEqual((await owed()).slice(6, 8), ['0.00', '184.00'])
  const settled = await done('statement.match', second)
  assert.deepEqual([settled.counts.clear, settled.counts.question, settled.counts.recorded], [0, 0, 6])

  // The owner turns off records coming in by an agent, and on again. The rest of the agent's work goes on.
  const imports = async choice => { const response = await h.request(`/agents/api/imports/${choice}`, { method: 'POST', as: agent.person.cookie, body: {} }); assert.equal(response.status, 200, await response.text()) }
  await imports('off')
  assert.equal(errorCode(await call('statement.record', second)), 'imports_closed')
  assert.equal((await done('statement.match', second)).counts.recorded, 6)
  await imports('on')
  assert.equal((await done('statement.record', second)).recorded.length, 0)

  // It was the bookshop. The move leaves its old place in view and Pause stops it.
  const wrong = said(settled.lines, 'RIMU').payment, move = { payment: wrong, to: number(7), reason: 'The bookshop paid this' }
  await agent.adopt(autonomousPolicy(), { paused: true })
  assert.notEqual(errorCode(await call('payment.move', move)), null, 'Pause holds')
  await agent.adopt(autonomousPolicy())
  const moved = await done('payment.move', move)
  assert.deepEqual([moved.moved, moved.invoice, moved.customer.name, moved.moves[0].from], [true, number(7), 'Rimu Books', number(6)])
  assert.equal((await done('payment.move', move)).moved, false, 'the same move again changes nothing')
  assert.deepEqual((await owed()).slice(6, 8), ['184.00', '0.00'])

  // By hand: 230 + 805 + 115 + 300 + 275 + 700 + 138 + 184 + 230 came in from customers, all as bank transfers.
  const state = await h.state(), transfers = state.payments.filter(row => row.method === 'bank transfer')
  assert.equal(transfers.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0), 297700)
  assert.ok(state.payments.every(row => row.method === 'bank transfer' && row.effects.every(effect => effect.amountCents)))
  assert.equal(transfers.find(row => row.receivedOn === '2036-11-04').effects[0].at, '2036-11-03T23:00:00.000Z')
  assert.deepEqual([state.payments.find(row => row.id === wrong).moves[0].from.invoiceNumber, state.payments.find(row => row.id === wrong).moves[0].reason], [number(6), 'The bookshop paid this'])
  // The office may do the same at the desk; a dispatcher may not.
  const dispatcherMove = { paymentId: wrong, to: number(6), reason: 'Checked again' }
  await h.command('payment.move', dispatcherMove, { as: await h.signIn('samortiz@example.test'), error: 'FORBIDDEN' })
  await h.command('payment.move', dispatcherMove, { as: await h.signIn('oluoffice@example.test') })
  assert.deepEqual((await owed()).slice(6, 8), ['0.00', '184.00'])

  // Erasing one customer clears the bank words saved with calls and approvals. The line stays known.
  const saved = async () => JSON.stringify([(await h.db.prepare('SELECT * FROM agent_door_calls').all()).results, (await h.db.prepare('SELECT * FROM agent_door_approvals').all()).results])
  assert.match(await saved(), /TUILAGI/)
  const customer = (await h.state()).customers.find(row => row.id === customers['Sione Tuilagi'].id), target = { customerId: customer.id, version: customer.version }
  const preview = await h.command('privacy.preview', target)
  await h.command('privacy.erase', { ...target, confirm: 'ERASE', fingerprint: preview.fingerprint })
  assert.doesNotMatch(await saved(), /TUILAGI|KAURI/)
  const after = await done('statement.record', second)
  assert.deepEqual([after.recorded.length, after.questions.length], [0, 0])
}
