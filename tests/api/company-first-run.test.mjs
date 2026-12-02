import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { installation } from './harness.mjs'

const { outputFiles: [module] } = await build({
  entryPoints: ['src/glove/first-run.ts'],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { applyFirstRun } = await import(`data:text/javascript;base64,${Buffer.from(module.contents).toString('base64')}`)

const content = {
  name: 'Fern Repair', timeZone: 'America/Denver', currency: 'USD', email: 'office@fern.example',
  address: '102 Example Lane', about: 'Home heating repair.', website: 'https://fern.example',
  offers: [{ name: 'Tune-up', price: 120.25 }, { name: 'Site assessment' }, { name: 'Filter fitting', price: 25 }],
  hours: { wed: ['08:00-17:00'], sun: [] },
  people: [{ name: 'Test person', role: 'technician' }],
}

test('company first run commits priced services and one installer audit, and keeps later edits', async t => {
  const h = await installation()
  t.after(() => h.close())
  const env = { DB: h.db }
  await Promise.all([applyFirstRun(env, content), applyFirstRun(env, content)])
  const initial = await h.state()
  const [company] = initial.business
  assert.equal(company.name, content.name)
  assert.equal(company.timezone, content.timeZone)
  assert.equal(company.address, content.address)
  assert.deepEqual(company.serviceProfile, {
    enabled: true, about: content.about, services: content.offers.map(offer => offer.name),
    hours: 'Wednesday 08:00-17:00\nSunday Closed', website: content.website,
  })
  assert.deepEqual(initial.services.toSorted((a, b) => a.code.localeCompare(b.code)).map(s => [s.name, s.unitPrice, s.onlineBookingBy]), [
    ['Tune-up', '120.25', undefined], ['Filter fitting', '25.00', undefined],
  ])
  assert.deepEqual(initial.technicians, [])
  assert.deepEqual(initial.enquiries, [])
  assert.equal(initial.version, 1)
  const events = initial.events.filter(e => e.kind === 'business.firstRun')
  assert.equal(events.length, 1)
  assert.equal(events[0].actorName, 'Installer')
  assert.equal(events[0].recordChanges.length, 3)
  const intake = '/api/glove/public/intake'
  assert.equal((await h.request(intake, { as: '' })).status, 404)
  const pageStatus = await h.request(intake + '?view=page', { as: '' })
  assert.equal(pageStatus.status, 200)
  assert.equal((await pageStatus.json()).available, false)
  assert.equal((await h.request(intake + '?view=page', { as: '', method: 'POST', body: {} })).status, 404)
  assert.equal(h.outbound.attempts, 0)

  await h.command('business.save', { ...company, name: 'Fern Service', email: '', serviceProfile: { ...company.serviceProfile, enabled: false, services: [] } })
  const service = initial.services[0]
  await h.command('service.save', { ...service, unitPrice: '190.00' })
  const edited = await h.state()
  await applyFirstRun(env, { ...content, name: 'Different company' })
  assert.deepEqual(await h.state(), edited)
})

test('first run leaves an existing price book in place', async t => {
  const h = await installation()
  t.after(() => h.close())
  const prior = await h.command('service.save', { code: 'OWNER', name: 'Owner service', unitPrice: '52.00' })
  await applyFirstRun({ DB: h.db }, content)
  const state = await h.state()
  assert.equal(state.business[0].name, content.name)
  assert.deepEqual(state.services.map(s => s.id), [prior.id])
  assert.equal(state.events.find(e => e.kind === 'business.firstRun').recordChanges.length, 1)
})

test('company setup refuses to reinterpret a USD price book as AUD', async t => {
  const h = await installation()
  t.after(() => h.close())
  await h.command('service.save', { code: 'OWNER', name: 'Owner service', unitPrice: '52.00' })
  const before = await h.state()
  assert.equal(before.services[0].tax, 'TAXABLE')
  await assert.rejects(applyFirstRun({ DB: h.db }, { ...content, currency: 'AUD' }), { code: 'CURRENCY' })
  assert.deepEqual(await h.state(), before)
})

test('only the owner can publish a service profile and its website cannot contain login details', async t => {
  const h = await installation()
  t.after(() => h.close())
  await applyFirstRun({ DB: h.db }, content)
  const member = await h.person('Dispatch Test', 'dispatcher')
  const before = await h.state()
  const [company] = before.business
  const change = website => ({ ...company, serviceProfile: { ...company.serviceProfile, website } })
  await member.run('business.save', change('https://office.example'), { error: 'FORBIDDEN' })
  await h.command('business.save', change('https://operator@office.example'), { error: 'INPUT' })
  assert.deepEqual(await h.state(), before)
})
