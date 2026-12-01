import { test, expect, type Page } from '@playwright/test'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute } from './harness-route'
// @ts-expect-error Production HTTP Worker and D1 fixtures.
import { installation } from '../api/harness.mjs'
// @ts-expect-error Customer records are created through the public command door.
import { hubClock, hubCustomers, hubExpiry, hubPath } from '../fixtures/customer-hub.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'

for (const width of [1440, 390]) {
  test(`COMM-006 customers open their own hub and lose access on revocation or expiry at ${width}`, async ({ browser }) => {
    const h = await installation({ at: hubClock })
    const desk = await browser.newContext({ viewport: { width, height: 950 } })
    const firstCustomer = await browser.newContext({ viewport: { width, height: 950 } })
    const secondCustomer = await browser.newContext({ viewport: { width, height: 950 } })
    try {
      const { service, customers } = await hubCustomers(h)
      const [first, second] = customers
      const owner = await desk.newPage()
      if (!process.env.GLOVE_OPEN) throw new Error('Private rer dev owner entry required.')
      try {
        await gotoHarness(owner, process.env.GLOVE_OPEN)
        await owner.waitForURL(url => ['/app', '/setup'].includes(url.pathname) && !url.hash.includes('rer-dev'))
      } catch { throw new Error('Private owner entry failed.') }
      if (new URL(owner.url()).pathname === '/setup') {
        await owner.getByRole('checkbox').check()
        await finishHarnessSetup(owner)
      }
      for (const [context, signedIn] of [[desk, true], [firstCustomer, false], [secondCustomer, false]] as const) {
        await harnessRoute(context, `${origin}/api/glove/**`, async route => {
          const request = route.request(), url = new URL(request.url())
          const response = await h.request(url.pathname + url.search, {
            method: request.method(),
            as: signedIn ? h.owner() : '',
            headers: { authorization: request.headers().authorization ?? '' },
            ...(request.postData() ? { body: JSON.parse(request.postData()!) } : {}),
          })
          await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
        })
      }
      await gotoHarness(owner, `${origin}/app#customers`)
      const access = (name: string) => owner.getByRole('region', { name: `Customer hub access for ${name}`, exact: true })
      async function create({ id, name }: { id: string; name: string }) {
        await owner.getByRole('button', { name, exact: true }).click()
        const controls = access(name)
        const response = owner.waitForResponse(response => new URL(response.url()).pathname === '/api/glove/commands' && response.request().postDataJSON()?.type === 'customer.hubLink')
        await controls.getByRole('button', { name: 'Create hub link' }).click()
        const issued = await (await response).json()
        expect(issued.ok).toBe(true)
        expect(issued.result.customerId).toBe(id)
        const address = controls.getByLabel('Customer hub link (shown once)')
        await expect(address).toBeVisible()
        const link = await address.inputValue()
        expect(new URLSearchParams(new URL(link).hash.slice(1)).get('token') === issued.result.token).toBe(true)
        return link
      }
      const firstLink = await create(first.customer), secondLink = await create(second.customer)
      expect(firstLink !== secondLink).toBe(true)
      const a = await firstCustomer.newPage(), z = await secondCustomer.newPage()
      await z.clock.install()
      for (const [page, link, own, other] of [[a, firstLink, first, second], [z, secondLink, second, first]] as const) {
        const response = page.waitForResponse(response => new URL(response.url()).pathname === hubPath)
        const document = await gotoHarness(page, link)
        expect(document?.headers()['cache-control']).toContain('no-store')
        const loaded = await response
        expect(loaded.status()).toBe(200)
        expect((await loaded.json()).customer.id).toBe(own.customer.id)
        await expect(page.getByRole('heading', { name: 'Your customer hub' })).toBeVisible()
        await expect(page.getByText(own.customer.name, { exact: true })).toBeVisible()
        await expect(page.getByRole('region', { name: 'Quotes' })).toContainText(own.quote.title)
        await expect(page.getByRole('region', { name: 'Quotes' })).toContainText(service.description)
        await expect(page.getByRole('region', { name: 'Upcoming visits' })).toContainText(own.job.title)
        await expect(page.getByRole('region', { name: 'Invoices' })).toContainText(own.invoice.number)
        await expect(page.getByRole('region', { name: 'Receipts' })).toContainText(`$${own.receipt.amount}`)
        for (const hidden of [other.customer.name, other.quote.title, other.job.title, other.invoice.number, `$${other.receipt.amount}`, own.hiddenQuote.title, own.site.accessNotes]) {
          await expect(page.getByText(hidden, { exact: false })).toHaveCount(0)
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      }

      async function expectUnavailable(page: Page, name: string) {
        await expect(page.getByRole('alert')).toHaveText('This customer hub link is unavailable. Ask the business for a new link.')
        await expect(page.getByText(name, { exact: true })).toHaveCount(0)
        for (const section of ['Quotes', 'Upcoming visits', 'Invoices', 'Receipts']) await expect(page.getByRole('region', { name: section })).toHaveCount(0)
      }
      await owner.getByRole('button', { name: first.customer.name, exact: true }).click()
      const controls = access(first.customer.name)
      await controls.getByRole('button', { name: 'Revoke hub link' }).click()
      await expect(controls.getByRole('status')).toHaveText('Hub link revoked.')
      await a.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expectUnavailable(a, first.customer.name)
      await z.reload()
      await expect(z.getByRole('region', { name: 'Invoices' })).toContainText(second.invoice.number)
      // An already-open tab clears its records when the server-granted lifetime ends.
      await z.clock.fastForward(Date.parse(hubExpiry) - Date.parse(hubClock))
      await expectUnavailable(z, second.customer.name)
      await h.setTime(hubExpiry)
      await z.reload()
      await expectUnavailable(z, second.customer.name)
    } finally {
      try { await Promise.all([desk, firstCustomer, secondCustomer].map(closeHarnessContext)) }
      finally { await h.close() }
    }
  })
}
