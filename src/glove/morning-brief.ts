import { dollarSymbol } from './currency'
import { receivables } from './receivables'
import { dueVisits } from './agreement-due'
import { business, type Row, type State } from './model'
import { cents, dollars } from './money'
import { costing } from './costing'
import { localParts, wallTime } from './time'
import { recurringBillingDue, unbilledVisitList } from './recurring-billing'
import branding from '../branding.json'

// AGENT-008, AGENT-016: the owner's morning brief, prepared by Glove from its own records
// (no model) for the business's local date at the moment it is read. Read only:
// each item names its record and the screen where a person acts.
// - At risk today: visits on today's local date, not cancelled or completed,
//   with no technician, not arrived 15 minutes after their start, or arrived and
//   still open after their end.
// - Unreported: visits of open jobs from the last 14 days that are over and
//   neither completed nor cancelled, newest first. Without them a visit nobody
//   reported leaves the owner's sight at midnight.
// - Unbilled: completed jobs whose invoice is missing or not yet approved, and
//   finished visits of a repeating job that no invoicing rule or invoice covers.
// - Over estimate: open jobs whose actual cost exceeds a non-zero estimated cost (COST-004).
// - Leads waiting: requests still new or contacted 24 hours or more after they entered that stage.
// PLAN-004, PLAN-007, PLAN-008, PLAN-009, PLAN-010, PLAN-011 adds outstanding included visits with agreement and Dispatch links.
// Overdue invoices join with PAY-004, PAY-021, PAY-022, PAY-023; until then they are not tracked.

const late = 15 * 60_000, waiting = 24 * 3_600_000, unreportedFor = 14 * 24 * 3_600_000
type Item = { kind: string; id: string; text: string; action: { label: string; href: string } }

