import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { finishHarnessSetup, gotoHarness } from './harness-route'

const origin = process.env.GLOVE_BASE_URL!
const settings = JSON.parse(await readFile(new URL('../../examples/harbour-and-vine/settings.json', import.meta.url), 'utf8'))

async function save(page: Page, button: Locator) {
  const response = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
  await button.click()
  const body = await (await response).json()
  expect(body.ok, body.error?.message).toBe(true)
  await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
  return body.result
}

async function command(page: Page, type: string, payload: object) {
  const response = await page.request.post(`${origin}/api/glove/commands`, {
    headers: { origin },
    data: { commandId: randomUUID(), type, payload },
  })
  const body = await response.json()
  expect(body.ok, body.error?.message).toBe(true)
  return body.result
}

test('Harbour & Vine applies the documented settings, finds and exports a pickup customer, and publishes a branded quote', async ({ page, browser }) => {
  const entry = process.env.GLOVE_OPEN
  if (!entry) throw new Error('Run through the browser installation runner.')
  await gotoHarness(page, entry)
  await page.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
  if (new URL(page.url()).pathname === '/setup') {
    await page.getByRole('checkbox').check()
    await finishHarnessSetup(page)
  }
  await gotoHarness(page, `${origin}/app#team`)
  // Full-suite runs share an installation. The example uses AUD and must run
  // with its own fresh owner instead of changing the installation's currency.
  const business = page.locator('form').filter({ has: page.getByRole('button', { name: 'Save business', exact: true }) })
  await business.getByLabel('Business name').fill(settings.business.name)
  await business.getByLabel('Timezone for bookings').selectOption(settings.business.timezone)
  await business.getByLabel('Billing currency').selectOption(settings.business.currency)
  await business.getByLabel('Email', { exact: true }).fill(settings.business.email)
  await business.getByLabel('Invoice payment terms (days)').fill(String(settings.business.paymentTermsDays))
  await business.getByLabel('Document accent colour').fill(settings.business.documentAccent)
  expect(await save(page, business.getByRole('button', { name: 'Save business' }))).toMatchObject(settings.business)

  const templates = page.getByRole('region', { name: 'Document templates' })
  await templates.getByLabel('Document heading').fill(settings.quoteTemplate.heading)
  await templates.getByLabel('Document terms').fill(settings.quoteTemplate.terms)
  await templates.getByLabel('Document footer').fill(settings.quoteTemplate.footer)
  await save(page, templates.getByRole('button', { name: 'Save document template' }))

  await gotoHarness(page, `${origin}/app#customers`)
  const fieldSettings = page.getByRole('form', { name: 'Custom fields' })
  await fieldSettings.getByLabel('Field name').fill(settings.customerField.label)
  await fieldSettings.getByLabel('Type').selectOption(settings.customerField.type)
  await fieldSettings.getByLabel('Choices (comma separated)').fill(settings.customerField.choices.join(', '))
  const field = await save(page, fieldSettings.getByRole('button', { name: 'Add field' }))
  await command(page, 'customer.save', { name: 'Carlton Table', customValues: { [field.id]: 'Carlton' } })
  await page.reload()
  await page.getByRole('button', { name: 'New customer' }).click()
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Add customer', exact: true }) })
  const venue = settings.customerField.choices[0]
  await form.getByLabel('Name', { exact: true }).fill('Merri Design Studio')
  await form.getByLabel(settings.customerField.label).selectOption(venue)
  const customer = await save(page, form.getByRole('button', { name: 'Add customer', exact: true }))
  expect(customer.custom[field.id]).toBe(venue)
  await page.getByLabel('Search customers').fill(venue.toLowerCase())
  const row = page.getByRole('row').filter({ hasText: customer.name })
  await expect(row).toContainText(`${settings.customerField.label}: ${venue}`)
  await expect(page.getByRole('row').filter({ hasText: 'Carlton Table' })).toHaveCount(0)

  const segment = page.getByRole('form', { name: 'New segment' })
  await segment.getByLabel('Segment name').fill('Pickup accounts')
  await segment.getByLabel('Field', { exact: true }).selectOption(field.id)
  await save(page, segment.getByRole('button', { name: 'Save segment' }))
  const pickup = page.getByRole('listitem').filter({ hasText: 'Pickup accounts' })
  await pickup.getByRole('button', { name: 'Show members' }).click()
  await expect(pickup).toContainText(customer.name)
  const [download] = await Promise.all([page.waitForEvent('download'), pickup.getByRole('link', { name: 'CSV', exact: true }).click()])
  const csv = await readFile((await download.path())!, 'utf8')
  expect(csv).toContain(settings.customerField.label)
  expect(csv).toContain(`${customer.name},,,,${venue}`)
  expect(csv).toContain('Carlton Table,,,,Carlton')

  const site = await command(page, 'site.save', { customerId: customer.id, address: 'Fitzroy, Melbourne VIC 3065' })
  const draft = await command(page, 'quote.draft', { customerId: customer.id, siteId: site.id, title: 'Team tasting', lines: [{ description: 'Private guided tasting', quantity: '1', unitPrice: '450.00' }] })
  const approved = await command(page, 'quote.approve', { quoteId: draft.id, version: draft.version, revision: 1 })
  const link = await command(page, 'quote.link', { quoteId: draft.id, version: approved.version })
  const guest = await browser.newPage()
  try {
    await gotoHarness(guest, `${origin}/quote#token=${link.token}`)
    await expect(guest.getByRole('heading', { name: settings.business.name, exact: true })).toBeVisible()
    await expect(guest.locator('.document-identity')).toHaveCSS('border-bottom-color', 'rgb(112, 48, 74)')
    await expect(guest.getByRole('heading', { name: new RegExp(settings.quoteTemplate.heading) })).toBeVisible()
    await expect(guest.getByText(settings.quoteTemplate.terms)).toBeVisible()
    await expect(guest.getByText(settings.quoteTemplate.footer)).toBeVisible()
  } finally {
    await guest.close()
  }
})
