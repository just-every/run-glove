import { conflicts, delayedSlot, moveSlot, overrunFreeAt, slotDuration, type Slot } from './commands/dispatch'
import { branchIdOf } from './branches'
import { days } from './eligibility'
import { backorderParts, stockAtSlot, stockSource, stockSources } from './stock'
import type { Actor, Context, Row, State } from './model'

// AGENT-003, AGENT-010 (ct approved 19 October 2026 as pattern-1 DONE): the delay watch
// over today's signals. A booked visit not yet arrived is at risk when its
// technician is still on an earlier visit after that visit's booked end (a
// running job timer, or arrival without completion): Glove expects them free
// at now plus the overrun so far, at least 15 minutes, and flags their later
// visits that day starting before then. A visit is also at risk when a
// purchase order for its job is not fully received, and gets a stocked
// alternative when the parts and a slot are available. For an overrun, the watch
// offers each other active technician in the job's branch free at the same
// planned time (skills, areas, time off and calendars checked; cancelled
// visits free their slots), then the same technician later the same day
// inside the visit's arrival window. A move that keeps the planned time, or
// stays inside the arrival window, changes no promise to the customer; any
// other move is labelled "customer not yet asked" (COMM-002/COMM-005 carry the
// customer's confirmation by reply; DISP-005, DISP-012 adds technician locations).

const minute = 60_000
export type Option = { technicianId: string; date: string; start: string; end: string; customer: 'unchanged' | 'customer not yet asked'; note: string; stock?: ReturnType<typeof stockSource> }
export type Risk = { visitId: string; version: number; jobId: string; number: string; technicianId: string; startAt: string; reasons: string[]; options: Option[]; backorder?: true }

