import { expect, test } from '@playwright/test'
import { finishHarnessSetup, gotoHarness } from './harness-route'

const origin = process.env.GLOVE_BASE_URL!
const privateAddress = '102 Example Lane'

test('public requests cannot read the company setup files in dev', async ({ request }) => {
  for (const path of ['/src/branding.json', '/src/branding.json?import', '/src/first-run.json', '/src/first-run.json?import']) {
    const response = await request.get(origin + path, { maxRedirects: 0 })
    const body = await response.text()
    expect.soft(body.includes(privateAddress), path).toBe(false)
    expect.soft(body.includes('120.25'), path).toBe(false)
  }
  expect((await request.get(origin + '/api/glove/state')).status()).toBe(401)
})

test('a customer can contact the company and staff see the saved service price', async ({ browser, page }) => {
  const customer = await browser.newContext({ javaScriptEnabled: false })
  try {
    const service = await customer.newPage()
    await service.goto(origin)
    await expect(service).toHaveURL(origin + '/request')
    await expect(service.getByText('Fern Repair', { exact: true })).toBeVisible()
    await expect(service.getByText('Tune-up', { exact: true })).toBeVisible()
    await expect(service.getByText('Site assessment', { exact: true })).toBeVisible()
    await expect(service.getByText('Wednesday 08:00-17:00')).toBeVisible()
    await expect(service.getByRole('link', { name: 'Email the office' })).toHaveAttribute('href', 'mailto:office@fern.example?subject=Service%20request')
    await expect.soft(service.getByRole('link', { name: /^Call / })).toHaveAttribute('href', 'tel:+13035550142;ext=123')
    expect((await service.content()).includes(privateAddress)).toBe(false)
  } finally {
    await customer.close()
  }

  await gotoHarness(page, process.env.GLOVE_OPEN!)
  await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
  if (new URL(page.url()).pathname === '/setup') {
    await page.getByRole('checkbox').check()
    await finishHarnessSetup(page, { timeout: 60_000 })
  }
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible()
  const response = await page.request.get(origin + '/api/glove/state')
  expect(response.status()).toBe(200)
  const { actor, business, services } = await response.json()
  expect(actor.role).toBe('owner')
  expect(business[0]).toMatchObject({ currency: 'USD', address: privateAddress })
  expect(services.map(({ name, unitPrice, tax }: { name: string; unitPrice: string; tax: string }) => [name, unitPrice, tax]))
    .toEqual([['Tune-up', '120.25', 'TAXABLE']])
})
