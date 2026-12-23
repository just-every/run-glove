import assert from 'node:assert/strict'
import { installation } from '../api/harness.mjs'
import { installerKey, officeAgent } from './agent-office.mjs'
import { connectMail, textOf } from './mail-providers.mjs'

// One month of quotes from a business that charges GST and one that charges
// none: sent, asked again after a lost answer, revised, and sent again under the
// first key and under a new one. The mailbox says what really left.
export async function quotesRevisedAndSentAgain(t, { tax, first, second }) {
  const at = '2026-11-02T00:00:00.000Z', later = '2026-11-10T00:00:00.000Z', key = installerKey(), h = await installation({ at, installerKeys: key.keys })
  t.after(() => h.close())
  await h.command('business.save', { name: 'Clear View Windows', currency: 'NZD', abn: '', timezone: 'Pacific/Auckland', email: 'office@clearview.example', paymentTermsDays: 7 })
  // A GST number one digit out is said before it stands on every bill. The owner may keep it on purpose; it is not asked again.
  const details = async more => ({ ...(await h.state()).business[0], logo: undefined, ...more })
  assert.match((await h.command('business.save', await details({ abn: '136-410-133' }), { error: 'TAX_NUMBER' })).message, /check digit does not match/)
  assert.equal((await h.command('business.save', await details({ abn: '136-410-133', keepTaxNumber: true }))).abn, '136-410-133')
  await h.command('business.save', await details({ paymentTermsDays: 7 }))
  assert.equal((await h.command('business.save', await details({ abn: '136-410-132' }))).abn, '136-410-132')
  await connectMail(h, 'postmark')
  const { document } = await (await h.request('/agents/api/policy')).json()
  const ruled = await h.request('/agents/api/policy', { method: 'PUT', body: { document: { ...document, rules: [{ id: 'prices', class: 'commitment', do: 'autonomous' }, ...document.rules] } } })
  assert.equal(ruled.status, 200, await ruled.text())
  const { call } = await officeAgent(h, key, at), refused = code => ({ outcome: 'refused', code })
  const lines = unitPrice => [{ description: 'Window cleaning', quantity: '1', unitPrice, tax }]
  const mailed = id => h.email.sent.filter(m => m.to === `${id}@customer.example`)
  const customer = async id => (await call('glove.sites.update', { customerId: (await call('glove.customers.update', { name: id, email: `${id}@customer.example` })).record.id, address: '1 Tui St, Wellington 6011' })).record
  const quoted = async ({ id: customerId, sites: [site] }) => {
    const { record: { id: quoteId } } = await call('glove.quotes.prepare', { customerId, siteId: site.id, title: 'Windows', lines: lines('200.00') })
    await call('glove.quotes.approve', { quoteId, revision: 1 })
    return { quoteId }
  }

  // An agent that names no revision: the first key never stands for the second revision.
  const quote = await quoted(await customer('mere')), send = (key, args, options) => call('glove.quotes.send', { ...quote, ...args }, { ...options, key })
  assert.equal((await send('mere', {})).repeat, undefined)
  const again = await send('mere', {})
  assert.deepEqual([again.repeat.at, again.repeat.revision, again.email.status, mailed('mere').length], [at, 1, 'accepted', 1])
  assert.match(again.repeat.message, /^Revision 1 of Q-101 was emailed to mere@customer\.example .* Nothing was sent now\.$/)
  await h.setTime(later)
  await call('glove.quotes.revise', { ...quote, lines: lines('180.00') })
  assert.match((await send('mere', {}, refused('newer_revision_not_sent'))).next, /^Approve revision 2 with glove\.quotes\.approve, then call glove\.quotes\.send/)
  await call('glove.quotes.approve', { ...quote, revision: 2 })
  const unsent = await send('mere', {}, refused('newer_revision_not_sent'))
  assert.deepEqual([unsent.sent, unsent.revision, mailed('mere').length], [{ revision: 1, at, to: 'mere@customer.example', status: 'accepted' }, 2, 1])
  assert.match(unsent.message, /Nothing was sent now\. Revision 2 has not been sent\.$/)
  assert.equal(unsent.next, 'Call glove.quotes.send with revision 2 and a new idempotency_key.')
  const reused = await send('mere', { revision: 2 }, refused('idempotency_conflict'))
  assert.match(reused.message, /Nothing was sent/)
  assert.match(reused.next, /new idempotency_key/)
  assert.equal(mailed('mere').length, 1)
  await send('mere-1', { revision: 1 }, refused('revision'))
  assert.equal((await send('mere-2', { revision: 2 })).email.revision, 2)
  assert.match((await send('mere', {})).repeat.message, new RegExp(`Revision 2 went out at ${later}`))
  assert.deepEqual((await call('glove.quotes.read', { id: quote.quoteId })).quotes[0].emails.map(m => [m.revision, m.status]), [[1, 'accepted'], [2, 'accepted']])
  assert.deepEqual(mailed('mere').map(m => textOf(m).match(/^Total: .*$/m)[0]), [first, second])

  // One that names it: the retry after a lost answer stays a success and says what is still unsent.
  await h.setTime(at)
  const rata = await customer('rata'), named = { ...await quoted(rata), revision: 1 }
  await call('glove.quotes.send', named, { key: 'rata' })
  await h.setTime(later)
  await call('glove.quotes.revise', { quoteId: named.quoteId, lines: lines('180.00') })
  assert.match((await call('glove.quotes.send', named, { key: 'rata' })).repeat.message, /Nothing was sent now\. Revision 2 has not been sent\. The record has changed since/)
  assert.equal(mailed('rata').length, 1)

  // A permission withdrawn, given and withdrawn again in the same words is not answered from the first time.
  const permission = (allowed, options) => call('glove.customers.permission', { customerId: rata.id, channel: 'email', purpose: 'visits', allowed, source: 'Phone' }, options)
  await permission(false, { key: 'no' }); await permission(true)
  await permission(false, { key: 'no', ...refused('changed_since') })
  assert.equal((await permission(false)).record.permissions.email.visits.enabled, false)
}
