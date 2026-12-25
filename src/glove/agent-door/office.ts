import type { Bindings } from '../../auth.server'
import { businessPolicy } from '../../business-trust'
import { ToolRefusal, type ClassAndFacts, type CompanyPolicyContext, type CompanyPolicyDecision, type CompanyPolicyInput, type ToolContext, type ToolDefinition } from '../../modules/agent-door/index.ts'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index'
import { runCommand, type Proposed } from '../api'
import { authority } from '../access'
import { invoiceBalance } from '../balances'
import { formatMoney, shownUnit, type Currency } from '../currency'
import { cents } from '../money'
import { overpayment } from '../overpayment'
import { Problem, type Row, type State } from '../model'
import { messageStates } from '../mail'
import { sources } from '../pipeline'
import { load } from '../storage'
import { approvalNotes, askedNotes } from './bill-notices'
import { unheard } from './enquiries'
import { nativeActor } from './native'
import { callTools } from './office-calls'
import { deskRecords, deskView, shown } from './office-reads'
import { clock, customer, facts, flag, free, known, many, object, oneOf, row, standard, string, version, type Args, type Effect, type Office } from './office-tool'
import { native, refusal } from './refusals'
import { visitFinished, visitRefusals } from './visit-finish'
import type { Repeats } from './repeat-answers'
import { emailed, recorded, recordedBefore, revisionOf, sentBefore, type Delivery, type First, type Standing } from './repeats'

// The office month through the agent door. Each tool is one command the screens
// already send: it fills in the record version, runs the same checks, commit and
// deliveries, and says which policy class the finished change belongs to.

const whole = { type: 'integer', minimum: 1 }, day = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
const line = object({ description: string(500), quantity: string(20), unitPrice: { ...string(20), description: 'Before tax. Send this or unitPriceWithTax.' }, unitPriceWithTax: { ...string(20), description: 'For a business that charges GST: the price including GST. The total is then exactly quantity × this price.' }, tax: oneOf('TAXABLE', 'GST', 'FREE'), serviceId: string() }, ['description', 'quantity'])
const discount = object({ kind: oneOf('percent', 'amount'), value: string(20), reason: string(100), includesTax: { ...flag, description: 'true to take it off the total including GST. A percentage of lines priced with GST already is.' } }, ['kind', 'value', 'reason'])
const priced = object({ name: string(), lines: many(line), discount }, ['name', 'lines'])
const window = { anyOf: [object({ start: clock, end: clock }, ['start', 'end']), { type: 'null' }] }
const rule = object({ unit: oneOf('week', 'month'), interval: { type: 'integer', minimum: 1, maximum: 52 }, months: many({ type: 'integer', minimum: 1, maximum: 12 }, 12), day: { type: 'integer', minimum: 1, maximum: 31 }, nth: { type: 'integer', minimum: -1, maximum: 4 }, weekday: oneOf('Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday') }, ['unit'])
const billing = object({ mode: oneOf('per-visit', 'fixed-monthly', 'fixed-after-visit', 'on-close', 'as-needed'), lines: many(line), paused: flag, autoApprove: flag }, ['mode'])
const quote = { title: string(), lines: many(line), options: many(priced, 5), addOns: many(priced, 10), discount, notes: free(5000), terms: free(5000), validUntil: day }
const again = { ...flag, description: 'true to email this revision once more, when the customer asked for another copy or their address was corrected.' }
const read = { ...whole, description: 'The revision you read. If the current one is another, nothing is sent.' }
/** What pricePolicy below does, in the words of the tools it decides. */
const whoDecides = 'You may approve it where the owner allows it: by a rule for commitments in Glove’s policy that covers it, or under the policy the owner signed in the Business, which then decides alone. Otherwise it waits for the owner.'
const acknowledge = { ...many(string(60), 20), description: 'Codes from a conflict_review refusal the office has looked at and accepts.' }

const currency = (s: State) => String(s.business[0]?.currency ?? 'USD')
const promised = (s: State, total: string): ClassAndFacts => ({ class: 'commitment', facts: { measure: cents(total, 'total'), currency: currency(s), counterparty: 'known' } })
const amount = (s: State, value: string) => ({ value: Number(value), currency: currency(s) })
const items = (rows: Row[] | undefined) => (rows ?? []).map(item => `${item.quantity} × ${item.description} at ${shownUnit(item, value => value)}`)
const given = (args: Args, ...keys: string[]) => Object.fromEntries(keys.filter(key => args[key] !== undefined).map(key => [key, args[key]]))
const priceLines = (revision: Row) => (revision.options ?? [{ name: '', lines: revision.lines, totals: revision.totals }]).flatMap((option: Row) => [...facts(option.name && `${option.name}: ${option.totals.total}`), ...items(option.lines)])

const contactFields = ['name', 'kind', 'abn', 'email', 'phone', 'contact', 'billingAddress', 'billingContact', 'apEmail', 'requirePo']
const siteFields = ['address', 'zip', 'accessNotes', 'contact', 'contactPhone', 'contactEmail']
/** The desk forms send every field; keep the ones this call leaves out. */
const merged = (saved: Row | undefined, args: Args, keys: string[]) => ({ ...(saved ? given(saved, ...keys) : {}), ...given(args, ...keys) })
const byEmail = (args: Args) => (args.channel ?? 'email') === 'email'
const wording = 'Recorded from what the customer told the office.'

