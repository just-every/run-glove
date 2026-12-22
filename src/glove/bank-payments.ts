// PAY-004: a bank statement against the invoices it pays, and moving a payment
// that sits on the wrong one. Glove keeps one payment per invoice, so a transfer
// for several invoices becomes several payments that share one bank line.
import { allow } from './access'
import { BANK_TRANSFER, invoiceBalance, officeMethods } from './balances'
import { matchLines, type Answer, type Bill, type Match, type Received } from './bank-matching'
import { readStatement, StatementProblem, type DateOrder, type StatementOptions } from './bank-statement'
import { balanceCommands } from './commands/balances'
import type { Handler } from './commands/types'
import { currencies, dollarSymbol } from './currency'
import { bump, business, event, expectVersion, fail, find, text, type Context, type Row, type State } from './model'
import { cents, dollars } from './money'
import { invoicePaid, paidCents } from './payments'
import { addCalendarDays, invoiceDates } from './receivables'
import { localParts } from './time'

/** One call records at most this many lines, so each stays one transaction. */
export const MAX_RECORDED = 60

export interface StatementInput { content: string; currency?: string; account?: string; dateOrder?: DateOrder; columns?: StatementOptions['columns']; answers?: Answer[] }
export type StatementMatch = Match & { creditOn?: { bill: string; number: string } }

const currencyOf = (s: State, inv: Row): string => inv.revisions.findLast((r: Row) => r.approval)?.totals.currency ?? inv.revisions.at(-1)?.totals.currency ?? business(s).currency ?? 'USD'

async function books(s: State, db: D1Database, currency: string, from: string) {
  const zone = business(s).timezone, customers = s.customers.filter(row => !row.erasedAt && !row.mergedInto), name = new Map(customers.map(row => [row.id, row.name as string]))
  const underway = new Set(s.payments.filter(row => row.kind !== 'refund' && row.status === 'pending').map(row => row.invoiceId))
  const invoices = s.invoices.flatMap(inv => {
    const balance = inv.erasedAt || !name.has(inv.customerId) || currencyOf(s, inv) !== currency ? null : invoiceBalance(s, inv), dates = balance === null ? null : invoiceDates(s, inv)
    return balance === null ? [] : [{ id: inv.id, number: inv.number as string, customer: inv.customerId as string, customerName: name.get(inv.customerId)!, issued: dates?.issuedOn ?? inv.openingBalance?.asOf ?? localParts(inv.createdAt, zone).date, due: dates?.dueOn ?? '', balance: Math.max(0, balance), ...(underway.has(inv.id) ? { held: 'an online payment for it is under way' } : {}) } satisfies Bill]
  })
  const received = new Map<string, Received>(), known = new Map<string, string | null>()
  const refunded = new Set(s.payments.filter(row => row.kind === 'refund' && row.status !== 'failed').map(row => row.paymentId))
  for (const row of s.payments) {
    // A card taken elsewhere reaches the bank inside the processor's payout, never as the customer's transfer.
    if (row.kind && row.kind !== 'payment' || !officeMethods.includes(row.method) || row.method === 'card elsewhere' || row.status !== 'paid' || row.currency !== currency) continue
    // A typed payment keeps the bank line it explained, so it explains no other.
    const line: string | null = row.bankLine?.id ?? row.seenLine?.id ?? null
    if (line && !known.has(line)) known.set(line, row.id)
    if (row.erasedAt) continue
    const date = row.receivedOn ?? localParts(row.confirmedAt ?? row.createdAt, zone).date
    if (date < addCalendarDays(from, -400)) continue
    const key = row.bankLine?.id ?? row.id, seen = received.get(key)
    if (seen) { seen.amount += paidCents(row); seen.bills.push(row.invoiceId) }
    else received.set(key, { id: row.id, customer: row.customerId, date, amount: paidCents(row), text: row.reference ?? '', line, bills: [row.invoiceId], ...(row.bankLine ? {} : { typed: true, on: row.seenLine?.date }), ...(row.method === 'cash' && !line ? { cash: true } : {}), ...(refunded.has(row.id) ? { refunded: true } : {}) })
  }
  // A line dismissed once and recorded since stays recorded.
  for (const row of (await db.prepare("SELECT subject_id FROM glove_events WHERE kind='statement.lineDismissed'").all<{ subject_id: string }>()).results) if (!known.has(row.subject_id)) known.set(row.subject_id, null)
  const contacts = (row: Row) => [row.contact, row.billingContact, ...(row.contacts ?? []).map((c: Row) => c.name)].filter((v): v is string => typeof v === 'string' && !!v.trim())
  const work = new Set<string>([business(s).name])
  for (const inv of s.invoices) if (!inv.erasedAt) for (const line of inv.revisions.at(-1)?.lines ?? []) work.add(line.description)
  return {
    work: [...work].filter(Boolean), bills: invoices.filter(bill => bill.balance || bill.issued >= addCalendarDays(from, -180)).sort((a, b) => a.due.localeCompare(b.due) || a.number.localeCompare(b.number)), invoices,
    payers: customers.map(row => ({ id: row.id, name: row.name as string, also: contacts(row) })), received: [...received.values()], known,
    money: (minor: number) => `${dollarSymbol(currency)}${dollars(minor)}`,
  }
}

