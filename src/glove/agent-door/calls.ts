import type { Bindings } from '../../auth.server'
import { allow, mayTakeCalls } from '../access'
import { Problem, type Actor, type Row, type State } from '../model'
import { load } from '../storage'
import { localParts } from '../time'
import { missedCalls, voiceSetup } from '../voice'
import { callCounts } from '../voice/counts'
import { takenCalls } from '../voice/taken'
import { native, refusal } from './refusals'

// COMM-009 as an agent reads it: the calls nobody took, for sponsors who deal
// with them, and for the owner's agent how the phones ring, never which ones.

/** The most calls the work list shows; the total is always given. */
const MOST = 25
const waited = (line: Row, at: string): Row => ({ ...line, waitingHours: Math.max(0, Math.floor((Date.parse(at) - Date.parse(line.firstAt)) / 3_600_000)) })

/** Calls to return, longest waiting first. `firm` are the whole firm's records, also those outside this sponsor's branch. */
export function callsToReturn(s: State, at: string, firm: State) {
  const { waiting } = missedCalls(s, at, firm)
  return { total: waiting.length, waiting: waiting.slice(0, MOST).map(line => waited(line, at)),
    ...(waiting.length ? { next: 'You cannot call or text these people: ask an office person to call back, longest waiting first. Write what they learn with glove.calls.note. When it is known who rang, use glove.calls.link for a customer already here or glove.calls.customer for a new one; never guess from the number. When work comes of it, glove.jobs.create with its callId makes the job and closes the call. Once somebody has spoken with the caller, or no call back is needed, use glove.calls.close.' } : {}) }
}

/** Every missed call the desk sees: those waiting, and those closed in the last seven days. */
export function listCalls(s: State, actor: Actor, args: Record<string, any>, at: string, firm: State) {
  if (!mayTakeCalls(actor)) throw refusal('forbidden')
  const { waiting, settled } = missedCalls(s, at, firm), wanted = String(args.search ?? '').toLocaleLowerCase('en-US'), offset = args.offset ?? 0, limit = args.limit ?? 25
  const lines = [...waiting.map(line => waited(line, at)), ...settled].filter(line => (args.id === undefined || line.id === args.id) && (args.status === undefined || line.state === args.status)
    && (!wanted || JSON.stringify(line).toLocaleLowerCase('en-US').includes(wanted)))
  return { total: lines.length, calls: lines.slice(offset, offset + limit), ...(lines.length > offset + limit ? { nextOffset: offset + limit } : {}) }
}

/** How a period of calls went, with what the numbers cannot say. */
export function countCalls(s: State, actor: Actor, args: Record<string, any>, at: string, firm: State) {
  if (!mayTakeCalls(actor)) throw refusal('forbidden')
  const to = args.to ?? localParts(at, s.business[0]?.timezone ?? 'UTC').date, from = args.from ?? to
  if (from > to) throw native(new Problem('INPUT', `from (${from}) is after to (${to}). Without to, the period ends today.`, { field: 'from' }, 400))
  const counts = callCounts(s, from, to, at, firm)
  // Every call to the number is the owner's to read, and so is their agent's; the phones themselves stay unnamed.
  const zone = s.business[0]?.timezone ?? 'UTC', inside = (call: Row) => { const { date } = localParts(call.createdAt, zone); return date >= counts.from && date <= counts.to }
  const taken = actor.role === 'owner' && !actor.branch ? takenCalls(s, at, inside).slice(0, 100).map(({ phone, onCall, id: _id, ...line }) => ({ ...line, takenBy: line.takenBy ?? (onCall ? 'the on-call phone' : phone ? 'another of the firm’s phones' : null) })) : null
  return { ...counts, ...(taken ? { taken, takenMeans: 'The calls somebody took, newest first, at most 100. takenBy is the technician whose phone it was, the on-call phone or another of the firm’s phones; Glove does not know who held it. with null Glove does not know which phone it was. customers are those with that number, and jobsSince the jobs made for them after the call. open says that nobody has written down what was promised: ask whoever took it. When several customers have the number, a job for one says nothing about the others, so the call stays open until each has one.' } : {}), notCounted: `Calls while Glove could not be reached or ringing was off, calls from blocked numbers and calls erased with a customer. Within 24 hours, callers who heard the busy tone are recorded only up to 10 calls from one number, or from all withheld numbers together, and 200 in all. ${actor.branch ? 'These numbers are of your sponsor’s branch only: a stranger’s call, and any other not linked to a customer or job there, is left out. ' : ''}${counts.firstCallOn ? `The first call on record is of ${counts.firstCallOn}.` : 'No call is on record.'}`,
    means: `answered says that one of the firm’s phones took the call, not that the caller was helped: ask who took it.${counts.answeredWithoutPressing1 ? ' answeredWithoutPressing1 may have reached a mobile’s own voicemail.' : ''} missedCallers counts people, one for each number: gotThroughLater got through on a later call, calledBack is what a person recorded. whoWasMissed names the same people, at most 100. Closed is not helped either: with noNeed or unwanted, read lastNote and ask closedBy. Glove does not know what a call was worth or who went to another firm.` }
}

export const suggestion = (business: Row | undefined) => {
  const saved = business?.voiceProposal
  return saved ? { id: saved.id, at: saved.at, by: saved.by.name, mode: saved.mode, screen: saved.screen, hours: saved.hours, outside: saved.outside, limits: saved.limits, ...(saved.note ? { note: saved.note } : {}) } : null
}

/** The owner's own setup page without the phones that ring, the provider account or its key. */
export async function callSetup(env: Bindings, actor: Actor, at: string) {
  try { allow(actor, 'voice.propose') } catch (cause) { throw cause instanceof Problem ? native(cause) : cause }
  const s = await load(env.DB), { line, voice, steps: read, ringsNow } = await voiceSetup(env.DB, s, at, new URL(env.AUTH_ORIGIN).origin, false)
  // Only the owner's page asks Twilio, and what it found is not kept. That it is not known here says nothing about the owner.
  const steps = read.map(step => step.state === 'unknown' ? { id: step.id, state: step.state, text: 'Whether Twilio sends the calls here, and whether it rings anybody while Glove cannot be reached, is not shown to you, and ready does not count either. The owner’s Calls page asks Twilio each time it is opened, and only that page shows the answers.' } : step), ready = !steps.some(step => step.state === 'todo')
  return {
    number: line?.number ?? null, timezone: s.business[0]?.timezone ?? null,
    settings: voice ? { enabled: voice.enabled, phones: voice.phones.length, onCallPhone: !!voice.onCall, mode: voice.mode, screen: voice.screen, hours: voice.hours, outside: voice.outside, limits: voice.limits } : null,
    ringsNow, ready, steps, suggestion: suggestion(s.business[0]),
  }
}
