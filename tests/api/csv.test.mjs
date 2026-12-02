import test from 'node:test'
import assert from 'node:assert/strict'
import { installation, business } from './harness.mjs'
import { scenario } from '../fixtures/scenario.mjs'

// CUST-003: a 500-row customer CSV in the owner's own column order, with bad
// rows and duplicates, previewed (new, matched, rejected with reasons), committed
// through the import kit journal, undone, and Glove's CSV export re-importing
// unchanged. CUST-005: incoming customers sharing a phone are flagged.

const cell = v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
const csv = rows => rows.map(r => r.map(cell).join(',')).join('\n')

function ownersFile() {
  const header = ['ZIP', 'Mobile', 'Company', 'Street address', 'Type', 'E-mail', 'PO needed', 'Gate notes']
  const rows = [], row = (r = {}) => rows.push([r.zip ?? '', r.phone ?? '', r.name ?? '', r.address ?? '', r.kind ?? '', r.email ?? '', r.po ?? '', r.notes ?? ''])
  // 438 one-property customers; one name a spreadsheet would run as a formula.
  for (let i = 0; i < 438; i++) row({ name: i === 7 ? '=HYPERLINK("http://x.example")' : `Customer ${i}`, phone: `+1 (312) 7${String(i).padStart(2, '0')}-${String(1000 + i)}`, email: `c${i}@example.com`, address: `${100 + i} Main St, Springfield, IL`, zip: '62701', kind: i % 5 ? 'Residential' : 'business', po: i % 5 ? '' : 'yes', notes: i === 3 ? 'Dog in yard, "Rex"' : '' })
  // 20 customers with a second property each (same details, another address).
  for (let i = 0; i < 20; i++) for (const n of [1, 2]) row({ name: `Two Sites ${i}`, phone: `(415) 600-${String(2000 + i)}`, email: `two${i}@example.com`, address: `${n} Oak Ave, Unit ${i}, Austin, TX 73301` })
  // 5 rows repeating an earlier row exactly.
  for (let i = 0; i < 5; i++) rows.push([...rows[i]])
  // 5 new customers sharing Harbourview Dental's phone (CUST-005).
  for (let i = 0; i < 5; i++) row({ name: `Harbour View Dental ${i}`, phone: '02 9555 0101', address: `${i} Pier Rd, Seattle, WA 98101` })
  // 12 bad rows, each with its own reason.
  for (let i = 0; i < 5; i++) row({ phone: `(999) 000-000${i}`, address: `${i} Nameless Ln, Reno, NV 89501` })
  for (let i = 0; i < 3; i++) row({ name: `Odd Kind ${i}`, kind: 'commercial' })
  for (let i = 0; i < 2; i++) row({ name: `Bad Zip ${i}`, address: '1 Elm St', zip: 'ABCDE' })
  row({ name: 'Bad PO', po: 'sometimes' })
  rows.push(['62701', '', 'Too Many', '9 Pine St', '', '', '', '', 'extra'])
  assert.equal(rows.length, 500)
  return csv([header, ...rows])
}
const mapping = { siteZip: 'ZIP', phone: 'Mobile', name: 'Company', siteAddress: 'Street address', kind: 'Type', email: 'E-mail', requirePo: 'PO needed', siteAccessNotes: 'Gate notes' }

