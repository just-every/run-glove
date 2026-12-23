import { bookingHash, offeredJob } from '../booking-offers'
import type { Handler } from '../commands/types'
import { bump, event, expectVersion, fail, find } from '../model'
import { queueSms } from '../sms-delivery'
import { owner } from '../sms-shared'

/** COMM-028: the owner's one explicit booking text to a missed caller who agreed to texts. Glove never sends it by itself. */
export const voiceTextBack: Handler = async (c, type, p, db) => {
  if (type !== 'voice.textBack') return undefined
  owner(c)
  if (c.actor.reminderRun) fail('FORBIDDEN', 'A scheduled pass cannot configure or send call replies.', null, 403)
  const call = find(c.s, 'conversations', p.callId); expectVersion(call, p.version)
  if (call.provider !== 'twilio' || call.outcome !== 'missed' || call.textBack || !call.customerId) fail('CALL_STATE', 'Choose an unreplied missed call with one known customer.')
  const customer = find(c.s, 'customers', call.customerId)
  if (customer.phone !== call.caller) fail('SMS_CONSENT', 'The caller no longer matches the current customer number.')
  const offer = find(c.s, 'bookingOffers', p.offerId)
  if (offer.customerId !== customer.id || offer.revokedAt || offer.usedAt || offer.expiresAt <= c.now || offer.offeredBy?.id !== c.actor.id) fail('BOOKING_LINK', 'Choose your current booking offer for this customer.')
  offeredJob(c, offer)
  if (typeof p.token !== 'string' || !/^glb_[A-Za-z0-9_-]{43}$/.test(p.token) || !await db.prepare('SELECT 1 AS ok FROM glove_booking_secrets WHERE link_id=? AND hash=?').bind(offer.id, bookingHash(p.token)).first()) fail('BOOKING_LINK', 'Use the original booking offer credential.')
  const message = queueSms(c, { kind: 'missedCall', subjectKind: 'customer', subjectId: customer.id, customerId: customer.id, jobId: offer.jobId, to: call.caller, text: `Sorry we missed your call. Choose a service time: ${c.origin}/book#token=${p.token}`, label: 'the missed-call booking reply' })
  message.voiceCallId = call.id; message.bookingOfferId = offer.id
  event(c, { jobId: offer.jobId, subjectKind: 'conversation', subjectId: call.id, kind: 'voice.textBack', summary: `Owner explicitly requested one missed-call booking text for ${call.providerCallId}; delivery is not confirmed`, data: { customerId: customer.id, messageId: message.id, providerCallId: call.providerCallId, bookingOfferId: offer.id } })
  return bump(c.s, 'conversations', call, { textBack: message.id })
}
