import { branchIdOf } from './branches'
import type { Row, State } from './model'
import { addDays } from './recurrence'
import { partsCheck } from './stock'
import { localParts } from './time'

const openPurchaseOrder = (order: Row) => ['draft', 'sent', 'partly received'].includes(order.status)
type Access = 'confirmed' | 'awaiting' | 'reschedule'

/** AGENT-002: a live assessment of tomorrow's bookings in the selected branch. */
export function dispatchReadiness(s: State, branchId: string | null, at: string) {
  const timezone = s.branches.find(b => b.id === branchId)?.timezone ?? s.business[0]?.timezone ?? 'America/Chicago'
  const date = addDays(localParts(at, timezone).date, 1)
  const jobs = new Map(s.jobs.filter(j => !j.erasedAt && branchIdOf(s, j) === branchId).map(j => [j.id, j]))
  const visits = s.visits.filter(v => v.status === 'booked' && !v.erasedAt && v.local?.date === date && jobs.has(v.jobId))
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id))
  const vanChecks = new Map([...new Set(visits.map(v => v.technicianId).filter(Boolean))].map(id => [id, partsCheck({ ...s, visits }, id, date)]))
  const orders = s.purchaseOrders.filter(openPurchaseOrder)

  return { date, timezone, visits: visits.map(visit => {
    const job = jobs.get(visit.jobId)!
    const technician = s.technicians.find(t => t.id === visit.technicianId && t.active)
    const check = vanChecks.get(visit.technicianId)?.jobs.find(j => j.jobId === job.id)
    const shortParts = check?.parts.filter(p => !p.onBoard).map(({ serviceId, name, needed, unit }) => ({ serviceId, name, needed, unit })) ?? []
    const openOrders = orders.filter(order => order.jobId === job.id).map(({ number, status }) => ({ number, status }))
    const reply = visit.notice?.key && (visit.customerResponses ?? []).find((r: Row) => r.noticeKey === visit.notice.key)
    const access: Access = reply?.action === 'confirm' ? 'confirmed' : reply?.action === 'reschedule' ? 'reschedule' : 'awaiting'
    return {
      id: visit.id, jobId: job.id, number: job.number, title: job.title, start: visit.local.start,
      technician: technician?.name ?? null, access, shortParts, openOrders,
      ready: !!technician && access === 'confirmed' && !shortParts.length && !openOrders.length,
    }
  }) }
}

export type DispatchReadiness = ReturnType<typeof dispatchReadiness>
