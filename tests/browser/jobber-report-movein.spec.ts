import { test, expect, type Page } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import { finishHarnessSetup, gotoHarness } from './harness-route'

const base = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
const kinds = ['customers', 'sites', 'jobs', 'visits', 'captures', 'quotes', 'invoices', 'technicians', 'services', 'enquiries']
const fixture = new URL('../fixtures/jobber-report-export/', import.meta.url)
async function state(page: Page) {
  const response = await page.request.get(`${base}/api/glove/state`)
  expect(response.status()).toBe(200)
  return response.json()
}
async function command(page: Page, type: string, payload: object) {
  const reply = await page.evaluate(async ({ type, payload }) => {
    const commandId = crypto.randomUUID()
    for (let attempt = 1; attempt <= 10; attempt++) {
      const response = await fetch('/api/glove/commands', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ commandId, type, payload }),
      })
      const body = await response.json()
      if (response.status === 409 && body.error?.code === 'IMPORT_INCOMPLETE') continue
      return { ok: body.ok, code: body.error?.code, result: body.result, attempt }
    }
    return { ok: false, code: 'IMPORT_INCOMPLETE', result: null, attempt: 10 }
  }, { type, payload })
  expect(reply.ok, `${type}: ${reply.code}`).toBe(true)
  return reply
}

