import { setup } from '../commands/setup'
import type { Handler } from '../commands/types'
import { bump, business, event, fail, find, oneOf, text, type Context, type Row } from '../model'
import { actorRef } from '../sms-shared'
import { bookOf, callerWords, gotThrough, shownCall, standsAlone, waitingWith } from './desk'
import { standing } from './policy'

// COMM-009: what a person at the desk, or an agent for them, does with a call
// nobody took. None of it calls or texts anybody.

const types = ['call.note', 'call.link', 'call.customer', 'call.close', 'call.reopen', 'call.block', 'call.unblock']
/** Settled as `calledBack` when somebody spoke with the caller; the others say why nobody needs to. */
export const settledAs = ['calledBack', 'noNeed', 'unwanted'] as const

/** The whole firm's customers and calls: whether a number is shared, and who got through, is judged from all of them. */
const firm = ({ s, outside }: Context) => outside ? { ...s, customers: [...outside.customers, ...s.customers], conversations: [...outside.conversations, ...s.conversations] } : s

/** The desk never reads the raw call record, so a stale answer shows the desk's own view of it. */
function missedCall(c: Context, p: any) {
  const call = find(c.s, 'conversations', p.callId)
  if (call.provider !== 'twilio' || !call.desk) fail('NOT_FOUND', 'Choose a missed call.', null, 404)
  if (call.version !== p.version) fail('STALE', 'This call changed since you opened it. Look at it again and try once more.', { id: call.id, expected: p.version, current: call.version, record: shownCall(c.s, call, c.now, firm(c)) })
  if (standing(call, c.now) !== 'missed') fail('CALL_STATE', 'That call was answered.')
  return call
}
/** A person says who this caller is: for every call of theirs that waits, and one they are ringing or talking on right now. On a number several customers share it is said of this call alone. */
function link(c: Context, call: Row, customerId: string) {
  const whole = firm(c), calls = waitingWith(c.s, call, c.now, whole), live = standsAlone(call, bookOf(whole)) ? [] : c.s.conversations.filter(row => !!call.caller && row.caller === call.caller && !!row.desk && ['ringing', 'talking'].includes(standing(row, c.now)))
  for (const row of [...calls.some(r => r.id === call.id) ? calls : [call], ...live]) bump(c.s, 'conversations', row, { customerId, chosen: true })
}
const who = callerWords
const record = (c: Context, call: Row, kind: string, summary: string, data: Record<string, unknown> = {}) => event(c, { jobId: null, subjectKind: 'conversation', subjectId: call.id, kind, summary, data: { customerId: call.customerId, ...data } })
const answer = (c: Context, call: Row) => shownCall(c.s, find(c.s, 'conversations', call.id), c.now, firm(c))
const addNote = (c: Context, call: Row, note: string) => { const row = find(c.s, 'conversations', call.id); bump(c.s, 'conversations', row, { desk: { ...row.desk, notes: [...row.desk.notes ?? [], { at: c.now, by: actorRef(c), text: note }] } }) }

/** A missed call settles once somebody has called back, made a job of it, or found there is no need. */
export function settleCall(c: Context, call: Row, how: string) {
  // A call that came in after the one the person looked at is still to be seen.
  const calls = waitingWith(c.s, call, c.now, firm(c)).filter(r => r.createdAt <= call.createdAt)
  for (const row of calls.some(r => r.id === call.id) ? calls : [call]) bump(c.s, 'conversations', row, { desk: { ...row.desk, state: 'settled', how, at: c.now, by: actorRef(c) } })
}

