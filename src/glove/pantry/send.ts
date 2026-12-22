import type { Bindings } from '../../auth.server'
import { fail, Problem, type State } from '../model'
import { calendarDate } from '../receivables'
import { listed, named, neverSent } from './answer'
import { MAX_RECORD, pantry, type Accounts, type Books, type Result } from './client'
import { entryAmount, ledger, refersTo, type Entry } from './entries'

export type SendChoice = { incomeAccountId?: string; bankAccountId?: string; badDebtAccountId?: string; salesTaxCodeId?: string; recordLateOn?: string; after?: string }
const MAX_SEND = 200

/** Entries from the day the books start, and the older ones they refer to, still in order. */
export function fromStart(entries: Entry[], start: string) {
  const byId = new Map(entries.map(e => [e.id, e])), wanted = new Set<string>()
  const want = (entry: Entry | undefined) => {
    if (!entry || wanted.has(entry.id)) return
    wanted.add(entry.id)
    for (const id of refersTo(entry)) want(byId.get(id))
  }
  for (const entry of entries) if (entry.date >= start) want(entry)
  return entries.filter(e => wanted.has(e.id))
}

/** Say which account is missing before a person is asked to approve anything. */
function chooseAccounts(books: Books, entries: Entry[], choice: SendChoice): Accounts {
  const has = (...kinds: Entry['kind'][]) => entries.some(e => kinds.includes(e.kind))
  const usTax = entries.some(e => 'lines' in e && e.lines.some(l => l.tax?.country === 'US'))
  const choices = [
    ['incomeAccountId', books.incomeAccounts, has('invoice', 'credit') && books.incomeAccounts.length !== 1],
    ['bankAccountId', books.bankAccounts, has('payment', 'refund') && books.bankAccounts.length !== 1],
    ['badDebtAccountId', books.badDebtAccounts ?? [], false],
    ['salesTaxCodeId', books.taxCodes, usTax],
  ] as const
  for (const [name, options, needed] of choices) {
    const chosen = choice[name]
    if (chosen ? !options.some(o => o.id === chosen) : needed) fail('CHOOSE_ACCOUNT', `${chosen ? 'Pantry has no such choice for' : 'Pantry needs'} ${name}.`, { choices: options, next: options.length ? `Ask the owner which of these to use, then call again with its id as ${name}.` : `Ask the owner to add one in Pantry, then call again.` })
  }
  return { income: choice.incomeAccountId ?? null, bank: choice.bankAccountId ?? null, badDebts: choice.badDebtAccountId ?? null, salesTax: choice.salesTaxCodeId ?? null }
}

/** What the next call sends. It reads both sides and changes nothing. */
export async function planSend(env: Bindings, s: State, choice: SendChoice) {
  if (choice.recordLateOn) calendarDate(choice.recordLateOn)
  const client = pantry(env), books = await client.books(), { entries: all, notSent } = ledger(s), entries = fromStart(all, books.booksStart)
  const own = entries.filter(e => e.kind !== 'other' && e.currency === books.currency), standing = await client.standing(own)
  const missing = own.filter(e => standing.get(e.id)!.status === 'missing')
  // Entries that were refused stay missing. `after` lets the next call go past them.
  const order = new Map(entries.map((e, i) => [e.id, i])), start = choice.after === undefined ? -1 : order.get(choice.after) ?? fail('CURSOR', 'There is no entry with this id.', { next: 'Leave out after to start again from the first entry.' })
  const next = missing.filter(e => order.get(e.id)! > start), sending = next.slice(0, MAX_SEND)
  const accounts = chooseAccounts(books, sending, choice)
  return { client, books, entries, notSent, standing, sending, more: next.length - sending.length, accounts, recordLateOn: choice.recordLateOn ?? null, total: sending.reduce((sum, e) => sum + entryAmount(e), 0) }
}
export type SendPlan = Awaited<ReturnType<typeof planSend>>

const countBy = (names: string[]) => names.reduce<Record<string, number>>((counts, name) => ({ ...counts, [name]: (counts[name] ?? 0) + 1 }), {})

/** Send the plan in small batches. `admit` runs before each one, so a pause or a removed permission stops the rest. */
export async function send(s: State, plan: SendPlan, admit: () => Promise<void>) {
  const { sending, books } = plan, results: { entry: Entry; result: Result }[] = []
  let stopped: { code: string; message: string; next: string } | undefined
  for (let i = 0; i < sending.length; i += MAX_RECORD) {
    const batch = sending.slice(i, i + MAX_RECORD)
    try {
      await admit()
      const answer = await plan.client.record(batch, plan.accounts, plan.recordLateOn)
      batch.forEach((entry, index) => results.push({ entry, result: answer[index] }))
    } catch (cause) {
      // Nothing is known to be recorded yet, so the whole call is refused and can be made again.
      if (!results.length || !(cause instanceof Problem)) throw cause
      const next = (cause.details as { next?: string } | null)?.next
      stopped = { code: cause.code.toLowerCase(), message: cause.message, next: next ?? 'Clear the reason, then call again. Pantry records each entry only once.' }
      break
    }
  }
  const having = (status: string) => results.filter(r => r.result.status === status)
  const problem = ({ entry, result }: typeof results[number]) => ({ ...named(s, entry), status: result.status, code: result.code ?? null, message: result.message ?? null, next: result.next ?? null })
  const recorded = having('recorded'), refused = having('refused').map(problem), waiting = having('waiting').map(problem)
  const differs = plan.entries.filter(e => ['changed', 'reversed'].includes(plan.standing.get(e.id)?.status ?? '')).map(e => ({ ...named(s, e), status: plan.standing.get(e.id)!.status }))
  const other = plan.entries.filter(e => e.kind === 'other').map(e => ({ ...named(s, e), reason: e.kind === 'other' ? e.reason : '' }))
  const otherCurrency = plan.entries.filter(e => e.kind !== 'other' && e.currency !== books.currency).map(e => named(s, e))
  const more = plan.more + sending.length - results.length
  const message = !sending.length ? 'Nothing new to send. Pantry already has every entry it can take.'
    : [`Pantry recorded ${recorded.length} of ${sending.length} new entries.`, refused.length ? `${refused.length} were refused: do what next says for each.` : '', waiting.length ? `${waiting.length} wait for approval in Pantry.` : '', stopped ? `Sending stopped: ${stopped.message}` : '', more ? `${more} more are left: call again with after.` : 'Now check the month with glove.books.check.'].filter(Boolean).join(' ')
  return {
    message, currency: books.currency, booksStart: books.booksStart,
    counts: { byStatus: countBy(results.map(r => r.result.status)), recordedByKind: countBy(recorded.map(r => r.entry.kind)) },
    refused, waiting, recordedLate: recorded.filter(r => r.result.recordedOn).map(({ entry, result }) => ({ ...named(s, entry), recordedOn: result.recordedOn! })),
    changed: listed(differs), other: listed(other), otherCurrency: listed(otherCurrency), notSent: neverSent(plan.notSent, books.booksStart),
    more, ...(more && results.length ? { after: results.at(-1)!.entry.id } : {}), ...(stopped ? { stopped } : {}),
  }
}
