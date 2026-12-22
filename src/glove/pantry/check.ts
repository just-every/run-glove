import type { Bindings } from '../../auth.server'
import { fail, type State } from '../model'
import { addCalendarDays, calendarDate } from '../receivables'
import { listed, neverSent } from './answer'
import { MAX_CHECK, pantry } from './client'
import { ledger } from './entries'
import { customersOwe } from './figure'

export function period(from: string, to: string) {
  if (calendarDate(from) > calendarDate(to)) fail('INPUT', 'The period starts after it ends.', { next: 'Give from as the first day and to as the last day.' })
}

/** Whether Pantry and Glove agree for a period, using Glove's own balances and not a sum of the entries. */
export async function check(env: Bindings, s: State, from: string, to: string) {
  period(from, to)
  const client = pantry(env), books = await client.books(), { entries: all, notSent } = ledger(s)
  const entries = all.filter(e => e.date >= books.booksStart && e.date <= to)
  if (entries.length > MAX_CHECK) fail('TOO_MANY_ENTRIES', `Glove has ${entries.length} entries from ${books.booksStart} to ${to}. Pantry checks at most ${MAX_CHECK} at once.`, { next: 'Check an earlier end date. For later months, compare Pantry’s own reports with glove.books.entries.' })
  const figures = { customersOwe: customersOwe(s, to, books.currency), customersOweBefore: customersOwe(s, addCalendarDays(books.booksStart, -1), books.currency) }
  const answer = await client.check(from, to, figures, entries)
  return {
    message: answer.agrees ? `Glove and Pantry agree from ${from} to ${to}.` : `Glove and Pantry do not agree. ${answer.differences.length} ${answer.differences.length === 1 ? 'difference is' : 'differences are'} listed. Send what is missing with glove.books.send and correct the rest at its source.`,
    agrees: answer.agrees as boolean, from, to, currency: books.currency, booksStart: books.booksStart, figures: answer.figures, differences: listed(answer.differences, 200),
    elsewhere: { count: answer.elsewhereCount ?? answer.elsewhere?.length ?? 0, first: answer.elsewhere ?? [] }, notSent: neverSent(notSent, from, to),
  }
}

const PAGE = 100
/** The same entries for any other ledger, a page at a time. It needs no connection. */
export function entriesPage(s: State, from: string, to: string, cursor?: string) {
  period(from, to)
  const { entries: all, notSent } = ledger(s), inPeriod = all.filter(e => e.date >= from && e.date <= to)
  const at = cursor === undefined ? -1 : inPeriod.findIndex(e => e.id === cursor)
  if (cursor !== undefined && at < 0) fail('CURSOR', 'There is no entry with this cursor in the period.', { next: 'Leave out the cursor to start at the first page.' })
  const entries = inPeriod.slice(at + 1, at + 1 + PAGE), currencies = [...new Set([s.business[0]?.currency ?? 'AUD', ...all.map(e => e.currency)])]
  return {
    from, to, count: inPeriod.length, entries, cursor: at + 1 + PAGE < inPeriod.length ? entries.at(-1)!.id : null,
    customersOwe: currencies.map(currency => ({ currency, before: customersOwe(s, addCalendarDays(from, -1), currency), atEnd: customersOwe(s, to, currency) })), notSent: neverSent(notSent, from, to),
  }
}