export const callDesk: Handler = async (c, type, p, db) => {
  if (!types.includes(type)) return undefined
  if (type === 'call.unblock' || type === 'call.block') {
    // A signed-in person only: the agent door, integration tokens and scheduled passes hold no session of their own.
    if (!c.actor.sessionId || c.actor.token) fail('FORBIDDEN', 'A person decides which callers are turned away.', null, 403)
    const b = business(c.s), blocked: Row[] = b.blockedCallers ?? []
    if (type === 'call.unblock') {
      if (!blocked.some(entry => entry.number === p.number)) fail('NOT_FOUND', 'That number is not blocked.', null, 404)
      event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: type, summary: `${c.actor.name} let ${p.number} ring through again`, data: null })
      bump(c.s, 'business', b, { blockedCallers: blocked.filter(entry => entry.number !== p.number) })
      return { number: p.number, blocked: false }
    }
    const call = missedCall(c, p)
    if (!call.caller) return fail('CALL_STATE', 'This caller’s number is not known, so there is none to block.')
    if (blocked.some(entry => entry.number === call.caller)) fail('DUPLICATE', 'That number is already blocked.')
    if (blocked.length >= 1000) fail('INPUT', 'At most 1,000 numbers are blocked. Let one ring through again first.', null, 400)
    bump(c.s, 'business', b, { blockedCallers: [...blocked, { number: call.caller, at: c.now, by: actorRef(c) }] })
    settleCall(c, call, 'blocked')
    record(c, call, type, `${c.actor.name} blocked ${call.caller}; its calls no longer ring your phones`)
    return answer(c, call)
  }
  const call = missedCall(c, p)
  if (type === 'call.note') {
    const note = text(p.note, 'note', { max: 2000 })
    addNote(c, call, note)
    record(c, call, 'call.noted', `${c.actor.name} added a note to the missed call from ${who(call)}`)
    return answer(c, call)
  }
  if (type === 'call.link') {
    const customer = find(c.s, 'customers', p.customerId)
    if (customer.erasedAt) fail('NOT_FOUND', 'That customer was erased.', null, 404)
    if (customer.mergedInto) fail('MERGED', `${customer.name} was merged into another customer; choose that customer.`)
    link(c, call, customer.id)
    record(c, call, 'call.linked', `${c.actor.name} linked the missed call from ${who(call)} to ${customer.name}`, { customerId: customer.id })
    return answer(c, call)
  }
  if (type === 'call.customer') {
    if (call.customerId) fail('DUPLICATE', 'This call is already linked to a customer.', { customerId: call.customerId })
    const [known] = bookOf(c.s).reached(call.caller)
    if (known && p.another !== true) fail('DUPLICATE', `The number of ${known.name} matches this caller’s. Link the call to them, or add another customer all the same.`, { customerId: known.id, name: known.name })
    const customer = await setup(c, 'customer.save', { name: p.name, kind: p.kind, email: p.email, phone: call.caller ?? p.phone }, db) as Row
    if (p.address) await setup(c, 'site.save', { customerId: customer.id, address: p.address }, db)
    link(c, call, customer.id)
    record(c, call, 'call.linked', `${c.actor.name} added ${customer.name} from the missed call from ${who(call)}`, { customerId: customer.id })
    return answer(c, call)
  }
  if (type === 'call.reopen') {
    if (call.desk.state !== 'settled') fail('CALL_STATE', 'This call is still waiting.')
    if (gotThrough(firm(c), call, c.now)) fail('CALL_STATE', 'This caller has got through since, so nobody waits to be called back.')
    // The caller's calls that were settled together come back together.
    const together = c.s.conversations.filter(row => row.id === call.id || !!call.caller && row.caller === call.caller && row.desk?.state === 'settled' && row.desk.at === call.desk.at)
    for (const row of together) {
      const { how: _how, at: _at, by: _by, ...desk } = row.desk
      bump(c.s, 'conversations', row, { desk: { ...desk, state: 'waiting' } })
    }
    record(c, call, 'call.reopened', `${c.actor.name} put the missed call from ${who(call)} back on the desk`)
    return answer(c, call)
  }
  if (call.desk.state === 'settled') fail('CALL_STATE', 'This call is already dealt with.')
  const how = oneOf(p.how, settledAs, 'how'), note = text(p.note, 'note', { optional: true, max: 2000 })
  if (note) addNote(c, call, note)
  settleCall(c, call, how)
  record(c, call, 'call.closed', `${c.actor.name} ${how === 'calledBack' ? `recorded that ${who(call)} was called back` : how === 'noNeed' ? `closed the missed call from ${who(call)}: no call back needed` : `closed the missed call from ${who(call)} as unwanted`}`, { how })
  return answer(c, call)
}
