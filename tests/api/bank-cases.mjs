// PAY-004: statement lines that must not be settled by guesswork, and a moved
// payment after a customer merge. The real matcher, commands and books ledger
// run over synthetic records.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

async function product() {
  const bundled = await build({ bundle: true, write: false, format: 'esm', platform: 'node', external: ['cloudflare:*'],
    stdin: { resolveDir: fileURLToPath(new URL('../../src/glove/', import.meta.url)), contents: `
      export { collections } from './model'
      export { bankCommands, matchStatement } from './bank-payments'
      export { balanceCommands } from './commands/balances'
      export { ledger } from './pantry/entries'` } })
  return import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
}

const NOW = '2026-12-22T00:00:00.000Z', merged = '2026-11-05T00:00:00.000Z'

/** One NZD company in memory, with just the records these rules read. */
function company({ collections, bankCommands, matchStatement, balanceCommands, ledger }) {
  const s = Object.fromEntries(collections.map(key => [key, []])), dismissed = []
  s.business.push({ id: 'business', name: 'Shiny Windows', currency: 'NZD', timezone: 'Pacific/Auckland' })
  let n = 0
  const db = { prepare: () => ({ all: async () => ({ results: dismissed.map(subject_id => ({ subject_id })) }), first: async () => null, bind() { return this } }) }
  const context = now => ({ s, actor: { id: 'owner', name: 'Owner', role: 'owner' }, commandId: `command-${++n}`, now, events: [], files: [], sql: [] })
  const customer = name => { const row = { id: `customer-${++n}`, name, version: 1 }; s.customers.push(row); return row }
  const invoice = (owner, number, day = '2026-11-01') => {
    const id = `invoice-${++n}`, at = `${day}T00:00:00.000Z`
    s.jobs.push({ id: `job-${n}`, customerId: owner.id, number: `JOB-${n}` })
    const row = { id, number, customerId: owner.id, jobId: `job-${n}`, version: 1, createdAt: at, revisions: [{ n: 1, approval: { at }, lines: [{ description: 'Windows', total: '69.57', tax: 'GST' }], totals: { total: '80.00', gst: '10.43', currency: 'NZD', taxBreakdown: [] } }] }
    s.invoices.push(row); return row
  }
  const typed = (bill, day, method = 'bank transfer') => balanceCommands(context(`${day}T01:00:00.000Z`), 'payment.record', { invoiceId: bill.id, version: bill.version, amount: '80.00', method, reference: 'typed' }, db)
  const refund = (bill, payment, day) => balanceCommands(context(`${day}T01:00:00.000Z`), 'payment.refund', { invoiceId: bill.id, version: bill.version, paymentId: payment.id, paymentVersion: payment.version, amount: payment.amount, reason: 'Sent back' }, db)
  const csv = rows => ({ content: ['Date,Amount,Other Party,Reference', ...rows].join('\n') })
  const match = async (input, answers) => (await matchStatement(s, db, { ...(Array.isArray(input) ? csv(input) : input), answers }, NOW)).lines
  const record = async (rows, answers) => {
    const saved = await bankCommands(context(NOW), 'statement.record', { ...csv(rows), answers }, db)
    dismissed.push(...saved.dismissed)
    return saved
  }
  const merge = (from, into, bill) => {
    bill.customerId = into.id; from.mergedInto = into.id
    s.merges.push({ id: `merge-${++n}`, status: 'merged', createdAt: merged, survivorId: into.id, mergedIds: [from.id], moved: [{ kind: 'invoices', id: bill.id, from: from.id }] })
  }
  const move = (payment, to) => bankCommands(context('2026-12-10T01:00:00.000Z'), 'payment.move', { paymentId: payment.id, to: to.id, reason: 'Wrong bill' }, db)
  return { s, db, customer, invoice, typed, refund, match, record, merge, move, ledger: () => ledger(s).entries, matchStatement }
}

/** John Smith owes `count` bills of $80.00, numbered from INV-1001. */
const smith = (c, count = 2) => { const john = c.customer('John Smith'); return Array.from({ length: count }, (_, i) => c.invoice(john, `INV-${1001 + i}`)) }
const paid = line => line.pays.map(row => row.number)

