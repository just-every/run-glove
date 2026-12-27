import type { Row } from './model'

export type Booking = { date: string; start: string; end: string; revision?: number }

export function sameSlot(slot: Booking, local?: Booking) {
  return !!local && slot.date === local.date && slot.start === local.start && slot.end === local.end
}

// FIELD-001: moves keep the visit ID. Only booking changes extend the
// assignment history, whereas every capture bumps the visit version.
export function captureBooking(visit: Row, technicianId: string, bookedFor?: Booking) {
  const history: Row[] = visit.assignments ?? []
  const revision = bookedFor?.revision
  // The first possible assignment must be the current one. Without hours,
  // any earlier assignment to this technician makes the item ambiguous.
  // With hours but no revision, only a repeat of that local slot does.
  const first = history.findIndex((entry, i) => entry.technicianId === technicianId &&
    (revision === undefined || revision === i + 1) && (bookedFor == null || sameSlot(bookedFor, entry.local)))
  if (first < 0) return { current: false, fields: {} }
  const current = first === history.length - 1 && (!bookedFor || sameSlot(bookedFor, visit.local))
  // Never invent a booking or revision that the phone did not retain.
  if (!bookedFor) return { current, fields: {} }
  const { date, start, end } = history[first].local
  return { current, fields: { bookedFor: { date, start, end, ...(revision !== undefined ? { revision } : {}) } } }
}
