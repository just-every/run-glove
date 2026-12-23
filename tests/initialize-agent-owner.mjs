import { phoneLine } from './fixtures/agent-phone-line.mjs'

/** Disposable verification uses the declared native setup-token owner lifecycle. */
export default async function ({ request, origin, claim, displayName, returnTo }) {
  const response = await request(origin + claim.path, { method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: claim.token, displayName: 'Avery Chen', returnTo }) })
  const cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  if (response.status !== 303 || !cookie) return response
  async function command(type, payload) {
    const result = await request(origin + '/api/glove/commands', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ commandId: crypto.randomUUID(), type, payload }) })
    const body = await result.json()
    if (!result.ok || !body.ok) throw Error(`Native company fixture preparation failed: ${type} ${body.error?.code}`)
    return body.result
  }
  await command('business.save', { name: 'Avery Field Service', timezone: 'America/Chicago', currency: 'USD' })
  await command('service.save', { code: 'FILTER', name: 'Replace air filter', kind: 'material', category: 'Parts', unitCost: '12.00', unitPrice: '25.00', tax: 'TAXABLE' })
  // The verifier answers this provider itself; the synthetic key reaches nobody.
  await command('mail.connect', { provider: 'sendgrid', apiKey: 'synthetic-key', eventKey: 'c3ludGhldGlj', fromEmail: 'office@avery.example.test' })
  // The owner's number and phones, so each phase can start with a call nobody took. Nothing is dialled.
  const { business: [company] } = await (await request(origin + '/api/glove/state', { headers: { Cookie: cookie } })).json()
  const connected = await command('voice.connect', { version: company.version, provider: 'twilio', ...phoneLine })
  await command('voice.configure', { version: connected.version, enabled: true, approved: true, phones: ['+13125550201', '+13125550202'], mode: 'order', screen: true })
  // Two approved invoices for the bank-statement tools: one a transfer names, one the payment moves to.
  const customer = await command('customer.save', { name: 'Harbor Dental' })
  const site = await command('site.save', { customerId: customer.id, address: '1 Synthetic Street, Chicago, IL 60601' })
  for (const title of ['Filter service', 'Duct cleaning']) {
    const lines = [{ description: title, quantity: '1', unitPrice: '100.00', tax: 'FREE' }]
    const quote = await command('quote.draft', { customerId: customer.id, siteId: site.id, title, lines })
    const approved = await command('quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
    await command('quote.accept', { quoteId: quote.id, version: approved.version, revision: 1, method: 'phone', customerName: 'Harbor Dental' })
    const job = await command('job.create', { quoteId: quote.id })
    const draft = await command('invoice.prepare', { jobId: job.id, progress: { name: title, final: false }, lines })
    await command('invoice.approve', { invoiceId: draft.id, version: draft.version, revision: 1 })
  }
  return response
}
