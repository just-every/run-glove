import { serviceM8Balances } from '../fixtures/servicem8-balances.mjs'
import { scenario } from '../fixtures/scenario.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { installation } from './harness.mjs'

const certificate = { mediaType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH0cAAAAASUVORK5CYII=' }
const jurisdiction = (id, name, rate, zip, taxLabor) => ({ id, name, rate, zips: [zip], taxLabor })
const settings = (...jurisdictions) => ({ jurisdictions })

test('DATA-002, DATA-009, DATA-010 / MONEY-001, MONEY-004, MONEY-005 address and branch tax, labor rules and certificate expiry remain exact on approved documents, exports, QuickBooks payloads and tax reports', async t => {
  await scenario(t, 'DATA-002, DATA-009, DATA-010 / MONEY-001, MONEY-004, MONEY-005 address and branch tax, labor rules and certificate expiry remain exact on approved documents, exports, QuickBooks payloads and tax reports', async t => {
  const h = await installation(); t.after(() => h.close())
  const initialSettings = settings(jurisdiction('tx', 'Austin combined', '8.25', '78704', false), jurisdiction('az', 'Phoenix combined', '6.5', '85001', true))
  await h.command('business.save', { name: 'Exact Trade', timezone: 'America/Chicago', taxSettings: initialSettings })
  assert.equal((await h.state()).business[0].currency, 'USD')
  const material = await h.command('service.save', { code: 'PART', name: 'Valve', kind: 'material', unitPrice: '100.01', tax: 'TAXABLE' })
  const labor = await h.command('service.save', { code: 'LABOR', name: 'Install labor', kind: 'service', unitPrice: '50.03', tax: 'TAXABLE' })
  const invoiceLines = [material, labor].map(s => ({ description: s.name, serviceId: s.id, quantity: '1', unitPrice: s.unitPrice }))
  const east = await h.command('branch.save', { name: 'East', prefix: 'EAST', timezone: 'America/New_York', zips: ['27601'], taxSettings: settings(jurisdiction('county', 'Wake combined', '4.5', '27601', false)) })
  const west = await h.command('branch.save', { name: 'West', prefix: 'WEST', timezone: 'America/Los_Angeles', zips: ['89101'], taxSettings: settings(jurisdiction('county', 'Clark combined', '8.375', '89101', true)) })
  const crew = async (name, branchId) => {
    const person = await h.person(name, 'technician')
    const technician = await h.command('technician.save', { name, operatorId: person.id, branchId })
    return { person, technician }
  }
  const mainCrew = await crew('Main Technician', null), eastCrew = await crew('East Technician', east.id), westCrew = await crew('West Technician', west.id)
  const place = async (name, zip, branchId = null, exemption) => {
    let customer = await h.command('customer.save', { name, ...(exemption ? { taxExemption: exemption } : {}) })
    const site = await h.command('site.save', { customerId: customer.id, address: `10 Service St, US ${zip}`, zip, branchId })
    if (exemption) {
      customer = (await h.state()).customers.find(c => c.id === customer.id)
      await h.command('customer.certificate', { customerId: customer.id, version: customer.version, file: certificate })
      customer = (await h.state()).customers.find(c => c.id === customer.id)
      assert.ok(customer.taxExemption.certificate.fileId)
    }
    return { customer, site }
  }
  const a = await place('Austin customer', '78704'), z = await place('Phoenix customer', '85001')
  const e = await place('East customer', '27601', east.id), w = await place('West customer', '89101', west.id)
  const exempt = await place('Exempt school', '78704', null, { certificateNumber: 'SCHOOL-24', expires: '2099-12-31' })
  const expired = await place('Expired school', '78704', null, { certificateNumber: 'SCHOOL-OLD', expires: '2000-01-01' })
  // A certificate number without the private certificate bytes grants no exemption.
  const missing = await h.command('customer.save', { name: 'Certificate missing', taxExemption: { certificateNumber: 'NOT-UPLOADED', expires: '2099-12-31' } })
  const missingSite = await h.command('site.save', { customerId: missing.id, address: '11 Service St, Austin TX 78704' })
  const missingQuote = await h.command('quote.draft', { customerId: missing.id, siteId: missingSite.id, title: 'Certificate absent', lines: invoiceLines })
  assert.equal(missingQuote.revisions[0].totals.gst, '8.25')

  const cases = [[a, mainCrew, '8.25', '100.01'], [z, mainCrew, '9.75', '150.04'], [e, eastCrew, '4.50', '100.01'], [w, westCrew, '12.57', '150.04'], [exempt, mainCrew, '0.00', '0.00'], [expired, mainCrew, '8.25', '100.01']]
  for (const [place, , tax, taxable] of cases) {
    const draft = await h.command('quote.draft', { customerId: place.customer.id, siteId: place.site.id, title: 'Install valve', lines: invoiceLines })
    const totals = draft.revisions[0].totals
    assert.deepEqual([totals.currency, totals.subtotal, totals.gst, totals.taxBreakdown[0].taxable], ['USD', '150.04', tax, taxable])
    place.quote = await h.command('quote.approve', { quoteId: draft.id, version: draft.version, revision: 1 })
    place.frozen = totals
  }
  // Tax changes after human approval cannot alter the customer's approved choice.
  let b = (await h.state()).business[0]
  await h.command('business.save', { name: b.name, timezone: b.timezone, version: b.version, taxSettings: settings(jurisdiction('tx', 'Changed Austin rate', '10', '78704', true), jurisdiction('az', 'Changed Phoenix rate', '11', '85001', true)) })
  await h.command('branch.save', { id: east.id, version: (await h.state()).branches.find(x => x.id === east.id).version, name: east.name, prefix: east.prefix, timezone: east.timezone, zips: east.zips, taxSettings: settings(jurisdiction('county', 'Changed Wake rate', '20', '27601', true)) })

  const invoices = []
  for (const [index, [place, crew, tax]] of cases.entries()) {
    const q = await h.command('quote.accept', { quoteId: place.quote.id, version: place.quote.version, revision: 1, method: 'phone', customerName: place.customer.name })
    assert.deepEqual(q.acceptance.totals, place.frozen)
    const job = await h.command('job.create', { quoteId: q.id })
    assert.deepEqual(job.totals, place.frozen)
    const visit = await h.command('visit.book', { jobId: job.id, technicianId: crew.technician.id, date: `2026-11-${String(index + 2).padStart(2, '0')}`, start: '09:00', end: '10:00' })
    await crew.person.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
    await crew.person.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Valve installed', signoff: { absentReason: 'Customer left before completion' } })
    const invoice = await h.command('invoice.prepare', { jobId: job.id })
    assert.deepEqual(invoice.revisions[0].totals, place.frozen)
    const approved = await h.command('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 })
    invoices.push(approved)
    const query = 'customerRef=customer-17&itemRef=item-4&taxCodeRef=tax-code-9'
    const response = await h.request(`/api/glove/invoices/${invoice.id}/quickbooks.json?${query}`)
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.deepEqual(payload.CustomerRef, { value: 'customer-17' })
    assert.deepEqual(payload.TxnTaxDetail, { TxnTaxCodeRef: { value: 'tax-code-9' }, TotalTax: Number(tax) })
    assert.deepEqual(payload.Line.map(l => l.SalesItemLineDetail.TaxCodeRef.value), place === exempt ? ['NON', 'NON'] : place === z || place === w ? ['TAX', 'TAX'] : ['TAX', 'NON'])
    assert.equal(payload.CurrencyRef.value, 'USD')
  }
  assert.equal((await h.request(`/api/glove/invoices/${invoices[0].id}/quickbooks.json`)).status, 400)
  const privateFileId = exempt.customer.taxExemption.certificate.fileId
  const bytes = await h.request(`/api/glove/files/${privateFileId}`)
  assert.equal(bytes.status, 200)
  assert.equal(Buffer.from(await bytes.arrayBuffer()).toString('base64'), certificate.base64)
  assert.equal((await h.request(`/api/glove/files/${privateFileId}`, { as: westCrew.person.cookie })).status, 404)
  const branchOffice = await h.person('East Office', 'office')
  await h.command('branch.limit', { operatorId: branchOffice.id, branchId: east.id })
  assert.equal((await h.request(`/api/glove/files/${privateFileId}`, { as: branchOffice.cookie })).status, 404)
  assert.equal((await h.request(`/api/glove/invoices/${invoices[0].id}/quickbooks.json?customerRef=58&itemRef=41&taxCodeRef=7`, { as: branchOffice.cookie })).status, 404)
  await branchOffice.run('customer.certificate', { customerId: exempt.customer.id, version: exempt.customer.version, file: certificate }, { error: 'NOT_FOUND' })
  await branchOffice.run('tax.connect', { key: 'fixture-no-authority' }, { error: 'FORBIDDEN' })
  await branchOffice.run('tax.lookup', { siteId: e.site.id }, { error: 'FORBIDDEN' })

  // Optional Stripe lookup uses only the declared service-address fields and classifications.
  await h.command('tax.connect', { key: 'fixture-stripe-tax-credential' })
  const request = { siteId: a.site.id, address: { line1: '10 Service St', city: 'Austin', state: 'TX', postal_code: '78704' }, serviceTaxCode: 'txcd_20080007' }
  h.stripeTax.answer = body => ({ id: body['line_items[0][tax_code]'] === 'txcd_99999999' ? 'taxcalc_parts' : 'taxcalc_labor', tax_breakdown: [{ taxability_reason: body['line_items[0][tax_code]'] === 'txcd_99999999' ? 'standard_rated' : 'product_exempt', tax_rate_details: { percentage_decimal: '8.25' } }] })
  const lookup = await h.command('tax.lookup', request)
  assert.deepEqual([lookup.proposal.rate, lookup.proposal.taxLabor], ['8.25', false])
  assert.equal(h.stripeTax.calls.length, 2)
  for (const call of h.stripeTax.calls) {
    assert.equal(call.authorization, 'Bearer fixture-stripe-tax-credential')
    assert.equal(call.body['customer_details[address][line1]'], '10 Service St')
    assert.equal(call.body['line_items[0][amount]'], '10000')
    assert.ok(call.idempotencyKey)
    assert.ok(!JSON.stringify(call.body).includes(a.customer.id) && !JSON.stringify(call.body).includes(exempt.customer.taxExemption.certificateNumber))
  }
  h.stripeTax.answer = () => ({ id: 'taxcalc_unregistered', tax_breakdown: [{ taxability_reason: 'not_collecting', tax_rate_details: { percentage_decimal: '0' } }] })
  assert.equal((await h.command('tax.lookup', request)).proposal, null)
  await h.command('tax.connect', { key: null })
  const exportedTrail = await h.request('/api/glove/export').then(r => r.json())
  for (const kind of ['customer.certificate', 'tax.connected', 'tax.lookupOutcome', 'tax.lookedUp', 'tax.disconnected']) assert.ok(exportedTrail.timeline.some(e => e.kind === kind && e.actor_id && e.at && e.command_id), `DATA-002 ${kind}`)
  assert.ok(!JSON.stringify(exportedTrail).includes('fixture-stripe-tax-credential'))
  const activity = await h.request('/api/glove/activity').then(r => r.json())
  for (const kind of ['customer.certificate', 'tax.connected', 'tax.lookupOutcome', 'tax.lookedUp', 'tax.disconnected']) assert.ok(activity.events.some(e => e.kind === kind), `DATA-002 Activity ${kind}`)
  // A document exceeding the old command/row ceiling still round-trips privately.
  const large = Buffer.alloc(10 * 1024 * 1024, 32); large.write('%PDF-1.7\n'); large.write('\n%%EOF', large.length - 6)
  const customer = (await h.state()).customers.find(c => c.id === expired.customer.id)
  const uploaded = await h.command('customer.certificate', { customerId: customer.id, version: customer.version, file: { mediaType: 'application/pdf', base64: large.toString('base64') } })
  const downloaded = await h.request(`/api/glove/files/${uploaded.taxExemption.certificate.fileId}`)
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), large)
  await h.command('customer.certificate', { customerId: customer.id, version: uploaded.version, file: { mediaType: 'image/png', base64: large.toString('base64') } }, { error: 'INPUT' })
  const batch = await h.command('invoice.export', {})
  const csv = await h.request(`/api/glove/exports/${batch.id}.csv`).then(r => r.text())
  assert.match(csv, /DocumentTaxAmount/)
  for (const [place, , tax] of cases) {
    const inv = invoices.find(i => i.customerId === place.customer.id)
    const exported = batch.invoices.find(i => i.invoiceId === inv.id)
    assert.equal(exported.currency, 'USD')
    assert.deepEqual(exported.taxBreakdown, place.frozen.taxBreakdown)
    assert.ok(csv.includes(place.frozen.taxBreakdown[0].jurisdiction))
    assert.ok(csv.includes(tax))
  }
  const period = 'from=2020-01-01&to=2099-12-31'
  const report = await h.request(`/api/glove/reports/tax.json?${period}`).then(r => r.json())
  const row = (id, branchId) => report.jurisdictions.find(j => j.jurisdictionId === id && j.branchId === branchId)
  assert.deepEqual([row('tx', null).tax, row('az', null).tax, row('county', east.id).tax, row('county', west.id).tax], ['16.50', '9.75', '4.50', '12.57'])
  const narrowed = await h.request(`/api/glove/reports/tax.json?${period}&branchId=${east.id}`).then(r => r.json())
  assert.equal(narrowed.jurisdictions.length, 1)
  assert.deepEqual([narrowed.jurisdictions[0].branchId, narrowed.jurisdictions[0].tax], [east.id, '4.50'])
  const taxCsv = await h.request(`/api/glove/reports/tax.csv?${period}&branchId=${west.id}`).then(r => r.text())
  assert.match(taxCsv, /Clark combined/)
  assert.match(taxCsv, /12\.57/)
  assert.ok(!taxCsv.includes('Wake combined'))

  // MONEY-001 point 5: neither an ambiguous nor an unmatched address invents tax.
  const selectionTime = '2026-11-06T15:00:00.000Z'
  await h.setTime(selectionTime)
  const overlap = settings(jurisdiction('tx', 'Austin combined', '8.25', '78704', false), jurisdiction('az', 'Phoenix combined', '6.5', '78704', true))
  b = (await h.state()).business[0]
  await h.command('business.save', { ...b, taxSettings: overlap })
  assert.deepEqual((await h.state()).business[0].taxSettings, overlap)
  const selectionCustomer = await h.command('customer.save', { name: 'Explicit jurisdiction customer' })
  const selectionSites = []
  for (const [address, message] of [
    ['20 Service St, Austin TX 78704', 'More than one jurisdiction matches this ZIP. Select the site’s tax jurisdiction.'],
    ['21 Service St, Austin TX 99999', 'Select a tax jurisdiction for the service address.'],
  ]) {
    const site = await h.command('site.save', { customerId: selectionCustomer.id, address })
    selectionSites.push(site)
    const before = await h.state()
    const refusal = await h.command('quote.draft', { customerId: selectionCustomer.id, siteId: site.id, title: 'Select the correct tax', lines: invoiceLines }, { error: 'TAX_JURISDICTION' })
    assert.equal(refusal.message, message)
    const after = await h.state()
    for (const key of ['quotes', 'sites', 'business', 'approvals', 'events']) assert.deepEqual(after[key], before[key], `${address}: refused draft leaves ${key} unchanged`)
  }
  const beforeAuthority = await h.state()
  await mainCrew.person.run('site.save', { ...selectionSites[0], taxJurisdictionId: 'tx' }, { error: 'FORBIDDEN' })
  await branchOffice.run('site.save', { ...selectionSites[0], taxJurisdictionId: 'tx' }, { error: 'NOT_FOUND' })
  await branchOffice.run('quote.draft', { customerId: selectionCustomer.id, siteId: selectionSites[0].id, title: 'Wrong branch', lines: invoiceLines }, { error: 'FORBIDDEN' })
  await branchOffice.run('business.save', { ...b, taxSettings: overlap }, { error: 'FORBIDDEN' })
  const afterAuthority = await h.state()
  for (const key of ['quotes', 'sites', 'business', 'approvals', 'events']) assert.deepEqual(afterAuthority[key], beforeAuthority[key], `authority refusals leave ${key} unchanged`)

  const retainedQuotes = [], retainedSites = [], selectedEvents = []
  const providerCalls = [h.stripeTax.calls.length, h.avatax.calls.length]
  for (const originalSite of selectionSites) {
    let site = await h.command('site.save', { ...originalSite, taxJurisdictionId: 'tx' })
    let quote = await h.command('quote.draft', { customerId: selectionCustomer.id, siteId: site.id, title: 'Explicit jurisdiction', lines: invoiceLines })
    quote = await h.command('quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
    const first = structuredClone(quote.revisions[0])
    assert.deepEqual(first.totals.taxBreakdown, [{ branchId: null, jurisdictionId: 'tx', jurisdiction: 'Austin combined', rate: '8.25', taxable: '100.01', tax: '8.25' }])
    assert.deepEqual([first.totals.subtotal, first.totals.gst, first.totals.total], ['150.04', '8.25', '158.29'])
    assert.equal(first.totals.taxContext.jurisdictionId, 'tx')
    site = await h.command('site.save', { ...site, taxJurisdictionId: 'az' })
    quote = await h.command('quote.revise', { quoteId: quote.id, version: quote.version, lines: invoiceLines })
    assert.deepEqual(quote.revisions[0], first, 'a different explicit choice preserves the earlier approved revision')
    const second = quote.revisions[1]
    assert.deepEqual(second.totals.taxBreakdown, [{ branchId: null, jurisdictionId: 'az', jurisdiction: 'Phoenix combined', rate: '6.5', taxable: '150.04', tax: '9.75' }])
    assert.deepEqual([second.totals.subtotal, second.totals.gst, second.totals.total], ['150.04', '9.75', '159.79'])
    assert.equal(second.totals.taxContext.jurisdictionId, 'az')
    assert.equal(second.approval, null)
    retainedQuotes.push(quote)
    retainedSites.push(site)
    const activity = await h.request('/api/glove/activity').then(r => r.json())
    const choices = activity.events.filter(e => e.kind === 'site.saved' && e.subjectId === site.id)
    assert.equal(choices.length, 3, 'site creation and both explicit choices are attributable')
    for (const e of choices) {
      assert.deepEqual([e.actorId, e.actorName, e.actorRole, e.at], [afterAuthority.actor.id, 'Olivia Owner', 'owner', selectionTime])
      assert.ok(e.commandId)
    }
    selectedEvents.push(...choices)
  }
  const beforeRestart = await h.state()
  await h.restart()
  const restarted = await h.state()
  assert.deepEqual(restarted.quotes, beforeRestart.quotes, 'every quote remains unchanged after restart')
  for (const quote of retainedQuotes) assert.deepEqual(restarted.quotes.find(q => q.id === quote.id).revisions, quote.revisions, 'both revisions and their separate approval state survive restart')
  for (const site of retainedSites) assert.deepEqual(restarted.sites.find(s => s.id === site.id), site, 'explicit site jurisdiction survives restart')
  const selectionExport = await h.request('/api/glove/export').then(r => r.json())
  const selectionActivity = await h.request('/api/glove/activity').then(r => r.json())
  for (const e of selectedEvents) {
    assert.deepEqual(selectionActivity.events.find(x => x.id === e.id), e)
    const exported = selectionExport.timeline.find(x => x.id === e.id)
    assert.deepEqual([exported.actor_id, exported.actor_name, exported.actor_role, exported.at, exported.command_id, exported.subject_id], [e.actorId, e.actorName, e.actorRole, e.at, e.commandId, e.subjectId])
  }
  assert.deepEqual([h.stripeTax.calls.length, h.avatax.calls.length], providerCalls, 'explicit tax selection makes no tax-provider request')
})
  await scenario(t, 'MONEY-001, MONEY-004, MONEY-005 Avalara AvaTax lookup sends only the service address and two samples with the owner-only sealed key, proposes a rate the owner applies, and reads unavailable rather than 0%', async t => {
  const h = await installation(); t.after(() => h.close())
  const original = settings(jurisdiction('tx', 'Austin manual', '8', '78704', true))
  await h.command('business.save', { name: 'Pacheco Plumbing & HVAC', timezone: 'America/Chicago', taxSettings: original })
  let customer = await h.command('customer.save', { name: 'Austin School', taxExemption: { certificateNumber: 'SCHOOL-2026', expires: '2099-12-31' } })
  const site = await h.command('site.save', { customerId: customer.id, address: '10 Service St, Austin TX 78704', zip: '78704' })
  const key = { accountId: '1100012345', licenseKey: 'fixture-avatax-license', companyCode: 'PACHECO', environment: 'sandbox' }
  const request = { provider: 'avatax', siteId: site.id, address: { line1: '10 Service St', city: 'Austin', state: 'TX', postal_code: '78704' }, serviceTaxCode: 'SV060100' }
  const office = await h.person('Front Office', 'office')
  await office.run('tax.connect', { provider: 'avatax', key }, { error: 'FORBIDDEN' })
  await office.run('tax.lookup', request, { error: 'FORBIDDEN' })
  await h.command('tax.lookup', request, { error: 'TAX_PROVIDER' })

  await h.command('tax.connect', { provider: 'avatax', key })
  assert.equal((await h.state()).business[0].avataxLookup.connected, true)
  assert.ok(!JSON.stringify(await h.state()).includes('fixture-avatax-license'))
  await h.command('tax.lookup', { ...request, serviceTaxCode: 'not a code' }, { error: 'INPUT' })
  const details = (taxable, rates) => rates.map(([jurisName, rate]) => taxable ? { jurisName, rate, taxableAmount: 100, nonTaxableAmount: 0, exemptAmount: 0 } : { jurisName, rate: 0, taxableAmount: 0, nonTaxableAmount: 100, exemptAmount: 0 })
  const texas = [['TEXAS', 0.0625], ['TRAVIS', 0.01], ['AUSTIN', 0.01]]
  h.avatax.answer = body => ({ code: 'so-1', lines: [{ lineNumber: 'parts', details: details(true, texas) }, { lineNumber: 'service', details: details(false, texas) }] })
  const exempt = await h.command('tax.lookup', request)
  assert.deepEqual([exempt.proposal.rate, exempt.proposal.taxLabor, exempt.proposal.zips], ['8.25', false, ['78704']])
  assert.match(exempt.label, /proposal; review and apply/)
  assert.deepEqual((await h.state()).business[0].taxSettings, original, 'a lookup never applies itself')
  const [call] = h.avatax.calls
  assert.equal(call.url, 'https://sandbox-rest.avatax.com/api/v2/transactions/create')
  assert.equal(call.authorization, `Basic ${Buffer.from('1100012345:fixture-avatax-license').toString('base64')}`)
  assert.deepEqual([call.body.type, call.body.commit, call.body.companyCode, call.body.customerCode, call.body.currencyCode], ['SalesOrder', false, 'PACHECO', 'glove-address-rate-lookup', 'USD'])
  assert.deepEqual(call.body.addresses, { singleLocation: { line1: '10 Service St', city: 'Austin', region: 'TX', postalCode: '78704', country: 'US' } })
  assert.deepEqual(call.body.lines.map(l => [l.taxCode, l.amount, l.quantity]), [['P0000000', 100, 1], ['SV060100', 100, 1]])
  for (const secret of [customer.id, 'Austin School', 'SCHOOL-2026', site.id]) assert.ok(!JSON.stringify(call.body).includes(secret))

  h.avatax.answer = () => ({ code: 'so-2', lines: [{ lineNumber: 'parts', details: details(true, texas) }, { lineNumber: 'service', details: details(true, texas) }] })
  const taxed = await h.command('tax.lookup', request)
  assert.deepEqual([taxed.proposal.rate, taxed.proposal.taxLabor], ['8.25', true])
  await h.command('business.save', { name: 'Pacheco Plumbing & HVAC', timezone: 'America/Chicago', version: (await h.state()).business[0].version, taxSettings: settings(taxed.proposal) })
  assert.deepEqual((await h.state()).business[0].taxSettings.jurisdictions.map(j => [j.rate, j.taxLabor]), [['8.25', true]])

  // No nexus, a zero rate, a mixed service or a refused call is unavailable, never a 0% rate.
  for (const answer of [
    () => ({ code: 'so-3', lines: [{ lineNumber: 'parts', details: [] }, { lineNumber: 'service', details: [] }] }),
    () => ({ code: 'so-4', lines: [{ lineNumber: 'parts', details: details(true, [['TEXAS', 0]]) }, { lineNumber: 'service', details: details(true, [['TEXAS', 0]]) }] }),
    () => ({ code: 'so-5', lines: [{ lineNumber: 'parts', details: details(true, texas) }, { lineNumber: 'service', details: [...details(true, texas.slice(0, 1)), ...details(false, texas.slice(1))] }] }),
    () => ({ error: { code: 'AuthenticationException' } }),
  ]) {
    h.avatax.answer = answer
    const unavailable = await h.command('tax.lookup', request)
    assert.equal(unavailable.proposal, null)
    assert.match(unavailable.label, /^Rate unavailable/)
    assert.notEqual(unavailable.parts.combined, '0')
  }
  await h.command('tax.connect', { provider: 'avatax', key: { ...key, environment: 'production' } })
  await h.command('tax.lookup', request)
  assert.equal(h.avatax.calls.at(-1).url, 'https://rest.avatax.com/api/v2/transactions/create')
  await h.command('tax.connect', { provider: 'avatax', key: null })
  await h.command('tax.lookup', request, { error: 'TAX_PROVIDER' })
  const exported = await h.request('/api/glove/export').then(r => r.json())
  assert.ok(!JSON.stringify(exported).includes('fixture-avatax-license'))
  const activity = await h.request('/api/glove/activity').then(r => r.json())
  for (const kind of ['tax.connected', 'tax.lookupOutcome', 'tax.lookedUp', 'tax.disconnected']) {
    assert.ok(exported.timeline.some(e => e.kind === kind && /Avalara AvaTax/.test(e.summary) && e.command_id), `DATA-002 export ${kind}`)
    assert.ok(activity.events.some(e => e.kind === kind && /Avalara AvaTax/.test(e.summary)), `DATA-002 Activity ${kind}`)
  }
})
  await scenario(t, 'NZD follows the accepted quote through the job, approved GST invoice and Xero export', async t => {
    const h = await installation()
    t.after(() => h.close())
    const b = await h.command('business.save', { name: 'Harbour Plumbing', timezone: 'Pacific/Auckland', currency: 'NZD' })
    await h.command('business.save', { ...b, currency: 'USD' })
    assert.equal((await h.state()).business[0].currency, 'NZD')

    const service = await h.command('service.save', { code: 'VALVE', name: 'Valve repair', unitPrice: '1200.10' })
    assert.equal(service.tax, 'GST')
    const customer = await h.command('customer.save', { name: 'Harbour Dental' })
    const site = await h.command('site.save', { customerId: customer.id, address: '1 Queen Street, Auckland 1010' })
    const quote = await h.command('quote.draft', { customerId: customer.id, siteId: site.id, title: service.name, lines: [
      { serviceId: service.id, description: service.name, quantity: '1', unitPrice: service.unitPrice },
      { description: 'GST-exempt item', quantity: '1', unitPrice: '20', tax: 'FREE' },
    ] })
    const revision = quote.revisions[0], totals = revision.totals
    assert.deepEqual(revision.lines.map(l => l.tax), ['GST', 'FREE'])
    assert.deepEqual([totals.currency, totals.subtotal, totals.gst, totals.total], ['NZD', '1220.10', '180.02', '1400.12'])
    assert.deepEqual(totals.taxBreakdown.map(({ jurisdiction, rate, taxable, tax }) => [jurisdiction, rate, taxable, tax]), [['GST', '15', '1200.10', '180.02']])
    const approved = await h.command('quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
    const accepted = await h.command('quote.accept', { quoteId: quote.id, version: approved.version, revision: 1, method: 'phone', customerName: customer.name })
    const job = await h.command('job.create', { quoteId: quote.id })
    assert.deepEqual(accepted.acceptance.totals, totals)
    assert.deepEqual(job.totals, totals)
    const person = await h.person('Auckland Technician', 'technician')
    const tech = await h.command('technician.save', { name: 'Auckland Technician', operatorId: person.id })
    const visit = await h.command('visit.book', { jobId: job.id, technicianId: tech.id, date: '2026-11-24', start: '09:00', end: '10:00' })
    await person.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
    await person.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Repaired valve', signoff: { absentReason: 'Customer left' } })
    const invoice = await h.command('invoice.prepare', { jobId: job.id })
    const issued = await h.command('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 })
    assert.deepEqual(issued.revisions[0].totals, totals)
    const document = await (await h.request(`/api/glove/documents/invoice/${invoice.id}`)).json()
    assert.deepEqual(document.totals, { currency: 'NZD', subtotal: '1220.10', tax: '180.02', total: '1400.12' })
    const batch = await h.command('invoice.export', {})
    assert.equal(batch.invoices[0].currency, 'NZD')
    const csv = await (await h.request(`/api/glove/exports/${batch.id}.csv`)).text()
    const [header, taxed, exempt] = csv.trimEnd().split('\r\n').map(row => row.split(','))
    assert.equal(header.at(-1), 'Currency')
    assert.deepEqual(taxed.slice(-4), ['1200.10', '200', '15% GST on Income', 'NZD'])
    assert.deepEqual(exempt.slice(-4), ['20.00', '200', 'No GST', 'NZD'])
    assert.equal(taxed[5], issued.dates.issuedOn.split('-').reverse().join('/'))
    const exported = await (await h.request('/api/glove/export')).json()
    assert.equal(exported.currency, 'NZD')
    assert.deepEqual(exported.invoices.find(i => i.id === invoice.id).revisions[0].totals, totals)
  })
  await scenario(t, 'A price entered with GST is exactly the total on the quote, job, invoice, customer document, export and tax report', async t => {
    for (const [currency, timezone, address, rate] of [['NZD', 'Pacific/Auckland', '1 Queen Street, Auckland 1010', 15], ['AUD', 'Australia/Sydney', '1 George Street, Sydney 2000', 10]]) {
      const h = await installation()
      t.after(() => h.close())
      await h.command('business.save', { name: 'Harbour Plumbing', timezone, currency })
      const cents = value => Math.round(Number(value) * 100)
      const adds = totals => assert.equal(cents(totals.subtotal) - cents(totals.discount?.amount ?? 0) + cents(totals.gst), cents(totals.total))
      const item = await h.command('service.save', { code: 'CALL', name: 'Call-out', unitPriceWithTax: '80.00' })
      assert.deepEqual([item.unitPriceWithTax, item.unitPrice], ['80.00', rate === 15 ? '69.57' : '72.73'])
      const again = await h.command('service.save', { ...item, name: 'Call-out fee' })
      assert.equal(again.unitPriceWithTax, '80.00', 'saving the item again keeps its price')
      const customer = await h.command('customer.save', { name: 'Harbour Dental' })
      const site = await h.command('site.save', { customerId: customer.id, address })
      const draft = (lines, extra = {}) => h.command('quote.draft', { customerId: customer.id, siteId: site.id, title: 'Repair', lines, ...extra })
      const line = (unitPriceWithTax, quantity = '1') => ({ description: 'Repair', quantity, unitPriceWithTax, tax: 'GST' })
      for (const price of ['80.00', '264.00', '0.05', '79.99', '99.95', '1234.56']) {
        const { totals, lines } = (await draft([line(price)])).revisions[0]
        assert.deepEqual([lines[0].unitPriceWithTax, lines[0].totalWithTax, totals.total], [price, price, price], `${currency} ${price}`)
        adds(totals)
      }
      for (const [discount, total] of [[{ kind: 'percent', value: '10' }, '381.60'], [{ kind: 'amount', value: '24.00', includesTax: true }, '400.00']]) {
        const totals = (await draft([line('80.00', '2'), line('264.00')], { discount: { ...discount, reason: 'Regular customer' } })).revisions[0].totals
        assert.equal(totals.total, total, `${currency} ${discount.kind} discount`)
        adds(totals)
      }
      const quote = await draft([{ serviceId: item.id, description: item.name, quantity: '1', unitPriceWithTax: item.unitPriceWithTax }, line('264.00'), { description: 'Sundries', quantity: '1', unitPrice: '10.00', tax: 'GST' }])
      const totals = quote.revisions[0].totals, expected = rate === 15 ? '355.50' : '355.00'
      assert.equal(totals.total, expected)
      adds(totals)
      const approved = await h.command('quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
      await h.command('quote.accept', { quoteId: quote.id, version: approved.version, revision: 1, method: 'phone', customerName: customer.name })
      const job = await h.command('job.create', { quoteId: quote.id })
      assert.deepEqual(job.totals, totals)
      const person = await h.person('Harbour Technician', 'technician')
      const tech = await h.command('technician.save', { name: 'Harbour Technician', operatorId: person.id })
      const visit = await h.command('visit.book', { jobId: job.id, technicianId: tech.id, date: '2026-11-24', start: '09:00', end: '10:00' })
      await person.run('visit.arrive', { visitId: visit.id, deviceTime: visit.startAt })
      await person.run('visit.complete', { visitId: visit.id, deviceTime: visit.endAt, summary: 'Repaired', signoff: { absentReason: 'Customer left' } })
      const invoice = await h.command('invoice.prepare', { jobId: job.id })
      const issued = await h.command('invoice.approve', { invoiceId: invoice.id, version: invoice.version, revision: 1 })
      assert.deepEqual(issued.revisions[0].totals, totals)
      const document = await (await h.request(`/api/glove/documents/invoice/${invoice.id}`)).json()
      assert.deepEqual(document.lines.map(l => l.totalWithTax ?? l.total), ['80.00', '264.00', '10.00'])
      assert.equal(document.totals.total, expected)
      const batch = await h.command('invoice.export', {})
      const [header, ...rows] = (await (await h.request(`/api/glove/exports/${batch.id}.csv`)).text()).trimEnd().split('\r\n').map(row => row.split(','))
      const column = name => header.indexOf(name)
      assert.equal(rows.reduce((sum, row) => sum + cents(row[column('*UnitAmount')]) * Number(row[column('*Quantity')]), 0), cents(totals.subtotal))
      assert.equal(rows.reduce((sum, row) => sum + cents(row[column('TaxAmount')]), 0), cents(totals.gst))
    }
    const us = await installation()
    t.after(() => us.close())
    await us.command('business.save', { name: 'Exact Trade', timezone: 'America/Chicago' })
    await us.command('service.save', { code: 'CALL', name: 'Call-out', unitPriceWithTax: '80.00' }, { error: 'INPUT' })
  })
  await scenario(t, 'NZD ServiceM8 move-in reconciles its GST invoice against the source and keeps the balance in NZD', async t => {
    const h = await installation()
    t.after(() => h.close())
    await h.command('business.save', { name: 'Harbour Plumbing', timezone: 'Pacific/Auckland', currency: 'NZD' })
    const files = await serviceM8Balances()
    const jobFile = files.find(file => file.name === 'job.json'), jobs = JSON.parse(jobFile.text)
    // The source invoice covers $145.00 labour and $38.50 materials, plus $27.53 GST.
    jobs[0].total_invoice_amount = '211.03'
    jobFile.text = JSON.stringify(jobs)
    const stage = await h.command('import.stage', { files, balanceAsOf: '2026-10-22' })
    assert.deepEqual(stage.preview.rejections, [])
    await h.command('import.commit', { batchId: stage.id, version: stage.version, fingerprint: stage.preview.fingerprint })
    const invoice = (await h.state()).invoices.find(i => i.source?.system === 'ServiceM8')
    assert.deepEqual(invoice.revisions[0].totals, { currency: 'NZD', subtotal: '183.50', gst: '27.53', total: '211.03' })
    assert.equal(invoice.openingBalance.amount, '85.68')
  })
})
