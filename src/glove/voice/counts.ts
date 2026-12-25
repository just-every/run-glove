import type { Row, State } from '../model'
import { localParts } from '../time'
import { bookOf, callerKey, isCall, shown, standsAlone, waitingCalls } from './desk'
import { standing } from './policy'

// COMM-009: how a period of calls went, counted from every call that reached
// Glove, not only those still on the desk. Taken or missed is what Glove knows;
// whether a caller was helped, only a person does.

/** The most callers named one by one; the total is always given. */
const mostNamed = 100
const tally = (keys: string[]) => keys.reduce<Record<string, number>>((counts, key) => ({ ...counts, [key]: (counts[key] ?? 0) + 1 }), {})

/** Calls from one local day to another, both included. `firm` are the whole firm's records, for a reader who sees only a branch's. */
export function callCounts(s: State, from: string, to: string, now: string, firm = s) {
  const zone = s.business[0]?.timezone ?? 'UTC', book = bookOf(firm)
  const all = s.conversations.filter(isCall).map(call => ({ call, stands: standing(call, now), ...localParts(call.createdAt, zone) }))
  const calls = all.filter(({ date }) => date >= from && date <= to), missed = calls.filter(row => row.stands === 'missed'), answered = calls.filter(row => row.stands === 'answered')
  const waiting = new Set(waitingCalls(s.conversations, now, firm.conversations).map(call => call.id)), callers = new Map<string, Row[]>()
  for (const { call } of missed) { const key = callerKey(call, book); callers.set(key, [...callers.get(key) ?? [], call]) }
  /** One caller nobody reached: still waiting, closed by a person, or off the list because they got through. */
  const closing = (theirs: Row[]): Row | undefined => theirs.filter(call => call.desk.state === 'settled').sort((a, b) => b.desk.at.localeCompare(a.desk.at))[0]?.desk
  const became = (theirs: Row[]): string => theirs.some(call => waiting.has(call.id)) ? 'stillWaiting' : closing(theirs)?.how ?? 'gotThroughLater'
  const seen = bookOf(s)
  const unasked = answered.filter(({ call }) => !call.screen).length
  return {
    from, to, firstCallOn: all.map(row => row.date).sort()[0] ?? null,
    calls: calls.length, answered: answered.length, missed: missed.length,
    ...(calls.length > answered.length + missed.length ? { ringingOrTalkingNow: calls.length - answered.length - missed.length } : {}),
    ...(unasked ? { answeredWithoutPressing1: unasked } : {}),
    missedBecause: tally(missed.map(({ call }) => call.reason ?? 'unanswered')),
    missedCallers: { total: callers.size, ...tally([...callers.values()].map(became)) },
    /** The same callers one by one, the first who rang first, with what was last written down about them. */
    whoWasMissed: [...callers.values()].map(theirs => theirs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))).sort((a, b) => a.at(-1)!.createdAt.localeCompare(b.at(-1)!.createdAt)).slice(0, mostNamed).map(theirs => {
      const { id, firstAt, count, caller, passedOn, customer, candidates, job, notes } = shown(s, theirs, seen, standsAlone(theirs[0], book), null), by = closing(theirs)?.by.name
      return { id, firstAt, count, caller, ...(passedOn ? { passedOn } : {}), customer, ...(candidates?.length ? { candidates } : {}), became: became(theirs), ...(by ? { closedBy: by } : {}), job, lastNote: notes.at(-1)?.text ?? null }
    }),
    jobsFromMissedCalls: [...new Set(missed.flatMap(({ call }) => s.jobs.find(job => job.id === call.jobId)?.number ?? []))],
    missedAtHour: tally(missed.map(({ time }) => `${time.slice(0, 2)}:00`).sort()),
    byDay: [...new Set(calls.map(row => row.date))].sort().map(date => ({ date, calls: calls.filter(row => row.date === date).length, missed: missed.filter(row => row.date === date).length })),
  }
}
