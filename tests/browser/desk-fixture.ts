import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, unrouteHarness } from './harness-route'
import { expect, type Browser, type Page, type Locator } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
export const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
export async function deskPage(browser: Browser, h: any, width: number, cookie?: string, view: 'desk' | 'technician' = 'desk') {
  const context = await browser.newContext({ viewport: { width, height: 1050 } }), page = await context.newPage()
  // Attach this installation before sign-in can hydrate /app and fetch state.
  // A URL alone is not readiness: navigating its hash during hydration can be
  // overwritten by the router's initial history update.
  await harnessRoute(page, `${origin}/api/glove/**`, async route => {
    const req = route.request(), url = new URL(req.url())
    const response = await h.request(url.pathname + url.search, { method: req.method(), ...(cookie ? { as: cookie } : {}), ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  try {
    if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
    try { await gotoHarness(page, process.env.GLOVE_OPEN); await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev')) } catch { throw new Error('Private owner entry failed.') }
    if (new URL(page.url()).pathname === '/setup') { await page.getByRole('checkbox').check(); await finishHarnessSetup(page) }
    if (view === 'technician') await expect(page.locator('.tech-app')).toBeVisible()
    else await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
    return { context, page }
  } catch (error) {
    await unrouteHarness(page)
    await closeHarnessContext(context)
    throw error
  }
}
export async function action(page: Page, button: Locator, ok = true) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const response = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
  await button.click(); const body = await (await response).json()
  expect(body.ok, JSON.stringify(body.error ?? {})).toBe(ok)
  await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  return body.result
}
export async function phoneScreen(page: Page, width: number, name: string, anchor?: Locator) {
  if (anchor) await anchor.scrollIntoViewIfNeeded()
  const overflow = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(n => { const r = n.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 }).slice(0, 12).map(n => ({ tag: n.tagName, className: n.className, right: Math.round(n.getBoundingClientRect().right) })))
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify({ width, name, overflow })).toBe(true)
  const unlabelled = await page.locator('button:visible,a:visible').evaluateAll(nodes => nodes.filter(n => !(n as HTMLElement).innerText.trim() && !n.querySelector('img[alt]:not([alt=""])') && !n.getAttribute('aria-describedby')).map(n => n.getAttribute('aria-label')))
  expect(unlabelled).toEqual([])
  if (process.env.GLOVE_SCREENSHOTS) { await mkdir(process.env.GLOVE_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.GLOVE_SCREENSHOTS, `${width}-desk-${name}.png`) }) }
}