export const office: Office[] = [
  { name: 'glove.customers.update', title: 'Create or change a customer', clauses: ['GLOVE-02', 'CUST-001'], classes: ['standard'],
    description: 'Without id, adds a customer; with id, changes only the fields given. Add their address with glove.sites.update before quoting or booking. The answer lists possible duplicates.',
    schema: object({ id: string(), name: string(), kind: oneOf('residential', 'business'), abn: free(20), email: free(), phone: free(40), contact: free(), billingAddress: free(500), billingContact: free(), apEmail: free(), requirePo: flag, contacts: many(object({ name: string(), role: free(), phone: free(40), email: free() }, ['name']), 20) }),
    record: args => args.id ? ['customers', args.id] : null,
    command: (args, s) => ({ type: 'customer.save', payload: { ...(args.id ? { id: args.id, version: version(s, 'customers', args.id) } : {}), ...merged(args.id && row(s, 'customers', args.id), args, contactFields), ...given(args, 'contacts') } }),
    effect: args => ({ classes: [standard()], summary: { target: { ...given(args, 'id', 'name', 'email') }, items: [args.id ? `Change ${Object.keys(args).filter(key => key !== 'id').join(', ')}` : 'New customer'] } }) },
  { name: 'glove.sites.update', title: 'Create or change a customer’s site', clauses: ['GLOVE-02', 'CUST-002'], classes: ['standard'],
    description: 'The address where work is done, with access notes and site contact. Without id, adds a site to customerId; with id, changes only the fields given. The answer is the customer: use the id under its sites, not the customer’s own, as siteId.',
    schema: object({ id: string(), customerId: string(), address: string(500), zip: free(20), accessNotes: free(2000), contact: free(), contactPhone: free(40), contactEmail: free() }, ['customerId']),
    record: args => args.id ? ['sites', args.id] : ['customers', args.customerId],
    command: (args, s) => ({ type: 'site.save', payload: { customerId: args.customerId, ...(args.id ? { id: args.id, version: version(s, 'sites', args.id) } : {}), ...merged(args.id && row(s, 'sites', args.id), args, siteFields) } }),
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: customer(before, args.customerId), items: facts(args.address, args.accessNotes) } }), answer: args => ['customers', args.customerId] },
  { name: 'glove.customers.permission', title: 'Record a customer’s permission', clauses: ['COMM-013', 'COMM-003'], classes: ['standard'],
    description: 'Records that the customer allowed or withdrew automatic messages, and where they said so (a call, a signed form, an email). Record only what the customer actually said. channel email covers visits, payments and quotes; text covers visits, quotes and missedCalls, and wording is what they agreed to.',
    schema: object({ customerId: string(), channel: oneOf('email', 'text'), purpose: oneOf('visits', 'payments', 'quotes', 'missedCalls'), allowed: flag, source: string(300), wording: string(2000), timezone: string(80) }, ['customerId', 'channel', 'purpose', 'allowed', 'source']),
    record: args => ['customers', args.customerId],
    command: (args, s) => {
      const saved = known(s, 'customers', args.customerId), shared = { customerId: saved.id, version: saved.version, purpose: args.purpose, enabled: args.allowed }
      return args.channel === 'email' ? { type: 'reminder.consent', payload: { ...shared, reference: args.source } }
        : { type: 'sms.consent', payload: { ...shared, address: saved.phone, source: args.source, wording: args.wording ?? wording, timezone: args.timezone ?? s.business[0]?.timezone } }
    },
    standing: (args, s, first) => {
      const saved = row(s, 'customers', args.customerId), now = !!(args.channel === 'email' ? saved?.automaticEmail : saved?.automaticSms)?.[args.purpose]?.enabled
      return recordedBefore(first, `permission for ${args.purpose} by ${args.channel} was ${now ? 'given' : 'withdrawn'}`, args.allowed, now)
    },
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: customer(before, args.customerId), items: [`${args.allowed ? 'Allows' : 'Withdraws'} ${args.purpose} by ${args.channel}`, `Said: ${args.source}`] } }) },
  { name: 'glove.requests.record', title: 'Record a customer’s request', clauses: ['BOOK-003'], classes: ['standard'],
    description: 'Puts work a customer asked for by phone, text or in person, or after hearing of the company from somebody, into the same queue as website requests, so that it is counted by where it came from. Requests from the connected website or a lead provider arrive by themselves: read glove.work.read first and do not record them again. source is how they came.',
    schema: object({ customerId: string(), siteId: string(), description: string(4000), source: oneOf(...sources) }, ['customerId', 'description', 'source']),
    record: args => ['customers', args.customerId], command: args => ({ type: 'enquiry.create', payload: args }),
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: customer(before, args.customerId), items: [`Request by ${args.source}`, args.description] } }), answer: (_args, result) => ['enquiries', result.id] },
  { name: 'glove.requests.contacted', title: 'Record that a request was answered', clauses: ['BOOK-003'], classes: ['standard'],
    description: 'Records that the company spoke with or wrote to the customer about an open request, however it did so, with who did it and what was said. It takes the request off the list of unanswered ones and tells a connected website it was answered. It sends nothing. Record only contact that really happened.',
    schema: object({ enquiryId: string(), note: string(1000) }, ['enquiryId', 'note']), record: args => ['enquiries', args.enquiryId],
    command: (args, s) => ({ type: 'enquiry.contact', payload: { ...args, version: version(s, 'enquiries', args.enquiryId) } }),
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: customer(before, known(before, 'enquiries', args.enquiryId).customerId), items: ['Request answered', args.note] } }) },
  { name: 'glove.requests.close', title: 'Close a request that comes to nothing', clauses: ['BOOK-003'], classes: ['standard'],
    description: 'Closes an open request without work, with the reason: the customer chose somebody else, never answered, wants something the company does not do, or it was no real request. It is counted as lost and cannot be opened again. A request nobody has answered is refused: the customer is still waiting. A quote only drafted, or sent before the customer asked for changes or an update, or whose email did not go through, is no answer.', deliveries: true,
    schema: object({ enquiryId: string(), reason: string(500) }, ['enquiryId', 'reason']), record: args => ['enquiries', args.enquiryId],
    command: (args, s) => {
      const request = known(s, 'enquiries', args.enquiryId)
      if (unheard(s, request)) throw new ToolRefusal('customer_waiting', 'Nobody has answered this customer yet, so the request stays open.', { next: 'A quote only drafted, or whose email did not go through, has not reached them. Ask an office person to answer the customer, record that with glove.requests.contacted, then close it. An office person can close one that is no real request under Quotes.' })
      return { type: 'enquiry.close', payload: { ...args, version: request.version } }
    },
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: customer(before, known(before, 'enquiries', args.enquiryId).customerId), items: ['Close the request', args.reason] } }) },
  { name: 'glove.jobs.create', title: 'Create a job', clauses: ['GLOVE-05', 'BOOK-002'], classes: ['standard'],
    description: 'From an accepted quote (quoteId alone, with the accepted price), or a service call for a customer and site with its own title and price lines. The customer reads the title on the invoice and it cannot be changed later, so it names the work only: a note for the firm’s own people does not belong in it. enquiryId names the request it answers. callId names the missed call it comes from, already linked to its customer: the job then closes that call, so no glove.calls.close is needed. Book its visit next, or make it a round.',
    schema: object({ quoteId: string(), customerId: string(), siteId: string(), title: string(), lines: many(line), discount, enquiryId: string(), callId: string(), agreementId: string() }),
    record: args => args.quoteId ? ['quotes', args.quoteId] : args.callId ? ['conversations', args.callId] : args.customerId ? ['customers', args.customerId] : null,
    // The sponsor has to see the call, as with every tool for missed calls.
    command: (args, s) => { if (args.callId) known(s, 'conversations', args.callId); return { type: 'job.create', payload: args } },
    effect: (args, { before, c, result }) => { const job = known(c.s, 'jobs', (result as Row).id); return { classes: [standard()], summary: { target: { ...customer(before, job.customerId) }, amount: amount(before, job.totals.total), items: [job.title, ...items(job.lines)] } } }, answer: (_args, result) => ['jobs', result.id] },
  { name: 'glove.visits.book', title: 'Book a visit', clauses: ['GLOVE-07', 'DISP-001'], classes: ['standard'],
    description: 'Books a technician (their id, or auto to let Glove choose) on a job for a date and local start and end time. A clash is refused as conflict_review with its reasons; pick another time, or repeat with those codes in acknowledge.',
    schema: object({ jobId: string(), technicianId: string(), date: day, start: clock, end: clock, window, reason: free(500), acknowledge }, ['jobId', 'technicianId', 'date', 'start', 'end']),
    record: args => ['jobs', args.jobId], command: args => ({ type: 'visit.book', payload: args }),
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: { ...customer(before, row(before, 'jobs', args.jobId)?.customerId) }, items: facts(row(before, 'jobs', args.jobId)?.title, `${args.date} ${args.start}–${args.end}`) } }), answer: (_args, result) => ['visits', result.id] },
  { name: 'glove.visits.change', title: 'Move a visit', clauses: ['GLOVE-07', 'DISP-003'], classes: ['standard'],
    description: 'Changes a booked visit’s technician, date or time, with the reason. Omitted fields stay. Clashes are refused as when booking.',
    schema: object({ visitId: string(), technicianId: string(), date: day, start: clock, end: clock, window, reason: string(500), acknowledge }, ['visitId', 'reason']),
    record: args => ['visits', args.visitId], command: (args, s) => ({ type: 'visit.change', payload: { ...args, version: version(s, 'visits', args.visitId) } }),
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: visitOf(before, args.visitId), items: facts(`To ${[args.date, args.start, args.end].filter(Boolean).join(' ') || 'another technician'}`, args.reason) } }) },
  { name: 'glove.visits.cancel', title: 'Cancel a visit', clauses: ['GLOVE-07'], classes: ['standard'], description: 'Cancels one booked visit with the reason. On a round this skips that date only.',
    schema: object({ visitId: string(), reason: string(500) }, ['visitId', 'reason']), record: args => ['visits', args.visitId],
    command: (args, s) => ({ type: 'visit.cancel', payload: { ...args, version: version(s, 'visits', args.visitId) } }),
    effect: (args, { before }) => ({ classes: [standard()], summary: { target: visitOf(before, args.visitId), items: ['Cancel this visit', args.reason] } }) },
  { name: 'glove.visits.finish', title: 'Mark one visit done, as reported', clauses: ['GLOVE-08', 'GLOVE-09', 'PLAN-005'], classes: ['standard'],
    description: 'For one visit the company says took place that its technician did not finish on their phone: one date of a round, or one of several visits on a job. Only that visit is finished; every other visit and the round go on. Give visitId, date (its booked day, which has to match) and note (what was reported and by whom, in their words). It records you and your sponsor, never an arrival, time or sign-off. On a round it then follows the invoicing rule, or drafts this visit’s invoice where no rule was ever set; billing says which. Leave out lines, discount and invoice where a rule bills the visit. It approves, collects and sends nothing. When the whole of a job that does not repeat is done, use glove.jobs.finish. To bill a visit already finished, use glove.invoices.prepare.',
    schema: object({ visitId: string(), date: { ...day, description: 'The day this visit is booked for, YYYY-MM-DD. Refused if the visit is on another day.' }, note: { ...string(4000), description: 'What was reported done, and who reported it.' }, checklistReason: { ...string(500), description: 'Why the visit is done although required checklist items are not recorded on it, such as who confirmed the work.' }, lines: many(line), discount, invoice: { ...flag, description: 'false to draft no invoice for a round without an invoicing rule.' } }, ['visitId', 'date', 'note']),
    record: args => ['visits', args.visitId], command: (args, s) => ({ type: 'visit.finish', payload: { ...args, version: version(s, 'visits', args.visitId) } }),
    effect: (args, proposed) => finishedVisit(args, proposed), more: visitFinished, next: visitRefusals },
  { name: 'glove.jobs.finish', title: 'Mark a whole job done and draft its invoice', clauses: ['GLOVE-08', 'GLOVE-09'], classes: ['standard'],
    description: 'For a job that does not repeat, when the company says all of it is finished: marks the whole job and its visits done and drafts the invoice in one call, from the agreed prices and what was recorded on site. The answer is the draft invoice, not approved or sent, with notices of anything to put right. note says what was done. Required checklist items nobody recorded need checklistReason, such as who confirmed the work. Give lines when nothing on the job is priced or to bill something else; give invoice false to mark it done without a bill. A job already done is only billed. For one date of a round, or one visit of a job with more to come, use glove.visits.finish.',
    schema: object({ jobId: string(), note: free(4000), checklistReason: string(500), lines: many(line), discount, invoice: { ...flag, description: 'false to mark the job done without drafting an invoice.' } }, ['jobId']),
    record: args => ['jobs', args.jobId], command: (args, s) => ({ type: 'job.finish', payload: { ...args, version: version(s, 'jobs', args.jobId) } }),
    effect: (args, proposed) => finished(args, proposed), answer: (args, result) => result.invoice ? ['invoices', result.invoice.id] : ['jobs', args.jobId],
    next: { job_state: 'If the job repeats, call glove.visits.finish for each visit that was reported done. Otherwise read it with glove.jobs.read.' } },
  { name: 'glove.rounds.create', title: 'Make a job repeat', clauses: ['PLAN-001', 'PLAN-005'], classes: ['standard', 'commitment'],
    description: 'Turns an open job into a round from its first date: every so many weeks or months, with one technician and time. billing says how it is invoiced: per-visit drafts an invoice after each visit; the fixed modes bill the same lines each time and alone may use autoApprove, which approves future invoices without anyone looking.',
    schema: object({ jobId: string(), rule, date: day, start: clock, end: clock, technicianId: string(), until: day, horizonDays: { type: 'integer', minimum: 7, maximum: 730 }, billing, acknowledge }, ['jobId', 'rule', 'date', 'start', 'end', 'technicianId']),
    record: args => ['jobs', args.jobId], command: (args, s) => ({ type: 'series.create', payload: { ...args, version: version(s, 'jobs', args.jobId) } }), effect: (args, proposed) => round(args, proposed) },
  { name: 'glove.rounds.change', title: 'Change a round', clauses: ['PLAN-001', 'PLAN-005'], classes: ['standard', 'commitment'],
    description: 'Changes how a round repeats, its technician, time, end or billing from a date onward, with the reason. Earlier visits stay; untouched later visits are booked again. To stop a round, use glove.rounds.end.',
    schema: object({ jobId: string(), from: day, reason: string(500), rule, technicianId: string(), start: clock, end: clock, until: { anyOf: [day, { type: 'null' }] }, horizonDays: { type: 'integer', minimum: 7, maximum: 730 }, billing, acknowledge }, ['jobId', 'from', 'reason']),
    record: args => ['jobs', args.jobId], command: (args, s) => ({ type: 'series.change', payload: { ...args, version: version(s, 'jobs', args.jobId) } }), effect: (args, proposed) => round(args, proposed) },
  { name: 'glove.rounds.end', title: 'End a round', clauses: ['PLAN-001', 'PLAN-006'], classes: ['standard'],
    description: 'Stops a round from a date (today or later), with the reason. No visit is booked. Visits still booked from that date are cancelled, moved ones too, and the answer lists them in round.ended.cancelled; visits already done or before the date stay. The job completes once no visit is left; finished visits not yet billed are in round.unbilledVisits.',
    schema: object({ jobId: string(), from: day, reason: string(500) }, ['jobId', 'from', 'reason']),
    record: args => ['jobs', args.jobId], command: (args, s) => ({ type: 'series.end', payload: { ...args, version: version(s, 'jobs', args.jobId) } }),
    effect: (args, { before, c }) => { const job = known(c.s, 'jobs', args.jobId), going = job.series.ended.cancelled as Row[]; return { classes: [standard()], summary: { target: { ...customer(before, job.customerId) }, items: facts(`End ${job.number} ${job.title} from ${args.from}`, going.length ? `Cancels ${going.length} visit${going.length === 1 ? '' : 's'}: ${going.map(visit => visit.date).join(', ')}` : 'No booked visit to cancel', args.reason) } } } },
  { name: 'glove.rounds.billing', title: 'Set how a round is invoiced', clauses: ['PLAN-005', 'PLAN-012'], classes: ['standard', 'commitment'],
    description: 'Sets a round’s invoicing rule from today or a later date, with the reason: after each visit, a fixed amount per visit or month, when the job closes, or as needed. Drafts still need approval unless autoApprove is set on a fixed mode. Visits already finished are not billed by the new rule: the answer lists them in round.unbilledVisits, each for you to bill with glove.invoices.prepare or leave.',
    schema: object({ jobId: string(), from: day, reason: string(500), billing }, ['jobId', 'from', 'reason', 'billing']),
    record: args => ['jobs', args.jobId], command: (args, s) => ({ type: 'series.billing', payload: { ...args, version: version(s, 'jobs', args.jobId) } }), effect: (args, proposed) => round(args, proposed) },
  { name: 'glove.quotes.prepare', title: 'Prepare a quote', clauses: ['GLOVE-03', 'QUOTE-001'], classes: ['standard'],
    description: 'Drafts a quote for a customer’s site with price lines, or up to five options and ten add-ons. enquiryId names the request it answers. It is not approved or sent.',
    schema: object({ customerId: string(), siteId: string(), enquiryId: string(), templateId: string(), ...quote }, ['customerId', 'siteId', 'title']),
    record: args => ['customers', args.customerId], command: args => ({ type: 'quote.draft', payload: args }), effect: (_args, proposed) => quoted(proposed, [standard()]), answer: (_args, result) => ['quotes', result.id] },
  { name: 'glove.quotes.revise', title: 'Revise a quote', clauses: ['GLOVE-03', 'QUOTE-001'], classes: ['standard'],
    description: 'Replaces an unanswered quote’s prices with a new revision, which needs approval again. Give the full lines or options, not only the difference.',
    schema: object({ quoteId: string(), ...quote }, ['quoteId']), record: args => ['quotes', args.quoteId],
    command: (args, s) => ({ type: 'quote.revise', payload: { ...args, version: version(s, 'quotes', args.quoteId) } }), effect: (_args, proposed) => quoted(proposed, [standard()]) },
  { name: 'glove.quotes.approve', title: 'Approve a quote’s price', clauses: ['GLOVE-04', 'BASE-AGENT-007'], classes: ['commitment'],
    description: `Approves the current revision’s price for the customer. Give the revision you read. ${whoDecides}`,
    schema: object({ quoteId: string(), revision: whole }, ['quoteId', 'revision']), record: args => ['quotes', args.quoteId],
    command: (args, s) => ({ type: 'quote.approve', payload: { ...args, version: version(s, 'quotes', args.quoteId) } }), effect: (_args, proposed) => quoted(proposed) },
  { name: 'glove.quotes.send', title: 'Send an approved quote', clauses: ['QUOTE-004', 'COMM-001'], classes: ['external', 'standard'],
    description: 'Emails the approved quote to the customer’s address through the company’s connected email. Give the revision you read, and a new idempotency_key for each revision. For a quote handed over another way, give channel printed, in person or phone to record that. A revision already emailed is not sent twice unless again is true. An answer with repeat is an earlier call’s: nothing was sent now.',
    schema: object({ quoteId: string(), revision: read, channel: oneOf('email', 'printed', 'in person', 'phone'), note: free(500), again }, ['quoteId']), record: args => ['quotes', args.quoteId],
    standing: (args, s, first, delivery) => { const saved = row(s, 'quotes', args.quoteId); return saved && sentBefore(s, delivery, 'quote', saved, first, args.revision) },
    command: ({ again: _again, ...args }, s) => byEmail(args) ? { type: 'email.send', payload: { kind: 'quote', id: args.quoteId, version: version(s, 'quotes', args.quoteId), ...given(args, 'revision') } } : { type: 'quote.markSent', payload: { ...args, version: version(s, 'quotes', args.quoteId) } },
    repeated: (args, s, delivery) => byEmail(args) && !args.again ? emailed(s, delivery, 'quote', known(s, 'quotes', args.quoteId)) : undefined,
    effect: (args, proposed) => sending(proposed, known(proposed.before, 'quotes', args.quoteId), args), answer: args => ['quotes', args.quoteId] },
  { name: 'glove.quotes.answer', title: 'Record a customer’s answer to a quote', clauses: ['GLOVE-04', 'QUOTE-001'], classes: ['commitment'],
    description: 'Records that the customer accepted or declined, who said it and how (signed, email reply, phone, in person), with a note of where. Record only what the customer actually said. With options or add-ons, give their choice.',
    schema: object({ quoteId: string(), revision: whole, accepted: flag, method: oneOf('signed', 'email reply', 'phone', 'in person'), customerName: string(), note: string(1000), choice: object({ optionId: string(), addOnIds: many(string(), 10) }), soldByTechnicianId: string() }, ['quoteId', 'revision', 'accepted', 'method', 'customerName', 'note']),
    record: args => ['quotes', args.quoteId], command: ({ accepted, ...args }, s) => ({ type: accepted ? 'quote.accept' : 'quote.decline', payload: { ...args, version: version(s, 'quotes', args.quoteId) } }),
    effect: (args, { c }) => {
      const saved = known(c.s, 'quotes', args.quoteId), total = saved.acceptance?.totals.total ?? '0.00'
      return { classes: [promised(c.s, total)], summary: { target: { ...customer(c.s, saved.customerId) }, ...(args.accepted ? { amount: amount(c.s, total) } : {}), items: [`${args.customerName} ${args.accepted ? 'accepted' : 'declined'} ${saved.number}`, `${args.method}: ${args.note}`] } }
    } },
  { name: 'glove.invoices.prepare', title: 'Prepare an invoice', clauses: ['GLOVE-09', 'PAY-001'], classes: ['standard'],
    description: 'Drafts the invoice for a completed job, one finished visit of a round (jobId with its visitId, from unbilled in glove.work.read), or a stage of a quoted job (progress). A visit reported done but still booked is finished and billed with glove.visits.finish. Each visit is billed once. jobId alone on a finished round bills the job’s lines once for all its visits. Without lines Glove uses the agreed prices and recorded work; a visit whose own rule could not price it needs lines. It is not approved or sent.',
    schema: object({ jobId: string(), visitId: string(), lines: many(line), discount, progress: object({ name: string(100), final: flag }, ['name', 'final']) }, ['jobId']),
    record: args => ['jobs', args.jobId], command: args => ({ type: 'invoice.prepare', payload: args }), effect: (_args, proposed) => billed(proposed, [standard()]), answer: (_args, result) => ['invoices', result.id] },
  { name: 'glove.invoices.revise', title: 'Revise an invoice', clauses: ['GLOVE-09', 'PAY-001'], classes: ['standard'],
    description: 'Replaces an invoice’s lines with a new draft revision and the reason, which needs approval again. An invoice already exported to the books is corrected the same way. Give the full lines.',
    schema: object({ invoiceId: string(), lines: many(line), reason: string(500), discount }, ['invoiceId', 'lines', 'reason']), record: args => ['invoices', args.invoiceId],
    command: (args, s) => ({ type: known(s, 'invoices', args.invoiceId).status === 'exported' ? 'invoice.correct' : 'invoice.revise', payload: { ...args, version: version(s, 'invoices', args.invoiceId) } }), effect: (_args, proposed) => billed(proposed, [standard()]) },
  { name: 'glove.invoices.approve', title: 'Approve an invoice', clauses: ['GLOVE-09', 'BASE-AGENT-007'], classes: ['commitment'],
    description: `Approves the current revision as what the customer owes. It keeps its number, gets its issue and due dates and is frozen; nobody is emailed. Give the revision you read, and the customer’s order number if they require one. ${whoDecides}`, notes: (args, s) => approvalNotes(s, known(s, 'invoices', args.invoiceId)),
    schema: object({ invoiceId: string(), revision: whole, poNumber: string(60) }, ['invoiceId', 'revision']), record: args => ['invoices', args.invoiceId],
    command: (args, s) => ({ type: 'invoice.approve', payload: { ...args, version: version(s, 'invoices', args.invoiceId) } }), effect: (_args, proposed) => billed(proposed) },
  { name: 'glove.invoices.send', title: 'Send an approved invoice', clauses: ['PAY-001', 'COMM-001'], classes: ['external'],
    description: 'Emails the approved invoice to the customer’s accounts address, else their email, through the company’s connected email. Give the revision you read, and a new idempotency_key for each revision. A revision already emailed, by anyone, is not sent twice unless again is true. An answer with repeat is an earlier call’s: nothing was sent now.',
    schema: object({ invoiceId: string(), revision: read, again }, ['invoiceId']), record: args => ['invoices', args.invoiceId], command: (args, s) => ({ type: 'email.send', payload: { kind: 'invoice', id: args.invoiceId, version: version(s, 'invoices', args.invoiceId), ...given(args, 'revision') } }),
    standing: (args, s, first, delivery) => { const saved = row(s, 'invoices', args.invoiceId); return saved && sentBefore(s, delivery, 'invoice', saved, first, args.revision) },
    repeated: (args, s, delivery) => args.again ? undefined : emailed(s, delivery, 'invoice', known(s, 'invoices', args.invoiceId)),
    effect: (args, proposed) => sending(proposed, known(proposed.before, 'invoices', args.invoiceId), args), answer: args => ['invoices', args.invoiceId] },
  { name: 'glove.invoices.dispute', title: 'Pause or resume reminders on a disputed bill', clauses: ['PAY-005'], classes: ['standard'],
    description: 'Marks an invoice disputed, with what the customer said, so its payment reminders stop; or marks the dispute settled so they resume. The amount owed does not change.',
    schema: object({ invoiceId: string(), disputed: flag, reason: string(500) }, ['invoiceId', 'disputed', 'reason']), record: args => ['invoices', args.invoiceId],
    command: (args, s) => ({ type: 'invoice.dispute', payload: { ...args, version: version(s, 'invoices', args.invoiceId) } }),
    standing: (args, s, first) => { const now = !!row(s, 'invoices', args.invoiceId)?.dispute?.active; return recordedBefore(first, now ? 'the bill was disputed again' : 'the dispute was settled', args.disputed, now) },
    effect: (args, { before }) => { const saved = known(before, 'invoices', args.invoiceId); return { classes: [standard()], summary: { target: { ...customer(before, saved.customerId) }, items: [`${args.disputed ? 'Pause' : 'Resume'} reminders on ${saved.number}`, args.reason] } } } },
  { name: 'glove.payments.record', title: 'Record a payment received', clauses: ['PAY-021'], classes: ['money'],
    description: 'Records money the company already received for an approved invoice by cash, check, bank transfer or a card taken elsewhere, with its reference. Glove charges nothing. Record only a payment you have evidence of; for money on a bank statement use glove.statement.record. The same amount, method and reference is recorded once on an invoice. Money above what is due becomes the customer’s credit, shown as credit in the answer.',
    schema: object({ invoiceId: string(), amount: string(20), method: oneOf('cash', 'check', 'bank transfer', 'card elsewhere'), reference: string() }, ['invoiceId', 'amount', 'method', 'reference']), record: args => ['invoices', args.invoiceId],
    command: (args, s) => ({ type: 'payment.record', payload: { ...args, version: version(s, 'invoices', args.invoiceId) } }), repeated: (args, s) => recorded(s, known(s, 'invoices', args.invoiceId), args),
    notes: (args, s) => facts(overpayment(invoiceBalance(s, known(s, 'invoices', args.invoiceId)) ?? 0, cents(args.amount, 'amount'), value => formatMoney(value, currency(s) as Currency))),
    effect: (args, { before }) => {
      const saved = known(before, 'invoices', args.invoiceId)
      return { classes: [{ class: 'money', facts: { measure: cents(args.amount, 'amount'), currency: currency(before), counterparty: 'known' } }], summary: { target: { ...customer(before, saved.customerId) }, amount: amount(before, args.amount), items: [`Received for ${saved.number} by ${args.method}`, `Reference: ${args.reference}`] } }
    }, answer: args => ['invoices', args.invoiceId] },
  ...callTools,
]