export async function matchStatement(s: State, db: D1Database, input: StatementInput, now: string) {
  const own = business(s), currency = input.currency ?? own.currency ?? 'USD', answers = input.answers ?? []
  if (!(currencies as readonly string[]).includes(currency)) fail('CURRENCY', `Glove bills in ${currencies.join(', ')}.`, null, 400)
  if (new Set(answers.map(answer => answer.line)).size !== answers.length) fail('INPUT', 'Send one answer for each line.', null, 400)
  const statement = await readStatement(text(input.content, 'content', { max: 400_000 }), { currency, account: input.account, dateOrder: input.dateOrder, columns: input.columns, today: localParts(now, own.timezone).date, usualDateOrder: currency === 'USD' ? 'MDY' : 'DMY' })
    .catch(error => error instanceof StatementProblem ? fail(error.code.toUpperCase(), `${error.message} ${error.next}`, null, 400) : Promise.reject(error))
  const view = await books(s, db, currency, statement.from)
  const lines = matchLines(statement.lines, view, answers).map((line): StatementMatch => {
    if (line.status !== 'clear' || !line.left) return line
    // Glove keeps credit on an invoice: the last one paid here, or the customer's newest.
    const bill = line.pays.at(-1) ?? view.invoices.filter(row => row.customer === line.customer?.id).sort((a, b) => b.issued.localeCompare(a.issued) || b.number.localeCompare(a.number))[0]
    if (!bill) return { ...line, status: 'question', why: `Glove keeps a customer’s credit on an invoice, and ${line.customer?.name} has none yet.`, left: 0 }
    return { ...line, creditOn: { bill: 'bill' in bill ? bill.bill : bill.id, number: bill.number } }
  })
  const present = new Set(statement.lines.map(line => line.id))
  return { statement, lines, answers, unknownAnswers: answers.filter(answer => !present.has(answer.line)).map(answer => answer.line) }
}
export type Matched = Awaited<ReturnType<typeof matchStatement>>

/** What one recording call saves: the clear lines in date order, then what is left for another call. */
export function recordable({ lines, answers }: Matched) {
  const said = new Set(answers.filter(answer => answer.notCustomerMoney).map(answer => answer.line))
  const clear = lines.filter(line => line.status === 'clear').sort((a, b) => a.date.localeCompare(b.date))
  return { clear: clear.slice(0, MAX_RECORDED), later: Math.max(0, clear.length - MAX_RECORDED), dismissed: lines.filter(line => line.status === 'not_customer_money' && said.has(line.id)) }
}

async function recordStatement(c: Context, input: StatementInput, db: D1Database) {
  const matched = await matchStatement(c.s, db, input, c.now), { clear, dismissed } = recordable(matched), recorded: { line: string; payments: string[] }[] = []
  for (const line of clear) {
    const amounts = new Map(line.pays.map(pay => [pay.bill, pay.amount])), ids: string[] = []
    if (line.creditOn) amounts.set(line.creditOn.bill, (amounts.get(line.creditOn.bill) ?? 0) + line.left)
    for (const [invoiceId, amount] of amounts) {
      const invoice = find(c.s, 'invoices', invoiceId)
      const row = await balanceCommands(c, 'payment.record', { invoiceId, version: invoice.version, amount: dollars(amount), method: BANK_TRANSFER, reference: line.text.slice(0, 200) || 'Bank transfer', receivedOn: line.date }, db) as Row
      bump(c.s, 'payments', row, { bankLine: { id: line.id, date: line.date, amountCents: line.amount } })
      ids.push(row.id)
    }
    recorded.push({ line: line.id, payments: ids })
  }
  // A payment somebody typed in keeps the line it explained, so a later statement cannot count it for another one.
  for (const line of matched.lines) {
    const row = line.status === 'recorded' ? c.s.payments.find(payment => payment.id === line.payment) : undefined
    if (row && !row.erasedAt && !row.bankLine && !row.seenLine) bump(c.s, 'payments', row, { seenLine: { id: line.id, date: line.date } })
  }
  for (const line of dismissed) event(c, { jobId: null, subjectKind: 'statement', subjectId: line.id, kind: 'statement.lineDismissed', summary: `${c.actor.name}: a bank line of ${dollarSymbol(matched.statement.currency)}${dollars(Math.abs(line.amount))} on ${line.date} is no customer’s money`, data: { line: line.id } })
  // The saved outcome holds identities alone, so it carries no bank words.
  return { recorded, dismissed: dismissed.map(line => line.id) }
}

