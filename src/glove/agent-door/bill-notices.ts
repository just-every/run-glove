import type { ToolContext } from '../../modules/agent-door/index.ts'
import { onBillTwice } from '../on-bill-twice'
import { invoiceSaysHowToPay, addWayToPay, noWayToPay } from '../way-to-pay'
import type { Row, State } from '../model'

// What an agent, and whoever answers its request, should know about a draft
// invoice before it is approved. Advice only: nothing here stops an approval.

/** Work recorded on site after this draft was written, so it is not on the bill yet. */
function recordedSince(s: State, invoice: Row) {
  const revision = invoice.revisions.at(-1), priced = new Set(invoice.capturesPriced ?? [])
  const missed = invoice.progress || invoice.recurring || !revision?.preparedAt ? [] : s.captures.filter(x => x.jobId === invoice.jobId && ['line', 'material'].includes(x.kind) && x.receivedAt > revision.preparedAt && !priced.has(x.id))
  return missed.length ? [`Recorded on site after this draft and not on it: ${missed.map(x => `${x.quantity} × ${x.description}`).join(', ')}. Revise the invoice to bill it.`] : []
}

export const billNotices = (s: State, invoice: Row): string[] => invoice.status !== 'draft' ? []
  : [...onBillTwice(invoice.revisions.at(-1)?.lines), ...recordedSince(s, invoice), ...(invoiceSaysHowToPay(s.business[0]) ? [] : [`${noWayToPay} ${addWayToPay}`])]

/** What approving does, and the notices, under the bill the owner is asked about. */
export const approvalNotes = (s: State, invoice: Row): string[] => [`Freezes ${invoice.number} and emails nobody; sending it is a separate step.`, ...billNotices(s, invoice)]

/**
 * The words beside a request already waiting are the ones its answer must match. Bank details added since, or a
 * request made before Glove showed notices, change only this advice, so the request's own words stand; the bill
 * itself is still compared.
 */
export async function askedNotes(ctx: ToolContext, tool: string, bill: string[], fresh: string[]): Promise<string[]> {
  const waiting = await ctx.db.prepare(`SELECT json_extract(saved,'$.summary.items') AS items FROM agent_door_approvals WHERE json_extract(saved,'$.tool')=? AND json_extract(saved,'$.key')=? AND json_extract(saved,'$.principal.agent.id')=? ORDER BY rowid DESC LIMIT 1`)
    .bind(tool, ctx.idempotencyKey, ctx.agent.id).first<{ items: string | null }>()
  const asked: string[] | null = waiting?.items ? JSON.parse(waiting.items) : null
  return asked && bill.every((item, i) => asked[i] === item) ? asked.slice(bill.length) : fresh
}
