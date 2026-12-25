import type { Row, State } from '../model'
import { bookOf, callCustomer, isCall } from './desk'
import { isCallers } from './numbers'
import { standing } from './policy'

// COMM-009: the calls somebody took, for the owner. Glove does not hear what
// was said, so it shows whose phone had the call and what has come into Glove
// for that caller since: with nothing there, whoever took it has to be asked.

/** Whose own phone it is. Nobody is named while several technicians share it; one who has left is named only when nobody working has it. */
function phoneOwner(s: State, phone: string | null): string | null {
  const theirs = s.technicians.filter(t => isCallers(s.business[0], phone, t.phone)), working = theirs.filter(t => t.active)
  const [one, ...others] = working.length ? working : theirs
  return one && !others.length ? one.name : null
}

/** Taken calls, newest first, of those `wanted`. `phone` is for the owner's own eyes; `onCall` says that it is the one that rings outside the hours.
 * `open`: somebody still has to be asked. A job for one of several customers with the number says nothing about the others. */
export function takenCalls(s: State, now: string, wanted: (call: Row) => boolean) {
  const book = bookOf(s), business = s.business[0]
  return s.conversations.filter(call => isCall(call) && standing(call, now) === 'answered' && wanted(call)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(call => {
    const linked = callCustomer(s, call), customers = linked ? [{ id: linked.id as string, name: linked.name as string }] : book.reached(call.caller)
    const phone: string | null = call.takenBy?.number ?? null, jobs = s.jobs.filter(job => job.createdAt > call.createdAt && customers.some(c => c.id === job.customerId))
    return {
      id: call.id, at: call.createdAt, caller: call.caller, ...(call.passedOn ? { passedOn: true } : {}), minutes: Math.round(call.durationSeconds / 6) / 10,
      takenBy: phoneOwner(s, phone), phone, onCall: phone !== null && phone === business?.voice?.onCall && !business.voice.phones.includes(phone), customers,
      jobsSince: jobs.map(job => ({ id: job.id, number: job.number, ...(customers.length > 1 ? { customer: customers.find(c => c.id === job.customerId)!.name } : {}) })),
      open: !customers.length || customers.some(c => !jobs.some(job => job.customerId === c.id)),
    }
  })
}

const shownFor = 7 * 24 * 3_600_000, mostOpen = 200, mostSettled = 50
const ofTheWeek = (s: State, now: string) => {
  const since = new Date(Date.parse(now) - shownFor).toISOString()
  return takenCalls(s, now, call => call.createdAt > since)
}
/** The owner's list. Calls with a job never push out one that still has to be asked about, and the whole number of those is given. */
export function takenThisWeek(s: State, now: string) {
  const calls = ofTheWeek(s, now), open = calls.filter(call => call.open)
  return { taken: [...open.slice(0, mostOpen), ...calls.filter(call => !call.open).slice(0, mostSettled)], takenOpen: open.length }
}
/** How many calls of the week still have to be asked about, for the owner's Today. */
export const takenWithoutJob = (s: State, now: string) => ofTheWeek(s, now).filter(call => call.open).length
