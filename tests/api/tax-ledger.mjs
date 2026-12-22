// One electrician's month of invoices, credits and refunds against a ledger worked out by hand.
// The records are made through the real doors; only the clock and Stripe's edge are synthetic.
import assert from 'node:assert/strict'
import { connectPayments } from '../fixtures/payment-journey.mjs'

export const taxColumns = ['branch', 'jurisdiction', 'month', 'invoices', 'tax', 'rate', 'currency', 'taxable', 'tax before reductions', 'reductions', 'tax reductions']
const figures = x => [x.taxable, x.taxBeforeReductions, String(x.reductions), x.taxReductions]
/** The CSV rows a tax report's JSON stands for. */
export const taxTable = json => [taxColumns, ...json.jurisdictions.flatMap(j => [...j.byMonth.map(m => [j.branch, j.jurisdiction, m.month, String(m.invoices), m.tax, j.rate, j.currency, ...figures(m)]), [j.branch, j.jurisdiction, 'total', String(j.invoices), j.tax, j.rate, j.currency, ...figures(j)]]),
  ...(json.approvedAfterPeriodEnd ?? []).map(x => [x.label, x.number, `issued ${x.issuedOn}; approved ${x.approvedOn}; due ${x.dueOn}`, ...Array(8).fill('')]),
  ['basis', json.basis, ...Array(9).fill('')]]

const read = async (h, path, options) => {
  const response = await h.request(path, options)
  assert.equal(response.status, 200, await response.clone().text())
  return response
}
/** Each row as [jurisdiction, rate, currency, invoices, before, reductions, taken off, tax owed]. */
export const owed = async (h, from, to, options) => (await read(h, `/api/glove/reports/tax.json?from=${from}&to=${to}`, options).then(r => r.json())).jurisdictions
  .map(j => [j.jurisdictionId, j.rate, j.currency, j.invoices, j.taxBeforeReductions, j.reductions, j.taxReductions, j.tax]).sort()

/** A finished job's invoice, approved now. */
async function bill(h, customer, site, technician, person, lines, { date, start }) {
  const job = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: 'Electrical work', lines })
  const visit = await h.command('visit.book', { jobId: job.id, technicianId: technician.id, date, start, end: `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:00` })
  await person.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
  await person.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Work finished', signoff: { absentReason: 'Customer away' } })
  const draft = await h.command('invoice.prepare', { jobId: job.id })
  return h.command('invoice.approve', { invoiceId: draft.id, version: draft.version, revision: 1 })
}
const pay = (h, inv, amount) => h.command('payment.record', { invoiceId: inv.id, version: inv.version, method: 'check', amount, reference: 'Check' })
const credit = (h, inv, amount) => h.command('payment.credit', { invoiceId: inv.id, version: inv.version, amount, reference: 'Agreed price reduction' })
const refund = (h, inv, payment, amount, balance) => h.command('payment.refund', { invoiceId: inv.id, version: inv.version, paymentId: payment.id, paymentVersion: payment.version, amount, balance, reason: 'Agreed with the customer' })

export async function electricianMonth(h, { currency, timezone, taxSettings, tax }) {
  await h.command('business.save', { name: 'Synthetic Electric', currency, timezone, ...(taxSettings ? { taxSettings } : {}) })
  const person = await h.person('Ledger Technician', 'technician')
  const technician = await h.command('technician.save', { name: 'Ledger Technician', operatorId: person.id })
  const customer = await h.command('customer.save', { name: 'Ledger Customer' })
  const site = await h.command('site.save', { customerId: customer.id, address: currency === 'USD' ? '10 Service St, Austin TX 78704' : '14 Harbour St, Balmain NSW 2041' })
  const line = (unitPrice, code = tax) => ({ description: 'Electrical work', quantity: '1', unitPrice, tax: code })
  const make = (lines, start) => bill(h, customer, site, technician, person, lines, { date: '2026-11-26', start })
  await h.setTime('2026-11-26T17:00:00.000Z')
  const partial = await make([line('400.00')], '08:00')
  const reduced = await make([line('200.00')], '09:00')
  const overpaid = await make([line('100.00')], '10:00')
  // Half its lines carry no tax, and its credits split unevenly to the cent.
  const mixed = await make([line('33.33'), line('66.67', 'FREE')], '11:00')
  const later = await make([line('150.00')], '12:00')
  return { h, technician, customer, partial, reduced, overpaid, mixed, later, total: inv => inv.revisions.at(-1).totals.total }
}

/** November's credit and refunds, then December's credit for a November bill. */
export async function settle({ h, partial, reduced, overpaid, mixed, later, total }, amounts) {
  await h.setTime('2026-11-28T17:00:00.000Z')
  await pay(h, partial, amounts.partialPaid)
  const reducedPayment = await pay(h, reduced, total(reduced)), overpayment = await pay(h, overpaid, amounts.overpaidPaid)
  await pay(h, later, total(later))
  await h.setTime('2026-11-28T18:00:00.000Z')
  await credit(h, partial, amounts.partialCredit)
  // The customer gets money back and no longer owes it: one correction, stored as a refund and its credit.
  await refund(h, reduced, reducedPayment, amounts.reducedRefund, 'credited')
  // Too much came in and the excess goes back: the bill never changed, however the owner marks it.
  await refund(h, overpaid, overpayment, '50.00', 'credited')
  for (const amount of ['10.01', '10.01', '10.01']) await credit(h, mixed, amount)
  await h.setTime('2026-12-01T17:00:00.000Z')
  await credit(h, later, amounts.laterCredit)
}