/** The payment, the invoice it should be on, and why it cannot move, if it cannot. */
export function planMove(s: State, input: { paymentId: unknown; to: unknown }) {
  const payment = find(s, 'payments', input.paymentId), to = s.invoices.find(row => row.id === input.to || row.number === input.to) ?? fail('NOT_FOUND', 'No invoice has that number.', null, 404)
  if (to.erasedAt) fail('ERASED', 'This record was erased for customer privacy.')
  if (payment.kind !== 'payment' || payment.status !== 'paid' || !officeMethods.includes(payment.method)) fail('PAYMENT_MOVE', 'Only a payment the office recorded itself can move. A provider’s payment is corrected with the provider.')
  if (payment.qboImported || payment.xeroImported || payment.qboSync || payment.xeroSync) fail('PAYMENT_MOVE', 'This payment is also in QuickBooks or Xero, which would then disagree. Correct it there first.')
  if (s.payments.some(row => row.kind === 'refund' && row.paymentId === payment.id && row.status !== 'failed')) fail('PAYMENT_MOVE', 'Some of this payment was already refunded.')
  if (invoiceBalance(s, to) === null) fail('INVOICE_STATE', 'Choose an approved invoice or retained opening balance.')
  if (currencyOf(s, to) !== payment.currency) fail('CURRENCY', 'The payment and the invoice are in different currencies.')
  if ((to.branchId ?? null) !== (payment.branchId ?? null)) fail('PAYMENT_MOVE', 'A payment stays in its branch.')
  // Credit that left this invoice may be this money, which the books would then take back from the wrong invoice.
  const creditLeft = s.payments.some(row => row.kind === 'allocation' && row.effects.some((e: Row) => e.invoiceId === payment.invoiceId && e.amountCents < 0))
  if (payment.invoiceId !== to.id && (creditLeft || invoicePaid(s, payment.invoiceId) < paidCents(payment))) fail('PAYMENT_MOVE', 'Credit from this invoice was already used on another one.')
  return { payment, from: s.invoices.find(row => row.id === payment.invoiceId), to, amount: paidCents(payment), already: payment.invoiceId === to.id }
}

function movePayment(c: Context, p: any) {
  const { payment, from, to, amount, already } = planMove(c.s, { paymentId: p.paymentId, to: p.to }), reason = text(p.reason, 'reason', { max: 200 })
  if (p.version !== undefined) expectVersion(payment, p.version)
  if (already) fail('PAYMENT_MOVE', `The payment is already on ${to.number}.`)
  const approved = to.revisions.findLast((r: Row) => r.approval)?.totals, place = (inv: Row | undefined, customerId: string) => ({ invoiceId: inv?.id ?? payment.invoiceId, invoiceNumber: inv?.number ?? payment.invoiceNumber, customerId })
  // Earlier effects keep naming the old invoice and its tax. Two new ones take the money off it and put it on the right one.
  const effects = [
    ...payment.effects.map((e: Row) => ({ ...e, invoiceId: e.invoiceId ?? payment.invoiceId, taxTotalAmount: e.taxTotalAmount ?? payment.taxTotalAmount, taxBreakdown: e.taxBreakdown ?? payment.taxBreakdown })),
    { at: c.now, invoiceId: payment.invoiceId, amountCents: -amount, tipCents: 0, taxTotalAmount: payment.taxTotalAmount, taxBreakdown: payment.taxBreakdown },
    { at: c.now, invoiceId: to.id, amountCents: amount, tipCents: 0 },
  ]
  const move = { at: c.now, by: { id: c.actor.id, name: c.actor.name }, from: place(from, payment.customerId), to: place(to, to.customerId), amountCents: amount, reason }
  const row = bump(c.s, 'payments', payment, { invoiceId: to.id, invoiceNumber: to.number, customerId: to.customerId, jobId: to.jobId, taxTotalAmount: approved?.total ?? to.openingBalance?.amount, taxBreakdown: approved?.taxBreakdown ?? [], effects, moves: [...(payment.moves ?? []), move] })
  event(c, { jobId: row.jobId, subjectKind: 'payment', subjectId: row.id, kind: 'payment.moved', summary: `${c.actor.name}: moved ${dollarSymbol(row.currency)}${dollars(amount)} from ${move.from.invoiceNumber} to ${to.number}`, data: { paymentId: row.id, fromInvoiceId: move.from.invoiceId, invoiceId: to.id, amount: dollars(amount), reason } })
  return row
}

export const bankCommands: Handler = async (c, type, p, db) => {
  if (type !== 'statement.record' && type !== 'payment.move') return undefined
  allow(c.actor, type)
  if (c.actor.token) fail('FORBIDDEN', 'A signed-in person, or their company agent, records or moves money.', null, 403)
  if (type === 'payment.move') return movePayment(c, p)
  const result = await recordStatement(c, p, db)
  // A statement with nothing new is a normal answer, so it is saved once like any other.
  if (!c.events.length) event(c, { jobId: null, subjectKind: 'statement', subjectId: 'none', kind: 'statement.checked', summary: `${c.actor.name}: checked a bank statement; nothing new to record`, data: {} })
  return result
}
