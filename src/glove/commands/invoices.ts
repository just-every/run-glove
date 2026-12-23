import { defaultTaxCode, gstRate, dollarSymbol } from '../currency'
import { allow } from '../access'
import { checkProgress, progressStage } from '../progress-invoices'
import { configureFieldInvoices, fieldInvoiceVisit } from '../field-invoices'
import { addCalendarDays, invoiceDates } from '../receivables'
import { branchIdOf, branchZone } from '../branches'
import { Problem, fail, text, find, expectVersion, put, bump, event, newId, nextNumber, business, type Context, type Row } from '../model'
import { lines, cents, dollars, signedCents, documentDiscount, priceOf, type DocumentDiscount, type Line } from '../money'
import { checkDiscount, givenCents } from '../discounts'
import { priceTax } from '../sales-tax'
import { localParts } from '../time'
import { approval, selfApproval } from './quotes'
import { expenseLines } from './expenses'
import { claimedCaptures, finishedOn, visitBillingKey, visitsToBill, visitToBill } from '../recurring-billing'
import type { Handler } from './types'

// Invoice preparation for the business's own books: a completed job's
// accepted price plus the materials the technician recorded becomes an
// invoice draft; a person approves the exact revision; an export writes each
// approved revision once into a CSV for the accounting system. A change after
// export is a correction revision that names what it corrects, never an edit
// of the exported one.

const who = (c: Context) => ({ id: c.actor.id, name: c.actor.name, role: c.actor.role })
const current = (inv: Row) => inv.revisions[inv.revisions.length - 1]

/** Field captures (added lines and materials) not yet claimed by an invoice, optionally scoped to one visit. */
export function billableCaptures(c: Context, job: Row, visitId?: string, billedCaptureIds: string[] = []): Row[] {
  return c.s.captures.filter(x => x.jobId === job.id && (!visitId || x.visitId === visitId) && ['line', 'material'].includes(x.kind) && !billedCaptureIds.includes(x.id))
}

/** The job's accepted price lines plus field materials priced from the price book (billable expenses join them in invoice.prepare). */
export function suggested(c: Context, job: Row, visitId?: string, base: Line[] = job.lines, billedCaptureIds: string[] = []): Line[] {
  const captures = billableCaptures(c, job, visitId, billedCaptureIds)
  const materials = captures.filter(x => x.kind === 'material')
  const unpriced = materials.filter(m => !m.serviceId)
  if (!base.length && !materials.length && !captures.some(x => x.kind === 'line')) fail('NO_LINES', 'This service call has no lines yet. Prepare the invoice with explicit lines.')
  if (unpriced.length) fail('UNPRICED_MATERIALS', 'Some recorded materials are not in the price book. Prepare the invoice with explicit lines that price them.', { materials: unpriced.map(m => ({ captureId: m.id, description: m.description, quantity: m.quantity })) })
  // BOOK-005: work a technician added on a service call, at its price-book price.
  const added = captures.filter(x => x.kind === 'line')
  return lines([...base, ...added.map(a => {
    const service = find(c.s, 'services', a.serviceId)
    return { description: `${a.description} (added on site, approved by ${a.approval.customerName})`, quantity: a.quantity, ...priceOf(service), tax: service.tax, serviceId: service.id }
  }), ...materials.map(m => {
    const service = find(c.s, 'services', m.serviceId)
    return { description: `${m.description} (used on site)`, quantity: m.quantity, ...priceOf(service), tax: service.tax, serviceId: service.id }
  })], 'lines', gstRate(business(c.s).currency))
}

