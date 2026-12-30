import { ianaZone } from './calendar-zones'
import { addDays } from './recurrence'
import { instant, localParts, startOfDay } from './time'

// DISP-004: busy time read from a technician's calendar feed (the secret iCal
// address Google Calendar, Outlook and most calendars publish). Only start and
// end are kept, never titles. An event marked free (TRANSP:TRANSPARENT) or
// cancelled is not busy. Times in UTC (Z) or with a TZID are exact; floating
// times and all-day dates are read in the business time zone (an all-day event
// is busy from its date's midnight to its end date's midnight, on every repeat,
// also when daylight saving makes a day 23 or 25 hours long). A DAILY or
// WEEKLY rule (INTERVAL, COUNT, UNTIL, BYDAY, WKST) is expanded however long ago
// it began, without the dates the calendar cancelled or moved (EXDATE,
// RECURRENCE-ID); any other rule is read as its first occurrence only and
// counted in `unexpanded`.

export type Busy = { start: string; end: string }
type Prop = { prop: string; value: string }
type Event = Record<string, Prop[]>
/** A property's moment: the instant, and the wall clock it was written in. */
type Moment = { at: number; date: string; time: string; zone: string; allDay: boolean }
const DAY = 86_400_000, MAX_SPANS = 2000
const weekdays = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const midnight = (date: string, zone: string) => Date.parse(startOfDay(date, zone, 'DTSTART'))

/** The instant of a wall-clock time. One the clocks skip keeps the offset from before the change (RFC 5545 3.3.5): 2:30 is then 3:30. */
function wallClock(date: string, time: string, zone: string): number {
  try { return Date.parse(instant(date, time, zone, 'DTSTART')) } catch {
    const wall = Date.parse(`${date}T${time}:00Z`), before = localParts(new Date(wall - DAY).toISOString(), zone)
    return wall - (Date.parse(`${before.date}T${before.time}:00Z`) - (wall - DAY))
  }
}

function when({ prop, value }: Prop, zone: string): Moment | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(value)
  if (!m) return null
  const date = `${m[1]}-${m[2]}-${m[3]}`
  if (!m[4]) return { at: midnight(date, zone), date, time: '00:00', zone, allDay: true }
  const time = `${m[4]}:${m[5]}`, tzid = /;TZID=("?)([^;:"]+)\1/.exec(prop)?.[2]
  if (m[7]) return { at: Date.parse(`${date}T${time}:${m[6]}Z`), date, time, zone: 'UTC', allDay: false }
  const own = tzid ? ianaZone(tzid) : zone
  try { return { at: wallClock(date, time, own), date, time, zone: own, allDay: false } } catch { return null }
}

/** Every date a property lists: EXDATE and RDATE hold several, on one line or more. */
const listed = (props: Prop[] | undefined, zone: string) => (props ?? []).flatMap(p => p.value.split(',').flatMap(value => when({ ...p, value }, zone)?.at ?? []))

/** How long an event lasts: to DTEND, for DURATION, or the one day of an all-day date. */
function lengthOf(e: Event, start: Moment, zone: string): { ms: number; days: number } {
  const end = e.DTEND ? when(e.DTEND[0], zone) : null
  const p = end ? null : /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(e.DURATION?.[0].value ?? '')?.slice(1).map(n => Number(n ?? 0))
  const ms = end ? end.at - start.at : p ? (((p[0] * 7 + p[1]) * 24 + p[2]) * 60 + p[3]) * 60_000 + p[4] * 1000 : start.allDay ? DAY : 0
  return { ms, days: start.allDay && (!end || end.allDay) ? Math.round(ms / DAY) : 0 }
}