const november = ['2026-11-01', '2026-11-30'], december = ['2026-12-01', '2026-12-31']

/** The CSV carries exactly the JSON's figures. */
async function csvAgrees(h, parse, [from, to]) {
  const path = ext => `/api/glove/reports/tax.${ext}?from=${from}&to=${to}`
  const json = await read(h, path('json')).then(r => r.json())
  assert.deepEqual(parse(await read(h, path('csv')).then(r => r.text())), taxTable(json))
  return json
}

export async function usLedger(h, parse) {
  const settings = { jurisdictions: [{ id: 'austin', name: 'Austin combined', rate: '8.25', zips: ['78704'], taxLabor: true }] }
  const month = await electricianMonth(h, { currency: 'USD', timezone: 'America/Chicago', taxSettings: settings, tax: 'TAXABLE' })
  // Charged: 33.00 + 16.50 + 8.25 + 2.75 + 12.38 (12.375 rounded once on the invoice) = 72.88.
  assert.deepEqual([month.partial, month.reduced, month.overpaid, month.mixed, month.later].map(i => i.revisions[0].totals.gst), ['33.00', '16.50', '8.25', '2.75', '12.38'])
  assert.deepEqual(await owed(h, ...november), [['austin', '8.25', 'USD', 5, '72.88', 0, '0.00', '72.88']])
  await settle(month, { partialPaid: '324.75', partialCredit: '108.25', reducedRefund: '54.13', overpaidPaid: '158.25', laterCredit: '54.13' })
  // Taken off: 108.25 of 433.00 → 8.25; 54.13 of 216.50 → 4.13 (4.1254); the overpayment → nothing;
  // 30.03 of 102.75 in three credits of 10.01: each takes 3.51 of the taxed lines with 0.27 of tax, as the books take it, 0.81.
  const inNovember = [['austin', '8.25', 'USD', 5, '72.88', 5, '13.19', '59.69']]
  // 54.13 of 162.38 → 4.13 (4.1269), in the month it was given.
  const inDecember = [['austin', '8.25', 'USD', 0, '0.00', 1, '4.13', '-4.13']]
  assert.deepEqual(await owed(h, ...november), inNovember)
  assert.deepEqual(await owed(h, ...december), inDecember)
  assert.deepEqual(await owed(h, november[0], december[1]), [['austin', '8.25', 'USD', 5, '72.88', 6, '17.32', '55.56']])
  const json = await csvAgrees(h, parse, [november[0], december[1]])
  assert.match(json.basis, /credit/); assert.doesNotMatch(json.basis, /records no payments/)
  // Entries saved before now carry no breakdown of their own; the same records give the same figures.
  assert.ok((await h.state()).payments.filter(p => p.kind === 'credit').every(p => !p.taxBreakdown.length))

  // The other money reports take the same credits off revenue, before tax.
  const get = kind => read(h, `/api/glove/reports/${kind}.json?from=${november[0]}&to=${november[1]}`).then(r => r.json())
  // 950.00 less (108.25 − 8.25) + (54.13 − 4.13) + (30.03 − 0.81) = 770.78.
  assert.deepEqual([(await get('revenue')).total, (await get('revenue')).credits], [{ invoices: 5, revenue: '770.78' }, { count: 5, amount: '179.22' }])
  assert.equal((await get('technicians')).technicians[0].revenue, '770.78')
  // A job's margin counts its credits whenever they were given: 770.78 less December's 54.13 − 4.13.
  assert.equal((await get('margins')).total.revenue, '720.78')

  // With Stripe connected the report counts tax collected. The paid bills hold the same tax as they charge:
  // 24.75 + 16.50 + 8.25 + 12.38 = 61.88, less 4.13 given back; the mixed bill is unpaid. December's credit takes its share back once.
  await connectPayments(h)
  assert.deepEqual(await owed(h, ...november), [['austin', '8.25', 'USD', 4, '61.88', 1, '4.13', '57.75']])
  assert.deepEqual(await owed(h, ...december), inDecember)
  // Paying out what that credit left over is the same correction and changes nothing more.
  const state = await h.state(), payment = state.payments.find(p => p.invoiceId === month.later.id && p.kind === 'payment')
  await refund(h, state.invoices.find(i => i.id === month.later.id), payment, '54.13', 'owed')
  assert.deepEqual(await owed(h, ...december), inDecember)
  await csvAgrees(h, parse, [november[0], december[1]])
}

export async function australianLedger(h, parse) {
  const month = await electricianMonth(h, { currency: 'AUD', timezone: 'Australia/Sydney', tax: 'GST' })
  // Charged: 40.00 + 20.00 + 10.00 + 3.33 + 15.00 = 88.33.
  assert.deepEqual(await owed(h, ...november), [['GST', '10', 'AUD', 5, '88.33', 0, '0.00', '88.33']])
  await settle(month, { partialPaid: '330.00', partialCredit: '110.00', reducedRefund: '55.00', overpaidPaid: '160.00', laterCredit: '55.00' })
  // Taken off: 10.00 + 5.00 + nothing + 30.03 of 103.33 in three credits, 0.32 each as the books take it = 15.96; December 5.00.
  assert.deepEqual(await owed(h, ...november), [['GST', '10', 'AUD', 5, '88.33', 5, '15.96', '72.37']])
  assert.deepEqual(await owed(h, ...december), [['GST', '10', 'AUD', 0, '0.00', 1, '5.00', '-5.00']])
  await csvAgrees(h, parse, [november[0], december[1]])
}