/** QUOTE-007, QUOTE-019: a revision keeps its document discount; giving more than the job's accepted discount needs the owner's limit. */
function revision(c: Context, job: Row, priced: Line[], n: number, extra: Record<string, unknown> = {}, discount: DocumentDiscount | null = job.discount ?? null) {
  const totals = priceTax(c.s, job, priced, c.now, job.totals?.taxContext, discount)
  checkDiscount(c, priced, totals, job.totals ? givenCents(job.lines, job.totals) : 0)
  const presented = priced.map(l => { const old = job.lines.find((x: Row) => x.serviceId === l.serviceId && x.description === l.description), item = c.s.services.find(i => i.id === l.serviceId); return { ...l, customerDescription: (l as Line & { customerDescription?: string; images?: Row[] }).customerDescription ?? old?.customerDescription ?? item?.description ?? '', images: structuredClone((l as Line & { customerDescription?: string; images?: Row[] }).images ?? old?.images ?? item?.images ?? []) } })
  return { n, lines: presented, discount, totals, preparedBy: who(c), preparedAt: c.now, approval: null, export: null, ...extra }
}

/** Explicit invoice edits default to the referenced item's tax treatment. */
const invoiceLines = (c: Context, value: unknown) => lines(Array.isArray(value) ? value.map(l => ({ ...l, tax: l?.tax ?? c.s.services.find(x => x.id === l?.serviceId)?.tax ?? defaultTaxCode(c.s.business[0]?.currency) })) : value, 'lines', gstRate(c.s.business[0]?.currency))

const csvCell = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
const dayFirstDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/** Xero's documented sales-invoice import columns (AU and NZ), one row per line. */
export const exportColumns = ['*ContactName', 'EmailAddress', 'POAddressLine1', '*InvoiceNumber', 'Reference', '*InvoiceDate', '*DueDate', '*Description', '*Quantity', '*UnitAmount', '*AccountCode', '*TaxType', 'Currency']
// US exports carry recorded tax amounts, rather than asking an AU import to
// recalculate them. Document tax columns are written on the first line only.
export const salesTaxExportColumns = [...exportColumns, 'Branch', 'TaxJurisdiction', 'TaxRate', 'DocumentTaxableSubtotal', 'DocumentTaxAmount', 'DocumentTotal']

/** A line priced with GST, as Xero reads it: a unit amount before GST (up to four places) that gives the line's exact amount, or one lot of it when none does. */
function exportUnit(line: Line) {
  const amount = signedCents(line.total, 'total') / 100, unit = (amount / Number(line.quantity)).toFixed(4)
  return Math.round(Number(unit) * Number(line.quantity) * 100) === Math.round(amount * 100) ? [line.description, line.quantity, unit.replace(/0{1,2}$/, '')] : [`${line.quantity} × ${line.description}`, '1', line.total]
}

/** Each line's GST, and the GST its document discount takes off, adding up to the revision's own. */
function exportTaxes(rev: Row, rate: number) {
  let base = 0, given = 0
  const lines = (rev.lines as Line[]).map(line => {
    if (line.tax === 'FREE') return 0
    if (line.totalWithTax) return signedCents(line.totalWithTax, 'totalWithTax') - signedCents(line.total, 'total')
    base += signedCents(line.total, 'total')
    const through = Math.sign(base) * Math.round(Math.abs(base) * rate / 100), own = through - given
    given = through
    return own
  })
  return { lines, discount: cents(rev.totals.gst, 'gst') - lines.reduce((sum, tax) => sum + tax, 0) }
}

