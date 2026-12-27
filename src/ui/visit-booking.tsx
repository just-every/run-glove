import { dateLabel, timeRange, type Rec } from './api'

export type Booking = { date: string; start: string; end: string; revision?: number }

// Only booking changes extend the assignment history. The visit version also
// changes when evidence lands, and a move can restore the exact same hours.
export function forBooking(slot: Booking | undefined, visit: Rec) {
  if (slot?.revision !== undefined && visit.assignments?.length && slot.revision !== visit.assignments.length) return false
  return !slot || (slot.date === visit.local.date && slot.start === visit.local.start && slot.end === visit.local.end)
}

export function bookingRevision(visit: Rec) {
  return `Booking revision ${visit.assignments?.length || 'unknown'}`
}

/** Describe the booking retained with the item, even if the visit has since
 * changed or left this phone. Never fill gaps from today's schedule. */
export function RecordedBooking({ slot, visit }: { slot?: Booking; visit?: Rec }) {
  if (!slot) return <strong>Original booking unknown</strong>
  const earlier = visit && !forBooking(slot, visit)
  return <>
    <strong>{earlier ? 'Earlier booking' : 'Booking'} revision {slot.revision ?? 'unknown'}</strong>
    <br />{dateLabel(slot.date, 'short')}, {timeRange(slot.start, slot.end)}
  </>
}
