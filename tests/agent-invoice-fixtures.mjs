import assert from 'node:assert/strict'

export async function desk({ request, origin, cookie }, path, body) {
  const response = await request(origin + path, {
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  const answer = await response.json()
  assert.equal(response.status, 200, `${path}: ${answer.error?.code ?? answer.code}`)
  return answer
}

export async function command(context, type, payload) {
  return (await desk(context, '/api/glove/commands', { commandId: crypto.randomUUID(), type, payload })).result
}

export async function completedInvoiceJobs(context, count) {
  const company = crypto.randomUUID()
  const jobs = Array.from({ length: count }, () => crypto.randomUUID())
  const file = (kind, rows) => ({ name: `${kind}.json`, text: JSON.stringify(rows) })
  const preview = await command(context, 'import.stage', { files: [
    file('company', [{ uuid: company, active: 1, name: 'Invoice fixture customer' }]),
    file('job', jobs.map(uuid => ({ uuid, active: 1, company_uuid: company, job_address: '100 Main St, Austin TX 78701', status: 'Completed', invoice_sent: 0 }))),
    file('jobmaterial', jobs.map(job => ({ uuid: crypto.randomUUID(), active: 1, job_uuid: job, name: 'Completed service', quantity: '1', price: '125.25' }))),
  ] })
  await command(context, 'import.commit', { batchId: preview.id, version: preview.version, fingerprint: preview.fingerprint })
  return jobs.map(id => `sm8-${id}`)
}

export default async function (context) {
  if (!['autonomous', 'held', 'blocked:commitment'].includes(context.phase)) return {}
  try {
    const [id] = await completedInvoiceJobs(context, 1)
    return { values: { invoiceJob: { id } } }
  } catch (error) {
    console.log(`Invoice fixture failed: ${error.message}`)
    throw error
  }
}
