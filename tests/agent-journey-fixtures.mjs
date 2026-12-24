import { missedCall } from './fixtures/agent-phone-line.mjs'

/** Each phase books its own technician on the coming days, so no phase clashes with another,
 * and starts with one call from somebody new that nobody took.
 * Each round that sends to the books also starts with one new bill, approved by a person at the desk. */
export default async function ({ request, origin, cookie, phase }) {
  const run = async (type, payload) => {
    const response = await request(origin + '/api/glove/commands', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ commandId: crypto.randomUUID(), type, payload }) })
    const body = await response.json()
    if (!body.ok) { console.log(`Native preparation refused: ${type} ${body.error?.code}`); throw Error('Native phase preparation failed') }
    return body.result
  }
  const technician = await run('technician.save', { name: 'Sam Rivera' })
  const day = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  const from = await missedCall(request, origin)
  const { missedCalls } = await (await request(origin + '/api/glove/state', { headers: { Cookie: cookie } })).json()
  const prepared = { values: { technician: { id: technician.id }, call: { id: missedCalls.waiting.find(line => line.caller === from).id }, days: { done: day(-1), visit: day(3), moved: day(4), round: day(7), changed: day(14) } } }
  if (!['autonomous', 'held', 'blocked:commitment'].includes(phase)) return prepared
  const lines = [{ description: 'Window cleaning', quantity: '1', unitPrice: '125.00', tax: 'FREE' }]
  const customer = await run('customer.save', { name: 'Harbour Dental', email: 'accounts@harbour.example.test' })
  const site = await run('site.save', { customerId: customer.id, address: '14 Harbour Street, Chicago, IL 60601' })
  const quote = await run('quote.draft', { customerId: customer.id, siteId: site.id, title: 'Window cleaning', lines: [{ ...lines[0], quantity: '2' }] })
  const approved = await run('quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
  await run('quote.accept', { quoteId: quote.id, version: approved.version, revision: 1, method: 'phone', customerName: 'Jordan Lee' })
  const job = await run('job.create', { quoteId: quote.id })
  const invoice = await run('invoice.prepare', { jobId: job.id, progress: { name: 'Window cleaning', final: false }, lines })
  await run('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 })
  return prepared
}
