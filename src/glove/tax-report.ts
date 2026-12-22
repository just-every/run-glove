import { branchZone } from './branches'
import { creditsOn, portionOf, revisionTax, taxLines, type TaxLine } from './credits'
import type { Row, State } from './model'
import { cents, dollars } from './money'
import { localParts } from './time'

// The sales-tax report (REPORT-002, REPORT-004): the tax owed for a period in
// one row per branch, jurisdiction, rate and currency. On the invoiced basis
// that is the approved invoices' tax less the tax in credits; once Stripe has
// been connected it is the tax in the money collected. Either way a reduction
// counts on the day it was made and is shown as its own amount.

type Entry = TaxLine & { date: string; invoiceId: string | null; reduction: boolean }
type Period = (date: string) => boolean

export const invoicedBasis = 'tax on approved invoices by issue date, less the tax in credits by the date each credit was made. A refund that also comes off the bill counts once, through its credit. Payments, tips, deposits, and refunds that do not come off the bill change nothing. Credits on imported opening balances are not counted, because Glove does not hold their tax'
export const collectedBasis = 'Stripe test mode: tax collected from confirmed payments and deposits by the date each was confirmed, up to the tax the invoice charges. Returned payments, refunds and credits lower it by the date each was made, and one correction counts once. Tips, overpayments and refunds of overpayments change nothing'

function invoiced(s: State, approved: { inv: Row; rev: Row; date: string }[], inPeriod: Period): Entry[] {
  const charged = approved.flatMap(x => revisionTax(s, x.inv, x.rev).map(l => ({ ...l, date: x.date, invoiceId: x.inv.id, reduction: false })))
  const credited = s.invoices.flatMap(inv => creditsOn(s, inv).flatMap(c => {
    const date = localParts(c.at, branchZone(s, inv)).date
    return inPeriod(date) ? c.tax.map(l => ({ ...l, taxable: -l.taxable, tax: -l.tax, date, invoiceId: inv.id, reduction: true })) : []
  }))
  return [...charged, ...credited]
}

type Bill = { total: number; lines: TaxLine[] }
type Step = { at: string; date: string; cash: number; credit: number; approved?: Bill; saved?: Bill }
const lineKey = (l: TaxLine) => JSON.stringify([l.branchId, l.jurisdictionId, l.rate, l.currency])

/**
 * The tax in the money held for each invoice, step by step. Money counts up to
 * what the invoice still charges after credits, so an overpayment holds no tax
 * and a credit with its refund lowers it once. Before an invoice is approved, a
 * deposit counts by the breakdown saved with it.
 */
function collected(s: State, inPeriod: Period): Entry[] {
  const steps = new Map<string, { invoiceId: string | null; steps: Step[] }>()
  for (const p of s.payments) for (const e of p.effects ?? []) {
    const invoiceId = e.invoiceId ?? p.invoiceId ?? null, key = invoiceId ?? `job:${p.jobId}`
    if (!steps.has(key)) {
      const inv = invoiceId && s.invoices.find(i => i.id === invoiceId)
      steps.set(key, { invoiceId, steps: inv ? inv.revisions.filter((r: Row) => r.approval).map((r: Row) => ({ at: r.approval.at, date: localParts(r.approval.at, branchZone(s, inv)).date, cash: 0, credit: 0, approved: { total: cents(r.totals.total, 'total'), lines: revisionTax(s, inv, r) } })) : [] })
    }
    const credit = p.kind === 'credit', breakdown = e.taxBreakdown ?? p.taxBreakdown ?? []
    steps.get(key)!.steps.push({ at: e.at, date: localParts(e.at, branchZone(s, p)).date, cash: credit ? 0 : e.amountCents, credit: credit ? e.amountCents : 0, ...(breakdown.length ? { saved: { total: cents(e.taxTotalAmount ?? p.taxTotalAmount ?? p.amount, 'amount'), lines: taxLines(breakdown, p.currency) } } : {}) })
  }
  return [...steps.values()].flatMap(({ invoiceId, steps }) => {
    let bill: Bill | undefined, cash = 0, credit = 0, held = 0, tax: TaxLine[] = []
    return steps.sort((a, b) => a.at.localeCompare(b.at)).flatMap(step => {
      bill = step.approved ?? bill ?? step.saved
      cash += step.cash; credit += step.credit
      if (!bill) return []
      const now = Math.max(0, Math.min(cash, bill.total - credit)), total = bill.total
      const next = total ? bill.lines.map(l => portionOf(l, now, total)) : []
      const entries = [...new Map([...next, ...tax].map(l => [lineKey(l), l])).entries()].flatMap(([key, line]) => {
        const change = (field: 'taxable' | 'tax') => (next.find(l => lineKey(l) === key)?.[field] ?? 0) - (tax.find(l => lineKey(l) === key)?.[field] ?? 0)
        const moved = { taxable: change('taxable'), tax: change('tax') }
        if (now === held && !moved.taxable && !moved.tax) return []
        return [{ ...line, ...moved, date: step.date, invoiceId, reduction: moved.tax < 0 || !moved.tax && now < held }]
      })
      held = now; tax = next
      return entries.filter(e => inPeriod(e.date))
    })
  })
}

