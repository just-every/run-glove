import { cents } from '../money'
import type { Row, State } from '../model'
import { invoiceDates } from '../receivables'
import { invoiceCurrency, invoiceJob, moves, type Move } from './moves'
import { apply, credit, creditable, giveBack, invoiceAccount, type Applied, type Bill, type InvoiceAccount, type Money } from './open-items'
import { changes, entryLines, gross, portion, revisionParts, type EntryLine, type Parts } from './tax-parts'

// Glove's own records as the entries of Pantry's sales ledger. The same history
// always gives the same entries, and a new event only adds entries at the end.

type Common = { id: string; date: string; currency: string; customer: { id: string; name: string; email?: string } }
export type Entry = Common & (
  | { kind: 'invoice'; number: string; due: string; total: number; lines: EntryLine[] }
  | { kind: 'credit'; number: string; invoice: string; total: number; lines: EntryLine[]; reason: string }
  | { kind: 'payment'; amount: number; reference: string; applied: Applied[] }
  | { kind: 'application'; of: string; applied: Applied[] }
  | { kind: 'refund'; of: string; amount: number; reason: string; invoice?: string }
  | { kind: 'other'; amount: number; reason: string; number?: string })
type Body = Entry extends infer E ? E extends Common ? Omit<E, 'currency' | 'customer'> : never : never
/** Money Glove records that is not part of what a customer owes for a bill. */
export type NotSent = { kind: 'tip' | 'fee'; date: string; currency: string; amount: number }

/** What an entry does to what the customer owes. */
export const owes = (entry: Entry) => entry.kind === 'invoice' ? entry.total : entry.kind === 'credit' ? -entry.total
  : entry.kind === 'payment' ? -entry.amount : entry.kind === 'application' ? 0 : entry.amount
export const entryAmount = (entry: Entry) => entry.kind === 'application' ? 0 : 'total' in entry ? entry.total : entry.amount
/** The entries that must be in the books before this one. */
export const refersTo = (entry: Entry): string[] => [
  ...('of' in entry ? [entry.of] : []), ...('invoice' in entry && entry.invoice ? [entry.invoice] : []),
  ...('applied' in entry ? entry.applied.map(a => a.invoice) : [])]

