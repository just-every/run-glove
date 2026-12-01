import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { finishHarnessSetup, gotoHarness } from './harness-route'
import settings from '../../examples/juniper-legal/settings.json' with { type: 'json' }
import answers from '../../examples/juniper-legal/setup.answers.json' with { type: 'json' }

const origin = process.env.GLOVE_BASE_URL!
const register = fileURLToPath(new URL('../../examples/juniper-legal/intake-register.csv', import.meta.url))
const state = async (page: Page) => (await page.request.get(origin + '/api/glove/state')).json()
async function command(page: Page, type: string, payload: object) {
  const response = await page.request.post(origin + '/api/glove/commands', {
    headers: { origin }, data: { type, commandId: crypto.randomUUID(), payload },
  })
  const body = await response.json()
  expect(body.ok, type + ': ' + (body.error?.message ?? '')).toBe(true)
  return body.result
}

test('Juniper moves its intake register, reviews new requests, and hands off a branded consultation outline', async ({ page, browser }) => {
  const entry = process.env.GLOVE_OPEN
  if (!entry) throw new Error('The local installation must supply a private owner entry.')
  await gotoHarness(page, origin)
  await expect(page.getByRole('heading', { name: answers.APP_NAME + ' Dev', exact: true })).toBeVisible()
  await gotoHarness(page, entry)
  await page.waitForURL(url => url.pathname === '/setup' && !url.hash)
  await page.getByRole('checkbox').check()
  await finishHarnessSetup(page, { timeout: 60_000 })
  expect((await state(page)).business).toEqual([])
  const business = await command(page, 'business.save', settings.business)
  await command(page, 'document.template', { ...settings.quote, kind: 'quote', version: business.version })
  const field = await command(page, 'field.save', settings.field)
  const role = await command(page, 'role.save', settings.role)
  const rule = await command(page, 'rule.save', settings.rule)

  await gotoHarness(page, origin + '/app#move-in')
  const csv = page.getByRole('form', { name: 'Import customers from a CSV' })
  await csv.getByLabel('Customer CSV').setInputFiles(register)
  for (const [label, value] of Object.entries({
    'Customer ID': 'Contact no.', Name: 'Client display name', Email: 'Primary email', 'Custom field: Client side': 'Representation',
  })) await csv.getByLabel(label, { exact: true }).selectOption(value)
  await csv.getByRole('button', { name: 'Preview CSV' }).click()
  const commit = page.getByRole('button', { name: 'Commit exactly this preview' })
  await expect(commit).toBeVisible()
  const batch = (await state(page)).imports[0]
  expect(batch.preview.rows).toEqual({ total: 3, new: 3, matched: 0, rejected: 0 })
  expect(batch.preview.unusedColumns).toEqual([])
  await commit.click()
  await expect.poll(async () => (await state(page)).customers.length).toBe(3)
  const imported = (await state(page)).customers.find((c: any) => c.source.id === 'JL-1042')
  expect(imported.custom[field.id]).toBe('Employer')
  const original = await page.request.get(origin + `/api/glove/imports/${batch.id}/files/${batch.fileSummary[0].sha256}`)
  expect(await original.text()).toBe(await readFile(register, 'utf8'))

  // The old register carries representation, but omits the organisation type.
  await gotoHarness(page, origin + '/app#customers/' + imported.id)
  const customerForm = page.locator('form').filter({ has: page.getByRole('heading', { name: imported.name, exact: true }) })
  await customerForm.getByLabel('Customer type').selectOption('business')
  await customerForm.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect.poll(async () => (await state(page)).customers.find((c: any) => c.id === imported.id)?.kind).toBe('business')

  await gotoHarness(page, origin + '/app#team')
  const invite = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Invite someone' }) })
  await invite.getByLabel('Name', { exact: true }).fill(settings.staff.displayName)
  await invite.getByLabel('Email', { exact: true }).fill(settings.staff.email)
  await invite.getByLabel('Role', { exact: true }).selectOption('custom:' + role.id)
  await invite.getByRole('button', { name: 'Send invitation' }).click()
  await expect.poll(async () => (await state(page)).operators.find((o: any) => o.email === settings.staff.email)?.role).toBe('custom:' + role.id)

  const clerk = await browser.newPage()
  const client = await browser.newPage()
  try {
    await gotoHarness(clerk, entry)
    await clerk.getByRole('button', { name: 'Sign out' }).click()
    await clerk.waitForURL(url => url.pathname === '/signin')
    await clerk.getByRole('link', { name: 'Sign in as ' + settings.staff.displayName }).click()
    await clerk.waitForURL(url => url.pathname === '/app')
    expect((await state(clerk)).actor.roleName).toBe(settings.role.name)
    await gotoHarness(clerk, origin + '/app#customers')
    await clerk.getByRole('button', { name: 'New customer', exact: true }).click()
    await clerk.getByLabel('Name', { exact: true }).fill('Brook Fern')
    await clerk.getByLabel('Client side', { exact: true }).selectOption('Employee')
    await clerk.getByRole('button', { name: 'Add customer', exact: true }).click()
    await expect(clerk.getByRole('row', { name: /Brook Fern/ })).toContainText('Client side: Employee')
    await clerk.getByRole('searchbox', { name: 'Search customers' }).fill('employer')
    await expect(clerk.getByRole('row', { name: /Harbour Lantern/ })).toContainText('Client side: Employer')
    await expect(clerk.getByRole('row', { name: /Brook Fern/ })).toHaveCount(0)
    const segment = await command(page, 'segment.save', { name: 'Employee intake', filter: { fields: [{ fieldId: field.id, op: 'is', value: 'Employee' }] } })
    const report = await page.request.get(origin + `/api/glove/segments/${segment.id}.csv`)
    expect((await report.text()).trim().split('\r\n').sort()).toEqual([
      'Name,Email,Phone,Tags,Client side', 'Avery Stone,avery@example.test,,,Employee',
      'Samir Vale,samir@example.test,,,Employee', 'Brook Fern,,,,Employee',
    ].sort())

    const request = await command(clerk, 'enquiry.create', { customerId: imported.id, source: 'referral', description: 'Initial employment-law consultation requested.' })
    expect((await clerk.request.get(origin + '/api/glove/export')).status()).toBe(403)
    const desk = await state(page)
    expect(desk.notices).toContainEqual(expect.objectContaining({ ruleId: rule.id, subjectId: request.id, to: ['owner'] }))
    expect(desk.ruleRuns).toContainEqual(expect.objectContaining({ rule: rule.name, outcome: 'done' }))

    const site = await command(page, 'site.save', { customerId: imported.id, address: 'Toronto office, by appointment' })
    const quote = await command(page, 'quote.draft', { customerId: imported.id, siteId: site.id, title: 'Introductory call', lines: [{ description: 'No-charge intake call', quantity: '1', unitPrice: '0.00' }] })
    const approved = await command(page, 'quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
    const link = await command(page, 'quote.link', { quoteId: quote.id, version: approved.version })
    await gotoHarness(client, origin + '/quote#token=' + encodeURIComponent(link.token))
    await expect(client.getByRole('heading', { name: settings.quote.heading + ' ' + quote.number })).toBeVisible()
    await expect(client.getByRole('heading', { name: settings.business.name, exact: true })).toBeVisible()
    await expect(client.getByText(settings.quote.terms, { exact: true })).toBeVisible()
    await expect(client.getByText(settings.quote.footer, { exact: true })).toBeVisible()
    await expect(client.locator('.document-identity')).toHaveCSS('border-bottom-color', 'rgb(32, 90, 71)')
  } finally {
    await clerk.close()
    await client.close()
  }
})
