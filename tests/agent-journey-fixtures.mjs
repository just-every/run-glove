/** Each round that sends to the books starts with one new bill, approved by a person at the desk. */
export default async function ({ request, origin, cookie, phase }) {
  if (!['autonomous', 'held', 'blocked:commitment'].includes(phase)) return {}
  const run = async (type, payload) => {
    const response = await request(origin + '/api/glove/commands', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ commandId: crypto.randomUUID(), type, payload }) })
    const body = await response.json()
    if (!body.ok) { console.log(`Bill preparation refused: ${type} ${body.error?.code}`); throw Error('Native bill preparation failed') }
    return body.result
  }
  const lines = [{ description: 'Window cleaning', quantity: '1', unitPrice: '125.00', tax: 'FREE' }]
  const customer = await run('customer.save', { name: 'Harbour Dental', email: 'accounts@harbour.example.test' })
  const site = await run('site.save', { customerId: customer.id, address: '14 Harbour Street, Chicago, IL 60601' })
  const quote = await run('quote.draft', { customerId: customer.id, siteId: site.id, title: 'Window cleaning', lines: [{ ...lines[0], quantity: '2' }] })
  const approved = await run('quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
  await run('quote.accept', { quoteId: quote.id, version: approved.version, revision: 1, method: 'phone', customerName: 'Jordan Lee' })
  const job = await run('job.create', { quoteId: quote.id })
  const invoice = await run('invoice.prepare', { jobId: job.id, progress: { name: 'Window cleaning', final: false }, lines })
  await run('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 })
  return {}
}