/** Starts of a DAILY or WEEKLY rule in (after, before). The rule is a cycle of days, so the walk begins at the asked window, not at a first date that may be decades back. */
function repeats(rule: Record<string, string>, first: Moment, after: number, before: number): number[] {
  const interval = Math.max(1, Math.floor(Number(rule.INTERVAL)) || 1), count = rule.COUNT ? Number(rule.COUNT) : Infinity
  const last = rule.UNTIL ? when({ prop: 'UNTIL', value: rule.UNTIL }, first.zone) : null
  const until = !last ? Infinity : last.allDay && !first.allDay ? midnight(addDays(last.date, 1), first.zone) - 1 : last.at
  const base = Date.parse(`${first.date}T00:00:00Z`) / DAY, weekday = (day: number) => new Date(day * DAY).getUTCDay()
  const byDay = (rule.BYDAY ?? '').split(',').map(d => weekdays.indexOf(d.slice(-2))).filter(d => d >= 0)
  // Which days of a cycle count. Weeks begin on WKST (Monday unless given), so "every two weeks on Monday and Friday" keeps both in one week.
  const weekly = rule.FREQ === 'WEEKLY', weekStart = Math.max(0, weekdays.indexOf(rule.WKST ?? 'MO'))
  const origin = weekly ? base - (weekday(base) - weekStart + 7) % 7 : base
  const cycle = interval * (weekly || byDay.length ? 7 : 1)
  const days = weekly ? [...new Set((byDay.length ? byDay : [weekday(base)]).map(d => (d - weekStart + 7) % 7))].sort((a, b) => a - b)
    : byDay.length ? [0, 1, 2, 3, 4, 5, 6].map(k => k * interval).filter(k => byDay.includes(weekday(base + k))) : [0]
  const early = days.filter(d => origin + d < base).length, starts: number[] = []
  // Two days to spare on both sides cover every zone offset.
  for (let c = Math.max(0, Math.floor((after / DAY - 2 - origin) / cycle)); origin + c * cycle < before / DAY + 2; c++) {
    for (const [i, d] of days.entries()) {
      const day = origin + c * cycle + d
      if (day < base) continue
      if (c * days.length + i - early >= count) return starts
      const date = new Date(day * DAY).toISOString().slice(0, 10), t = first.allDay ? midnight(date, first.zone) : wallClock(date, first.time, first.zone)
      if (t > until || t >= before) return starts
      if (t > after) starts.push(t)
    }
  }
  return starts
}

/** The feed's events. A part inside one, such as its alarm, is not read. */
function eventsIn(ics: string): Event[] {
  const events: Event[] = []
  let event: Event | null = null, inside = 0
  for (const line of ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (line === 'BEGIN:VEVENT') { event = {}; inside = 0; continue }
    if (!event) continue
    if (line === 'END:VEVENT') { events.push(event); event = null; continue }
    if (line.startsWith('BEGIN:')) inside++
    else if (line.startsWith('END:')) inside--
    const colon = line.indexOf(':')
    if (inside || colon < 0) continue
    const prop = line.slice(0, colon)
    ;(event[prop.split(';')[0].toUpperCase()] ??= []).push({ prop, value: line.slice(colon + 1).trim() })
  }
  return events
}

/** At most MAX_SPANS rows, never by dropping one: overlapping spans become one, then those with the shortest breaks between them. */
function fitted(busy: Busy[]): Busy[] {
  for (let gap = 0; busy.length > MAX_SPANS; gap += 15 * 60_000) {
    const out: Busy[] = []
    for (const b of busy) {
      const last = out.at(-1)
      if (!last || Date.parse(b.start) > Date.parse(last.end) + gap) out.push({ ...b })
      else if (b.end > last.end) last.end = b.end
    }
    busy = out
  }
  return busy
}

/** Busy spans overlapping [from, to), sorted, from the feed's text. */
export function busyFrom(ics: string, zone: string, from: string, to: string) {
  const events = eventsIn(ics), after = Date.parse(from), before = Date.parse(to), busy: Busy[] = []
  // One repeat a person moved or cancelled is an event of its own; the series leaves that date out.
  const changed = new Map<string, number[]>()
  for (const e of events) if (e.UID && e['RECURRENCE-ID']) changed.set(e.UID[0].value, [...changed.get(e.UID[0].value) ?? [], ...listed(e['RECURRENCE-ID'], zone)])
  let unexpanded = 0
  for (const e of events) {
    if (e.TRANSP?.[0].value === 'TRANSPARENT' || e.STATUS?.[0].value === 'CANCELLED' || !e.DTSTART) continue
    const start = when(e.DTSTART[0], zone)
    if (!start) continue
    const { ms, days } = lengthOf(e, start, zone)
    if (ms <= 0) continue
    const endOf = (t: number) => days ? midnight(addDays(localParts(new Date(t).toISOString(), zone).date, days), zone) : t + ms
    const rule = e.RRULE ? Object.fromEntries(e.RRULE[0].value.split(';').map(p => p.split('='))) : null
    const expand = rule && ['DAILY', 'WEEKLY'].includes(rule.FREQ)
    if (rule && !expand) unexpanded++
    const out = new Set([...listed(e.EXDATE, zone), ...e['RECURRENCE-ID'] ? [] : changed.get(e.UID?.[0].value) ?? []])
    // A 25-hour day can end an hour later than the length says.
    const starts = new Set([...expand ? repeats(rule, start, after - ms - DAY, before) : [start.at], ...listed(e.RDATE, zone)])
    for (const t of starts) if (!out.has(t) && t < before && endOf(t) > after) busy.push({ start: new Date(t).toISOString(), end: new Date(endOf(t)).toISOString() })
  }
  busy.sort((a, b) => a.start.localeCompare(b.start))
  return { busy: fitted(busy), unexpanded }
}