/** Shared single-job preparation, including its pricing and approval boundary. */
export function prepare(c: Context, p: any) {
  const job = find(c.s, 'jobs', p.jobId)
  if (c.actor.branch && branchIdOf(c.s, job) !== c.actor.branch.id) fail('NOT_FOUND', 'No such job in your branch.', null, 404)
  if (p.visitId !== undefined) return prepareVisit(c, job, p)
  if (job.series?.billing) fail('RECURRING_BILLING', `${job.number} has an invoicing rule, so it takes no invoice for the whole job. Prepare a finished visit the rule does not bill on its own, with its visitId.`, { unbilledVisits: visitsToBill(c.s, job, c.now) })
  if (job.series && p.progress === undefined && job.status === 'open') fail('JOB_STATE', `${job.number} repeats, so it is still open. Prepare each finished visit on its own, with its visitId.`, { unbilledVisits: visitsToBill(c.s, job, c.now) })
  if (p.progress === undefined && job.status !== 'completed') fail('JOB_STATE', `Invoices are prepared for completed jobs; ${job.number} is ${job.status}.`)
  if (p.progress === undefined && c.s.invoices.some(i => i.jobId === job.id)) fail('DUPLICATE', `${job.number} already has an invoice; revise or correct it.`)
  if (p.progress !== undefined && !['open', 'completed'].includes(job.status)) fail('JOB_STATE', 'Prepare progress invoices on an open or completed job.')
  const progress = p.progress === undefined ? null : progressStage(c, job, p.progress)
  if (progress && p.lines === undefined) fail('INPUT', 'Enter the exact lines for this stage; prior stages and extras are never billed automatically.', null, 400)
  const billed = p.lines === undefined ? expenseLines(c, job) : []
  const priced = p.lines === undefined ? invoiceLines(c, [...suggested(c, job), ...billed.map(b => b.line)]) : invoiceLines(c, p.lines)
  // Only a default-priced invoice carries the job's captures; explicit lines (every progress stage) price exactly what they list and claim none.
  const capturesPriced = p.lines === undefined ? billableCaptures(c, job).map(x => x.id) : []
  const row = put(c.s, 'invoices', { id: newId(), version: 1, createdAt: c.now, number: nextNumber(c, 'invoice', branchIdOf(c.s, job)), branchId: branchIdOf(c.s, job), jobId: job.id, customerId: job.customerId, status: 'draft', ...(progress ? { progress } : {}), ...(capturesPriced.length ? { capturesPriced } : {}), revisions: [revision(c, job, priced, 1, {}, p.discount === undefined ? progress ? null : job.discount ?? null : documentDiscount(p.discount))] })
  checkProgress(c, row, current(row).totals.total)
  for (const payment of c.s.payments.filter(p => (!progress || progress.final) && ['deposit', 'financing'].includes(p.kind) && p.jobId === job.id && !p.invoiceId)) {
    bump(c.s, 'payments', payment, { invoiceId: row.id, invoiceNumber: row.number })
    for (const refund of c.s.payments.filter(r => r.kind === 'refund' && r.paymentId === payment.id && !r.invoiceId)) {
      bump(c.s, 'payments', refund, { invoiceId: row.id, invoiceNumber: row.number })
      event(c, { jobId: job.id, subjectKind: 'payment', subjectId: refund.id, kind: 'refund.allocated', summary: `Original-method refund linked with its job-held payment to ${row.number}`, data: { refundId: refund.id, paymentId: payment.id, invoiceId: row.id, status: refund.status } })
    }
    event(c, { jobId: job.id, subjectKind: 'payment', subjectId: payment.id, kind: `${payment.kind}.allocated`, summary: `Job-held deposit linked to ${row.number}; only confirmed funds reduce the amount due`, data: { paymentId: payment.id, invoiceId: row.id, status: payment.status } })
  }
  for (const b of billed) bump(c.s, 'expenses', b.expense, { invoiceId: row.id })
  event(c, { jobId: job.id, subjectKind: 'invoice', subjectId: row.id, kind: 'invoice.prepared', summary: `${row.number} prepared by ${c.actor.name} (${c.actor.role}): ${dollarSymbol(c.s.business[0]?.currency)}${current(row).totals.total} incl. tax`, data: { revision: 1, ...(progress ? { stage: progress.name, final: progress.final, sourceTotal: progress.sourceTotal } : {}) } })
  return row
}