export function morningBrief(s: State, at: string) {
  const zone = business(s).timezone, date = localParts(at, zone).date, now = Date.parse(at)
  const customer = (id: string) => s.customers.find(c => c.id === id)?.name ?? ''
  const technician = (id: string | null) => s.technicians.find(t => t.id === id)?.name ?? ''
  const job = (id: string) => s.jobs.find(j => j.id === id)
  const atRisk: Item[] = s.visits.filter(v => !['cancelled', 'completed'].includes(v.status) && localParts(v.startAt, zone).date === date).sort((a, b) => a.startAt < b.startAt ? -1 : 1).flatMap(v => {
    const j = job(v.jobId), label = `${j?.number ?? 'Visit'} at ${wallTime(localParts(v.startAt, zone).time)}`
    const why = !v.technicianId ? 'no technician is assigned' : v.status !== 'arrived' && now >= Date.parse(v.startAt) + late ? `${technician(v.technicianId)} has not arrived 15 minutes after the start` : v.status === 'arrived' && now >= Date.parse(v.endAt) ? `${technician(v.technicianId)} is still on site after the planned end` : null
    return why ? [{ kind: 'atRisk', id: v.id, text: `${label} for ${customer(j?.customerId)}: ${why}`, action: { label: 'Open dispatch', href: '#dispatch' } }] : []
  })
  const oldest = localParts(new Date(now - unreportedFor).toISOString(), zone).date
  const unreported: Item[] = s.visits.map(v => ({ v, day: localParts(v.startAt, zone).date, j: job(v.jobId) })).filter(({ v, day, j }) => !['cancelled', 'completed'].includes(v.status) && day < date && day >= oldest && Date.parse(v.endAt) <= now && j?.status === 'open').sort((a, b) => b.v.startAt.localeCompare(a.v.startAt)).map(({ v, day, j }) => ({
    kind: 'unreported', id: v.id, text: `${j!.number} on ${day} for ${customer(j!.customerId)}: ${!v.technicianId ? 'no technician was assigned' : v.status === 'arrived' ? `${technician(v.technicianId)} arrived and has not finished it` : `${technician(v.technicianId)} has not said whether it was done`}`, action: { label: 'Open job', href: `#jobs/${j!.id}` },
  }))
  const visitsToBill = unbilledVisitList(s, at)
  const unbilled: Item[] = s.jobs.flatMap(j => {
    const drafts = s.invoices.filter(i => i.jobId === j.id && i.status === 'draft')
    if (j.series?.billing || s.invoices.some(i => i.jobId === j.id && i.recurring)) return drafts.map(inv => ({ kind: 'unbilled', id: inv.id, text: `${j.number}: ${inv.number} is proposed and awaits approval; not sent`, action: { label: 'Review proposed invoice', href: `#invoices/${inv.id}` } }))
    if (j.status !== 'completed' || visitsToBill.some(v => v.jobId === j.id)) return []
    const inv = s.invoices.find(i => i.jobId === j.id)
    if (inv && inv.status !== 'draft') return []
    return [{ kind: 'unbilled', id: j.id, text: `${j.number} for ${customer(j.customerId)} is complete ${inv ? `and ${inv.number} awaits approval` : 'with no invoice'}`, action: { label: inv ? 'Approve invoice' : 'Prepare invoice', href: '#invoices' } }]
  })
  for (const v of visitsToBill) unbilled.push({ kind: 'unbilledVisit', id: v.visitId, text: `${v.number} for ${customer(v.customerId)}: the visit on ${v.date} is finished with no invoice`, action: { label: 'Prepare invoice', href: '#invoices' } })
  for (const missed of recurringBillingDue(s, at)) unbilled.push({ kind: 'recurringBilling', id: missed.key, text: `${missed.number}: billing date ${missed.dueDate} passed: ${missed.reason}`, action: { label: 'Review recurring billing', href: `#jobs/${missed.jobId}` } })
  const overEstimate: Item[] = s.jobs.filter(j => j.status === 'open').flatMap(j => {
    const k = costing(s, j), estimate = cents(k.estimate.cost, 'estimate'), actual = cents(k.actual.cost, 'actual')
    return estimate > 0 && actual > estimate ? [{ kind: 'overEstimate', id: j.id, text: `${j.number} for ${customer(j.customerId)} has cost ${dollarSymbol(s.business[0]?.currency)}${dollars(actual)} against a ${dollarSymbol(s.business[0]?.currency)}${dollars(estimate)} estimate`, action: { label: 'Review job costs', href: '#jobs' } }] : []
  })
  const leads: Item[] = s.enquiries.filter((e: Row) => ['new', 'contacted'].includes(e.status) && now - Date.parse(e.stageAt ?? e.createdAt) >= waiting).map((e: Row) => ({
    kind: 'leadWaiting', id: e.id, text: `${customer(e.customerId)}'s ${e.source} request has been ${e.status} for ${Math.floor((now - Date.parse(e.stageAt ?? e.createdAt)) / 3_600_000)} hours`, action: { label: e.status === 'new' ? 'Contact the customer' : 'Quote the request', href: '#quotes' },
  }))
  const agreements: Item[] = dueVisits(s, date).map(v => ({ kind: 'agreementDue', id: v.id, text: `${v.customer}: ${v.plan} visit due ${v.due}${v.booked ? ' (booked, awaiting completion)' : ''}`, action: { label: 'Schedule included visit', href: '#dispatch' }, agreementHref: `#customers/${v.customerId}` }))
  const overdue = receivables(s, date).customers.flatMap(c => c.invoices).filter(i => i.daysPastDue > 0).map(i => ({ kind: 'overdue', id: i.id, text: `${i.number} for ${i.customer}: ${dollarSymbol(i.currency)}${i.balance} ${i.currency} overdue since ${i.dueOn}`, action: { label: 'Review overdue invoice', href: i.href } }))
  return { date, timezone: zone, at, preparedBy: `${branding.name}, from your records`, sections: { atRisk, unreported, unbilled, overEstimate, leads, agreements, overdue }, notTracked: [] }
}
