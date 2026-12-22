import { branchZone } from '../branches'
import type { Row, State } from '../model'
import { invoiceReportDate } from '../receivables'
import { localParts } from '../time'

/** Everything in Glove that changed what a customer owes, or money held for them, in the order it happened. */
export type Move = { date: string; at: string } & (
  | { kind: 'approved'; invoice: Row; revision: Row }
  | { kind: 'opening'; invoice: Row }
  | { kind: 'effect'; payment: Row; effects: Row[]; recorded?: { date: string; at: string } }
)

export const invoiceCurrency = (s: State, invoice: Row): string => invoice.revisions.at(-1)?.totals.currency ?? s.business[0]?.currency ?? 'AUD'
export const invoiceJob = (s: State, invoice: Row) => s.jobs.find(job => job.id === invoice.jobId)
const zoneOf = (s: State, invoice: Row) => branchZone(s, invoiceJob(s, invoice) ?? invoice)

/** The first approved revision counts on the date the invoice shows; a later one on the day it was approved. */
export function approvedRevisions(s: State, invoice: Row) {
  return invoice.revisions.filter((r: Row) => r.approval).map((revision: Row, index: number) => {
    const day = localParts(revision.approval.at, zoneOf(s, invoice)).date
    return { revision, date: index ? day : invoiceReportDate(invoice, day) }
  }) as { revision: Row; date: string }[]
}

// One command can record several facts at one instant. A refund makes the bill owed
// again before the credit given with it, and moved credit follows the money it came from.
const rank = (move: Move) => move.kind !== 'effect' ? 0 : { refund: 2, credit: 3, allocation: 4 }[move.payment.kind as string] ?? 1

export function moves(s: State): Move[] {
  const list: Move[] = []
  for (const invoice of s.invoices) {
    if (invoice.openingBalance) list.push({ kind: 'opening', invoice, date: invoice.openingBalance.asOf, at: '' })
    else for (const { revision, date } of approvedRevisions(s, invoice)) list.push({ kind: 'approved', invoice, revision, date, at: revision.approval.at })
  }
  for (const payment of s.payments) {
    const zone = branchZone(s, payment), times = new Map<string, Row[]>()
    for (const effect of payment.effects ?? []) times.set(effect.at, [...times.get(effect.at) ?? [], effect])
    // Money entered after it arrived keeps its own date but takes its place when Glove recorded it, so entries already sent stay as they were.
    for (const [at, effects] of times) list.push({ kind: 'effect', payment, effects, at, date: localParts(at, zone).date,
      ...(payment.receivedOn && at < payment.createdAt ? { recorded: { at: payment.createdAt, date: localParts(payment.createdAt, zone).date } } : {}) })
  }
  const id = (move: Move) => move.kind === 'effect' ? move.payment.id : move.invoice.id
  const place = (move: Move) => move.kind === 'effect' && move.recorded || move
  return list.sort((a, b) => place(a).date.localeCompare(place(b).date) || place(a).at.localeCompare(place(b).at) || rank(a) - rank(b) || id(a).localeCompare(id(b)))
}
