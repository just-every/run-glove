import type { Row, State } from '../model'
import { bookOf, callCustomer, isCall } from './desk'
import { isCallers } from './numbers'
import { standing } from './policy'

// COMM-009: the calls somebody took, for the owner. Glove does not hear what
// was said, so it shows whose phone had the call and what has come into Glove
// for that caller since: with nothing there, whoever took it has to be asked.

/** Taken calls, newest first, of those `wanted`. `phone` is for the owner's own eyes; `onCall` says that it is the one that rings outside the hours. */
export function takenCalls(s: State, now: string, wanted: (call: Row) => boolean) {
  const book = bookOf(s), business = s.business[0]
  return s.conversations.filter(call => isCall(call) && standing(call, now) === 'answered' && wanted(call)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(call => {
    const linked = callCustomer(s, call), customers = linked ? [{ id: linked.id as string, name: linked.name as string }] : book.reached(call.caller)
    const phone: string | null = call.takenBy?.number ?? null, technician = s.technicians.find(t => isCallers(business, phone, t.phone))
    return {
      id: call.id, at: call.createdAt, caller: call.caller, ...(call.passedOn ? { passedOn: true } : {}), minutes: Math.round(call.durationSeconds / 6) / 10,
      takenBy: technician?.name ?? null, phone, onCall: phone !== null && phone === business?.voice?.onCall && !business.voice.phones.includes(phone), customers,
      jobsSince: s.jobs.filter(job => job.createdAt > call.createdAt && customers.some(c => c.id === job.customerId)).map(job => ({ id: job.id, number: job.number })),
    }
  })
}

const shownFor = 7 * 24 * 3_600_000, most = 50
const ofTheWeek = (s: State, now: string) => {
  const since = new Date(Date.parse(now) - shownFor).toISOString()
  return takenCalls(s, now, call => call.createdAt > since)
}
export const takenThisWeek = (s: State, now: string) => ofTheWeek(s, now).slice(0, most)
/** How many of them have no job since, for the owner's Today. */
export const takenWithoutJob = (s: State, now: string) => ofTheWeek(s, now).filter(call => !call.jobsSince.length).length
