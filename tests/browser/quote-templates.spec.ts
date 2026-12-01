import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { finishHarnessSetup, gotoHarness, reloadHarness } from './harness-route'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'

async function submit(page: Page, button: Locator) {
  const response = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
  await button.click()
  const body = await (await response).json()
  expect(body.ok, body.error?.message).toBe(true)
  await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
  return body.result
}

async function seed(page: Page, type: string, payload: object) {
  const response = await page.request.post(`${origin}/api/glove/commands`, { headers: { origin }, data: { commandId: randomUUID(), type, payload } })
  const body = await response.json()
  expect(body.ok, body.error?.message).toBe(true)
  return body.result
}

async function state(page: Page) {
  const response = await page.request.get(`${origin}/api/glove/state`)
  expect(response.status()).toBe(200)
  return response.json()
}

for (const width of [1440, 390]) {
  test(`QUOTE-001 the owner edits a reusable quote template and earlier quotes keep their prices and terms at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 1000 } })
    const page = await context.newPage()
    try {
      const entry = process.env.GLOVE_OPEN
      if (!entry) throw new Error('This journey needs the local owner-entry link supplied by the browser runner.')
      await gotoHarness(page, entry)
      await page.waitForURL(url => ['/setup', '/app'].includes(url.pathname) && !url.hash.includes('rer-dev'))
      if (new URL(page.url()).pathname === '/setup') {
        await page.getByRole('checkbox').check()
        await finishHarnessSetup(page, { timeout: 60_000 })
      }
      const initial = await state(page)
      expect(initial.actor.role).toBe('owner')
      if (!initial.business.length) await seed(page, 'business.save', { name: 'Harbor Heating', timezone: 'America/Chicago' })
      const category = `Template maintenance ${width}`
      const templateName = `Seasonal tune-up ${width}`
      const earlierTitle = `Original spring quote ${width}`
      const service = await seed(page, 'service.save', { code: `TUNE-${width}`, name: 'Heat pump tune-up', category, unitPrice: '100.00', tax: 'FREE' })
      const customer = await seed(page, 'customer.save', { name: `Avery Park ${width}` })
      const site = await seed(page, 'site.save', { customerId: customer.id, address: '17 Cedar Street' })

      const team = `${origin}/app#team`
      const templates = page.getByRole('region', { name: 'Quote templates', exact: true })
      const edit = templates.getByLabel('Edit a quote template', { exact: true })
      await gotoHarness(page, team)
      await reloadHarness(page)
      await templates.getByRole('button', { name: 'New quote template' }).click()
      const form = templates.getByRole('form', { name: /^(Create|Edit) quote template$/ })
      const option = (n: number) => form.getByRole('group', { name: `Option ${n}`, exact: true })
      const addOn = form.getByRole('group', { name: 'Add-on 1', exact: true })
      const save = form.getByRole('button', { name: 'Save quote template', exact: true })
      const priceSource = (group: Locator) => group.getByLabel('Price source', { exact: true })
      await form.getByLabel('Template name').fill(templateName)
      await option(1).getByLabel('Option name').fill('Standard')
      await option(1).getByLabel('From the price book').selectOption(service.id)
      await expect(priceSource(option(1))).toHaveValue('book')
      await priceSource(option(1)).selectOption('fixed')
      await expect(option(1).getByLabel('Unit price', { exact: true })).toHaveValue('100.00')
      await form.getByRole('button', { name: 'Add an option' }).click()
      await option(2).getByLabel('Option name').fill('Member rate')
      await option(2).getByLabel('From the price book').selectOption(service.id)
      await priceSource(option(2)).selectOption('fixed')
      await option(2).getByLabel('Unit price', { exact: true }).fill('80.00')
      await form.getByRole('button', { name: 'Add an add-on' }).click()
      await addOn.getByLabel('Add-on name').fill('Filter')
      await addOn.getByLabel('Description', { exact: true }).fill('Replacement filter')
      await addOn.getByLabel('Unit price', { exact: true }).fill('25.00')
      await addOn.getByLabel('Tax', { exact: true }).selectOption('FREE')
      await expect(priceSource(addOn)).toHaveCount(0)
      await form.getByLabel('Notes', { exact: true }).fill('Access via the side gate.')
      await form.getByLabel('Terms', { exact: true }).fill('Payment due in 14 days.')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const original = await submit(page, save)

      async function draftQuote(title: string) {
        await gotoHarness(page, `${origin}/app#quotes`)
        await page.getByRole('button', { name: 'New quote', exact: true }).click()
        const draft = page.locator('form').filter({ has: page.getByRole('heading', { name: 'New quote', exact: true }) })
        await draft.getByLabel('Customer', { exact: true }).selectOption(customer.id)
        await draft.getByLabel('Site', { exact: true }).selectOption(site.id)
        await draft.getByLabel('Title', { exact: true }).fill(title)
        await draft.getByLabel('Start from a template (optional)', { exact: true }).selectOption(original.id)
        return submit(page, draft.getByRole('button', { name: 'Save draft', exact: true }))
      }

      const before = await draftQuote(earlierTitle)
      expect(before.revisions[0]).toMatchObject({ templateId: original.id, notes: 'Access via the side gate.', terms: 'Payment due in 14 days.' })
      expect(before.revisions[0].options.map((o: { totals: { total: string } }) => o.totals.total)).toEqual(['100.00', '80.00'])

      await gotoHarness(page, team)
      await edit.selectOption(original.id)
      await expect(priceSource(option(1))).toHaveValue('fixed')
      await priceSource(option(1)).selectOption('book')
      await expect(priceSource(option(2))).toHaveValue('fixed')
      await expect(option(2).getByLabel('Unit price', { exact: true })).toHaveValue('80.00')
      await option(1).getByLabel('Option name').fill('Two units')
      await option(1).getByLabel('Quantity').fill('2')
      await addOn.getByLabel('Add-on name').fill('Washable filter')
      await addOn.getByLabel('Unit price', { exact: true }).fill('35.00')
      await form.getByLabel('Notes', { exact: true }).fill('Call before arrival.')
      await form.getByLabel('Terms', { exact: true }).fill('Payment due in 30 days.')
      expect(await submit(page, save)).toMatchObject({ id: original.id, version: original.version + 1 })
      await page.getByLabel('Change fixed prices in category').fill(category)
      await page.getByLabel('By %', { exact: true }).fill('20')
      await submit(page, page.getByRole('button', { name: 'Change prices', exact: true }))
      await reloadHarness(page)
      await edit.selectOption(original.id)
      await expect(option(1).getByText('Current unit price: $120.00', { exact: true })).toBeVisible()
      await expect(option(2).getByLabel('Unit price', { exact: true })).toHaveValue('80.00')

      const after = await draftQuote(`Updated spring quote ${width}`)
      expect(after.revisions[0]).toMatchObject({
        templateId: original.id, notes: 'Call before arrival.', terms: 'Payment due in 30 days.',
        options: [
          { name: 'Two units', lines: [{ serviceId: service.id, unitPrice: '120.00', quantity: '2' }], totals: { total: '240.00' } },
          { name: 'Member rate', lines: [{ serviceId: service.id, unitPrice: '80.00' }], totals: { total: '80.00' } },
        ],
        addOns: [{ name: 'Washable filter', totals: { total: '35.00' } }],
      })
      await expect(page.getByText('Call before arrival.', { exact: true })).toBeVisible()
      await expect(page.getByText('Terms: Payment due in 30 days.', { exact: true })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Two units', exact: true }).getByText('$240.00', { exact: true }).last()).toBeVisible()

      await page.getByRole('button', { name: 'Revise price', exact: true }).click()
      await page.getByRole('group', { name: 'Option 1', exact: true }).getByLabel('Unit price', { exact: true }).fill('125.00')
      const revised = await submit(page, page.getByRole('button', { name: 'Save revision 2', exact: true }))
      expect(revised.revisions[0]).toEqual(after.revisions[0])
      expect(revised.revisions[1]).toMatchObject({ templateId: original.id, notes: 'Call before arrival.', terms: 'Payment due in 30 days.', totals: { total: '250.00' }, approval: null })
      await page.getByRole('button', { name: new RegExp(earlierTitle) }).click()
      await expect(page.getByText('Access via the side gate.', { exact: true })).toBeVisible()
      await expect(page.getByText('Terms: Payment due in 14 days.', { exact: true })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Standard', exact: true }).getByText('$100.00', { exact: true }).last()).toBeVisible()
      expect((await state(page)).quotes.find((q: { id: string }) => q.id === before.id)?.revisions).toEqual(before.revisions)
    } finally {
      await context.close()
    }
  })
}