test('CUST-003 customer CSV import: column review, 500-row round trip and custom-field mappings', async t => {
  await scenario(t, 'the CSV review names ignored segment columns, repeated headers and changed contact roles', async t => {
    const h = await installation()
    t.after(() => h.close())
    await h.command('business.save', { name: 'Service Desk', timezone: 'UTC' })
    const first = await h.command('field.save', { record: 'customers', label: 'Kind', type: 'text' })
    const second = await h.command('field.save', { record: 'customers', label: 'kind', type: 'text' })
    const customer = await h.command('customer.save', {
      name: 'Example Customer', kind: 'business', contacts: [{ name: 'Morgan', role: 'Billing' }],
      custom: { [first.id]: 'Enterprise', [second.id]: 'Pilot' },
    })
    const segment = await h.command('segment.save', { name: 'All customers', filter: {} })
    const response = await h.request(`/api/glove/segments/${segment.id}.csv`)
    assert.equal(response.status, 200)
    const exported = await response.text()
    assert.deepEqual(exported.trimEnd().split('\r\n'), [
      'Name,Email,Phone,Tags,Custom field: Kind,Custom field: kind (2)',
      'Example Customer,,,,Enterprise,Pilot',
    ])
    const preview = async text => (await h.command('import.stage', { format: 'csv', files: [{ name: 'customers.csv', text }] })).preview
    const segmentPreview = await preview(exported)
    assert.deepEqual(segmentPreview.unusedColumns, ['Tags', 'Custom field: Kind', 'Custom field: kind (2)'])
    assert.equal(segmentPreview.rows.rejected, 0)
    const contactPreview = await preview(`Customer ID,Name,Other contact,Other contact role,Name\n${customer.id},Example Customer,Morgan,Dispatch,Other value`)
    assert.deepEqual(contactPreview.unusedColumns, ['Name'])
    assert.deepEqual(contactPreview.matched[0].differs, ['contacts'])
  })
  await scenario(t, 'CUST-003: a 500-row customer CSV previews, commits, undoes, and the export re-imports unchanged', async t => {
    const h = await installation()
    t.after(() => h.close())
    const b = await business(h)
    const send = async (type, payload) => (await h.request('/api/glove/commands', { method: 'POST', body: { commandId: crypto.randomUUID(), type, payload } })).json()
    const until = async (type, payload) => { let r; do r = await send(type, payload); while (!r.ok && r.error.code === 'IMPORT_INCOMPLETE'); assert.equal(r.ok, true, JSON.stringify(r)); return r.result }
    const exported = async () => { const res = await h.request('/api/glove/customers.csv'); assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/csv/); return res.text() }
    const contact = { name: 'Alex Carter', role: 'Property manager', phone: '02 9555 0199', email: 'alex@example.test' }
    await h.command('customer.save', { ...b.customer, contacts: [contact] })
    const before = await h.state(), exportBefore = await exported()
    const file = { name: 'jobber-clients.csv', text: ownersFile() }

    // Columns in the owner's own order and names need a mapping the first time.
    await h.command('import.stage', { format: 'csv', files: [file] }, { error: 'IMPORT_MAPPING' })
    const staged = await h.command('import.stage', { format: 'csv', files: [file], mapping })
    const p = staged.preview
    assert.deepEqual(p.rows, { total: 500, new: 483, matched: 0, rejected: 17 })
    assert.equal(p.new.length, 463)
    assert.deepEqual(p.effects, { customers: 463, sites: 483 })
    assert.equal(p.new.find(x => x.name === 'Two Sites 0').sites, 2)
    const reasons = p.rejected.map(r => r.reason)
    assert.equal(reasons.filter(r => /^Repeats row \d+ exactly/.test(r)).length, 5)
    assert.equal(reasons.filter(r => r.startsWith('Company:')).length, 5, 'rows without a name are refused by their column')
    assert.equal(reasons.filter(r => r.startsWith('Type:')).length, 3)
    assert.equal(reasons.filter(r => r.startsWith('ZIP:')).length, 2)
    assert.equal(reasons.filter(r => r.startsWith('PO needed:')).length, 1)
    assert.equal(reasons.filter(r => /has 9 cells/.test(r)).length, 1)
    assert.ok(p.rejected.every(r => Number.isInteger(r.row) && r.row >= 2), 'each rejection names its spreadsheet row')
    assert.deepEqual(p.possibleDuplicates.map(d => [d.name, d.duplicates.map(x => [x.name, x.matches])]).sort(), Array.from({ length: 5 }, (_, i) => [`Harbour View Dental ${i}`, [['Harbourview Dental', ['phone']], ...[0, 1, 2, 3, 4].filter(j => j !== i).map(j => [`Harbour View Dental ${j}`, ['phone']])]]))
    assert.equal((await h.state()).customers.length, before.customers.length, 'the preview writes no customer')

    const committed = await until('import.commit', { batchId: staged.id, version: staged.version, fingerprint: p.fingerprint })
    assert.equal(committed.status, 'committed')
    let s = await h.state()
    assert.equal(s.customers.length, before.customers.length + 463)
    const two = s.customers.find(c => c.name === 'Two Sites 3')
    assert.deepEqual(s.sites.filter(x => x.customerId === two.id).map(x => x.address).sort(), ['1 Oak Ave, Unit 3, Austin, TX 73301', '2 Oak Ave, Unit 3, Austin, TX 73301'])
    const c5 = s.customers.find(c => c.name === 'Customer 5')
    assert.deepEqual([c5.kind, c5.requirePo, c5.phone, c5.source.system], ['business', true, '+1 (312) 705-1005', 'CSV'])
    assert.ok(s.customers.some(c => c.name === '=HYPERLINK("http://x.example")'))
    assert.equal(s.sites.find(x => x.address.startsWith('103 Main St')).accessNotes, 'Dog in yard, "Rex"')
    assert.deepEqual(s.business[0].csvMapping, mapping, 'the mapping is remembered')

    // The same file again maps itself from the remembered columns, and every customer is matched.
    const again = await h.command('import.stage', { format: 'csv', files: [file] })
    assert.deepEqual(again.preview.rows, { total: 500, new: 0, matched: 483, rejected: 17 })
    assert.deepEqual(again.preview.effects, {})

    // Glove's own export guards formula cells and re-imports as all matched, changing nothing.
    const out = await exported()
    assert.match(out, /,"'=HYPERLINK\(""http:\/\/x\.example""\)",/)
    const back = await h.command('import.stage', { format: 'csv', files: [{ name: 'glove-customers.csv', text: out }] })
    const exportedRows = out.trimEnd().split('\r\n').length - 1
    assert.deepEqual(back.preview.rows, { total: exportedRows, new: 0, matched: exportedRows, rejected: 0 })
    assert.ok(back.preview.matched.every(m => !m.differs.length && !m.newSites), JSON.stringify(back.preview.matched.filter(m => m.differs.length || m.newSites).slice(0, 3)))
    await until('import.commit', { batchId: back.id, version: back.version, fingerprint: back.preview.fingerprint })
    const after = await h.state()
    for (const kind of ['customers', 'sites']) assert.deepEqual(after[kind], s[kind], `${kind} unchanged by re-importing the export`)
    assert.equal(await exported(), out)

    // Undo removes exactly what the CSV wrote.
    const batch = after.imports.find(i => i.id === staged.id)
    await until('import.undo', { batchId: batch.id, version: batch.version, reason: 'Wrong client list' })
    s = await h.state()
    assert.deepEqual(s.customers.map(c => c.id), before.customers.map(c => c.id))
    assert.deepEqual(s.sites.map(x => x.id), before.sites.map(x => x.id))
    assert.equal(await exported(), exportBefore)
    assert.equal((await h.request('/api/glove/customers.csv', { as: b.priyaPerson.cookie })).status, 403)

    const changedRole = { name: 'glove-customers.csv', text: exportBefore.replace('Property manager', 'Site supervisor') }
    const review = await h.command('import.stage', { format: 'csv', files: [changedRole] })
    assert.deepEqual(review.preview.matched.find(row => row.customerId === b.customer.id).differs, ['contacts'])
    await until('import.commit', { batchId: review.id, version: review.version, fingerprint: review.preview.fingerprint })
    assert.deepEqual((await h.state()).customers.find(customer => customer.id === b.customer.id).contacts, [contact])
  })
  await scenario(t, 'explicit CSV mappings bring in validated customer fields and keep matched records intact', async t => {
    const h = await installation()
    t.after(() => h.close())
    await h.command('business.save', { name: 'Desk', timezone: 'UTC' })
    const field = await h.command('field.save', { record: 'customers', label: 'Track', type: 'choice', choices: ['A', 'B'] })
    const mapping = { customerId: 'ID', name: 'Name', [`custom:${field.id}`]: 'Old track' }
    const stage = (text, options = {}) => h.command('import.stage', {
      format: 'csv', files: [{ name: 'register.csv', text: 'ID,Name,Old track\n' + text }], ...options,
    })
    const commit = batch => ({ batchId: batch.id, version: batch.version, fingerprint: batch.preview.fingerprint })
    const batch = await stage('1,First,A\n2,Second,C', { mapping })
    assert.deepEqual(batch.preview.rows, { total: 2, new: 1, matched: 0, rejected: 1 })
    assert.deepEqual(batch.preview.unusedColumns, [])
    assert.match(batch.preview.rejected[0].reason, /Track is one of A, B/)
    await h.command('import.commit', commit(batch))
    assert.deepEqual((await h.state()).customers.map(c => c.custom), [{ [field.id]: 'A' }])
    const again = await stage('1,First,B')
    assert.deepEqual(again.preview.matched[0].differs, ['Custom field: Track'])
    assert.deepEqual(again.preview.effects, {})
    const later = await stage('3,Third,B')
    await h.command('field.save', { ...field, archived: true })
    await h.command('import.commit', commit(later), { error: 'IMPORT_STALE' })
    assert.deepEqual((await stage('3,Third,B')).preview.unusedColumns, ['ID', 'Old track'])
    const wrong = await h.command('field.save', { record: 'jobs', label: 'Track', type: 'text' })
    await h.command('import.stage', {
      format: 'csv', files: [{ name: 'register.csv', text: 'Name,Old track\nThird,B' }],
      mapping: { name: 'Name', [`custom:${wrong.id}`]: 'Old track' },
    }, { error: 'INPUT' })
  })
})
