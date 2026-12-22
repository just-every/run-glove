/** Each phase books its own technician on the coming days, so no phase clashes with another. */
export default async function ({ request, origin, cookie }) {
  const response = await request(origin + '/api/glove/commands', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ commandId: crypto.randomUUID(), type: 'technician.save', payload: { name: 'Sam Rivera' } }) })
  const body = await response.json()
  if (!response.ok || !body.ok) throw Error('Native technician preparation failed')
  const day = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  return { values: { technician: { id: body.result.id }, days: { visit: day(3), moved: day(4), round: day(7), changed: day(14) } } }
}
