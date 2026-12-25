import { useCallback, useEffect, useRef, useState } from 'react'
import type { days } from '../../glove/eligibility'
import { ampm, timeRange, type Failure } from '../api'
import { shownNumber, typedPhone, unbroken } from '../phone-number'

// COMM-009: what the owner's Calls page reads (GET /api/glove/voice/setup),
// what they are filling in, and both in plain words.

export type Span = { day: (typeof days)[number]; start: string; end: string }
type Limit = 'atOnce' | 'minutes' | 'perDay'
type Ringing = { mode: 'order' | 'together'; screen: boolean; hours: Span[]; outside: 'message' | 'ring' | 'onCall'; limits: Record<Limit, number> }
export type Proposal = Ringing & { id: string; at: string; by: { name: string }; note: string }
export type Step = { id: string; state: 'done' | 'todo' | 'unknown'; text: string; next?: string }
export type CallSetup = {
  /** The business record's version, which every change here names. */
  version: number
  line: { number: string; accountSid: string; forTexts: boolean; connected: boolean } | null; textsNumber: string | null
  voice: (Ringing & { enabled: boolean; phones: string[]; onCall: string | null }) | null; proposal: Proposal | null
  blocked: { number: string; at: string; by: string }[]; ringsNow: boolean; address: string
  bounds: Record<Limit, [number, number]>; defaults: { mode: 'order'; outside: 'message'; limits: Record<Limit, number> }
  steps: Step[]; ready: boolean; lastCall: { at: string; caller: string | null; passedOn: boolean; state: 'ringing' | 'talking' | 'answered' | 'missed'; why: string | null; durationSeconds: number } | null
  /** `takenOpen` counts every open one, also where the list is cut. */
  taken: Taken[]; takenOpen: number
}
/** A call somebody took this week, and what has come into Glove for that caller since. `open`: no job is known to have come of it. */
export type Taken = { id: string; at: string; caller: string | null; passedOn?: boolean; minutes: number; takenBy: string | null; phone: string | null; onCall: boolean; customers: { id: string; name: string; contact?: string }[]; jobsSince: { id: string; number: string; customer?: string }[]; open: boolean }

/** What only the provider can tell; a reading without the check does not have it. */
const fromTwilio = ['key', 'active', 'trial', 'address', 'outage']

/** The page's reading, taken again every few seconds so a call being tried shows up by itself. */
export function useCallSetup(version: number) {
  const [setup, setSetup] = useState<CallSetup | null>(null), [error, setError] = useState('')
  const [found, setFound] = useState<Step[] | null>(null), [checking, setChecking] = useState(false), [checkedAt, setCheckedAt] = useState<string | null>(null)
  const latest = useRef(0)
  const read = useCallback(async (check: boolean) => {
    const turn = ++latest.current
    const response = await fetch(`/api/glove/voice/setup${check ? '?check=1' : ''}`, { credentials: 'same-origin', cache: 'no-store' })
    const body: any = await response.json()
    if (!response.ok) throw new Error(body?.error?.message ?? 'The call settings could not load.')
    if (check) setFound((body as CallSetup).steps.filter(step => fromTwilio.includes(step.id)))
    if (turn === latest.current) setSetup(body)
    setError('')
  }, [])
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') read(false).catch((e: Error) => setError(e.message)) }
    again()
    const timer = window.setInterval(again, 5000)
    return () => window.clearInterval(timer)
  }, [version, read])
  const check = async () => { setChecking(true); try { await read(true); setCheckedAt(new Date().toISOString()) } catch (e) { setError((e as Error).message) } finally { setChecking(false) } }
  // The first look at a connected number, or at one just connected, asks Twilio by itself.
  const asked = useRef(false)
  useEffect(() => { if (setup?.line?.connected && !asked.current) { asked.current = true; void check() } }, [setup])
  const readable = (text: string) => unbroken(text.replace(/\+1\d{10}/g, shownNumber))
  const all = setup?.steps ?? [], first = all.findIndex(step => fromTwilio.includes(step.id))
  const steps = (found ? all.flatMap((step, i) => !fromTwilio.includes(step.id) ? [step] : i === first ? found : []) : all).map(step => ({ ...step, text: readable(step.text), ...(step.next ? { next: readable(step.next) } : {}) }))
  return { setup, error, steps, check, checking, checkedAt, forget: () => { setFound(null); setCheckedAt(null); asked.current = false } }
}

/** What keeps every call from the phones; a trial account or a number nobody has tried does not. */
const needed = ['online', 'account', 'key', 'active', 'address']
export function standing({ ringsNow }: CallSetup, steps: Step[]): 'off' | 'unready' | 'closed' | 'rings' {
  if (steps.find(step => step.id === 'phones')?.state !== 'done') return 'off'
  if (steps.some(step => needed.includes(step.id) && step.state === 'todo')) return 'unready'
  return ringsNow ? 'rings' : 'closed'
}

