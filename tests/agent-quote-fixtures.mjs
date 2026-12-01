import assert from 'node:assert/strict'

export function deskCommands({ request, origin, cookie }) {
  return async (type, payload) => {
    const response = await request(origin + '/api/glove/commands', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ commandId: crypto.randomUUID(), type, payload }) })
    const body = await response.json()
    assert.equal(body.ok, true, `${type}: ${body.error?.code ?? response.status}`)
    return body.result
  }
}

export async function quoteRequest(command, name, { linkSite = true } = {}) {
  const customer = await command('customer.save', { name })
  const site = await command('site.save', { customerId: customer.id, address: '17 Workshop Lane, Austin TX 78704', zip: '78704' })
  const enquiry = await command('enquiry.create', { customerId: customer.id, ...(linkSite ? { siteId: site.id } : {}), description: 'Replace the air filter and inspect the intake' })
  return { customer, site, enquiry }
}

export default async function prepare(context) {
  const { enquiry } = await quoteRequest(deskCommands(context), 'Conformance quote customer')
  return { values: { quoteRequest: enquiry.id } }
}
