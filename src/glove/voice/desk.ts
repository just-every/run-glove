import { loggedCallCustomer } from '../conversation'
import type { Row, State } from '../model'
import { phoneBook, type PhoneBook } from './phone-book'
import { standing } from './policy'

// COMM-009: calls nobody took stand on the desk until a person deals with
// them. One caller is one line, however often they rang. The desk reads who
// rang and when; which phones ring and the provider's references stay the owner's.

/** Settled calls stay in view this long, so one closed by mistake can be put back. */
const shownFor = 7 * 24 * 3_600_000, mostSettled = 50

export const isCall = (call: Row) => call.provider === 'twilio' && call.direction === 'inbound' && !!call.desk
/** Whether several customers have this call's number, or had it when the call came. Then each call stands alone. */
export const standsAlone = (call: Row, book: PhoneBook): boolean => !!call.sharedNumber || book.shared(call.caller)
/** What makes calls one caller's: their number, unless several customers share it. */
export const callerKey = (call: Row, book: PhoneBook): string => call.caller && !standsAlone(call, book) ? call.caller : call.id
const newest = (a: Row, b: Row) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)

/** The customer a call is linked to, following merges; null for a stranger. */
export function callCustomer(s: State, call: Row): Row | null {
  if (!call.customerId || !s.customers.some(c => c.id === call.customerId && !c.erasedAt)) return null
  return loggedCallCustomer(s, call)
}
/** The phones customers are reached on, of everybody in these records. */
export const bookOf = (s: State) => phoneBook(s.business[0], s.customers)

/** When somebody last got through, or began to talk, from each number. */
function through(calls: Row[], now: string) {
  const at = new Map<string, string>()
  for (const call of calls) if (call.caller && isCall(call) && ['answered', 'talking'].includes(standing(call, now)) && call.createdAt > (at.get(call.caller) ?? '')) at.set(call.caller, call.createdAt)
  return (call: Row) => call.createdAt < (at.get(call.caller) ?? '') ? at.get(call.caller)! : null
}
/** The same, of the callers themselves. From a number several customers shared at the time it may have been another of
 * them, so that call answers for nobody. Who shares the number today neither hides a caller nor brings one back. */
const themselves = (calls: Row[], now: string) => through(calls.filter(call => !call.sharedNumber), now)
/** Calls nobody has taken, answered or settled, whose caller has not got through since; newest first.
 * `all` also has the calls this reader does not see: a caller who got through on one of those waits for nobody. */
export function waitingCalls(calls: Row[], now: string, all = calls) {
  const since = themselves(all, now)
  return calls.filter(call => isCall(call) && standing(call, now) === 'missed' && call.desk.state === 'waiting' && !since(call)).sort(newest)
}
/** Whether this caller got through, or is talking now, after that call. */
export const gotThrough = (firm: State, call: Row, now: string) => !!themselves(firm.conversations, now)(call)
/** Who rang, in a sentence. */
export const callerWords = (call: Row): string => call.caller ?? (call.passedOn ? 'somebody your main number passed on' : 'a withheld number')
/** A call as the owner reads it, without the answers Glove keeps to repeat to the provider. */
export const readCall = ({ initialResponse: _response, initialFingerprint: _fingerprint, receipts: _receipts, ...call }: Row): Row => call as Row
/** Every call this one stands for on the desk, newest first. `firm` are the whole firm's records, for a person who sees only a branch's. */
export const waitingWith = (s: State, call: Row, now: string, firm = s, book = bookOf(firm)) => waitingCalls(s.conversations.filter(other => callerKey(other, book) === callerKey(call, book)), now, firm.conversations)

export const reasons: Record<string, string> = { unanswered: 'Nobody answered', notTaken: 'Picked up, perhaps by a voicemail, but nobody pressed 1', hungUp: 'Hung up before anybody took the call', closed: 'Outside your hours', busy: 'Every line was in use', limit: 'The day’s call limit was reached', setup: 'The call settings need the owner' }

/** One line on the desk. `calls` are one caller's, newest first. From a number several customers share, `since` says when one of them got through. */
export function shown(s: State, calls: Row[], book: PhoneBook, shared: boolean, since: string | null): Row {
  const [call] = calls, customer = callCustomer(s, call), job = s.jobs.find(j => j.id === call.jobId)
  return {
    id: call.id, version: call.version, at: call.createdAt, firstAt: calls.at(-1)!.createdAt, count: calls.length, caller: call.caller, ...(call.passedOn ? { passedOn: true } : {}), reason: call.reason ?? 'unanswered', why: reasons[call.reason ?? 'unanswered'],
    customer: customer ? { id: customer.id, name: customer.name } : null,
    ...(customer ? {} : { candidates: book.reached(call.caller) }),
    ...(shared ? { sharedNumber: true, ...(since && call.desk.state === 'waiting' ? { gotThroughSince: since } : {}) } : {}),
    // The owner asked for a booking text. Whether it arrived is on the message; the caller waits until a person closes the call.
    ...(calls.some(c => c.textBack) ? { texted: true } : {}),
    job: job ? { id: job.id, number: job.number } : null, notes: calls.flatMap(c => c.desk.notes ?? []).sort((a, b) => a.at.localeCompare(b.at)),
    state: call.desk.state, ...(call.desk.state === 'settled' ? { settled: { how: call.desk.how, at: call.desk.at, by: call.desk.by.name } } : {}),
  }
}
export function shownCall(s: State, call: Row, now: string, firm = s) {
  const whole = bookOf(firm), calls = waitingWith(s, call, now, firm, whole)
  return shown(s, calls.some(c => c.id === call.id) ? calls : [call], bookOf(s), standsAlone(call, whole), through(firm.conversations, now)(call))
}

export type MissedCalls = { waiting: Row[]; settled: Row[] }
/** The calls to be called back, longest waiting first, and those dealt with this week. `firm` are the whole firm's records, for a reader who sees only a branch's. */
export function missedCalls(s: State, now: string, firm = s): MissedCalls {
  const book = bookOf(s), whole = bookOf(firm), got = through(firm.conversations, now), groups = new Map<string, Row[]>()
  for (const call of waitingCalls(s.conversations, now, firm.conversations)) { const key = callerKey(call, whole); groups.set(key, [...groups.get(key) ?? [], call]) }
  const since = new Date(Date.parse(now) - shownFor).toISOString(), seen = new Set<string>()
  const settled = s.conversations.filter(call => isCall(call) && call.desk.state === 'settled' && call.desk.at > since).sort((a, b) => b.desk.at.localeCompare(a.desk.at) || newest(a, b))
    .filter(call => { const key = `${call.desk.at}:${callerKey(call, whole)}`; return !seen.has(key) && !!seen.add(key) }).slice(0, mostSettled)
  return { waiting: [...groups.values()].map(calls => shown(s, calls, book, standsAlone(calls[0], whole), got(calls[0]))).sort((a, b) => a.firstAt.localeCompare(b.firstAt)), settled: settled.map(call => shown(s, [call], book, standsAlone(call, whole), null)) }
}
