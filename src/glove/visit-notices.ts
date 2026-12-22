import type { Context, Row, State } from './model'
import { endedReason } from './recurrence'

/** Address-free visit intent; older schedules are superseded before any send. */
export function visitNotices(c: Context, before: State) {
  for (const visit of c.s.visits) {
    const old = before.visits.find(v => v.id === visit.id)
    const moved = old && (old.startAt !== visit.startAt || old.endAt !== visit.endAt || old.technicianId !== visit.technicianId
      || old.arrivalWindow?.start !== visit.arrivalWindow?.start || old.arrivalWindow?.end !== visit.arrivalWindow?.end)
    const kind = visit.status === 'cancelled' && old?.status !== 'cancelled' ? 'cancelled' : !old ? 'confirmation' : moved ? 'moved' : null
    if (!kind) continue
    // A series end is told once, by the series. The visits it took away keep no notice of their own, so a
    // version that does not know the series told it has nothing to send either.
    if (kind === 'cancelled' && visit.cancelled.reason.startsWith(endedReason)) { visit.notice = null; continue }
    // Adding a note is part of the existing audited visit command.
    visit.notice = { kind, at: c.now, key: c.commandId, startAt: visit.startAt, arrivalWindow: visit.arrivalWindow ?? null }
  }
}

export function matchesVisitNotice(message: Row, visit: Row) {
  // Older texts have only the time and technician snapshot. Keep them valid
  // for unchanged legacy notices, whose arrival window was not versioned.
  const matchesNotice = message.visitNoticeKey === undefined
    ? !Object.hasOwn(visit.notice ?? {}, 'arrivalWindow')
    : message.visitNoticeKey === (visit.notice?.key ?? null)
  return matchesNotice && message.visitStartAt === visit.startAt && message.visitEndAt === visit.endAt
    && message.visitTechnicianId === visit.technicianId
}
