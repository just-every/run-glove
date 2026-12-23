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

/** Nobody has spoken with this customer, sent them a quote or booked anything since they asked, or asked for an
 * updated quote. A quote only drafted has not reached them. An earlier tool's stage is taken at its word. */
export function unheard(s: State, row: Row) {
  if (['won', 'lost'].includes(row.status) || !row.createdBy && row.status !== 'new' && !row.reopenedAt) return false
  const heard = (said: Row | null | undefined) => !!said && (!row.reopenedAt || said.at > row.reopenedAt)
  return !(row.assessmentJobId && !row.reopenedAt) && !(row.contacts ?? []).some(heard)
    && !s.quotes.some(quote => quote.enquiryId === row.id && [...(quote.sent ?? []), quote.declined, quote.acceptance].some(heard))
}

/** New requests nobody has answered yet, longest waiting first: from the website, a lead provider, a
 * call or a visit link. Contacting, quoting, booking or closing one answers it; a customer who then asks
 * for an updated quote waits again. Those only spoken with follow in answered: they still wait for a
 * quote, a booking or a no. A drafted quote waits under quotes. A lead moved in from
 * an earlier tool carries that tool's status, so those are only counted. */
export function unanswered(s: State, at: string) {
  const open = s.enquiries.filter(row => row.status !== 'quoted' && unheard(s, row) && !row.erasedAt)
  const received = open.filter(row => row.createdBy), movedIn = open.length - received.length
  const since = (row: Row) => String(row.stageAt ?? row.createdAt)
  const longest = (a: Row, b: Row) => since(a).localeCompare(since(b)) || a.id.localeCompare(b.id)
  const spoken = s.enquiries.filter(row => row.status === 'contacted' && row.contacts?.length && !row.assessmentJobId && !row.erasedAt && !unheard(s, row)).sort(longest)
  received.sort(longest)
  return {
    total: received.length,
    new: received.slice(0, MOST).map(row => {
      const site = s.sites.find(item => item.id === row.siteId)
      return { ...pick(row, 'id', 'customerId', 'siteId', 'jobId', 'visitId', 'source', 'description'), customer: s.customers.find(item => item.id === row.customerId)?.name ?? null, ...(site ? { address: site.address } : {}),
        ...pick(row.intake ?? row.website ?? {}, 'service', 'preferredTimes'), ...lacks(s, row), ...(row.photos?.length ? { photos: row.photos.length } : {}), ...(row.reopenedAt ? { wantsUpdatedQuote: row.quoteId } : {}), receivedAt: since(row), waitingHours: Math.max(0, Math.floor((Date.parse(at) - Date.parse(since(row))) / 3_600_000)) }
    }),
    ...(movedIn ? { movedIn } : {}),
    answeredTotal: spoken.length,
    answered: spoken.slice(0, MOST).map(row => ({ ...pick(row, 'id', 'customerId', 'siteId', 'visitId', 'source', 'description'), customer: s.customers.find(item => item.id === row.customerId)?.name ?? null, lastContact: pick(row.contacts.at(-1), 'note', 'at') })),
    ...(received.length || spoken.length ? { next: 'To offer a price, call glove.quotes.prepare with the request’s customerId and siteId, and its id as enquiryId. To book work without a quote, call glove.jobs.create the same way, then glove.visits.book. Either one answers the request. Without a siteId, add the address first with glove.sites.update. missing lists what the website form left out and what to ask; never guess it. Record an answer with glove.sites.update or glove.customers.update. With wantsUpdatedQuote the customer asked for that quote to be updated: change it with glove.quotes.revise and send it. For a request to move a visit (visitId), use glove.visits.change, then glove.requests.contacted. You cannot call the customer: ask an office person to, then record what was said with glove.requests.contacted. answered lists the customers somebody has spoken with who still wait for a quote, a booking or a no. If one comes to nothing, close it with glove.requests.close and the reason; a request nobody has answered cannot be closed here, and a quote only drafted is no answer.' } : {}),
  }
}
