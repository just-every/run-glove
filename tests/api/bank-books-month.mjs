import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { agentCompany } from '../fixtures/agent-company.mjs'
import { pantryEdge } from '../fixtures/pantry.mjs'
import { BILLS, MOVE, SENT, exportsOf, month } from '../fixtures/window-month.mjs'
import { business, installation } from './harness.mjs'

// The simulated month lies ahead of the real time, which SQLite compares approvals and policies with.
const day = (date, time = '00:00') => `2036-11-${date}T${time}:00Z` // early afternoon in Auckland, on the same date
const moneyWaits = () => ({ schema: 'rer-agent-policy/1', catalogue: 'rer-agent-classes/1', spend: { none: true }, rules: [
  { id: 'payment', class: 'money', do: 'approval', approver: ['role:owner'], wait: 'P1D' }, { id: 'all', class: '*', do: 'autonomous' },
] })

export async function bankBooksMonth(t) {
  const signed = await agentCompany(), pantry = pantryEdge({ token: 'synthetic-glove-pantry-key', booksStart: month.from })
  const h = await installation({ at: day('02'), edge: pantry, bindings: { ...signed.bindings, PANTRY_ORIGIN: 'https://pantry.example.test', PANTRY_INTEGRATION_TOKEN: 'synthetic-glove-pantry-key' } })
  t.after(() => h.close())
  const b = await business(h, { name: 'Harbour Bright Windows', currency: 'NZD', timezone: 'Pacific/Auckland', abn: '' })
  const { tool, at, adopt } = await signed.connect(h, day('02'))
  const row = async (kind, id) => (await h.state())[kind].find(r => r.id === id)
  // A person's session does not last the month.
  const travel = async iso => { await at(iso); await h.signIn() }

  await at(day('02', '07:00'))
  const customers = {}, jobs = {}, bills = {}
  for (const [i, [key, name, price]] of BILLS.entries()) {
    const customer = customers[name] ??= await h.command('customer.save', { name })
    const site = await h.command('site.save', { customerId: customer.id, address: `${i + 1} Synthetic Street, Wellington 6011` })
    jobs[key] = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: 'Window clean', lines: [{ description: 'Window clean', quantity: '1', unitPrice: price, tax: 'GST' }] })
    const visit = await h.command('visit.book', { jobId: jobs[key].id, technicianId: b.priya.id, date: '2036-11-02', start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(9 + i).padStart(2, '0')}:00` })
    await b.priyaPerson.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
    await b.priyaPerson.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Cleaned', signoff: { absentReason: 'Customer away' } })
  }
  for (const [key, , , on] of BILLS) {
    await at(on === '02' ? day('02', '07:30') : day(on))
    const draft = await h.command('invoice.prepare', { jobId: jobs[key].id })
    bills[key] = await h.command('invoice.approve', { invoiceId: draft.id, version: draft.version, revision: 1 })
  }
  const number = key => bills[key].number, keyOf = id => Object.keys(bills).find(key => bills[key].id === id.split(':')[1])
  const open = key => pantry.openOn(`invoice:${bills[key].id}`)

  // The owner types Mere's transfer in by hand, three days after it arrived.
  await travel(day('09'))
  await h.command('payment.record', { invoiceId: bills.A.id, version: (await row('invoices', bills.A.id)).version, amount: '115.00', method: 'bank transfer', reference: 'Mere, seen on phone', receivedOn: '2036-11-06' })

  const send = () => tool('glove.books.send', { idempotency_key: randomUUID() })
  const checked = async () => (await tool('glove.books.check', month)).result
  const ledger = async () => (await tool('glove.books.entries', month)).result
  const plain = entries => entries.map(e => [e.kind, e.date.slice(8), e.total ?? e.amount, e.customer.name,
    e.kind === 'invoice' ? keyOf(e.id) : e.kind === 'payment' ? e.applied.map(a => keyOf(a.invoice)).join('+') : keyOf(e.invoice)]).sort()
  await travel(day('10'))
  const early = await send()
  assert.deepEqual([early.result.counts.byStatus, pantry.books.size, open('A'), open('B')], [{ recorded: 8 }, 8, 0, 23000], JSON.stringify(early))

  await travel(day('16'))
  await adopt(moneyWaits())
  const files = exportsOf(number)
  const record = (args, key = randomUUID()) => tool('glove.statement.record', { ...args, idempotency_key: key })
  /** The call waits for the owner, who approves what the summary shows. The same call then answers. */
  async function approved(call, unchanged) {
    assert.equal((await call()).code, 'approval_required')
    assert.deepEqual((await h.state()).payments.length, unchanged, 'nothing happens before the approval')
    const { id } = await h.db.prepare("SELECT id FROM agent_door_approvals WHERE state='pending'").first()
    const { approval } = await (await h.request(`/agents/api/approvals/${id}`)).json()
    const decided = await h.request(`/agents/api/approvals/${id}/approve`, { method: 'POST', body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } })
    const body = await decided.json()
    assert.equal(body.approval?.state, 'executed', JSON.stringify(body))
    return { summary: JSON.parse((await h.db.prepare('SELECT saved FROM agent_door_approvals WHERE id=?').bind(id).first()).saved).summary, answer: await call() }
  }

  const seen = (await tool('glove.statement.match', { content: files.first })).result
  assert.deepEqual(seen.counts, { clear: 3, question: 1, recorded: 1, money_back: 0, not_customer_money: 1 }, JSON.stringify(seen.lines))
  const rata = seen.lines.find(line => line.status === 'question')
  assert.deepEqual(rata.candidates.map(c => c.pays[0].number).sort(), [number('D'), number('E')])
  // A person answers that the books shop paid. It was the bakery.
  const firstKey = randomUUID(), one = await approved(() => record({ content: files.first, answers: [{ line: rata.line, bills: [{ number: number('D') }] }] }, firstKey), 1)
  assert.deepEqual(one.summary.amount, { value: 1074, currency: 'NZD' }) // 230 + 460 + 184 + 200
  assert.equal(one.answer.result.recorded.length, 4, JSON.stringify(one.answer))

  await travel(day('18'))
  const two = await approved(() => record({ content: files.second }, 'second-export-2036'), 5)
  assert.deepEqual([two.summary.amount.value, two.answer.result.recorded.length, two.answer.result.alreadyRecorded.length], [145, 1, 3], JSON.stringify(two.answer))

  // Another program's export, under another account name: questions only, even where a second bill of the same amount is open.
  const other = (await record({ content: files.reworded, account: 'Business cheque' })).result
  assert.deepEqual([other.recorded, other.alreadyRecorded.length, other.questions.length], [[], 0, 5], JSON.stringify(other))
  assert.equal((await h.state()).payments.length, 6)

  // Typing a statement transfer in again, in other words, is not a second payment.
  const typed = await tool('glove.payments.record', { invoiceId: bills.B.id, amount: '230.00', method: 'bank transfer', reference: 'Cafe paid, per the owner', idempotency_key: randomUUID() })
  assert.deepEqual([typed.code, (await h.state()).payments.length], ['already_recorded', 6], JSON.stringify(typed))

  await travel(day('20'))
  const sent = await send()
  assert.deepEqual([sent.result.counts.byStatus, sent.result.more], [{ recorded: 5 }, 0], JSON.stringify(sent))
  let books = await ledger()
  assert.deepEqual(plain(books.entries), [...SENT].sort())
  const transfers = books.entries.filter(e => e.kind === 'payment')
  assert.deepEqual(transfers.filter(e => e.reference.startsWith('Bank transfer: ')).length, 5, 'each statement payment says how it was paid')
  assert.ok(transfers.some(e => e.reference === 'Mere, seen on phone'))
  let check = await checked()
  const figures = c => [c.agrees, c.figures.customersOwe.pantry, c.figures.taxOnSales.pantry, c.figures.sales.pantry, c.figures.money.pantry]
  // Owed: bills E (184.00) and G (460.00). Sales 1720.00 plus 258.00 GST. Money 1334.00.
  assert.deepEqual(figures(check), [true, 64400, 25800, 172000, 133400], JSON.stringify(check))
  assert.deepEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(open), [0, 0, 0, 0, 18400, 0, 46000])
  assert.match((await send()).result.message, /Nothing new/)

  // The bakery rings: the 184.00 was theirs. The payment moves to another customer after it was sent.
  await travel(day('23'))
  const payment = one.answer.result.recorded.find(line => line.line === rata.line).payments[0]
  const moveKey = randomUUID()
  const moved = await approved(() => tool('glove.payment.move', { payment, to: number('E'), reason: 'The bakery paid this', idempotency_key: moveKey }), 6)
  assert.deepEqual([moved.summary.amount.value, moved.answer.result.moved, moved.answer.result.customer.name], [184, true, 'Rata Bakery'])
  check = await checked()
  assert.deepEqual([check.agrees, check.differences.first.map(d => d.problem)], [false, ['missing', 'missing']])
  const corrected = await send()
  assert.deepEqual(corrected.result.counts.byStatus, { recorded: 2 }, JSON.stringify(corrected))
  books = await ledger()
  assert.deepEqual(plain(books.entries), [...SENT, ...MOVE].sort())
  assert.equal(books.entries.find(e => e.kind === 'refund').reason, `Moved from ${number('D')} to ${number('E')}`)
  check = await checked()
  assert.deepEqual(figures(check), [true, 64400, 25800, 172000, 133400], JSON.stringify(check))
  assert.deepEqual([open('D'), open('E')], [18400, 0], 'the old bill is owed again in the books')
  assert.match((await send()).result.message, /Nothing new/)
  assert.equal(pantry.books.size, 15)
}
