import { loggedCallCustomer } from '../conversation'
import type { Row, State } from '../model'
import { sameNumber } from './numbers'
import { standing } from './policy'

// COMM-009: calls nobody took stand on the desk until a person deals with
// them. One caller is one line, however often they rang. The desk reads who
// rang and when; which phones ring and the provider's references stay the owner's.

/** Settled calls stay in view this long, so one closed by mistake can be put back. */
const shownFor = 7 * 24 * 3_600_000, mostSettled = 50

const isCall = (call: Row) => call.provider === 'twilio' && call.direction === 'inbound' && !!call.desk
const sameCaller = (a: Row, b: Row) => a.id === b.id || !!a.caller && a.caller === b.caller
const newest = (a: Row, b: Row) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)

/** The customer a call is linked to, following merges; null for a stranger. */
export function callCustomer(s: State, call: Row): Row | null {
  if (!call.customerId || !s.customers.some(c => c.id === call.customerId && !c.erasedAt)) return null
  return loggedCallCustomer(s, call)
}
/** Current customers with this caller's number, for a person to choose from. */
const withNumber = (s: State, caller: string | null) => s.customers.filter(c => !c.erasedAt && !c.mergedInto && sameNumber(caller, c.phone))

/** Nobody has taken, answered or settled this call, and the caller has not got through since. */
function waits(s: State, call: Row, now: string) {
  return call.desk.state === 'waiting' && !call.textBack && standing(call, now) === 'missed'
    && !s.conversations.some(later => isCall(later) && !!call.caller && later.caller === call.caller && later.createdAt > call.createdAt && ['answered', 'talking'].includes(standing(later, now)))
}
/** Every call this one stands for on the desk, newest first. */
export const waitingWith = (s: State, call: Row, now: string) => s.conversations.filter(other => isCall(other) && sameCaller(call, other) && waits(s, other, now)).sort(newest)

const reasons: Record<string, string> = { unanswered: 'Nobody answered', hungUp: 'Hung up before anybody answered', closed: 'Outside your hours', busy: 'Every line was in use', limit: 'The day’s call limit was reached', setup: 'The call settings need the owner' }

/** One line on the desk. `calls` are one caller's, newest first. */
function shown(s: State, calls: Row[]): Row {
  const [call] = calls, customer = callCustomer(s, call), job = s.jobs.find(j => j.id === call.jobId)
  return {
    id: call.id, version: call.version, at: call.createdAt, firstAt: calls.at(-1)!.createdAt, count: calls.length, caller: call.caller, reason: call.reason ?? 'unanswered', why: reasons[call.reason ?? 'unanswered'],
    customer: customer ? { id: customer.id, name: customer.name } : null,
    ...(customer ? {} : { candidates: withNumber(s, call.caller).map(c => ({ id: c.id, name: c.name })) }),
    job: job ? { id: job.id, number: job.number } : null, notes: calls.flatMap(c => c.desk.notes ?? []).sort((a, b) => a.at.localeCompare(b.at)),
    state: call.desk.state, ...(call.desk.state === 'settled' ? { settled: { how: call.desk.how, at: call.desk.at, by: call.desk.by.name } } : {}),
  }
}
export const shownCall = (s: State, call: Row, now: string) => { const calls = waitingWith(s, call, now); return shown(s, calls.some(c => c.id === call.id) ? calls : [call]) }

export type MissedCalls = { waiting: Row[]; settled: Row[] }
/** The calls to be called back, longest waiting first, and those dealt with this week. */
export function missedCalls(s: State, now: string): MissedCalls {
  const missed = s.conversations.filter(call => isCall(call)).sort(newest)
  const groups = new Map<string, Row[]>()
  for (const call of missed) if (waits(s, call, now)) { const key = call.caller ?? call.id; groups.set(key, [...groups.get(key) ?? [], call]) }
  const since = new Date(Date.parse(now) - shownFor).toISOString(), seen = new Set<string>()
  const settled = missed.filter(call => call.desk.state === 'settled' && call.desk.at > since).sort((a, b) => b.desk.at.localeCompare(a.desk.at))
    .filter(call => { const key = `${call.desk.at}:${call.caller ?? call.id}`; return !seen.has(key) && !!seen.add(key) }).slice(0, mostSettled)
  return { waiting: [...groups.values()].map(calls => shown(s, calls)).sort((a, b) => a.firstAt.localeCompare(b.firstAt)), settled: settled.map(call => shown(s, [call])) }
}