/** The form as it is being filled in: numbers and limits as typed. */
export type Draft = Omit<Ringing, 'limits'> & { phones: string[]; onCall: string; limits: Record<Limit, string> }
const typed = (limits: Record<Limit, number>) => ({ atOnce: String(limits.atOnce), minutes: String(limits.minutes), perDay: String(limits.perDay) })
export function draftOf({ voice, defaults }: CallSetup): Draft {
  return voice ? { phones: voice.phones.length ? voice.phones.map(shownNumber) : [''], mode: voice.mode, screen: voice.screen, hours: voice.hours, outside: voice.outside, onCall: voice.onCall ? shownNumber(voice.onCall) : '', limits: typed(voice.limits) }
    // Without the question a mobile's voicemail takes the call, so a new setup starts with it on.
    : { phones: [''], mode: defaults.mode, screen: true, hours: [], outside: defaults.outside, onCall: '', limits: typed(defaults.limits) }
}
export const suggested = (draft: Draft, { mode, screen, hours, outside, limits }: Proposal): Draft => ({ ...draft, mode, screen, hours, outside, limits: typed(limits) })
/** The phones as they are saved, read next to the business number customers call. */
export const payloadOf = (d: Draft, number: string) => ({ phones: d.phones.map(phone => typedPhone(phone, number)), mode: d.mode, screen: d.screen, hours: d.hours, outside: d.hours.length ? d.outside : 'message', ...(d.hours.length && d.outside === 'onCall' ? { onCall: typedPhone(d.onCall, number) } : {}), limits: { atOnce: Number(d.limits.atOnce), minutes: Number(d.limits.minutes), perDay: Number(d.limits.perDay) } })

const refusal = (field: string, message: string): Failure => ({ code: 'INPUT', message, details: { field } })
/** What the page can tell before it asks the server, by the field it stands next to. */
export function mistake(d: Draft, number: string): Failure | null {
  const phones = d.phones.map(phone => typedPhone(phone, number)), own = 'This is your business number. The call would go round in a circle.'
  for (const [i, phone] of phones.entries()) {
    if (phone === number) return refusal(`phone ${i + 1}`, own)
    if (phones.indexOf(phone) < i) return refusal(`phone ${i + 1}`, 'This phone is already on the list.')
  }
  if (d.hours.length && d.outside === 'onCall' && typedPhone(d.onCall, number) === number) return refusal('the on-call phone', own)
  const wrong = d.hours.find(span => span.end <= span.start)
  return wrong ? refusal(`hours ${wrong.day}`, `${dayNames[wrong.day]} ends before it starts. For hours past midnight, end at 12:00 AM and add the rest to the next day.`) : null
}
/** The message for one field, as a sentence. */
export const fieldError = (error: Failure | null, field: string) => error && error.details?.field === field ? error.message.charAt(0).toUpperCase() + error.message.slice(1) : undefined

export const dayNames: Record<Span['day'], string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
export const week = Object.keys(dayNames) as Span['day'][]

export const modeWords = (mode: Ringing['mode']) => mode === 'together' ? 'All together' : 'One after another'
/** Hours that last to the end of the day end at 24:00, which a time field shows as 00:00. */
export const midnight = '24:00'
const spanWords = ({ start, end }: Span) => end === midnight ? `${ampm(start)} until midnight` : timeRange(start, end)
/** "Monday to Friday 8:00 AM – 5:00 PM, Saturday 9:00 AM until midnight". */
export function hoursWords(hours: Span[]) {
  if (!hours.length) return 'Every hour, every day'
  const runs: { first: Span['day']; last: Span['day']; times: string }[] = []
  for (const [i, day] of week.entries()) {
    const times = hours.filter(h => h.day === day).sort((a, b) => a.start.localeCompare(b.start)).map(spanWords).join(' and '), run = runs.at(-1)
    if (!times) continue
    if (run && run.times === times && run.last === week[i - 1]) run.last = day
    else runs.push({ first: day, last: day, times })
  }
  return runs.map(run => `${dayNames[run.first]}${run.last === run.first ? '' : ` to ${dayNames[run.last]}`} ${run.times}`).join(', ')
}
export const outsideWords = ({ hours, outside }: Pick<Ringing, 'hours' | 'outside'>) => !hours.length ? 'Not used' : { message: 'Say we are closed and list the call', ring: 'Ring the same phones', onCall: 'Ring one on-call phone' }[outside]
export const limitsWords = (limits: Record<Limit, number | string>) => `${limits.atOnce} at once, ${limits.minutes} minutes each, ${limits.perDay} a day`

/** What the owner approves, naming every phone that will ring. */
export function approvalWords(d: Draft, number: string) {
  const phones = d.phones.map(phone => shownNumber(typedPhone(phone, number))), last = phones.at(-1)
  const list = phones.length === 1 ? last : d.mode === 'together' ? `${phones.slice(0, -1).join(', ')} and ${last} together` : phones.join(', then ')
  const outside = !d.hours.length ? '' : { message: ' Outside our hours no phone rings.', ring: ' Outside our hours the same phones ring.', onCall: ` Outside our hours, ring ${shownNumber(typedPhone(d.onCall, number))}.` }[d.outside]
  return unbroken(`I approve: when somebody calls ${shownNumber(number)}, ring ${list}.${outside}`)
}

export const talked = (seconds: number) => seconds < 60 ? `${seconds} seconds` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`
