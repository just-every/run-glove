import { sameSlot, type Booking } from '../glove/field-booking'
import { dateLabel, timeRange, type Rec } from './api'

// A display comparison can rule out a booking even when the phone
// retained too little to confirm it. Only captureBooking confirms it.
export function forBooking(slot: Booking | undefined, visit: Rec) {
  if (slot?.revision !== undefined && visit.assignments?.length && slot.revision !== visit.assignments.length) return false
  return !slot || sameSlot(slot, visit.local)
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
