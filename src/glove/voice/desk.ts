import { loggedCallCustomer } from '../conversation'
import type { Row, State } from '../model'
import { mayBeCallers } from './numbers'
import { standing } from './policy'
import { mainNumber } from './written'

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
/** Finds the current customers with a caller's number, for a person to choose from. Read once, then asked for every caller. */
function phoneBook(s: State) {
  const ending = new Map<string, Row[]>(), last = (value: unknown) => mainNumber(value).replace(/\D/g, '').slice(-8)
  for (const c of s.customers) if (!c.erasedAt && !c.mergedInto && last(c.phone).length === 8) ending.set(last(c.phone), [...ending.get(last(c.phone)) ?? [], c])
  return (caller: string | null) => (ending.get(last(caller)) ?? []).filter(c => mayBeCallers(caller, c.phone))
}
type PhoneBook = ReturnType<typeof phoneBook>

/** Calls nobody has taken, answered or settled, whose caller has not got through since; newest first.
 * `all` also has the calls this reader does not see: a caller who got through on one of those waits for nobody. */
export function waitingCalls(calls: Row[], now: string, all = calls) {
  const through = new Map<string, string>()
  for (const call of all) if (call.caller && isCall(call) && ['answered', 'talking'].includes(standing(call, now)) && call.createdAt > (through.get(call.caller) ?? '')) through.set(call.caller, call.createdAt)
  return calls.filter(call => isCall(call) && standing(call, now) === 'missed' && call.desk.state === 'waiting' && !(call.createdAt < (through.get(call.caller) ?? ''))).sort(newest)
}
/** Whether this caller got through, or is talking now, after that call. */
export const gotThrough = (s: State, call: Row, now: string) => !!call.caller && s.conversations.some(other => isCall(other) && other.caller === call.caller && other.createdAt > call.createdAt && ['answered', 'talking'].includes(standing(other, now)))
/** Who rang, in a sentence. */
export const callerWords = (call: Row): string => call.caller ?? (call.passedOn ? 'somebody your main number passed on' : 'a withheld number')
/** A call as the owner reads it, without the answers Glove keeps to repeat to the provider. */
export const readCall = ({ initialResponse: _response, initialFingerprint: _fingerprint, receipts: _receipts, ...call }: Row): Row => call as Row
/** Every call this one stands for on the desk, newest first. */
export const waitingWith = (s: State, call: Row, now: string) => waitingCalls(s.conversations.filter(other => sameCaller(call, other)), now)

export const reasons: Record<string, string> = { unanswered: 'Nobody answered', notTaken: 'Picked up, but nobody pressed 1', hungUp: 'Hung up before anybody answered', closed: 'Outside your hours', busy: 'Every line was in use', limit: 'The day’s call limit was reached', setup: 'The call settings need the owner' }

/** One line on the desk. `calls` are one caller's, newest first. */
function shown(s: State, calls: Row[], book: PhoneBook): Row {
  const [call] = calls, customer = callCustomer(s, call), job = s.jobs.find(j => j.id === call.jobId)
  return {
    id: call.id, version: call.version, at: call.createdAt, firstAt: calls.at(-1)!.createdAt, count: calls.length, caller: call.caller, ...(call.passedOn ? { passedOn: true } : {}), reason: call.reason ?? 'unanswered', why: reasons[call.reason ?? 'unanswered'],
    customer: customer ? { id: customer.id, name: customer.name } : null,
    ...(customer ? {} : { candidates: book(call.caller).map(c => ({ id: c.id, name: c.name })) }),
    // The owner asked for a booking text. Whether it arrived is on the message; the caller waits until a person closes the call.
    ...(calls.some(c => c.textBack) ? { texted: true } : {}),
    job: job ? { id: job.id, number: job.number } : null, notes: calls.flatMap(c => c.desk.notes ?? []).sort((a, b) => a.at.localeCompare(b.at)),
    state: call.desk.state, ...(call.desk.state === 'settled' ? { settled: { how: call.desk.how, at: call.desk.at, by: call.desk.by.name } } : {}),
  }
}
export const shownCall = (s: State, call: Row, now: string) => { const calls = waitingWith(s, call, now); return shown(s, calls.some(c => c.id === call.id) ? calls : [call], phoneBook(s)) }

export type MissedCalls = { waiting: Row[]; settled: Row[] }
/** The calls to be called back, longest waiting first, and those dealt with this week. `all` are the firm's calls, for a reader who sees only a branch's. */
export function missedCalls(s: State, now: string, all = s.conversations): MissedCalls {
  const book = phoneBook(s), groups = new Map<string, Row[]>()
  for (const call of waitingCalls(s.conversations, now, all)) { const key = call.caller ?? call.id; groups.set(key, [...groups.get(key) ?? [], call]) }
  const since = new Date(Date.parse(now) - shownFor).toISOString(), seen = new Set<string>()
  const settled = s.conversations.filter(call => isCall(call) && call.desk.state === 'settled' && call.desk.at > since).sort((a, b) => b.desk.at.localeCompare(a.desk.at) || newest(a, b))
    .filter(call => { const key = `${call.desk.at}:${call.caller ?? call.id}`; return !seen.has(key) && !!seen.add(key) }).slice(0, mostSettled)
  return { waiting: [...groups.values()].map(calls => shown(s, calls, book)).sort((a, b) => a.firstAt.localeCompare(b.firstAt)), settled: settled.map(call => shown(s, [call], book)) }
}
