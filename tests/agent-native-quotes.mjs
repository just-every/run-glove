import assert from 'node:assert/strict'
import { deskCommands, quoteRequest } from './agent-quote-fixtures.mjs'

export async function quoteParity({ request, origin, cookie, tool }) {
  const command = deskCommands({ request, origin, cookie })
  const get = async path => {
    const response = await request(origin + path, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    return response.json()
  }
  const state = () => get('/api/glove/state')
  const desk = await quoteRequest(command, 'Desk quote customer')
  const agent = await quoteRequest(command, 'Agent quote customer', { linkSite: false })
  const { services } = await state()
  const filter = services.find(row => row.code === 'FILTER')
  const payload = { title: 'Replace air filter', discount: null, lines: [
    { description: filter.name, quantity: '1.5', unitPrice: '25.01', serviceId: filter.id },
    { description: 'Intake inspection', quantity: '2', unitPrice: '13.05', tax: 'FREE' },
  ] }
  const deskDraft = await command('quote.draft', { enquiryId: desk.enquiry.id, ...payload })
  const args = { ...payload, enquiryId: agent.enquiry.id, siteId: agent.site.id, expected_revision: agent.enquiry.version, idempotency_key: crypto.randomUUID() }
  const first = await tool('glove.quotes.prepare', args)
  assert.equal(first.result?.isError, false)
  assert.deepEqual(first.decision.classes.map(({ class: cls, facts }) => [cls, facts]), [['standard', { measure: 1 }]])
  const draft = first.result.structuredContent
  const rev = deskDraft.revisions[0]
  assert.deepEqual(draft.options, [{ id: 'option-1', lineTotals: rev.lines.map(line => line.total), subtotal: rev.totals.subtotal, tax: rev.totals.gst, total: rev.totals.total }])
  assert.deepEqual(draft.options[0], { id: 'option-1', lineTotals: ['37.52', '26.10'], subtotal: '63.62', tax: '3.10', total: '66.72' })
  assert.equal(draft.currency, 'USD')

  const replay = await tool('glove.quotes.prepare', args)
  assert.equal(replay.result?.isError, false)
  assert.deepEqual(replay.result.structuredContent, draft)
  const conflict = await tool('glove.quotes.prepare', { ...args, title: 'Changed price request' })
  assert.equal(conflict.result._meta['com.runeditrun/error'].code, 'idempotency_conflict')
  const stale = await tool('glove.quotes.prepare', { ...args, idempotency_key: crypto.randomUUID() })
  assert.equal(stale.result._meta['com.runeditrun/error'].code, 'revision_conflict')
  const after = await state()
  const drafts = after.quotes.filter(row => row.enquiryId === agent.enquiry.id)
  assert.equal(drafts.length, 1)
  const [saved] = drafts
  assert.deepEqual([saved.id, saved.status, saved.revisions.length, saved.revisions[0].approval, saved.sent], [draft.quoteId, 'draft', 1, null, []])
  assert.equal(saved.revisions[0].preparedBy.role, 'agent')
  assert.deepEqual(saved.revisions[0].totals, rev.totals)
  assert.deepEqual(saved.revisions[0].lines, rev.lines)
  assert.equal(after.enquiries.find(row => row.id === agent.enquiry.id).quoteId, saved.id)
  const { events } = await get('/api/glove/activity')
  const drafted = events.filter(event => event.subjectId === saved.id && event.kind === 'quote.drafted')
  assert.equal(drafted.length, 1)
  assert.equal(drafted[0].actorRole, 'agent')
  const { timeline } = await get('/api/glove/export')
  const preparation = JSON.parse(timeline.find(event => event.id === drafted[0].id).data).preparedBy
  assert.equal(preparation.agent.id, saved.revisions[0].preparedBy.id)
  assert.notEqual(preparation.for.id, preparation.agent.id)

  const approved = await command('quote.approve', { quoteId: saved.id, version: saved.version, revision: draft.revision })
  assert.equal(approved.status, 'approved')
  assert.deepEqual(approved.revisions[0].preparedBy, saved.revisions[0].preparedBy)
  assert.equal(approved.revisions[0].approval.id, preparation.for.id)
  assert.equal(approved.revisions[0].approval.role, 'owner')
}
