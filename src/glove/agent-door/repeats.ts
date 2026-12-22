import { cents } from '../money'
import type { MailState } from '../mail'
import type { Row, State } from '../model'

// A call repeated with its own idempotency_key answers from the first one. An
// agent that lost the answer and asks again with a new key would record the
// payment or email the customer twice, because the door reads the record's
// version for it. These find the first one in the records.

export type Repeat = { code: string; message: string; next: string; id: string }
export type Delivery = Map<string, Pick<MailState, 'status' | 'text' | 'next'>>
type Kind = 'quote' | 'invoice'

const plain = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
/** The provider said this email did not reach the customer, so sending it again is not a second copy. */
const undelivered = new Set(['bounced', 'failed', 'rejected', 'rate_limited', 'development', 'suppressed'])
const lost = (delivery: Delivery, messageId: string) => undelivered.has(delivery.get(messageId)?.status ?? 'queued')

/** The revision an email carried: the last one approved before it was sent. */
export const revisionOf = (saved: Row, message: Row): number | undefined =>
  saved.revisions.findLast((revision: Row) => revision.approval && revision.approval.at <= message.createdAt)?.n

/** The same document revision, emailed since its price was approved. */
export function emailed(s: State, delivery: Delivery, kind: Kind, saved: Row): Repeat | undefined {
  const latest = saved.revisions.at(-1)
  const sent = latest?.approval && s.messages.findLast(message => message.subjectId === saved.id && message.kind === kind && revisionOf(saved, message) === latest.n && !lost(delivery, message.id))
  return sent && { code: 'already_sent', id: sent.id, message: `Revision ${latest.n} of ${saved.number} was already emailed to ${sent.to} at ${sent.createdAt}. Nothing was sent.`,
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

// The other half: the same key again, which the door answers from the first
// call's saved answer. That answer is about the record as it was then.

/** What the first call saved: when, and the id its command returned. */
export type First = { at: string; id?: string }
/** What a repeat says. With a code it is refused, because the saved answer would be taken for something that was not done. */
export type Standing = { message: string; next: string; revision?: number; code?: string; details?: Record<string, unknown> }

export function sentBefore(s: State, delivery: Delivery, kind: Kind, saved: Row, first: First, named?: number): Standing {
  const latest = saved.revisions.at(-1), tool = `glove.${kind}s`, email = s.messages.find(message => message.id === first.id)
  const entry = (saved.sent ?? []).find((sent: Row) => email ? sent.messageId === email.id : !sent.messageId && sent.at === first.at)
  const revision: number | undefined = entry?.revision ?? (email && revisionOf(saved, email)), state = email && delivery.get(email.id), missed = !!email && lost(delivery, email.id)
  const what = `${revision ? `Revision ${revision} of ` : ''}${saved.number}`, at: string = email?.createdAt ?? first.at
  const did = missed ? `${what} did not reach ${email.to} when an earlier call with this idempotency_key sent it at ${at}. ${state?.text ?? ''}`.trimEnd()
    : `${what} was ${email ? `emailed to ${email.to}` : `recorded as sent${entry ? ` by ${entry.channel}` : ''}`} at ${at} by an earlier call with this idempotency_key.`
  const nothing = email ? 'Nothing was sent now.' : 'Nothing was recorded now.'
  if (revision && latest.n > revision) {
    const since: string | undefined = saved.sent ? saved.sent.findLast((sent: Row) => sent.revision === latest.n && !(sent.messageId && lost(delivery, sent.messageId)))?.at
      : s.messages.find(message => message.id === emailed(s, delivery, kind, saved)?.id)?.createdAt
    if (since) return { revision, message: `${did} ${nothing} Revision ${latest.n} went out at ${since}.`, next: 'Nothing is left to send.' }
    if (!['accepted', 'declined'].includes(saved.status)) return { revision, message: `${did} ${nothing} Revision ${latest.n} has not been sent.`,
      next: `${latest.approval ? 'Call' : `Approve revision ${latest.n} with ${tool}.approve, then call`} ${tool}.send with revision ${latest.n} and a new idempotency_key.`,
      // A call that names the revision asks about that one, which did go out.
      ...(named === revision ? {} : { code: 'newer_revision_not_sent', details: { sent: { revision, at, ...(email ? { to: email.to, status: state?.status } : {}) }, revision: latest.n } }) }
  }
  return { revision, message: `${did} ${nothing}`, next: missed ? `${state?.next ? `${state.next} ` : ''}Use a new idempotency_key to send it again.`
    : email ? 'Use a new idempotency_key with again true only when the customer asked for another copy or their address was corrected.' : 'Use a new idempotency_key if it was given to the customer again.' }
}

/** A yes or no recorded before, which somebody has turned round since. */
export const recordedBefore = (first: First, what: string, asked: boolean, now: boolean): Standing | undefined => asked === now ? undefined
  : { code: 'changed_since', message: `An earlier call with this idempotency_key recorded this at ${first.at}, but since then ${what}. Nothing was recorded now.`,
    next: 'If the customer said this again, record it with a new idempotency_key and where they said it.' }
