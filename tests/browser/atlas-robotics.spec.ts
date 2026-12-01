import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { finishHarnessSetup, gotoHarness } from './harness-route'
import atlas from '../../examples/atlas-robotics/settings.json' with { type: 'json' }
import answers from '../../examples/atlas-robotics/setup.answers.json' with { type: 'json' }
import type { Glove } from '../../src/ui/api'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'

async function save(page: Page, button: Locator, error?: string) {
  const response = page.waitForResponse(r => r.url() === origin + '/api/glove/commands' && r.request().method() === 'POST')
  await button.click()
  const body = await (await response).json()
  await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
  if (error) {
    expect(body.ok).toBe(false)
    expect(body.error?.code).toBe(error)
    return body.error.details
  }
  expect(body.ok, body.error?.message).toBe(true)
  return body.result
}

async function command(page: Page, type: string, payload: object) {
  const response = await page.request.post(origin + '/api/glove/commands', {
    headers: { origin }, data: { commandId: crypto.randomUUID(), type, payload },
  })
  const body = await response.json()
  expect(body.ok, body.error?.message).toBe(true)
  return body.result
}

test('Atlas uses the customer directory, quote branding and dispatch eligibility settings', async ({ page, browser }) => {
  await gotoHarness(page, origin)
  await expect(page.getByRole('heading', { name: `${answers.APP_NAME} Dev`, exact: true })).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('--lobby-accent', answers.PRIMARY_COLOR)

  if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
  await gotoHarness(page, process.env.GLOVE_OPEN)
  await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
  await page.getByRole('checkbox').check()
  await finishHarnessSetup(page, { timeout: 60_000 })
  // The signed-in shell carries the name rer setup saved, not the seed's, and wraps at 390 px.
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect(page.locator('.rail .brand [data-rer-name]')).toContainText(answers.APP_NAME)
    expect(await page.title()).toContain(answers.APP_NAME)
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    if (process.env.GLOVE_SCREENSHOTS) {
      await mkdir(process.env.GLOVE_SCREENSHOTS, { recursive: true })
      await page.screenshot({ path: join(process.env.GLOVE_SCREENSHOTS, `${width}-atlas-signed-in.png`) })
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 })

  const state = async (): Promise<Glove> => {
    const response = await page.request.get(origin + '/api/glove/state')
    expect(response.status()).toBe(200)
    return response.json()
  }
  const initial = await state()
  expect(initial.actor.role).toBe('owner')
  expect(initial.business).toEqual([])
  expect(initial.customFields).toEqual([])

  await gotoHarness(page, origin + '/app#team')
  const saveBusiness = page.getByRole('button', { name: 'Save business', exact: true })
  const businessForm = page.locator('form').filter({ has: saveBusiness })
  await businessForm.getByLabel('Business name', { exact: true }).fill(atlas.business.name)
  await businessForm.getByLabel('Timezone for bookings').selectOption(atlas.business.timezone)
  await businessForm.getByLabel('Email', { exact: true }).fill(atlas.business.email)
  expect((await save(page, saveBusiness)).timezone).toBe(atlas.business.timezone)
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
  await command(page, 'customer.save', { name: 'Another warehouse' })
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
  const downloading = page.waitForEvent('download')
  await page.getByRole('link', { name: 'CSV', exact: true }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe(`glove-segment-${segment.id}.csv`)
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv.trim().split(/\r?\n/)).toEqual([
    `Name,Email,Phone,Tags,${atlas.field.label}`,
    `${atlas.customer.name},,,,${atlas.customer.supportTier}`,
  ])

  const siteForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Add site', exact: true }) })
  await siteForm.getByLabel('Site address', { exact: true }).fill(atlas.customer.site)
  const site = await save(page, siteForm.getByRole('button', { name: 'Add site', exact: true }))
  expect(site.zip).toBe('10245')
  const serviceCall = page.getByRole('form', { name: 'New service call' })
  await serviceCall.getByLabel('Service call site').selectOption(site.id)
  await serviceCall.getByLabel('What the call is for').fill('Inspect a stopped robot')
  const job = await save(page, serviceCall.getByRole('button', { name: 'Create service call' }))

  await gotoHarness(page, origin + '/app#team')
  await page.getByLabel('Name on the board').fill(atlas.technician.name)
  const technician = await save(page, page.getByRole('button', { name: 'Add technician', exact: true }))
  const availability = async (zips: string[]) => {
    await page.getByRole('button', { name: 'Availability', exact: true }).click()
    await page.getByLabel('Service ZIP codes').fill(zips.join(', '))
    return save(page, page.getByRole('button', { name: 'Save availability', exact: true }))
  }
  await availability(atlas.technician.zips)

  const nextMonday = new Date(Date.now() + 7 * 86400000)
  nextMonday.setUTCDate(nextMonday.getUTCDate() + (8 - nextMonday.getUTCDay()) % 7)
  const day = nextMonday.toISOString().slice(0, 10)
  const book = async (error?: string) => {
    await gotoHarness(page, origin + '/app#dispatch')
    await page.locator('.queue li').filter({ hasText: job.title }).getByRole('button', { name: 'Book a visit', exact: true }).click()
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Book visit', exact: true }) })
    await form.getByLabel('Technician', { exact: true }).selectOption(technician.id)
    await form.getByLabel('Date', { exact: true }).fill(day)
    await form.getByLabel('Starts', { exact: true }).fill('09:00')
    await form.getByLabel('Ends', { exact: true }).fill('10:00')
    return save(page, form.getByRole('button', { name: 'Book visit', exact: true }), error)
  }
  const refused = await book('ELIGIBILITY')
  expect(refused.refused).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'area:10245' })]))
  expect((await state()).visits).toEqual([])
  await gotoHarness(page, origin + '/app#team')
  await availability([...atlas.technician.zips, site.zip])
  const visit = await book()
  expect(visit.local).toMatchObject({ date: day, start: '09:00', timezone: atlas.business.timezone })
  expect(new Intl.DateTimeFormat('en-GB', { timeZone: atlas.business.timezone, timeStyle: 'short' }).format(new Date(visit.startAt))).toBe('09:00')

  const quote = await command(page, 'quote.draft', { customerId: customer.id, siteId: site.id, title: job.title, lines: [{ description: 'Warehouse robot inspection', quantity: '1', unitPrice: '100.00' }] })
  const approved = await command(page, 'quote.approve', { quoteId: quote.id, version: quote.version, revision: 1 })
  const link = await command(page, 'quote.link', { quoteId: quote.id, version: approved.version })
  const customerPage = await browser.newPage()
  try {
    await gotoHarness(customerPage, origin + '/quote#token=' + encodeURIComponent(link.token))
    await expect(customerPage.getByRole('heading', { name: `${atlas.quote.heading} ${quote.number}` })).toBeVisible({ timeout: 30_000 })
    await expect(customerPage.getByRole('heading', { name: atlas.business.name, exact: true })).toBeVisible()
    await expect(customerPage.getByText(atlas.quote.terms, { exact: true })).toBeVisible()
    await expect(customerPage.getByText(atlas.quote.footer, { exact: true })).toBeVisible()
    const logo = customerPage.getByRole('img', { name: `${atlas.business.name} logo` })
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  } finally {
    await customerPage.close()
  }
})
