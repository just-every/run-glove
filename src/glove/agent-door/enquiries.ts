import type { Row, State } from '../model'
import { missingFrom } from '../website-link'

/** The most requests one answer lists; the total is always given. */
const MOST = 25
const pick = (row: Row, ...keys: string[]) => Object.fromEntries(keys.filter(key => row[key] !== undefined && row[key] !== null && row[key] !== '').map(key => [key, row[key]]))

/** What the website form left out and what to ask (BOOK-018); `then` names screen commands, not this door's tools. */
const lacks = (s: State, row: Row) => {
  const missing = missingFrom(s, row).map(({ field, ask }) => ({ field, ask }))
  return missing.length ? { missing } : {}
}

/** One request as a write's answer shows it. */
export const shownRequest = (row: Row) => ({ ...pick(row, 'id', 'version', 'customerId', 'siteId', 'source', 'status', 'description', 'lostReason'), contacts: (row.contacts ?? []).map((contact: Row) => pick(contact, 'note', 'at')) })

/** How an email ends without having reached the customer. */
const undelivered = new Set(['bounced', 'failed', 'rejected', 'rate_limited', 'development', 'suppressed'])

/** What happened to a request since the customer last asked, also when they asked for changes to a quote or an updated one.
 * A quote only drafted, or whose email did not go through, has not reached them. */
function since(s: State, row: Row) {
  const quotes = s.quotes.filter(quote => quote.enquiryId === row.id)
  const asked: Row | undefined = quotes.flatMap(quote => (quote.customerRequests ?? []).filter((request: Row) => request.action !== 'decline').map((request: Row) => ({ ...request, quoteId: quote.id }))).sort((a, b) => a.at.localeCompare(b.at)).at(-1)
  const from = asked?.at ?? row.reopenedAt, heard = (said: Row | null | undefined) => !!said && (!from || said.at > from)
  const reached = (sent: Row) => !sent.messageId || !undelivered.has(s.messages.find(message => message.id === sent.messageId)?.status)
  return { asked, from: from as string | undefined, spoken: (row.contacts ?? []).some(heard) || !!row.assessmentJobId && !from,
    quoted: quotes.some(quote => [...(quote.sent ?? []).filter(reached), quote.declined, quote.acceptance].some(heard)) }
}

/** Nobody has spoken with this customer, sent them a quote or booked anything since they last asked.
 * An earlier tool's stage is taken at its word. `s` carries each email's delivery. */
const waiting = (row: Row, { from, spoken, quoted }: ReturnType<typeof since>) => (!!row.createdBy || row.status === 'new' || !!from) && !spoken && !quoted
const open = (row: Row) => !['won', 'lost'].includes(row.status)
export const unheard = (s: State, row: Row) => open(row) && waiting(row, since(s, row))

/** New requests nobody has answered yet, longest waiting first: from the website, a lead provider, a
 * call or a visit link. Contacting, quoting, booking or closing one answers it; a customer who then asks
 * for changes or an updated quote waits again. Those only spoken with follow in answered: they still
 * wait for a quote, a booking or a no. A drafted quote waits under quotes. A lead moved in from
 * an earlier tool carries that tool's status, so those are listed apart: only a person knows who answered them. */
export function unanswered(s: State, at: string) {
  const requests = s.enquiries.filter(row => open(row) && !row.erasedAt).map(row => { const heard = since(s, row); return { ...heard, row, waits: String(heard.from ?? row.stageAt ?? row.createdAt) } })
    .sort((a, b) => a.waits.localeCompare(b.waits) || a.row.id.localeCompare(b.row.id))
  const unspoken = requests.filter(request => waiting(request.row, request) && (request.row.status !== 'quoted' || !!request.from))
  const received = unspoken.filter(({ row }) => row.createdBy), movedIn = unspoken.filter(({ row }) => !row.createdBy)
  const answered = requests.filter(({ row, from, spoken, quoted }) => (row.status === 'contacted' || row.status === 'quoted' && !!from) && !!row.contacts?.length && spoken && !quoted && !(row.assessmentJobId && !from))
  return {
    total: received.length,
    new: received.slice(0, MOST).map(({ row, asked, from, waits }) => {
      const site = s.sites.find(item => item.id === row.siteId)
      return { ...pick(row, 'id', 'customerId', 'siteId', 'jobId', 'visitId', 'source', 'description'), customer: s.customers.find(item => item.id === row.customerId)?.name ?? null, ...(site ? { address: site.address } : {}),
        ...pick(row.intake ?? row.website ?? {}, 'service', 'preferredTimes'), ...lacks(s, row), ...(row.photos?.length ? { photos: row.photos.length } : {}), ...(from ? { wantsUpdatedQuote: asked?.quoteId ?? row.quoteId, ...(asked?.message ? { asked: asked.message } : {}) } : {}), receivedAt: waits, waitingHours: Math.max(0, Math.floor((Date.parse(at) - Date.parse(waits)) / 3_600_000)) }
    }),
    ...(movedIn.length ? { movedIn: { total: movedIn.length, requests: movedIn.slice(0, MOST).map(({ row, waits }) => ({ ...pick(row, 'id', 'customerId', 'siteId', 'description'), customer: s.customers.find(item => item.id === row.customerId)?.name ?? row.contact ?? null, receivedAt: waits })),
      next: 'These were still open in the old system when it moved in. Ask an office person who has answered them; nobody else knows. Record what was said with glove.requests.contacted, and quote or book like for a new request.' } } : {}),
    answeredTotal: answered.length,
    answered: answered.slice(0, MOST).map(({ row }) => ({ ...pick(row, 'id', 'customerId', 'siteId', 'visitId', 'source', 'description'), customer: s.customers.find(item => item.id === row.customerId)?.name ?? null, lastContact: pick(row.contacts.at(-1), 'note', 'at') })),
    ...(received.length || answered.length ? { next: 'To offer a price, call glove.quotes.prepare with the request’s customerId and siteId, and its id as enquiryId. To book work without a quote, call glove.jobs.create the same way, then glove.visits.book. Either one answers the request. Without a siteId, add the address first with glove.sites.update. missing lists what the website form left out and what to ask; never guess it. Record an answer with glove.sites.update or glove.customers.update. With wantsUpdatedQuote the customer asked for that quote to be changed or updated, in their words under asked: change it with glove.quotes.revise and send it. For a request to move a visit (visitId), use glove.visits.change, then glove.requests.contacted. You cannot call the customer: ask an office person to, then record what was said with glove.requests.contacted. answered lists the customers somebody has spoken with who still wait for a quote, a booking or a no. If one comes to nothing, close it with glove.requests.close and the reason; a request nobody has answered cannot be closed here, and a quote only drafted, or whose email did not go through, is no answer.' } : {}),
  }
}
