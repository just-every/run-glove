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

/** A day-before check of recorded access, booking replies and parts. */
export function dispatchReadiness(s: State, timezone: string, at: string) {
  const date = addDays(localParts(at, timezone).date, 1)
  const jobs = new Map(s.jobs.filter(job => !job.erasedAt).map(job => [job.id, job]))
  const technicians = new Map(s.technicians.map(tech => [tech.id, tech]))
  const visits = s.visits.filter(v => v.local?.date === date && v.status === 'booked' && !v.erasedAt && jobs.has(v.jobId))
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id))
  const allocations = new Map([...new Set<string>(visits.map(v => v.technicianId).filter(Boolean))].map(id => {
    const check = partsCheck({ ...s, visits }, id, date)
    return [id, new Map(check.jobs.map(job => [job.jobId, job.parts]))]
  }))
  const orders = s.purchaseOrders.filter(o => ['draft', 'sent', 'partly received'].includes(o.status))
  return {
    date, timezone,
    visits: visits.map(visit => {
      const job = jobs.get(visit.jobId)!
      const technician = technicians.get(visit.technicianId)
      const shortParts = (allocations.get(visit.technicianId)?.get(job.id) ?? []).filter(p => !p.onBoard)
        .map(({ serviceId, name, needed, unit }) => ({ serviceId, name, needed, unit }))
      const openOrders = orders.filter(o => o.jobId === job.id).map(({ number, status }) => ({ number: String(number), status: String(status) }))
      const latest = visit.access
      const access: typeof accessStates[number] | 'unrecorded' =
        latest?.assignmentCount === (visit.assignments?.length ?? 0) ? latest.status : 'unrecorded'
      const reply = visit.notice?.key && (visit.customerResponses ?? []).find((r: Row) => r.noticeKey === visit.notice.key)
      const bookingResponse = reply?.action === 'confirm' ? 'confirmed' : reply?.action === 'reschedule' ? 'reschedule' : null
      return {
        id: visit.id, version: visit.version, jobId: job.id, number: String(job.number), title: String(job.title),
        start: String(visit.local.start), technician: technician ? { name: String(technician.name), active: technician.active === true } : null,
        access, bookingResponse, shortParts, openOrders,
        ready: technician?.active === true && access === 'confirmed' && bookingResponse !== 'reschedule' && !shortParts.length && !openOrders.length,
      }
    }),
  }
}

export type DispatchReadiness = ReturnType<typeof dispatchReadiness>