test('Jobber work reports move through the running Glove installation, owner pages and customer preview', async ({ page, browser }) => {
  if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
  try {
    await gotoHarness(page, process.env.GLOVE_OPEN)
    await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
    if (new URL(page.url()).pathname === '/setup') {
      await page.getByRole('checkbox').check()
      await finishHarnessSetup(page)
    }
  } catch { throw new Error('Private owner entry failed.') }
  await gotoHarness(page, `${base}/app#move-in`)
  await expect(page.getByRole('heading', { name: 'Move in', exact: true })).toBeVisible()
  if (!(await state(page)).business.length) {
    await command(page, 'business.save', { name: 'Ember Mechanical', timezone: 'America/Chicago' })
  }
  const before = await state(page)
  const files = await Promise.all((await readdir(fixture)).filter(n => /\.(csv|json)$/.test(n)).map(async name => ({
    name, text: await readFile(new URL(name, fixture), 'utf8'),
  })))
  const stage = () => command(page, 'import.stage', { format: 'jobber-clients', files, balanceAsOf: '2026-12-02', label: 'Ember Mechanical rehearsal' })
  const started = performance.now()
  const { result: preview } = await stage()
  const stagedAt = performance.now()
  expect(preview.preview.rejections).toHaveLength(16)
  const commit = (plan: any) => command(page, 'import.commit', { batchId: plan.id, version: plan.version, fingerprint: plan.preview.fingerprint })
  const undo = (batch: any) => command(page, 'import.undo', { batchId: batch.id, version: batch.version, reason: 'Restore the installation after the rehearsal' })
  const { result: committed, attempt: commitRequests } = await commit(preview)
  const committedAt = performance.now()

  try {
    const after = await state(page)
    const delta = Object.fromEntries(kinds.map(k => [k, after[k].length - before[k].length]))
    expect(delta).toEqual({ customers: 48, sites: 52, jobs: 36, visits: 0, captures: 44, quotes: 21, invoices: 23, technicians: 7, services: 15, enquiries: 0 })
    expect(after.operators).toEqual(before.operators)
    const bySource = (kind: string, source: string) => after[kind].find((r: any) => r.source?.system === 'Jobber client CSV' && r.source.id === source)
    const customer = bySource('customers', '63100001')
    const job = bySource('jobs', '4101'), invoice = bySource('invoices', '6101')
    await gotoHarness(page, `${base}/app#customers/${customer.id}`)
    await expect(page.getByLabel('Contact person', { exact: true })).toHaveValue('Zoë Márquez')
    await expect(page.getByLabel('Email for quotes and invoices', { exact: true })).toHaveValue('client-01@ember-mechanical.example.com')
    await expect(page.getByLabel('Billing address', { exact: true })).toHaveValue('PO Box 450, Madison, WI, 53701, United States')
    await expect(page.getByRole('strong').filter({ hasText: '201 Flue Lane, Madison, WI, 53703, United States' })).toBeVisible()
    await page.getByRole('button', { name: 'Inspect customer preview' }).click()
    const customerView = page.getByRole('region', { name: 'Preview for Café «Écluse», LLC' })
    await expect(customerView.getByRole('heading', { name: 'Café «Écluse», LLC' })).toBeVisible()
    for (const section of ['Quotes', 'Approved invoices', 'Visits']) {
      await expect(customerView.getByRole('region', { name: section, exact: true })).toContainText('None to preview.')
    }

    await gotoHarness(page, `${base}/app#jobs/${job.id}`)
    const detail = page.locator('.job-detail')
    await expect(detail).toContainText('JB-4101 · Rénovation du brûleur — «Est»')
    await expect(detail).toContainText('19 Rue Érable')
    await expect(detail).toContainText('Source status: Closed · Closed 2026-10-24')
    await expect(detail.getByText(/Source visit on 2026-11-01.*Vérification sur place.*Completed in the source.*1.5.*Ana Vázquez, Jae Park/)).toHaveCount(2)

    await gotoHarness(page, `${base}/app#quotes`)
    await page.getByRole('button', { name: 'JB-Q-5201 · Remplacement – étage 2', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'JB-Q-5201 · Remplacement – étage 2', exact: true })).toBeVisible()
    await expect(page.getByText(/source status: Awaiting response/)).toBeVisible()
    await expect(page.getByText(/Source total \$1,340.63/)).toBeVisible()

    await gotoHarness(page, `${base}/app#invoices/${invoice.id}`)
    await expect(page.getByRole('heading', { name: 'JB-I-6101 · Café «Écluse», LLC', exact: true })).toBeVisible()
    await expect(page.getByText('Entretien – acompte reçu', { exact: true })).toBeVisible()
    await expect(page.getByText(/Issued 2026-10-21 · Due 2026-11-20/)).toBeVisible()
    await expect(page.getByText(/Opening balance \$76.50 as of 2026-12-02/)).toBeVisible()

    await gotoHarness(page, `${base}/app#team`)
    const active = page.locator('.technician-row').filter({ hasText: 'Ana Vázquez' })
    await expect(active).toContainText('Active')
    await expect(active).toContainText('Jobber client CSV')
    await expect(active).toContainText('Not linked to a sign-in yet')
    await expect(page.locator('.technician-row').filter({ hasText: 'Samira Lo' })).toContainText('Inactive')

    const customerSession = await browser.newContext()
    try {
      const privateFile = committed.fileSummary[0].sha256
      expect((await customerSession.request.get(`${base}/api/glove/imports/${committed.id}/files/${privateFile}`)).status()).toBe(401)
      expect((await customerSession.request.get(`${base}/api/glove/state`)).status()).toBe(401)
    } finally { await customerSession.close() }

    const checkedAt = performance.now()
    const { result: repeated } = await stage()
    expect(repeated.preview.records.filter((r: any) => r.destinations.length).every((r: any) => r.alreadyMovedIn)).toBe(true)
    expect(repeated.id).toBe(committed.id)
    expect(repeated.replayed).toBe(true)
    await commit(repeated)
    const repeatedState = await state(page)
    for (const kind of kinds) expect(repeatedState[kind]).toEqual(after[kind])
    console.log(JSON.stringify({
      ms: { preview: Math.round(stagedAt - started), commit: Math.round(committedAt - stagedAt), readback: Math.round(checkedAt - committedAt), repeat: Math.round(performance.now() - checkedAt) },
      commitRequests, counts: delta, rejected: preview.preview.rejections.length,
    }))
  } finally {
    const { result } = await undo(committed)
    expect(result.status).toBe('undone')
    const restored = await state(page)
    for (const kind of kinds) expect(restored[kind]).toEqual(before[kind])
  }
})