function visitOf(s: State, id: string) {
  const visit = known(s, 'visits', id), job = row(s, 'jobs', visit.jobId)
  return { ...customer(s, job?.customerId), name: `${job?.number ?? ''} on ${visit.local.date} ${visit.local.start}` }
}
function quoted({ c, result }: Proposed, classes?: ClassAndFacts[]): Effect {
  const saved = result as Row, revision = saved.revisions.at(-1), highest = [...(revision.options ?? [revision])].map((option: Row) => option.totals.total as string).reduce((a, b) => cents(b, 'total') > cents(a, 'total') ? b : a)
  return { classes: classes ?? [promised(c.s, highest)], summary: { target: { ...customer(c.s, saved.customerId) }, amount: amount(c.s, highest), items: [saved.title, ...priceLines(revision)] } }
}
function billed({ c, result }: Proposed, classes?: ClassAndFacts[]): Effect {
  const saved = result as Row, revision = saved.revisions.at(-1)
  return { classes: classes ?? [promised(c.s, revision.totals.total)], summary: { target: { ...customer(c.s, saved.customerId) }, amount: amount(c.s, revision.totals.total), items: facts(row(c.s, 'jobs', saved.jobId)?.title, ...items(revision.lines), classes ? undefined : `Approve ${saved.number}`) } }
}
function finished(args: Args, proposed: Proposed): Effect {
  const { before, result } = proposed, job = known(before, 'jobs', args.jobId), { invoice } = result as Row
  const bill = invoice && billed({ ...proposed, result: invoice }, [standard()])
  return { classes: [standard()], summary: { target: { ...customer(before, job.customerId) }, ...(bill ? { amount: bill.summary.amount } : {}), items: facts(job.status === 'open' && `Mark ${job.number} ${job.title} done`, args.note, args.checklistReason && `Checklist not recorded: ${args.checklistReason}`, ...(bill ? [`Draft ${invoice.number}`, ...bill.summary.items!.slice(1)] : [])) } }
}
/** One visit: whoever approves it sees the words that go into its history and the draft that follows, if one does. */
function finishedVisit(args: Args, proposed: Proposed): Effect {
  const { before, result } = proposed, { invoice, billing, job } = result as Row
  const bill = invoice && billing.state === 'drafted' && billed({ ...proposed, result: invoice }, [standard()])
  return { classes: [standard()], summary: { target: visitOf(before, args.visitId), ...(bill ? { amount: bill.summary.amount } : {}),
    items: facts(`Mark only this visit done, as reported: ${args.note}`, args.checklistReason && `Checklist not recorded: ${args.checklistReason}`, `${job.visitsLeft} other visit${job.visitsLeft === 1 ? '' : 's'} of ${job.number} left as booked`, ...(bill ? [`Draft ${invoice.number}`, ...bill.summary.items!.slice(1)] : [billing.reason])) } }
}
function sending({ before, result }: Proposed, saved: Row, { channel = 'email', again }: Args): Effect {
  const to = (result as Row).to, { totals, n } = saved.revisions.at(-1)
  return { classes: [channel === 'email' ? { class: 'external', facts: { measure: 1, counterparty: 'known' } } : standard()],
    summary: { target: { ...customer(before, saved.customerId) }, ...(channel === 'email' ? { recipients: [to] } : {}), amount: amount(before, totals.total), items: [`${channel === 'email' ? 'Email' : `Given by ${channel}:`} ${saved.number} revision ${n}${again ? ' once more' : ''}`] } }
}
/** Letting a round approve its own future invoices is the same promise as approving them one by one. */
function round(args: Args, { before, c }: Proposed): Effect {
  const job = known(c.s, 'jobs', args.jobId), billing = job.series.billing?.revisions.at(-1), automatic = args.billing?.autoApprove === true
  const total = automatic ? (billing.lines as Row[]).reduce((sum, item) => sum + cents(item.total, 'total'), 0) : 0
  return { classes: [automatic ? { class: 'commitment', facts: { measure: total, currency: currency(before), counterparty: 'known' } } : standard()],
    summary: { target: { ...customer(before, job.customerId) }, ...(automatic ? { amount: { value: total / 100, currency: currency(before) } } : {}),
      items: facts(job.title, args.date && `From ${args.date} ${args.start}–${args.end}`, args.from && `From ${args.from}`, args.rule && `Every ${args.rule.interval ?? 1} ${args.rule.unit}`, args.billing && `Invoiced ${args.billing.mode}${automatic ? ', approved automatically' : ''}`, args.reason) } }
}

