import type { Handler } from './commands/types'
import { allow } from './access'
import { bump, event, expectVersion, fail, find, oneOf, type Row, type State } from './model'
import { addDays } from './recurrence'
import { partsCheck } from './stock'
import { localParts } from './time'

const accessStates = ['confirmed', 'awaiting reply'] as const

export const readinessCommands: Handler = async (c, type, p) => {
  if (type !== 'visit.recordAccess') return undefined
  allow(c.actor, type)
  const visit = find(c.s, 'visits', p.visitId)
  expectVersion(visit, p.version)
  if (visit.status !== 'booked' || visit.startAt <= c.now) fail('VISIT_STATE', 'Choose a future booked visit.', null, 409)
  const status = oneOf(p.status, accessStates, 'status')
  const access = {
    status, at: c.now, by: { id: c.actor.id, name: c.actor.name, role: c.actor.role },
    // Every reschedule appends an assignment, even a change to the arrival window alone.
    assignmentCount: visit.assignments?.length ?? 0,
  }
  const saved = bump(c.s, 'visits', visit, { access })
  event(c, { jobId: visit.jobId, subjectKind: 'visit', subjectId: visit.id, kind: 'visit.accessRecorded', summary: `${c.actor.name} recorded site access as ${status}`, data: access })
  return { id: saved.id, version: saved.version, access }
}

/** A day-before check of recorded access and parts. An open order is a lead
 * for the dispatcher; only counted stock on the van can cover a shortage. */
export function dispatchReadiness(s: State, timezone: string, at: string) {
  const date = addDays(localParts(at, timezone).date, 1)
  const jobs = new Map(s.jobs.map(job => [job.id, job]))
  const technicians = new Map(s.technicians.map(tech => [tech.id, tech]))
  const visits = s.visits.filter(v => v.local?.date === date && ['booked', 'arrived'].includes(v.status) && jobs.has(v.jobId))
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id))
  const allocations = new Map([...new Set<string>(visits.map(v => v.technicianId).filter(Boolean))].map(id => {
    const check = partsCheck({ ...s, visits }, id, date)
    return [id, new Map(check.jobs.map(job => [job.jobId, job.parts]))]
  }))
  return {
    date, timezone,
    visits: visits.map(visit => {
      const job = jobs.get(visit.jobId)!
      const technician = technicians.get(visit.technicianId)
      const parts = (allocations.get(visit.technicianId)?.get(job.id) ?? []).filter(part => !part.onBoard)
      const short = new Set(parts.map(part => part.serviceId))
      const orders = s.purchaseOrders.filter(o => o.jobId === job.id && ['draft', 'sent', 'partly received'].includes(o.status)
        && o.lines.some((line: Row) => short.has(line.serviceId) && Number(line.received) < Number(line.quantity)))
        .map(o => ({ id: o.id, number: String(o.number), status: String(o.status) }))
      const access = visit.access
      const status: typeof accessStates[number] | 'unrecorded' =
        access?.assignmentCount === (visit.assignments?.length ?? 0) ? access.status : 'unrecorded'
      return {
        id: visit.id, version: visit.version, jobId: job.id, number: String(job.number), title: String(job.title),
        start: String(visit.local.start), technician: technician ? { name: String(technician.name), active: technician.active === true } : null,
        access: status, canRecordAccess: visit.status === 'booked' && visit.startAt > at, parts, orders,
        ready: technician?.active === true && status === 'confirmed' && parts.length === 0,
      }
    }),
  }
}

export type DispatchReadiness = ReturnType<typeof dispatchReadiness>
