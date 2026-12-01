import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute } from './harness-route'
// @ts-expect-error The fixture serves the production Worker with native sessions and D1.
import { installation } from '../api/harness.mjs'
import atlas from '../../examples/atlas-robotics/settings.json' with { type: 'json' }

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'

async function save(page: Page, button: Locator) {
  const response = page.waitForResponse(r => r.url() === origin + '/api/glove/commands' && r.request().method() === 'POST')
  await button.click()
  const body = await (await response).json()
  expect(body.ok, body.error?.message).toBe(true)
  await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
  return body.result
}

test('Atlas uses the customer directory, quote branding and dispatch eligibility settings', async ({ browser }) => {
  const h = await installation()
  const context = await browser.newContext()
  try {
    await h.command('business.save', { name: atlas.business.name, timezone: 'America/Chicago' })
    const page = await context.newPage()
    if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
    await gotoHarness(page, process.env.GLOVE_OPEN)
    await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
    if (new URL(page.url()).pathname === '/setup') { await page.getByRole('checkbox').check(); await finishHarnessSetup(page) }
    await harnessRoute(context, `${origin}/api/glove/**`, async route => {
      const req = route.request(), url = new URL(req.url()), publicDoor = url.pathname.startsWith('/api/glove/public/')
      const response = await h.request(url.pathname + url.search, {
        method: req.method(), as: publicDoor ? '' : h.owner(),
        headers: publicDoor ? { authorization: req.headers().authorization ?? '' } : {},
        ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}),
      })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })

    await gotoHarness(page, `${origin}/app#team`)
    const saveBusiness = page.getByRole('button', { name: 'Save business', exact: true })
    const businessForm = page.locator('form').filter({ has: saveBusiness })
    await businessForm.getByLabel('Timezone for bookings').selectOption(atlas.business.timezone)
    await businessForm.getByLabel('Email', { exact: true }).fill(atlas.business.email)
    await businessForm.getByLabel('Site is outside the service area').selectOption(atlas.business.eligibility.area)
    const logo = await readFile(new URL('../../examples/atlas-robotics/logo.png', import.meta.url))
    await businessForm.getByLabel('Logo', { exact: true }).setInputFiles({ name: 'atlas.png', mimeType: 'image/png', buffer: logo })
    await expect(businessForm.getByAltText('Business logo', { exact: true })).toBeVisible()
    const business = await save(page, saveBusiness)
    expect(business.timezone).toBe(atlas.business.timezone)
    expect(business.eligibility).toEqual(atlas.business.eligibility)
    const templates = page.getByRole('region', { name: 'Document templates' })
    await templates.getByLabel('Document heading').fill(atlas.quote.heading)
    await templates.getByLabel('Document terms').fill(atlas.quote.terms)
    await templates.getByLabel('Document footer').fill(atlas.quote.footer)
    await save(page, templates.getByRole('button', { name: 'Save document template' }))

    await gotoHarness(page, `${origin}/app#customers`)
    await page.getByLabel('Field name', { exact: true }).fill(atlas.field.label)
    await page.getByLabel('Type', { exact: true }).selectOption(atlas.field.type)
    await page.getByLabel('Choices (comma separated)').fill(atlas.field.choices.join(', '))
    const field = await save(page, page.getByRole('button', { name: 'Add field', exact: true }))
    await h.command('customer.save', { name: 'Another warehouse' })
    await page.getByRole('button', { name: 'New customer', exact: true }).click()
    await page.getByLabel('Name', { exact: true }).fill(atlas.customer.name)
    await page.getByLabel('Customer type').selectOption(atlas.customer.kind)
    await page.getByLabel(atlas.field.label, { exact: true }).selectOption(atlas.customer.supportTier)
    const customer = await save(page, page.getByRole('button', { name: 'Add customer', exact: true }))
    expect(customer.custom[field.id]).toBe(atlas.customer.supportTier)
    await expect(page.getByRole('row', { name: /Another warehouse/ })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search customers' }).fill(atlas.customer.supportTier.toLowerCase())
    await expect(page.getByRole('row', { name: /Spree Fulfilment/ })).toContainText(`${atlas.field.label}: ${atlas.customer.supportTier}`)
    await expect(page.getByRole('row', { name: /Another warehouse/ })).toHaveCount(0)
    await page.getByLabel('Segment name').fill('Launch accounts')
    await page.getByLabel('Field', { exact: true }).selectOption(field.id)
    await page.getByLabel('Field value (blank = any value)').fill(atlas.customer.supportTier)
    const segment = await save(page, page.getByRole('button', { name: 'Save segment', exact: true }))
    const csv = await h.request(`/api/glove/segments/${segment.id}.csv`)
    expect(csv.status).toBe(200)
    expect((await csv.text()).trim().split(/\r?\n/)).toEqual([
      `Name,Email,Phone,Tags,${atlas.field.label}`,
      `${atlas.customer.name},,,,${atlas.customer.supportTier}`,
    ])

    const site = await h.command('site.save', { customerId: customer.id, address: atlas.customer.site })
    const technician = await h.command('technician.save', atlas.technician)
    const job = await h.command('job.create', { customerId: customer.id, siteId: site.id, title: 'Inspect a stopped robot' })
    const booking = { jobId: job.id, technicianId: technician.id, date: '2027-01-13', start: '09:00', end: '10:00' }
    const refused = await h.command('visit.book', booking, { error: 'ELIGIBILITY' })
    expect(refused.details.refused.map((rule: { code: string }) => rule.code)).toContain('area:10245')
    await h.command('technician.save', { ...technician, zips: [...technician.zips, '10245'] })
    expect((await h.command('visit.book', booking)).startAt).toBe('2027-01-13T08:00:00.000Z')

    const quote = await h.command('quote.draft', { customerId: customer.id, siteId: site.id, title: job.title, lines: [{ description: 'Warehouse robot inspection', quantity: '1', unitPrice: '100.00' }] })
    const approved = await h.command('quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
    const link = await h.command('quote.link', { quoteId: quote.id, version: approved.version })
    await gotoHarness(page, `${origin}/quote#token=${link.token}`)
    await expect(page.getByRole('heading', { name: `${atlas.quote.heading} ${quote.number}` })).toBeVisible()
    await expect(page.getByRole('heading', { name: atlas.business.name, exact: true })).toBeVisible()
    await expect(page.getByText(atlas.quote.terms, { exact: true })).toBeVisible()
    await expect(page.getByText(atlas.quote.footer, { exact: true })).toBeVisible()
    await expect.poll(() => page.getByRole('img', { name: `${atlas.business.name} logo` }).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  } finally {
    await closeHarnessContext(context)
    await h.close()
  }
})