/** A native refusal in the agent's words: what the screen would have said, and what to correct. */
const refused = (cause: unknown, tool: Office): never => {
  if (!(cause instanceof Problem)) throw cause
  const said = native(cause), next = tool.next?.[said.code]
  throw next ? new ToolRefusal(said.code, said.message, { next, ...said.details }) : said
}

type Admission = { payload: Args; type: string; authority: string; effect: Effect; delivery: Delivery }
const once = (tool: Office, args: Args, s: State, delivery: Delivery) => { const repeat = tool.repeated?.(args, s, delivery); if (repeat) { const { code, message, ...details } = repeat; throw new ToolRefusal(code, message, details) } }
const same = (a: Effect, b: Effect) => canonicalJson(a) === canonicalJson(b)

export function officeTools(env: Bindings, repeats: Repeats): ToolDefinition[] {
  // One HTTP request's preparation only; an approval prepares again when it runs.
  const admitted = new Map<string, Admission>()
  const commandId = (ctx: ToolContext) => `door-${sha256(canonicalJson({ agent: ctx.agent.id, key: ctx.idempotencyKey }))}`
  const desk = async (ctx: ToolContext) => { const actor = await nativeActor(env, ctx); return { actor, s: deskView(await load(env.DB), actor) } }

  /** The command's own checks and change, stopped before anything is saved or sent. */
  async function prepare(tool: Office, args: Args, ctx: ToolContext): Promise<Admission> {
    const { actor, s: own } = await desk(ctx), s = tool.deliveries ? await deskRecords(env, actor) : own
    try {
      const command = tool.command(args, s)
      let effect: Effect | undefined
      const record = tool.record(args), delivery: Delivery = tool.repeated && record ? await messageStates(env.DB, s.messages.filter(message => message.subjectId === record[1])) : new Map()
      const earlier = await runCommand(env, actor, { commandId: commandId(ctx), ...command }, proposed => { once(tool, args, proposed.before, delivery); effect = tool.effect(args, proposed); return false })
      if (!effect) throw new ToolRefusal('already_recorded', 'This exact call was already saved.', { next: 'Read the record before trying again.', id: earlier?.result?.id })
      const admission = { ...command, authority: JSON.stringify(authority(actor)), effect, delivery }
      admitted.set(`${tool.name}:${ctx.operationId}`, admission)
      return admission
    } catch (cause) { return refused(cause, tool) }
  }

  /** This key was carried out before, so nothing runs now: say what that call did and where its record stands today. */
  async function replayed(tool: Office, args: Args, ctx: ToolContext) {
    const { s } = await desk(ctx), command = await env.DB.prepare('SELECT created_at AS at,result FROM glove_commands WHERE id=?').bind(commandId(ctx)).first<{ at: string; result: string }>()
    if (!command) return
    const first: First = { at: command.at, id: JSON.parse(command.result)?.result?.id }, record = tool.record(args)
    const delivery: Delivery = tool.repeated && record ? await messageStates(env.DB, s.messages.filter(message => message.subjectId === record[1])) : new Map()
    const { code, details, message, next, revision } = tool.standing?.(args, s, first, delivery)
      ?? { message: `This was already done at ${first.at} by an earlier call with this idempotency_key. Nothing was recorded or sent now.`, next: 'For new work, call with a new idempotency_key.' } as Standing
    if (code) throw new ToolRefusal(code, message, { next, ...details })
    repeats.note(ctx, answer => {
      const now = (['customers', 'enquiries', 'jobs', 'visits', 'quotes', 'invoices', 'conversations'] as const).map(kind => row(s, kind, answer.record?.id)).find(Boolean), state = answer.email && delivery.get(answer.email.id)
      const changed = now && answer.record.version !== undefined && now.version !== answer.record.version
      return { repeat: { at: first.at, ...(revision ? { revision } : {}), message: `${message}${changed ? ' The record has changed since; record shows it as it was then.' : ''}`, next }, ...answer,
        ...(state ? { email: { ...answer.email, status: state.status, text: state.text, next: state.next ?? undefined } } : {}) }
    })
  }

  return office.map((tool): ToolDefinition => ({
    name: tool.name, title: tool.title, description: `${tool.description} Same checks and history as the office screen.`,
    scope: 'office:write', readOnly: false, inputSchema: tool.schema, outputSchema: { type: 'object' }, classes: tool.classes, clauses: [...tool.clauses, 'BASE-AGENT-002', 'BASE-AGENT-006', 'BASE-AGENT-012'], untrusted: true,
    async classify(args, ctx, completed) {
      if (completed) { await replayed(tool, args, ctx); return [...completed] }
      return (await prepare(tool, args, ctx)).effect.classes
    },
    async summary(args, ctx) {
      const { summary } = (admitted.get(`${tool.name}:${ctx.operationId}`) ?? await prepare(tool, args, ctx)).effect, does = summary.items ?? []
      return tool.notes ? { ...summary, items: [...does, ...await askedNotes(ctx, tool.name, does, tool.notes(args, (await desk(ctx)).s))] } : summary
    },
    async target(args, ctx) {
      const record = tool.record(args), { s } = await desk(ctx)
      if (!record) return null
      known(s, ...record)
      return { kind: record[0] === 'enquiries' ? 'enquiry' : record[0].slice(0, -1), id: record[1] }
    },
    async revision(args, ctx) { const record = tool.record(args); return record ? row((await desk(ctx)).s, ...record)?.version ?? null : null },
    async run(args, ctx) {
      const admission = admitted.get(`${tool.name}:${ctx.operationId}`), actor = await nativeActor(env, ctx)
      if (!admission || JSON.stringify(authority(actor)) !== admission.authority) throw refusal('revision_conflict')
      try {
        const outcome = await runCommand(env, actor, { commandId: commandId(ctx), type: admission.type, payload: admission.payload }, proposed => {
          once(tool, args, proposed.before, admission.delivery)
          if (!same(tool.effect(args, proposed), admission.effect)) throw refusal('revision_conflict')
          return true
        })
        const after = await deskRecords(env, actor), result = outcome.result as Row, email = after.messages.find(message => admission.type === 'email.send' && message.id === result.id), [kind, id] = tool.answer?.(args, result) ?? tool.record(args) ?? ['customers', result.id]
        const uri = `glove://${kind}/${id}`, saved = email && row(after, kind, id)
        ctx.emit('office.changed', uri, { tool: tool.name })
        return { result: { command: admission.type, record: shown(kind, after, id, new Date().toISOString()) ?? { id },
          ...(email ? { email: { id: email.id, to: email.to, revision: saved && revisionOf(saved, email), status: email.status, text: email.text, ...(email.next ? { next: email.next } : {}) } } : {}),
          ...(result.duplicates?.length ? { possibleDuplicates: result.duplicates.map((entry: Row) => ({ id: entry.id, name: entry.name })) } : {}), ...await tool.more?.(result, after, env) } }
      } catch (cause) { return refused(cause, tool) }
    },
  }))
}

