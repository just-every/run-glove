import { days } from '../eligibility'
import type { Row } from '../model'
import { localParts } from '../time'

// COMM-009: the owner's saved call settings and what follows from them. A
// setup saved before a setting existed keeps ringing as it did: phones in
// order, at every hour, whoever picks up has the call.

export type Hours = { day: (typeof days)[number]; start: string; end: string }[]
export const defaults = { mode: 'order', outside: 'message', limits: { atOnce: 5, minutes: 60, perDay: 100 } } as const
export const bounds = { atOnce: [1, 20], minutes: [5, 240], perDay: [10, 2000] } as const
export const limitsOf = (voice: Row['voice']): { atOnce: number; minutes: number; perDay: number } => ({ ...defaults.limits, ...voice?.limits })

/** The number that rings through: the one connected for calls, else the one connected for texts. */
export type Line = { accountSid: string; number: string; origin: string; connectionId: string; forTexts: boolean }
export function lineOf(b: Row | null | undefined): Line | null {
  if (b?.phoneLine) return { accountSid: b.phoneLine.accountSid, number: b.phoneLine.number, origin: b.phoneLine.origin, connectionId: b.phoneLine.connectionId, forTexts: false }
  return b?.sms ? { accountSid: b.sms.accountSid, number: b.sms.fromNumber, origin: b.sms.origin, connectionId: b.sms.connectionId, forTexts: true } : null
}
/** The stored key that signs this number's calls. */
export const keySql = (line: Line) => line.forTexts ? "SELECT value FROM glove_provider_keys WHERE provider='sms'" : 'SELECT value FROM glove_phone_line_keys WHERE id=1'
export const lineKey = async (db: D1Database, line: Line) => (await db.prepare(keySql(line)).first<{ value: string }>())?.value ?? null

/** Whether the firm takes calls at this moment. No hours means every hour. */
export function isOpen(voice: Row['voice'], timezone: string, now: string) {
  const hours: Hours = voice?.hours ?? []
  if (!hours.length) return true
  const { date, time } = localParts(now, timezone), day = days[new Date(`${date}T00:00:00Z`).getUTCDay()]
  return hours.some(h => h.day === day && h.start <= time && time < h.end)
}

/** What one call does: `open` rings the firm's phones, `onCall` one phone outside hours, `none` rings nothing. */
export type Plan = 'open' | 'onCall' | 'none'
export function planOf(voice: Row['voice'], timezone: string, now: string): Plan {
  if (isOpen(voice, timezone, now)) return 'open'
  const outside = voice.outside ?? defaults.outside
  return outside === 'ring' ? 'open' : outside === 'onCall' && voice.onCall ? 'onCall' : 'none'
}
/** The phones rung one step after another; phones in one step ring together. Only saved numbers appear here.
 * The provider stops every other phone as soon as one picks up, and a switched-off mobile's voicemail picks up at
 * once. With the press-1 question Glove notices, so phones that ring together then get their turn one by one. */
export function routeOf(voice: Row['voice'], plan: Plan): string[][] {
  if (!voice?.phones || plan === 'none') return []
  if (plan === 'onCall') return voice.onCall ? [[voice.onCall]] : []
  const single = voice.phones.map((phone: string) => [phone]), together = voice.mode === 'together' && voice.phones.length > 1
  return [...(together ? [voice.phones] : []), ...(!together || voice.screen ? single : []), ...(voice.forward ? [[voice.forward]] : [])]
}
/** The step after this one. Phones that all rang out together are not rung again one by one. */
export const stepAfter = (route: string[][], step: number, pickedUp: boolean) => {
  const group = route[step]?.length ?? 1, repeats = group > 1 && route[step + 1]?.[0] === route[step][0]
  return step + 1 + (repeats && !pickedUp ? group : 0)
}

/** How long a step may stay silent before nobody can still be ringing. */
const silence = 90_000, talkMargin = 5 * 60_000
/** Where a call stands. The provider can leave out its last word when the caller hangs up first, so time settles the rest. */
export function standing(call: Row, now: string): 'ringing' | 'talking' | 'answered' | 'missed' {
  if (call.outcome !== 'ringing') return call.outcome
  const at = Date.parse(now)
  if (call.takenAt) return at > Date.parse(call.takenAt) + (call.maxMinutes ?? bounds.minutes[1]) * 60_000 + talkMargin ? 'answered' : 'talking'
  return at > Date.parse(call.progressAt ?? call.createdAt) + silence ? 'missed' : 'ringing'
}
