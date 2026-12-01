import { business } from '../api/harness.mjs'

export const hubClock = '2030-03-12T12:00:00.000Z'
export const hubExpiry = '2030-03-19T12:00:00.000Z'
export const hubPath = '/api/glove/public/customer-hub'

export async function hubCustomers(h) {
  const b = await business(h, { name: 'Harbour Service', currency: 'USD', timezone: 'America/Chicago' })
  const second = await h.command('customer.save', { name: 'River Clinic', email: 'accounts@river.example' })
  const secondSite = await h.command('site.save', { customerId: second.id, address: '80 River Street', accessNotes: 'River private gate code' })
  const service = await h.command('service.save', { ...b.service, tax: 'FREE', description: 'Check air flow and clean the filter.' })
  const customers = []
  for (const [customer, site, label, day, amount] of [
    [b.customer, b.site, 'Harbour', '12', '71.00'],
    [second, secondSite, 'River', '13', '82.00'],
  ]) {
    const at = `2030-03-${day}`
    const line = { description: `${label} repair line`, quantity: '1', unitPrice: '100.00', tax: 'FREE' }
    const draft = await h.command('quote.draft', { customerId: customer.id, siteId: site.id, title: `${label} service quote`, lines: [{ ...line, serviceId: service.id }] })
    const approved = await h.command('quote.approve', { quoteId: draft.id, version: draft.version, revision: 1 })
    const quote = await h.command('quote.markSent', { quoteId: approved.id, version: approved.version, channel: 'email' })
    const hiddenQuote = await h.command('quote.draft', { customerId: customer.id, siteId: site.id, title: `${label} hidden draft`, lines: [line] })
    const completed = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: `${label} completed job`, lines: [line] })
    const work = await h.command('visit.book', { jobId: completed.id, technicianId: b.priya.id, date: at, start: '09:00', end: '10:00' })
    await b.priyaPerson.run('visit.arrive', { visitId: work.id, deviceTime: work.startAt })
    await b.priyaPerson.run('visit.complete', { visitId: work.id, deviceTime: work.endAt, summary: 'Repair complete', signoff: { absentReason: 'Contact away' } })
    const prepared = await b.office.run('invoice.prepare', { jobId: completed.id })
    const invoice = await b.office.run('invoice.approve', { invoiceId: prepared.id, version: prepared.version, revision: 1 })
    const receipt = await b.office.run('payment.record', { invoiceId: invoice.id, version: invoice.version, amount, method: 'check', reference: `${label} private check reference` })
    const job = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: `${label} upcoming service`, lines: [line] })
    const visit = await h.command('visit.book', { jobId: job.id, technicianId: b.priya.id, date: at, start: '11:00', end: '12:00' })
    customers.push({ customer, site, quote, hiddenQuote, work, job, visit, invoice, receipt })
  }
  return { b, service, customers }
}