/** One finished visit of a repeating job that no billing rule bills. It takes the same key a per-visit rule would give it, so it is billed once. */
function prepareVisit(c: Context, job: Row, p: any) {
  if (p.progress !== undefined) fail('INPUT', 'Prepare a progress stage for the job, not for one visit.', null, 400)
  if (!job.series) fail('NOT_SERIES', `${job.number} does not repeat; prepare its invoice without visitId.`)
  const visit = c.s.visits.find(v => v.id === p.visitId && v.jobId === job.id) ?? fail('NOT_FOUND', `No such visit on ${job.number}.`, null, 404)
  if (visit.status !== 'completed') fail('JOB_STATE', `Invoices are prepared for finished visits; this visit is ${visit.status}.`)
  const key = visitBillingKey(job, visit), earlier = c.s.invoices.find(i => i.recurring?.key === key)
  if (earlier) fail('DUPLICATE', `This visit is already on ${earlier.number}; revise or correct it.`)
  const open = visitToBill(c.s, job, visit, c.now) ?? fail('RECURRING_BILLING', `This visit is covered by ${job.number}'s invoicing rule or an invoice for the whole job.`)
  if (open.missed && p.lines === undefined) fail('RECURRING_BILLING', `${job.number}'s invoicing rule could not price this visit: ${open.missed} Give the lines to price it.`)
  // The visit's captures and expenses are settled here, also when a person priced the lines, so no later invoice adds them again.
  const claimed = claimedCaptures(c.s, job), captureIds = billableCaptures(c, job, visit.id, claimed).map(x => x.id)
  const billed = expenseLines({ ...c, s: { ...c.s, expenses: c.s.expenses.filter(e => e.visitId === visit.id) } }, job)
  const priced = p.lines === undefined ? invoiceLines(c, [...suggested(c, job, visit.id, job.lines, claimed), ...billed.map(b => b.line)]) : invoiceLines(c, p.lines)
  const row = prepareRecurringInvoice(c, job, priced, { key, mode: 'per-visit', dueDate: finishedOn(c.s, job, visit), ruleRevision: null, ruleBy: null, captureIds, visitId: visit.id }, p.discount === undefined ? job.discount ?? null : documentDiscount(p.discount))
  for (const b of billed) bump(c.s, 'expenses', b.expense, { invoiceId: row.id })
  return row
}

/** Internal recurring occurrence preparation. Public invoice.prepare cannot supply this metadata. Without a rule the person or agent asking is its preparer. */
export function prepareRecurringInvoice(c: Context, job: Row, priced: Line[], recurring: Record<string, any>, discount: DocumentDiscount | null = null) {
  const existing = c.s.invoices.find(i => i.jobId === job.id && i.recurring?.key === recurring.key)
  if (existing) return existing
  const row = put(c.s, 'invoices', { id: newId(), version: 1, createdAt: c.now, number: nextNumber(c, 'invoice', branchIdOf(c.s, job)), branchId: branchIdOf(c.s, job), jobId: job.id, customerId: job.customerId, status: 'draft', recurring, revisions: [revision(c, job, priced, 1, recurring.ruleBy ? { preparedBy: { id: 'glove-recurring-billing', name: 'Glove recurring billing', role: 'automation', authorizedBy: recurring.ruleBy } } : {}, discount)] })
  event(c, { jobId: job.id, subjectKind: 'invoice', subjectId: row.id, kind: 'invoice.prepared', summary: `${row.number} proposed for ${job.number}, billing date ${recurring.dueDate}; not approved, not sent`, data: { revision: 1, recurringKey: recurring.key, ruleRevision: recurring.ruleRevision } })
  return row
}