export function ledger(s: State): { entries: Entry[]; notSent: NotSent[] } {
  const entries: Entry[] = [], notSent: NotSent[] = []
  const accounts = new Map<string, InvoiceAccount>(), credits = new Map<string, number>(), received = new Map<string, Money[]>()
  const accountOf = (id: string) => accounts.get(id) ?? (accounts.set(id, invoiceAccount()), accounts.get(id)!)
  // A second entry from the same event keeps the first one's ID and adds its place.
  const nth = (id: string, index: number) => index ? `${id}:${index + 1}` : id
  // Merging customers moves their records. An entry keeps the customer it was first sent with.
  const first = new Map<string, string>()
  for (const merge of [...s.merges].filter(m => m.status === 'merged').sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
    for (const moved of merge.moved ?? []) if (!first.has(moved.id)) first.set(moved.id, moved.from)
  const say = (record: Row, currency: string, body: Body, held?: string) => {
    let customer = s.customers.find(c => c.id === (held ?? record.customerId))
    // The name and email are the surviving customer's, under whichever ID the entry keeps.
    while (held && customer?.mergedInto) customer = s.customers.find(c => c.id === customer!.mergedInto)
    const email = customer?.apEmail || customer?.email
    const id = held ?? first.get(record.id) ?? first.get(record.invoiceId) ?? record.customerId
    entries.push({ ...body, currency, customer: { id, name: customer?.name || 'Customer', ...(email ? { email } : {}) } } as Entry)
  }

  /** A moved payment's entries keep the customer they had then: the one before its first move, or the one it went to,
      each as that invoice was first sent. */
  function holder(payment: Row, at: string, leaving: boolean): string | undefined {
    const past: Row[] = payment.moves ?? []
    if (!past.length) return undefined
    const booked = (side: Row): string => first.get(side.invoiceId) ?? side.customerId
    const step = past.findIndex(m => m.at === at)
    if (step > 0 && leaving) return booked(past[step].from)
    if (step >= 0 && !leaving) return booked(past[step].to)
    // A merge before the first move carried the payment over; its entry was sent under the customer before that.
    const merged = [...s.merges].filter(m => m.status === 'merged' && m.createdAt < past[0].at).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .flatMap(m => m.moved ?? []).find((r: Row) => r.id === payment.id)
    return merged?.from ?? booked(past[0].from)
  }

  function bill(record: Row, currency: string, date: string, id: string, number: string, parts: Parts) {
    const account = accountOf(record.id), total = gross(parts), due = invoiceDates(s, record)?.dueOn ?? date
    const next: Bill = { id, date, open: total, left: new Map([...parts].map(([key, part]) => [key, { ...part }])) }
    account.bills.push(next)
    say(record, currency, { kind: 'invoice', id, date, number, due: due > date ? due : date, total, lines: entryLines(parts, `Invoice ${record.number}`) })
  }

  function lower(record: Row, currency: string, date: string, id: string, number: string, parts: Parts, reason: string, wanted = gross(parts)) {
    const account = accountOf(record.id)
    const { steps } = credit(account, parts)
    steps.forEach((step, index) => {
      const used = Math.min(step.total, step.bill.open), creditId = nth(id, index)
      step.bill.open -= used; wanted -= step.total
      account.money.push({ id: creditId, onAccount: step.total - used, used: [] })
      say(record, currency, { kind: 'credit', id: creditId, date, number: nth(number, index), invoice: step.bill.id, total: step.total, lines: entryLines(step.parts, `Invoice ${record.number}`), reason })
    })
    if (wanted) say(record, currency, { kind: 'other', id: `other:${id}`, date, number, amount: -wanted, reason: `${reason}. It is more than the invoice still had to credit, so it is credit for the customer outside the bill.` })
  }

  /** Money on account covers what the same invoice still owes. */
  function settle(record: Row, accountId: string, currency: string, date: string, trigger: string, held?: string) {
    const account = accountOf(accountId)
    let index = 0
    for (const money of account.money) {
      const applied = apply(money, account.bills)
      // Money that arrived before a bill's date covers it on that date.
      const on = applied.reduce((latest, a) => { const day = account.bills.find(bill => bill.id === a.invoice)!.date; return day > latest ? day : latest }, date)
      if (applied.length) say(record, currency, { kind: 'application', id: nth(`application:${trigger}`, index++), date: on, of: money.id, applied }, held)
    }
  }

  function approve({ invoice, revision, date }: Extract<Move, { kind: 'approved' }>) {
    const currency = revision.totals.currency ?? invoiceCurrency(s, invoice), account = accountOf(invoice.id), parts = revisionParts(revision, currency)
    const trigger = `invoice:${invoice.id}:r${revision.n}`
    if (!account.bills.length) {
      if (!gross(parts)) return
      bill(invoice, currency, date, `invoice:${invoice.id}`, invoice.number, parts)
    } else {
      const { up, down } = changes(account.approved, parts)
      if (gross(down)) lower(invoice, currency, date, `credit:${invoice.id}:r${revision.n}`, `${invoice.number}-R${revision.n}C`, down, `Invoice ${invoice.number} was corrected`)
      if (gross(up)) bill(invoice, currency, date, trigger, `${invoice.number}-R${revision.n}`, up)
    }
    account.approved = parts
    settle(invoice, invoice.id, currency, date, trigger)
  }

  function receive(payment: Row, currency: string, date: string, id: string, effects: Row[], key: (effect: Row) => string, held?: string) {
    const applied: Applied[] = [], parts = received.get(payment.id) ?? []
    received.set(payment.id, parts)
    for (const effect of effects) {
      const account = accountOf(key(effect)), money: Money = { id, onAccount: effect.amountCents, used: [] }
      account.money.push(money); parts.push(money)
      for (const a of apply(money, account.bills.filter(bill => bill.date <= date))) applied.push(a)
    }
    say(payment, currency, { kind: 'payment', id, date, amount: effects.reduce((sum, e) => sum + e.amountCents, 0), reference: receipt(payment), applied }, held)
  }
  /** The books' payment has no method field, so a statement's transfer says its method in the reference. */
  const receipt = (payment: Row) => {
    const reference = String(payment.reference || payment.method || 'Payment')
    return (payment.bankLine && !/^bank transfer/i.test(reference) ? `Bank transfer: ${reference}` : reference).slice(0, 80)
  }

  function sendBack(payment: Row, currency: string, date: string, id: string, amount: number, reason: string, paid: Money[], accountId: string, held?: string) {
    const account = accountOf(accountId)
    // This invoice is owed again before one that was paid with moved credit.
    for (const money of paid) money.used.sort((a, b) => Number(account.bills.includes(a.bill)) - Number(account.bills.includes(b.bill)))
    // Credit held for the customer is given back only when no payment is known.
    const { steps, unexplained } = giveBack(paid.length ? paid : account.money.filter(m => m.id.startsWith('credit:')), paid, amount)
    steps.forEach((step, index) => say(payment, currency, { kind: 'refund', id: nth(id, index), date, reason, ...step }, held))
    if (unexplained) say(payment, currency, { kind: 'other', id: `other:${id}`, date, amount: unexplained, reason: `${reason}. Glove does not hold the payment it belongs to.` }, held)
  }

  /** The payment a refund returns. Customer erasure removes that link, so then it is the newest payment that covers the refund. */
  function refunded(refund: Row, amount: number): Money[] {
    if (refund.paymentId || !refund.erasedAt) return received.get(refund.paymentId) ?? []
    const same = s.payments.filter(p => refund.invoiceId ? p.invoiceId === refund.invoiceId : p.jobId === refund.jobId)
    const left = (parts: Money[]) => parts.reduce((sum, m) => sum + m.onAccount + m.used.reduce((n, use) => n + use.amount, 0), 0)
    return [...received].filter(([id, parts]) => same.some(p => p.id === id) && left(parts) >= amount).at(-1)?.[1] ?? []
  }

  function effect({ payment, effects, at, date }: Extract<Move, { kind: 'effect' }>) {
    const currency = payment.currency ?? s.business[0]?.currency ?? 'AUD', index = payment.effects.indexOf(effects[0])
    const key = (e: Row) => e.invoiceId ?? payment.invoiceId ?? `job:${payment.jobId}`
    const tips = effects.reduce((sum, e) => sum + (e.tipCents ?? 0), 0), first = payment.effects[0]?.at === at
    if (tips) notSent.push({ kind: 'tip', date, currency, amount: tips })
    if (first && payment.kind !== 'refund' && payment.fee && cents(payment.fee, 'fee')) notSent.push({ kind: 'fee', date, currency, amount: cents(payment.fee, 'fee') })
    const suffix = index ? `:e${index}` : ''
    if (payment.kind === 'allocation') return allocate(payment, currency, date, effects)
    const up = effects.filter(e => e.amountCents > 0), down = effects.filter(e => e.amountCents < 0)
    const move: Row | undefined = payment.moves?.find((m: Row) => m.at === at)
    const takeBack = () => {
      for (const [i, e] of down.entries()) {
        const refund = payment.kind === 'refund', paid = refund ? refunded(payment, -e.amountCents) : received.get(payment.id) ?? []
        const reason = refund ? 'Refund to the customer' : move ? `Moved from ${move.from.invoiceNumber} to ${move.to.invoiceNumber}` : 'The payment was returned or failed'
        sendBack(payment, currency, date, nth(refund ? `refund:${payment.id}${suffix}` : `return:${payment.id}${suffix || ':e0'}`, i), -e.amountCents, reason, paid, key(e), holder(payment, at, true))
      }
    }
    // A move takes the money off the old invoice before it arrives on the new one.
    if (move) takeBack()
    if (up.length && payment.kind === 'credit') for (const e of up) {
      const invoice = s.invoices.find(i => i.id === key(e))!, count = (credits.get(invoice.id) ?? 0) + 1
      credits.set(invoice.id, count)
      const reason = payment.creditedRefundId ? 'Credit given with a refund' : payment.reference ? `Credit: ${payment.reference}` : 'Credit given'
      lower(invoice, currency, date, `credit:${payment.id}${suffix}`, `${invoice.number}-C${count}`, portion(creditable(accountOf(invoice.id)), e.amountCents), reason, e.amountCents)
    } else if (up.length) receive(payment, currency, date, `payment:${payment.id}${suffix}`, up, key, holder(payment, at, false))
    if (!move) takeBack()
    for (const id of new Set(effects.map(key))) settle(payment, id, currency, date, `${payment.id}${suffix}${effects.length > 1 ? `:${id}` : ''}`, holder(payment, at, !!move && id === move.from.invoiceId))
  }

  /** Credit moved from one invoice to another of the same customer. It changes no total. */
  function allocate(payment: Row, currency: string, date: string, effects: Row[]) {
    const from = accountOf(effects.find(e => e.amountCents < 0)!.invoiceId), to = accountOf(effects.find(e => e.amountCents > 0)!.invoiceId)
    let left = effects.find(e => e.amountCents > 0)!.amountCents, index = 0
    for (const money of from.money) {
      const applied = apply(money, to.bills, left)
      if (!applied.length) continue
      left -= applied.reduce((sum, a) => sum + a.amount, 0)
      say(payment, currency, { kind: 'application', id: nth(`application:${payment.id}`, index++), date, of: money.id, applied })
    }
  }

  for (const move of moves(s)) {
    if (move.kind === 'approved') approve(move)
    else if (move.kind === 'effect') effect(move)
    else {
      const amount = cents(move.invoice.openingBalance.amount, 'opening balance')
      if (amount) say(move.invoice, invoiceCurrency(s, move.invoice), { kind: 'other', id: `opening:${move.invoice.id}`, date: move.date, amount, number: move.invoice.number, reason: 'Opening balance moved in from an earlier tool. It belongs in the opening balances of the books.' })
    }
  }
  return { entries, notSent }
}

/** The name a person knows an entry by. */
export const entryNumber = (s: State, entry: Entry): string | null => {
  if ('number' in entry && entry.number) return entry.number
  const ids = entry.id.split(':'), payment = s.payments.find(p => ids.includes(p.id))
  // A moved payment's entries are about more than the invoice it sits on now.
  const bill = payment?.moves && ('invoice' in entry && entry.invoice || 'applied' in entry && entry.applied[0]?.invoice)
  if (bill) return s.invoices.find(i => i.id === bill.split(':')[1])?.number ?? null
  return payment?.invoiceNumber ?? (payment && invoiceJob(s, payment)?.number) ?? s.invoices.find(i => ids.includes(i.id))?.number ?? null
}