const hhmm = (zone: string, iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
const minutesAt = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const later = (t: string, minutes: number) => { const m = minutesAt(t) + minutes; return m >= 24 * 60 ? null : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
const span = (v: Row) => slotDuration(v) / minute

/** Where a visit could go instead, at an instant offset in minutes from its current slot. */
function candidate(visit: Row, technicianId: string, shift: number): Slot | null {
  const start = later(visit.local.start, shift), end = start && later(start, span(visit))
  if (!start || !end) return null
  return { technicianId, startAt: new Date(Date.parse(visit.startAt) + shift * minute).toISOString(), endAt: new Date(Date.parse(visit.endAt) + shift * minute).toISOString(), local: { ...visit.local, start, end } }
}

/** No conflict at all for this slot; a refusal (another branch, a refused area) means not feasible. */
function feasible(c: Context, job: Row, next: Slot | null, visit: Row) {
  if (!next) return false
  try { return !conflicts(c, job, next, visit).length } catch { return false }
}

function stockedOption(c: Context, job: Row, visit: Row, need: Map<string, number>): Option | undefined {
  const { s } = c, original = visit.local, branch = branchIdOf(s, job)
  const technicians = s.technicians.filter(t => t.active && (t.branchId ?? null) === branch).map(tech => ({ tech, sources: stockSources(s, tech, need) })).filter(t => t.sources.length)
  const at = (date: string, start: string, end: string, { tech, sources }: typeof technicians[number]): Option | undefined => {
    try {
      const { next, customer } = moveSlot(c, visit, { technicianId: tech.id, date, start, end })
      if (slotDuration(next) !== slotDuration(visit) || !feasible(c, job, next, visit) || delayedSlot(c, next, visit)) return
      const source = sources.find(l => l.kind === 'van' && stockAtSlot(s, l, job, next, need)) ?? sources.find(l => l.kind === 'warehouse')
      if (!source) return
      return { technicianId: tech.id, date, start, end, customer, stock: stockSource(source), note: source.kind === 'van' ? `Parts on ${source.name}.` : `Parts available for pickup at ${source.name}.` }
    } catch { return }
  }
  const best = (options: Option[]) => options.sort((a, b) => a.start.localeCompare(b.start) || Number(b.stock?.kind === 'van') - Number(a.stock?.kind === 'van') || Number(b.technicianId === visit.technicianId) - Number(a.technicianId === visit.technicianId))[0]
  const sameTime = best(technicians.filter(t => t.tech.id !== visit.technicianId).flatMap(t => at(original.date, original.start, original.end, t) ?? []))
  if (sameTime) return sameTime

  const duration = span(visit), originalDay = Date.parse(`${original.date}T00:00:00Z`)
  for (let offset = 0; offset <= 7; offset++) {
    const day = new Date(originalDay + offset * 86_400_000), date = day.toISOString().slice(0, 10)
    const options: Option[] = []
    for (const t of technicians) {
      const hours: { start: string; end: string }[] = t.tech.hours?.length ? t.tech.hours.filter((h: Row) => h.day === days[day.getUTCDay()]) : [{ start: '08:00', end: '18:00' }]
      for (const hoursSpan of hours) {
        const begin = Math.max(minutesAt(hoursSpan.start), offset ? 0 : minutesAt(original.start) + 1)
        for (let m = Math.ceil(begin / 15) * 15; m + duration <= minutesAt(hoursSpan.end); m += 15) {
          const start = later('00:00', m)!, end = later(start, duration)!
          const option = at(date, start, end, t)
          if (option) { options.push(option); break }
        }
      }
    }
    if (options.length) return best(options)
  }
}

export function delayWatch(s: State, actor: Actor, now: string): Risk[] {
  const c = { s, actor, now, events: [], files: [], sql: [], commandId: 'delay-watch' } as unknown as Context
  const at = Date.parse(now), risks = new Map<string, Risk>()
  const add = (v: Row, reason: string) => {
    const job = s.jobs.find(j => j.id === v.jobId)!
    const r: Risk = risks.get(v.id) ?? { visitId: v.id, version: v.version, jobId: v.jobId, number: job.number, technicianId: v.technicianId, startAt: v.startAt, reasons: [], options: [] }
    r.reasons.push(reason); risks.set(v.id, r)
    return r
  }
  const upcoming = (v: Row) => v.status === 'booked' && !v.arrival
  for (const e of s.visits) {
    const free = overrunFreeAt(s, e, at)
    if (free === null) continue
    const overrun = (at - Date.parse(e.endAt)) / minute
    const tech = s.technicians.find(t => t.id === e.technicianId)!, earlier = s.jobs.find(j => j.id === e.jobId)!
    for (const v of s.visits.filter(x => x.technicianId === e.technicianId && x.id !== e.id && upcoming(x) && x.local.date === e.local.date && x.startAt >= e.endAt && Date.parse(x.startAt) < free)) {
      const zone = v.local.timezone, r = add(v, `${tech.name} is still on ${earlier.number}, ${Math.round(overrun)} min past its booked end; expected free about ${hhmm(zone, new Date(free).toISOString())}.`)
      const job = s.jobs.find(j => j.id === v.jobId)!
      for (const other of s.technicians.filter(t => t.active && t.id !== v.technicianId)) {
        if (feasible(c, job, candidate(v, other.id, 0), v)) r.options.push({ technicianId: other.id, date: v.local.date, start: v.local.start, end: v.local.end, customer: 'unchanged', note: `${other.name} is free at the same time.` })
      }
      const shift = (Math.ceil(free / (15 * minute)) * 15 * minute - Date.parse(v.startAt)) / minute, own = candidate(v, v.technicianId, shift)
      const inside = own && v.arrivalWindow && own.local.start >= v.arrivalWindow.start && own.local.start <= v.arrivalWindow.end
      if (own && feasible(c, job, own, v)) r.options.push({ technicianId: v.technicianId, date: own.local.date, start: own.local.start, end: own.local.end, customer: inside ? 'unchanged' : 'customer not yet asked', note: inside ? `${tech.name} later, inside the arrival window.` : `${tech.name} later; outside any promised window.` })
    }
  }
  const byJob = new Map<string, Row[]>()
  for (const po of s.purchaseOrders.filter(p => p.jobId && p.status !== 'received')) {
    const orders = byJob.get(po.jobId) ?? []
    orders.push(po)
    byJob.set(po.jobId, orders)
  }
  for (const v of s.visits.filter(x => byJob.has(x.jobId) && upcoming(x) && Date.parse(x.startAt) >= at)) {
    const orders = byJob.get(v.jobId)!
    const job = s.jobs.find(j => j.id === v.jobId)!
    const need = backorderParts(s, job, orders)
    const tech = s.technicians.find(t => t.id === v.technicianId)!
    const approved = s.proposals.find(p => p.kind === 'move' && p.status === 'approved' && p.stock && p.visitId === v.id && p.visitVersion + 1 === v.version)
    const current = { technicianId: v.technicianId, startAt: v.startAt, local: v.local }
    const covered = approved && !risks.has(v.id) && stockSources(s, tech, need).find(l => l.id === approved.stock.locationId && l.kind === approved.stock.kind && stockAtSlot(s, l, job, current, need))
    const option = !covered && job.status === 'open' && !v.crew && need.size ? stockedOption(c, job, v, need) : undefined
    for (const po of orders) {
      const risk = add(v, `${po.number} from ${po.supplier} is ${po.status}${option || covered ? '.' : "; reschedule once the parts' arrival is known."}`)
      risk.backorder = true
      risk.options = option ? [option] : []
    }
    if (covered) add(v, `Approved stocked slot backed by ${covered.name}.`)
  }
  return [...risks.values()].sort((a, b) => a.startAt.localeCompare(b.startAt))
}
