import assert from 'node:assert/strict'

async function command({ request, origin, cookie }, type, payload) {
  const response = await request(origin + '/api/glove/commands', {
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    method: 'POST', body: JSON.stringify({ commandId: crypto.randomUUID(), type, payload }),
  })
  const answer = await response.json()
  assert.equal(response.status, 200, `${type}: ${answer.error?.code}`)
  return answer.result
}

async function completedInvoiceJob(context) {
  const company = crypto.randomUUID()
  const job = crypto.randomUUID()
  const file = (kind, rows) => ({ name: `${kind}.json`, text: JSON.stringify(rows) })
  const preview = await command(context, 'import.stage', { files: [
    file('company', [{ uuid: company, active: 1, name: 'Invoice fixture customer' }]),
    file('job', [{ uuid: job, active: 1, company_uuid: company, job_address: '100 Main St, Austin TX 78701', status: 'Completed', invoice_sent: 0 }]),
    file('jobmaterial', [{ uuid: crypto.randomUUID(), active: 1, job_uuid: job, name: 'Completed service', quantity: '1', price: '125.25' }]),
  ] })
  await command(context, 'import.commit', { batchId: preview.id, version: preview.version, fingerprint: preview.preview.fingerprint })
  return `sm8-${job}`
}

export default async function (context) {
  if (!['autonomous', 'held', 'blocked:commitment'].includes(context.phase)) return {}
  try {
    const id = await completedInvoiceJob(context)
    return { values: { invoiceJob: { id } } }
  } catch (error) {
    console.log(`Invoice fixture failed: ${error.message}`)
    throw error
  }
}