const ownPrices = new Set(['glove.quotes.approve', 'glove.invoices.approve', 'glove.rounds.create', 'glove.rounds.change', 'glove.rounds.billing'])
/**
 * Glove already asks for someone other than an agent to approve the prices it prepared.
 * That stands unless a rule the owner wrote for commitments decides this very call: a rule that
 * does not reach it, by amount or by counterparty, leaves the default for everything else, which
 * is not a decision about prices. A policy the company signs in Business has no such default,
 * so that policy alone decides while the Business is linked.
 */
export const pricePolicy = (env: Bindings) => async ({ tool, classes, policy }: CompanyPolicyInput, ctx: CompanyPolicyContext): Promise<CompanyPolicyDecision> => {
  const allow = { decision: 'allow' as const, rule: 'company-policy', revision: '1' }
  if (!ownPrices.has(tool) || !classes.some(item => item.class === 'commitment')) return allow
  const state = await ctx.db.prepare('SELECT envelope,local_document FROM agent_door_state WHERE id=1').first<{ envelope: string | null; local_document: string | null }>()
  const document: { rules: { id: string; class: string }[] } | null = state?.local_document ? JSON.parse(state.local_document) : null
  const deciding = policy.classes.find(item => item.class === 'commitment')?.rule
  if (businessPolicy(env, state?.envelope) || document?.rules.some(rule => rule.id === deciding && rule.class === 'commitment')) return allow
  return { decision: 'hold', rule: 'agent-price-approval', revision: '1', approvers: ['role:owner'], wait: 'P7D' }
}