const CASES = {
  async 'a transfer typed in as two payments is a question, also beside a third one'(c) {
    const [a, b, , , e] = smith(c, 5)
    await c.typed(a, '2026-12-15'); await c.typed(b, '2026-12-15')
    const rows = ['15/12/2026,160.00,JOHN SMITH,WINDOWS']
    assert.deepEqual((await c.match(rows)).map(line => [line.status, paid(line)]), [['question', []]])
    await c.typed(e, '2026-12-15')
    assert.deepEqual((await c.match(rows)).map(line => [line.status, paid(line)]), [['question', []]])
  },
  async 'money typed on another bill than the line names is a question'(c) {
    const [a, b] = smith(c)
    await c.typed(a, '2026-12-15')
    const rows = ['15/12/2026,80.00,JOHN SMITH,INV-1002']
    assert.equal((await c.match(rows))[0].status, 'question')
    // Once it is typed on the named bill too, that one explains the line.
    await c.typed(b, '2026-12-15')
    assert.equal((await c.match(rows))[0].status, 'recorded')
  },
  async 'a bill number that contradicts the payer’s name is a question'(c) {
    smith(c, 1)
    c.invoice(c.customer('Mary Brown'), 'INV-1002')
    assert.equal((await c.match(['15/12/2026,80.00,J SMITH,INV-1002']))[0].status, 'question')
    assert.deepEqual(paid((await c.match(['15/12/2026,80.00,MARY BROWN,INV-1002']))[0]), ['INV-1002'])
  },
  async 'moving a payment made after a merge leaves what was sent as it was'(c) {
    const old = c.customer('Old Name'), survivor = c.customer('Survivor')
    const a = c.invoice(old, 'INV-2001'), b = c.invoice(survivor, 'INV-2002')
    c.merge(old, survivor, a)
    const payment = await c.typed(a, '2026-12-01'), sent = c.ledger()
    await c.move(payment, b)
    const after = c.ledger()
    // The books compare a customer by ID; the name follows the record it is read from.
    const facts = entries => entries.map(entry => ({ ...entry, customer: entry.customer.id }))
    assert.deepEqual(facts(after.slice(0, sent.length)), facts(sent))
    assert.deepEqual(after.slice(sent.length).map(entry => [entry.kind, entry.customer.id]), [['refund', old.id], ['payment', survivor.id]])
  },
  async 'money moved onto a merged customer’s invoice is booked where that invoice was sent'(c) {
    const old = c.customer('Old Name'), survivor = c.customer('Survivor'), other = c.customer('Other')
    const a = c.invoice(old, 'INV-2001'), b = c.invoice(other, 'INV-2002')
    c.merge(old, survivor, a)
    const payment = await c.typed(b, '2026-12-01'), sent = c.ledger()
    await c.move(payment, a)
    assert.deepEqual(c.ledger().slice(sent.length).map(entry => [entry.kind, entry.customer.id]), [['refund', other.id], ['payment', old.id]])
  },
  async 'typed cash does not silently explain a transfer'(c) {
    const [a] = smith(c)
    await c.typed(a, '2026-12-14', 'cash')
    assert.equal((await c.match(['16/12/2026,80.00,JOHN SMITH,WINDOWS']))[0].status, 'question')
  },
  async 'a line days after a typed payment may be other money'(c) {
    const [a] = smith(c)
    await c.typed(a, '2026-12-08')
    assert.equal((await c.match(['08/12/2026,80.00,JOHN SMITH,']))[0].status, 'recorded')
    assert.equal((await c.match(['10/12/2026,80.00,JOHN SMITH,']))[0].status, 'recorded')
    assert.equal((await c.match(['13/12/2026,80.00,JOHN SMITH,']))[0].status, 'question')
  },
  async 'a street number is not a bill number'(c) {
    c.invoice(c.customer('John Smith'), 'INV-0105')
    assert.equal((await c.match(['15/12/2026,80.00,T NGATA,105 RICCARTON RD']))[0].status, 'question')
    assert.equal((await c.match(['15/12/2026,80.00,T NGATA,REF 105']))[0].status, 'clear')
  },
  async 'debit marks are money out and an unknown mark is not read'(c) {
    c.invoice(c.customer('Ace Glass'), 'INV-1001')
    const marked = marks => ({ content: ['Date,Amount,CreditDebitIndicator,Details', ...marks.map((mark, i) => `${10 + i}/12/2026,80.00,${mark},ACE GLASS`)].join('\n') })
    const out = await c.match(marked(['DBIT', 'DB', 'Withdrawal', 'W/D']))
    assert.deepEqual(out.map(line => [line.amount, line.status === 'clear']), Array(4).fill([-8000, false]))
    const read = await c.matchStatement(c.s, c.db, marked(['CRDT', 'XFR?']), NOW)
    assert.deepEqual([read.lines.map(line => line.amount), read.statement.unread.map(row => row.row)], [[8000], [3]])
  },
  async 'a word for the work does not identify who paid'(c) {
    const [a] = smith(c, 1), john = c.s.customers[0]
    c.invoice(c.customer('Mary Brown'), 'INV-1002')
    const first = ['01/12/2026,80.00,WINDOWS,'], [line] = await c.match(first)
    await c.record(first, [{ line: line.id, bills: [{ number: a.number }] }])
    c.invoice(john, 'INV-1003', '2026-12-05')
    assert.equal((await c.match(['15/12/2026,80.00,WINDOWS,']))[0].status, 'question')
  },
  async 'naming the bill takes back “not a customer’s money”'(c) {
    const [a] = smith(c, 1), rows = ['15/12/2026,80.00,SOMEBODY,']
    const [line] = await c.match(rows)
    await c.record(rows, [{ line: line.id, notCustomerMoney: true }])
    assert.equal((await c.match(rows))[0].status, 'not_customer_money')
    const answers = [{ line: line.id, bills: [{ number: a.number }] }]
    assert.equal((await c.match(rows, answers))[0].status, 'clear')
    await c.record(rows, answers)
    assert.equal((await c.match(rows))[0].status, 'recorded')
  },
  async 'a typed payment explains one line, also on the next statement'(c) {
    const [a] = smith(c)
    const payment = await c.typed(a, '2026-12-12')
    await c.record(['08/12/2026,80.00,JOHN SMITH,'])
    assert.equal(c.s.payments.find(row => row.id === payment.id).seenLine.date, '2026-12-08')
    assert.deepEqual((await c.match(['08/12/2026,80.00,JOHN SMITH,'])).map(line => line.status), ['recorded'])
    assert.notEqual((await c.match(['14/12/2026,80.00,JOHN SMITH,']))[0].status, 'recorded')
    // The same line worded by another export is asked about, though it was typed in days later.
    assert.equal((await c.match(['08/12/2026,80.00,JOHN SMITH,TFR']))[0].status, 'question')
  },
  async 'a typed payment that was refunded does not silently explain a transfer'(c) {
    const [a] = smith(c, 1)
    const payment = await c.typed(a, '2026-12-08')
    await c.refund(a, payment, '2026-12-09')
    assert.equal((await c.match(['09/12/2026,80.00,JOHN SMITH,INV-1001']))[0].status, 'question')
  },
  async 'a typed payment does not question money older than its bill'(c) {
    const john = c.customer('John Smith')
    c.invoice(john, 'INV-1001', '2026-11-01')
    const december = c.invoice(john, 'INV-1002', '2026-12-01')
    await c.typed(december, '2026-12-03')
    assert.equal((await c.match(['03/11/2026,80.00,JOHN SMITH,']))[0].status, 'clear')
  },
  async 'money paid shortly before its bill may be the payment typed against it'(c) {
    const john = c.customer('John Smith')
    c.invoice(john, 'INV-1001', '2026-11-01')
    await c.typed(c.invoice(john, 'INV-1002', '2026-12-03'), '2026-12-10')
    assert.equal((await c.match(['01/12/2026,80.00,JOHN SMITH,']))[0].status, 'question')
  },
  async 'a payment typed days later on another bill, or in two parts, is asked about'(c) {
    const [a, b] = smith(c, 4)
    await c.typed(b, '2026-12-15')
    assert.equal((await c.match(['08/12/2026,80.00,JOHN SMITH,INV-1001']))[0].status, 'question')
    await c.typed(a, '2026-12-15')
    assert.equal((await c.match(['01/12/2026,160.00,JOHN SMITH,']))[0].status, 'question')
  },
  async 'another customer’s transfer does not explain a payment typed late'(c) {
    const [a] = smith(c)
    c.invoice(c.customer('Mary Brown'), 'INV-2001')
    await c.typed(a, '2026-12-15')
    const [john] = await c.match(['01/12/2026,80.00,JOHN SMITH,', '14/12/2026,80.00,MARY BROWN,'])
    assert.equal(john.status, 'question')
  },
  async 'an account or branch number is not a bill number'(c) {
    const aroha = c.customer('Aroha Test')
    c.invoice(aroha, 'INV-0099'); c.invoice(aroha, 'INV-0100')
    c.invoice(c.customer('Mary Brown'), '0300')
    const bnz = payee => ({ content: ['Date,Amount,Payee,Particulars,Code,Reference,Tran Type,This Party Account,Other Party Account,Originating Bank/Branch', `15/12/26,80.00,${payee},,,,DC,02-0100-0123456-00,06-0300-0765432-00,06-0300`].join('\n') })
    for (const payee of ['T NGATA', 'AROHA TEST']) assert.equal((await c.match(bnz(payee)))[0].status, 'question')
  },
  async 'a card export’s purchases are money out'(c) {
    const read = await c.matchStatement(c.s, c.db, { content: ['Card,Type,Amount,Details,TransactionDate', '4835-****-****-1234,D,45.10,SOME HARDWARE,14/12/2026', '4835-****-****-1234,C,20.00,REFUND,15/12/2026'].join('\n') }, NOW)
    assert.deepEqual(read.lines.map(line => line.amount), [-4510, 2000])
  },
  async 'an account number above the file is not a row of it'(c) {
    smith(c, 1)
    for (const first of ['38-9000-0000000-00', '38-9000-0000000-00,,,,']) {
      const lines = await c.match({ content: [first, '15 Dec 2026,DIRECT CREDIT JOHN SMITH ;INV1001,,80.00,1234.56'].join('\n') })
      assert.deepEqual(lines.map(line => [line.amount, line.status]), [[8000, 'clear']])
    }
  },
  async 'an OFX name is read with its apostrophe'(c) {
    c.invoice(c.customer('Sean O’Brien'), 'INV-1001')
    const [line] = await c.match({ content: '<OFX><CURDEF>NZD<BANKTRANLIST><STMTTRN><DTPOSTED>20261215<TRNAMT>80.00<NAME>S O&apos;BRIEN<MEMO>A&#39;S &amp; B</STMTTRN></BANKTRANLIST></OFX>' })
    assert.deepEqual([line.status, line.text], ['clear', "S O'BRIEN A'S & B"])
  },
  async 'a line the bank undid or has not made yet is not money received'(c) {
    c.invoice(c.customer('John Smith'), 'INV-1001')
    const states = ['Reversed', 'Returned', 'Voided', 'Processing', 'Scheduled', 'Unsuccessful', 'Dishonoured', 'Processed']
    const read = await c.matchStatement(c.s, c.db, { content: ['Date,Amount,Status,Details', ...states.map((state, i) => `${8 + i}/12/2026,80.00,${state},JOHN SMITH`)].join('\n') }, NOW)
    assert.deepEqual([read.lines.length, read.statement.unread.length], [1, states.length - 1])
  },
}

export async function bankCases() {
  const modules = await product(), failures = []
  for (const [name, check] of Object.entries(CASES)) {
    try { await check(company(modules)) }
    catch (error) { failures.push(`${name}: ${error.message.split('\n').slice(0, 12).join(' ')}`) }
  }
  assert.deepEqual(failures, [])
}