const figures = (list: Entry[]) => {
  const sum = (rows: Entry[], k: 'taxable' | 'tax') => rows.reduce((n, x) => n + x[k], 0)
  const reductions = list.filter(x => x.reduction), before = list.filter(x => !x.reduction)
  return { invoices: new Set(before.map(x => x.invoiceId)).size, taxable: dollars(sum(list, 'taxable')), taxBeforeReductions: dollars(sum(before, 'tax')), reductions: reductions.length, taxReductions: dollars(-sum(reductions, 'tax')), tax: dollars(sum(list, 'tax')) }
}

export function taxReport(s: State, approved: { inv: Row; rev: Row; date: string }[], from: string, to: string) {
  const inPeriod: Period = date => date >= from && date <= to
  // Disconnecting Stripe keeps the collected basis of its retained payments.
  const byCash = !!s.business[0]?.stripe || s.payments.some(p => p.mode === 'test' && ['card', 'ach'].includes(p.method))
  const entries = byCash ? collected(s, inPeriod) : invoiced(s, approved, inPeriod)
  return { basis: byCash ? collectedBasis : invoicedBasis, jurisdictions: [...new Set(entries.map(lineKey))].map(key => {
    const list = entries.filter(x => lineKey(x) === key), first = list[0]
    const months = [...new Set(list.map(x => x.date.slice(0, 7)))].sort()
    return { branchId: first.branchId, branch: s.branches.find(b => b.id === first.branchId)?.name ?? 'Main business', jurisdictionId: first.jurisdictionId, jurisdiction: first.jurisdiction, rate: first.rate, currency: first.currency, ...figures(list), byMonth: months.map(month => ({ month, ...figures(list.filter(x => x.date.startsWith(month))) })) }
  }) }
}

/** The report's rows as CSV. The first five columns keep their earlier places. */
export function taxTable(r: Pick<ReturnType<typeof taxReport>, 'basis' | 'jurisdictions'>): string[][] {
  type Figures = ReturnType<typeof figures>
  const row = (j: { branch: string; jurisdiction: string; rate: string; currency: string }, period: string, f: Figures) => [j.branch, j.jurisdiction, period, String(f.invoices), f.tax, j.rate, j.currency, f.taxable, f.taxBeforeReductions, String(f.reductions), f.taxReductions]
  return [['branch', 'jurisdiction', 'month', 'invoices', 'tax', 'rate', 'currency', 'taxable', 'tax before reductions', 'reductions', 'tax reductions'],
    ...r.jurisdictions.flatMap(j => [...j.byMonth.map(m => row(j, m.month, m)), row(j, 'total', j)])]
}
