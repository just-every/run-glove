import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { heldPolicy, autonomousPolicy } from '../../src/modules/agent-door/conformance/crypto.mjs'
import { agentCompany } from '../fixtures/agent-company.mjs'
import { pantryEdge } from '../fixtures/pantry.mjs'
import { business, completedJob, installation } from './harness.mjs'

const token = 'synthetic-glove-pantry-key'
const day = (date, time = '00:00') => `${date}T${time}:00Z` // early afternoon in Auckland, on the same date
const line = (unitPrice, tax = 'GST') => ({ description: tax === 'FREE' ? 'Council permit' : 'Window cleaning', quantity: '1', unitPrice, tax })

test('LEDGER-003 an agent sends NZ bills, corrections, payments and refunds to Pantry once, and both sides agree', { timeout: 180_000 }, async t => {
  const signed = await agentCompany(), pantry = pantryEdge({ token, booksStart: '2036-11-01' })
  const h = await installation({ at: day('2036-11-02'), edge: pantry, bindings: { ...signed.bindings, PANTRY_ORIGIN: 'https://pantry.example.test', PANTRY_INTEGRATION_TOKEN: token } })
  t.after(() => h.close())
  const b = await business(h, { name: 'Clear View Windows', currency: 'NZD', timezone: 'Pacific/Auckland', abn: '' })
  const { tool, at, adopt, settings } = await signed.connect(h, day('2036-11-02'))
  const row = async (kind, id) => (await h.state())[kind].find(r => r.id === id)
  const approve = async inv => h.command('invoice.approve', { invoiceId: inv.id, version: inv.version, revision: inv.revisions.length })
  const bill = async (date, lines) => approve(await h.command('invoice.prepare', { jobId: (await completedJob(h, b, date)).job.id, lines }))
  const correct = async (id, lines) => { const inv = await row('invoices', id); return approve(await h.command('invoice.revise', { invoiceId: id, version: inv.version, reason: 'Two windows fewer', lines })) }
  const pay = async (id, amount) => h.command('payment.record', { invoiceId: id, version: (await row('invoices', id)).version, amount, method: 'bank transfer', reference: 'Bank line' })
  const refund = async (id, payment, amount, balance) => h.command('payment.refund', { invoiceId: id, version: (await row('invoices', id)).version, paymentId: payment.id, paymentVersion: (await row('payments', payment.id)).version, amount, balance, reason: 'Paid twice' })
  const send = (args = {}, who) => tool('glove.books.send', { idempotency_key: randomUUID(), ...args }, who)
  const posted = () => pantry.calls.filter(c => c.path === 'sales-ledger' && c.method === 'POST')
  const month = { from: '2036-11-01', to: '2036-11-30' }

  // A bill with a GST-free line, corrected down, paid, paid again by mistake, and the second payment given back.
  const first = await bill('2036-10-20', [line('200.00'), line('20.00', 'FREE')])
  await at(day('2036-11-03')); await correct(first.id, [line('180.00'), line('20.00', 'FREE')])
  await at(day('2036-11-04')); const paid = await pay(first.id, '227.00')
  await at(day('2036-11-05')); const twice = await pay(first.id, '227.00')
  await at(day('2036-11-06')); const back = await refund(first.id, twice, '227.00', 'owed')
  // A paid bill that is partly given back and credited.
  await at(day('2036-11-06', '01:00')); const second = await bill('2036-10-21', [line('100.00')]), whole = await pay(second.id, '115.00')
  await at(day('2036-11-07')); const credited = await refund(second.id, whole, '46.00', 'credited')
  const given = (await h.state()).payments.find(p => p.creditedRefundId === credited.id)
  // A payment that is given back and owed again, and a bill corrected upwards.
  await at(day('2036-11-07', '01:00')); const third = await bill('2036-10-22', [line('100.00')]), returned = await pay(third.id, '115.00')
  await at(day('2036-11-08')); const again = await refund(third.id, returned, '15.00', 'owed')
  await at(day('2036-11-08', '01:00')); await correct(third.id, [line('120.00')])
  // A part-paid bill with some money given back and credited: 60.00 of 115.00 paid, 20.00 back.
  await at(day('2036-11-08', '01:30')); const fourth = await bill('2036-10-23', [line('100.00')]), part = await pay(fourth.id, '60.00')
  await at(day('2036-11-08', '01:40')); const partBack = await refund(fourth.id, part, '20.00', 'credited')
  const partGiven = (await h.state()).payments.find(p => p.creditedRefundId === partBack.id)

  const read = await tool('glove.books.entries', month)
  assert.ok(read.result, JSON.stringify(read))
  const { entries } = read.result, byId = Object.fromEntries(entries.map(e => [e.id, e]))
  assert.deepEqual(entries.map(e => [e.id, e.date.slice(8), e.total ?? e.amount ?? null]), [
    [`invoice:${first.id}`, '02', 25000], [`credit:${first.id}:r2`, '03', 2300], [`payment:${paid.id}`, '04', 22700], [`payment:${twice.id}`, '05', 22700], [`refund:${back.id}`, '06', 22700],
    [`invoice:${second.id}`, '06', 11500], [`payment:${whole.id}`, '06', 11500], [`refund:${credited.id}`, '07', 4600], [`credit:${given.id}`, '07', 4600],
    [`invoice:${third.id}`, '07', 11500], [`payment:${returned.id}`, '07', 11500], [`refund:${again.id}`, '08', 1500], [`invoice:${third.id}:r2`, '08', 2300],
    [`invoice:${fourth.id}`, '08', 11500], [`payment:${part.id}`, '08', 6000], [`refund:${partBack.id}`, '08', 2000], [`credit:${partGiven.id}`, '08', 2000],
  ])
  assert.deepEqual(byId[`invoice:${first.id}`].lines.map(l => [l.net, l.tax]), [[20000, { amount: 3000, country: 'NZ', name: 'GST', treatment: 'standard', rate: '15' }], [2000, { amount: 0, country: 'NZ', name: 'GST', treatment: 'zero', rate: '0' }]])
  assert.deepEqual(byId[`credit:${first.id}:r2`].lines.map(l => [l.net, l.tax.amount]), [[2000, 300]])
  assert.deepEqual([byId[`payment:${paid.id}`].applied, byId[`payment:${twice.id}`].applied], [[{ invoice: `invoice:${first.id}`, amount: 22700 }], []], 'the second payment stays on account')
  assert.equal(byId[`refund:${back.id}`].invoice, undefined)
  for (const [inv, payment, sent, credit] of [[second, whole, credited, given], [fourth, part, partBack, partGiven]]) {
    const { of, invoice } = byId[`refund:${sent.id}`]
    assert.deepEqual([of, invoice, byId[`credit:${credit.id}`].invoice], [`payment:${payment.id}`, `invoice:${inv.id}`, `invoice:${inv.id}`], 'the refund makes the bill owed again, then the credit closes it')
  }
  assert.deepEqual([byId[`refund:${again.id}`].of, byId[`refund:${again.id}`].invoice], [`payment:${returned.id}`, `invoice:${third.id}`])
  assert.equal(byId[`invoice:${third.id}:r2`].number, `${third.number}-R2`)
  // The entries add up to what Glove itself says customers owe: 15.00 owed again, 23.00 more, and 55.00 of the last bill.
  const owes = list => list.reduce((n, e) => n + (e.kind === 'invoice' ? e.total : e.kind === 'credit' ? -e.total : e.kind === 'payment' ? -e.amount : e.kind === 'application' ? 0 : e.amount), 0)
  const balance = async () => Math.round((await (await h.request('/api/glove/balances')).json()).customers.reduce((n, c) => n + Number(c.balance), 0) * 100)
  assert.deepEqual([owes(entries), read.result.customersOwe[0].atEnd, await balance()], [9300, 9300, 9300])

  // A Pantry without the sales ledger is named in plain words, and nothing is sent.
  pantry.older = true
  const older = await send()
  assert.deepEqual([older.code, posted().length], ['pantry_too_old', 0])
  assert.match(older.message, /cannot take Glove’s entries yet/)
  pantry.older = false

  // A person must approve under a held policy, and is shown the amount in dollars. Nothing goes out before that.
  await adopt(heldPolicy())
  assert.equal((await send()).code, 'approval_required')
  const approval = await h.db.prepare('SELECT saved FROM agent_door_approvals').first()
  const summary = JSON.parse(approval.saved).summary
  assert.deepEqual(summary.amount, { value: entries.reduce((n, e) => n + (e.total ?? e.amount ?? 0), 0) / 100, currency: 'NZD' })
  assert.match(summary.items[0], /5 invoices, 3 credits, 5 payments, 4 refunds/)
  assert.equal(posted().length, 0)
  await adopt(autonomousPolicy())

  // Only a person who sees every branch and may export can stand behind the figures.
  const member = (person, role) => ({ id: randomUUID(), email: `${person.name.toLowerCase().replace(/[^a-z]/g, '')}@example.test`, name: person.name, role, invite: 1 })
  const dispatcher = member(b.dispatcher, 'member'), office = member(b.office, 'member')
  await settings([dispatcher, office])
  const branch = await h.command('branch.save', { name: 'North Shore', prefix: 'NTH', zips: [], timezone: 'Pacific/Auckland' })
  await h.command('branch.limit', { operatorId: b.office.id, branchId: branch.id })
  await adopt()
  const as = who => ({ sub: who.id, email: who.email, consent: randomUUID(), act: { sub: `agent-of-${who.id}`, name: 'Bookkeeper' } })
  assert.equal((await tool('glove.books.check', month, as(dispatcher))).code, 'forbidden')
  assert.equal((await send({}, as(office))).code, 'branch_limited')

  // Pause stops the call before anything goes out.
  await h.command('agents.pause', { paused: true })
  assert.equal((await send()).code, 'agents_paused')
  await h.command('agents.pause', { paused: false })
  assert.equal(posted().length, 0)

  // The first answer is lost after Pantry recorded it. The same call again records nothing twice.
  pantry.loseAnswer = true
  const key = randomUUID(), lost = await send({ idempotency_key: key })
  assert.equal(lost.code, 'pantry_unreachable'); assert.match(lost.next, /only once/)
  assert.equal(pantry.books.size, 17)
  const repeat = await send({ idempotency_key: key })
  assert.match(repeat.result.message, /Nothing new/)
  const { repeat: replayed, ...original } = (await send({ idempotency_key: key })).result
  assert.deepEqual([original, pantry.books.size], [repeat.result, 17], 'a replayed key returns the first answer')
  assert.ok(replayed.message.includes(replayed.at) && replayed.message.endsWith('Nothing was recorded or sent now.'), 'and says it is that one')
  const checked = await tool('glove.books.check', month)
  assert.deepEqual([checked.result.agrees, checked.result.figures.customersOwe, checked.result.figures.taxOnSales.tool], [true, { tool: 9300, pantry: 9300, elsewhere: 0, difference: 0 }, 6639])

  // Pause between two batches stops the rest and says so; the next call sends only what is left.
  await at(day('2036-11-08', '02:00'))
  for (let i = 0; i < 21; i++) await pay(third.id, '1.00')
  await adopt()
  pantry.beforeRecord = async () => { pantry.beforeRecord = null; await h.command('agents.pause', { paused: true }) }
  const partial = await send()
  assert.deepEqual([partial.result.stopped.code, partial.result.counts.byStatus, partial.result.more, pantry.books.size], ['agents_paused', { recorded: 20 }, 1, 37])
  await h.command('agents.pause', { paused: false })
  // November is closed now, so the last one needs the accountant's date and is named as recorded late.
  pantry.closedMonths = ['2036-11']
  const closed = await send()
  assert.deepEqual([closed.result.refused.map(r => [r.code, r.number]), closed.result.counts.byStatus], [[['month_closed', third.number]], { refused: 1 }])
  const late = await send({ recordLateOn: '2036-12-01' })
  assert.deepEqual([late.result.recordedLate.map(r => r.recordedOn), late.result.more], [['2036-12-01'], 0])
  assert.equal((await tool('glove.books.check', month)).result.differences.first[0].problem, 'late')
  assert.ok(pantry.calls.every(c => c.authorization === `Bearer ${token}`))
  assert.ok(!JSON.stringify([lost, partial, late, checked]).includes(token), 'no answer holds the credential')

  // Erasing the customer clears the agent's saved answers, and the entries keep their ids and amounts.
  const before = (await tool('glove.books.entries', month)).result
  const customer = await row('customers', b.customer.id), preview = await h.command('privacy.preview', { customerId: customer.id, version: customer.version })
  await h.command('privacy.erase', { customerId: customer.id, version: customer.version, confirm: 'ERASE', fingerprint: preview.fingerprint })
  await adopt()
  const saved = await h.db.prepare("SELECT (SELECT group_concat(outcome) FROM agent_door_calls) || (SELECT coalesce(group_concat(result),'') FROM agent_door_approvals) AS text").first()
  assert.ok(!saved.text.includes('Harbourview Dental'))
  const after = (await tool('glove.books.entries', month)).result, shape = e => [e.id, e.kind, e.date, e.total ?? e.amount, e.of, e.invoice, e.applied, e.lines?.map(l => [l.net, l.tax])]
  assert.deepEqual([after.entries.map(shape), after.customersOwe], [before.entries.map(shape), before.customersOwe])
})