export const invoices: Handler = async (c, type, p) => {
  if (['invoice.revise', 'invoice.correct', 'invoice.approve'].includes(type) && c.s.invoices.find(i => i.id === p.invoiceId)?.openingBalance) fail('IMPORTED_INVOICE', 'An imported opening balance is source history, not a new Glove invoice to approve or export.')
  switch (type) {
    case 'invoice.fieldConfigure': return configureFieldInvoices(c, p)
    case 'invoice.fieldPrepare': {
      const { visit, job } = fieldInvoiceVisit(c.s, c.actor, p.visitId)
      if (Object.keys(p).some(key => !['visitId', 'deviceTime'].includes(key))) fail('INPUT', 'A field invoice request names only your visit and its capture time.', null, 400)
      if (typeof p.deviceTime !== 'string' || !Number.isFinite(Date.parse(p.deviceTime))) fail('INPUT', 'Record the phone capture time.', null, 400)
      const row = prepare(c, { jobId: job.id })
      bump(c.s, 'invoices', row, { fieldPreparation: { visitId: visit.id, technicianId: visit.technicianId, deviceTime: new Date(p.deviceTime).toISOString() } })
      return { id: row.id, number: row.number, status: 'draft', visitId: visit.id, jobId: job.id, deskApprovalRequired: true }
    }
    case 'invoice.prepareBatch': {
      allow(c.actor, 'invoice.prepare')
      if (!Array.isArray(p.jobIds) || p.jobIds.length < 1 || p.jobIds.length > 50 || p.jobIds.some((id: unknown) => typeof id !== 'string' || !id.trim() || id.length > 100) || new Set(p.jobIds).size !== p.jobIds.length) fail('INPUT', 'Choose 1 to 50 distinct jobIds.', { field: 'jobIds' }, 400)
      const results = p.jobIds.map((jobId: string) => {
        // A refused item must not consume numbers or retain any partial writes.
        const item = { ...c, s: structuredClone(c.s), events: [...c.events], files: [...c.files], sql: [...c.sql] }
        try {
          const invoice = prepare(item, { jobId })
          Object.assign(c, item)
          return { jobId, ok: true, invoice }
        } catch (error) {
          if (!(error instanceof Problem)) throw error
          return { jobId, ok: false, error: { code: error.code, message: error.message, details: error.details } }
        }
      })
      // Even an entirely refused batch records the office's action and can replay.
      event(c, { jobId: null, subjectKind: 'business', subjectId: business(c.s).id, kind: 'invoice.batchPrepared', summary: `${c.actor.name} prepared ${results.filter((r: { ok: boolean }) => r.ok).length} of ${results.length} selected invoices`, data: { prepared: results.filter((r: { ok: boolean }) => r.ok).length, refused: results.filter((r: { ok: boolean }) => !r.ok).length } })
      return { results }
    }
    case 'invoice.prepare': {
      return prepare(c, p)
    }
    case 'invoice.revise':
    case 'invoice.correct': {
      const inv = find(c.s, 'invoices', p.invoiceId)
      expectVersion(inv, p.version)
      const correcting = type === 'invoice.correct', last = current(inv)
      if (correcting !== (inv.status === 'exported')) fail('INVOICE_STATE', correcting ? 'Only an exported invoice is corrected; revise this draft instead.' : 'This invoice was exported; record a correction instead of changing it.')
      const reason = text(p.reason, 'reason', { max: 500 })
      const n = inv.revisions.length + 1
      // A draft that follows an export (a correction, or a revision of one) corrects the last exported revision.
      const exported = [...inv.revisions].reverse().find((r: Row) => r.export)
      const next = revision(c, find(c.s, 'jobs', inv.jobId), invoiceLines(c, p.lines), n, { reason, corrects: exported ? { revision: exported.n, exportNumber: exported.export.number, total: exported.totals.total } : null }, p.discount === undefined ? last.discount ?? null : documentDiscount(p.discount))
      checkProgress(c, inv, next.totals.total)
      const row = bump(c.s, 'invoices', inv, { status: 'draft', revisions: [...inv.revisions, next] })
      event(c, { jobId: inv.jobId, subjectKind: 'invoice', subjectId: inv.id, kind: correcting ? 'invoice.corrected' : 'invoice.revised', summary: correcting ? `${inv.number} correction revision ${n} (${dollarSymbol(c.s.business[0]?.currency)}${next.totals.total}) corrects revision ${last.n} exported in ${last.export.number}: ${reason}` : `${inv.number} revision ${n} (${dollarSymbol(c.s.business[0]?.currency)}${next.totals.total}): ${reason}`, data: { revision: n } })
      return row
    }
    case 'invoice.approve': {
      allow(c.actor, 'invoice.approve')
      const inv = find(c.s, 'invoices', p.invoiceId)
      expectVersion(inv, p.version)
      const rev = current(inv)
      if (inv.status !== 'draft') fail('INVOICE_STATE', `This invoice is ${inv.status}.`)
      if (p.revision !== rev.n) fail('REVISION', `Approve the current revision (${rev.n}).`, { current: rev.n })
      selfApproval(c, rev.preparedBy)
      checkProgress(c, inv, rev.totals.total)
      // A customer that requires a purchase-order number gets none of its invoices approved without one.
      const poNumber = text(p.poNumber, 'poNumber', { optional: true, max: 60 }) || inv.poNumber || ''
      if (!poNumber && find(c.s, 'customers', inv.customerId).requirePo) fail('PO_REQUIRED', 'This customer requires a purchase-order number on its invoices. Enter it to approve.', null, 400)
      const issuedOn = localParts(c.now, branchZone(c.s, find(c.s, 'jobs', inv.jobId))).date
      const monthly = inv.recurring?.mode === 'fixed-monthly'
      if (monthly && issuedOn < inv.recurring.periodEnd) fail('BILLING_EARLY', 'Approve a fixed monthly invoice on or after its period end.')
      const proposed = monthly ? inv.recurring.periodEnd : issuedOn
      const approvalAt = { ...who(c), at: c.now }
      const dates = invoiceDates(c.s, inv) ?? { issuedOn: proposed, dueOn: addCalendarDays(issuedOn > proposed ? issuedOn : proposed, business(c.s).paymentTermsDays), termsDays: business(c.s).paymentTermsDays, basis: monthly ? `fixed monthly period end; terms frozen at first approval${issuedOn > proposed ? '; approved after period end, due from approval date' : ''}` : 'terms frozen at first approval', ...(monthly ? { approvedOn: issuedOn, approvedAfterPeriodEnd: issuedOn > proposed } : {}) }
      const row = bump(c.s, 'invoices', inv, { status: 'approved', dates, ...(inv.recurring && !inv.approvalAt ? { approvalAt } : {}), ...(poNumber ? { poNumber } : {}), revisions: [...inv.revisions.slice(0, -1), { ...rev, approval: approvalAt }] })
      approval(c, 'invoice', row, `${inv.number} revision ${rev.n} · ${dollarSymbol(c.s.business[0]?.currency)}${rev.totals.total} incl. tax`, rev.n, rev.preparedBy, 'approved')
      event(c, { jobId: inv.jobId, subjectKind: 'invoice', subjectId: inv.id, kind: 'invoice.approved', summary: `${inv.number} revision ${rev.n} approved by ${c.actor.name}${rev.preparedBy.role === 'agent' ? ` (prepared by agent ${rev.preparedBy.name})` : ''}`, data: null })
      return row
    }
    case 'invoice.export': {
      const b = business(c.s), ready = c.s.invoices.filter(i => i.status === 'approved')
      if (!ready.length) fail('NOTHING_TO_EXPORT', 'No approved invoice revision is waiting for export.')
      const number = nextNumber(c, 'export')
      const us = ready.some(inv => (current(inv).totals.currency ?? b.currency) === 'USD')
      const withTaxes = !us && ready.some(inv => current(inv).totals.discount?.amountWithTax || current(inv).lines.some((line: Line) => line.totalWithTax))
      const rows: string[][] = []
      const included = ready.map(inv => {
        const rev = current(inv), customer = find(c.s, 'customers', inv.customerId), job = find(c.s, 'jobs', inv.jobId)
        const currency = rev.totals.currency ?? b.currency ?? 'AUD', dates = invoiceDates(c.s, inv)!, date = dates.issuedOn
        const displayDate = gstRate(currency) ? dayFirstDate : (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`
        const context = rev.totals.taxContext, breakdown = rev.totals.taxBreakdown ?? []
        const exportTaxType = (taxable: boolean) => {
          if (currency === 'NZD') return taxable ? '15% GST on Income' : 'No GST'
          if (currency === 'AUD') return taxable ? 'GST on Income' : 'GST Free Income'
          return taxable ? context?.jurisdiction || 'No sales tax configured' : 'Tax exempt'
        }
        const branchId = branchIdOf(c.s, job), branch = c.s.branches.find(x => x.id === branchId)?.name ?? 'Main business'
        const invoiceNumber = rev.corrects ? `${inv.number}-R${rev.n}` : inv.number
        const reference = (inv.poNumber ? `PO ${inv.poNumber} · ` : '') + (rev.corrects ? `${job.number} corrects ${inv.number} rev ${rev.corrects.revision} (${rev.corrects.exportNumber}): ${rev.reason}` : job.number)
        // Prices with GST keep their GST to the cent, so the file gives each line's GST instead of leaving it to be worked out again.
        const taxes = gstRate(currency) && (rev.totals.discount?.amountWithTax || rev.lines.some((line: Line) => line.totalWithTax)) ? exportTaxes(rev, gstRate(currency)!) : null
        for (const [index, line] of (rev.lines as Line[]).entries()) {
          const taxable = line.tax !== 'FREE' && !context?.exempt && (context?.taxLabor !== false || !line.serviceId || !context.laborServiceIds.includes(line.serviceId))
          const taxType = exportTaxType(taxable)
          const row = [customer.name, customer.apEmail || customer.email || '', customer.billingAddress ?? '', invoiceNumber, reference, displayDate(date), displayDate(dates.dueOn), ...(line.totalWithTax ? exportUnit(line) : [line.description, line.quantity, line.unitPrice]), '200', taxType, currency]
          if (withTaxes) row.push(taxes ? dollars(taxes.lines[index]) : '')
          if (us) row.push(branch, index === 0 ? breakdown.map((x: Row) => x.jurisdiction).join('; ') : '', index === 0 ? breakdown.map((x: Row) => x.rate).join('; ') : '', index === 0 ? breakdown.map((x: Row) => x.taxable).join('; ') : '', index === 0 ? rev.totals.gst : '', index === 0 ? rev.totals.total : '')
          rows.push(row)
        }
        // QUOTE-007, QUOTE-019: the document discount follows its lines, split into its non-taxable and taxable amounts.
        const d = rev.totals.discount
        if (d) for (const [part, taxable] of [[d.nonTaxable, false], [d.taxable, true]] as const) {
          if (cents(part, 'discount') === 0) continue
          const taxType = exportTaxType(taxable)
          const row = [customer.name, customer.apEmail || customer.email || '', customer.billingAddress ?? '', invoiceNumber, reference, displayDate(date), displayDate(dates.dueOn), `Discount: ${d.reason} (${d.kind === 'percent' ? `${d.value}%` : `${dollarSymbol(currency)}${d.value}`}) on ${taxable ? 'taxable' : 'non-taxable'} lines`, '1', `-${part}`, '200', taxType, currency]
          if (withTaxes) row.push(taxes ? dollars(taxable ? taxes.discount : 0) : '')
          if (us) row.push(branch, '', '', '', '', '')
          rows.push(row)
        }
        return { invoiceId: inv.id, revision: rev.n, invoiceNumber, total: rev.totals.total, currency, branchId, taxBreakdown: breakdown }
      })
      const csv = [us ? salesTaxExportColumns : withTaxes ? [...exportColumns, 'TaxAmount'] : exportColumns, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
      const total = dollars(included.reduce((sum, i) => sum + cents(i.total, 'total'), 0))
      const exported = put(c.s, 'exports', { id: newId(), version: 1, createdAt: c.now, number, format: us ? 'glove-sales-invoice-csv' : 'xero-sales-invoice-csv', invoices: included, total, csv, by: who(c) })
      for (const inv of ready) {
        const rev = current(inv)
        bump(c.s, 'invoices', inv, { status: 'exported', revisions: [...inv.revisions.slice(0, -1), { ...rev, export: { exportId: exported.id, number, at: c.now } }] })
        const job = find(c.s, 'jobs', inv.jobId)
        if (job.status === 'completed' && (!inv.progress || inv.progress.final)) bump(c.s, 'jobs', job, { status: 'invoiced' })
        event(c, { jobId: inv.jobId, subjectKind: 'invoice', subjectId: inv.id, kind: 'invoice.exported', summary: `${inv.number} revision ${rev.n} exported in ${number} by ${c.actor.name}`, data: { exportId: exported.id } })
      }
      return { id: exported.id, number, invoices: included, total }
    }
  }
}
