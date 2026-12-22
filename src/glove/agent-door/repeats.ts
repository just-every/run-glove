import { cents } from '../money'
import type { MailState } from '../mail'
import type { Row, State } from '../model'

// A call repeated with its own idempotency_key answers from the first one. An
// agent that lost the answer and asks again with a new key would record the
// payment or email the customer twice, because the door reads the record's
// version for it. These find the first one in the records.

export type Repeat = { code: string; message: string; next: string; id: string }
export type Delivery = Map<string, MailState>

const plain = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
/** The provider said this email did not reach the customer, so sending it again is not a second copy. */
const undelivered = new Set(['bounced', 'failed', 'rejected', 'rate_limited', 'development', 'suppressed'])

/** The same document revision, emailed since its price was approved. */
export function emailed(s: State, delivery: Delivery, kind: 'quote' | 'invoice', saved: Row): Repeat | undefined {
  const approvedAt = saved.revisions.at(-1).approval?.at
  const sent = s.messages.findLast(message => message.subjectId === saved.id && message.kind === kind && !!approvedAt && message.createdAt >= approvedAt && !undelivered.has(delivery.get(message.id)?.status ?? 'queued'))
  return sent && { code: 'already_sent', id: sent.id, message: `${saved.number} was already emailed to ${sent.to} at ${sent.createdAt}. Nothing was sent.`,
    next: 'Repeat with again true only when the customer asked for another copy or their address was corrected.' }
}

/** The same amount and method on the same invoice, with the same reference or recorded from a bank statement, whose reference is the bank's own words. */
export function recorded(s: State, saved: Row, args: Record<string, any>): Repeat | undefined {
  const alike = s.payments.filter(payment => payment.invoiceId === saved.id && payment.kind === 'payment' && payment.status !== 'failed' && payment.method === args.method
    && cents(payment.amount, 'amount') === cents(args.amount, 'amount'))
  const same = alike.find(payment => plain(payment.reference) === plain(args.reference))
  if (same) return { code: 'already_recorded', id: same.id, message: `${same.amount} by ${same.method} with the reference ${same.reference} is already recorded on ${saved.number}. Nothing was recorded.`,
    next: 'If the customer paid the same amount again, repeat with a reference that tells the two apart.' }
  const banked = alike.find(payment => payment.bankLine)
  return banked && { code: 'already_recorded', id: banked.id, message: `${banked.amount} received on ${banked.receivedOn} is already recorded on ${saved.number} from the bank statement. Nothing was recorded.`,
    next: 'A second transfer of the same amount has its own line on the statement: record it with glove.statement.record.' }
}
