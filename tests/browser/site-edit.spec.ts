import { expect, test, type Page } from '@playwright/test'
import { deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness, harnessRoute } from './harness-route'
// @ts-expect-error The fixture drives production Worker commands with native sessions.
import { business, installation } from '../api/harness.mjs'

test('GLOVE-02 office site edits keep job history and reach the visit while a second tab is refused', async ({ browser }) => {
  const h = await installation({ at: '2026-11-02T00:00:00.000Z' })
  try {
    const b = await business(h)
    const site = await b.office.run('site.save', {
      customerId: b.customer.id, address: '22 Wharf Rd, Birchgrove NSW 2041',
      contact: 'Jo Reception', contactPhone: '02 9555 0177', contactEmail: 'jo@example.test',
      accessNotes: 'Collect the gate key at the front desk.',
    })
    const legacy = await b.office.run('site.save', {
      customerId: b.customer.id, address: '6 Yard Road\nChicago, IL', zip: '60607',
      contactEmail: 'dispatch@example.test; facilities@example.test',
    })
    const job = await b.dispatcher.run('job.create', { customerId: b.customer.id, siteId: site.id, title: 'Wharf Road maintenance' })
    const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-11-03', start: '09:00', end: '10:00' })
    const historyPath = `/api/glove/sites/${site.id}/history`
    const originalHistory = await (await h.request(historyPath, { as: b.office.cookie })).json()
    expect(originalHistory.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'job', id: job.id }),
      expect.objectContaining({ kind: 'visit', id: visit.id, jobId: job.id }),
    ]))

    const { context, page } = await deskPage(browser, h, 1440, b.office.cookie)
    try {
      const tabAs = async (cookie: string) => {
        const tab = await context.newPage()
        await harnessRoute(tab, `${origin}/api/glove/**`, async route => {
          const req = route.request(), url = new URL(req.url())
          const response = await h.request(url.pathname + url.search, {
            as: cookie, method: req.method(), ...(req.postData() ? { body: req.postDataJSON() } : {}),
          })
          await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
        })
        return tab
      }
      const openEditor = async (tab: Page, address = site.address) => {
        await gotoHarness(tab, `${origin}/app#customers/${b.customer.id}`)
        await tab.getByRole('button', { name: `Edit site at ${address}`, exact: true }).click()
        return tab.getByRole('form', { name: `Edit site at ${address}`, exact: true })
      }
      const submit = async (tab: Page) => {
        const response = tab.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST' && r.request().postDataJSON().type === 'site.save')
        await tab.getByRole('button', { name: 'Save site changes', exact: true }).click()
        return response
      }
      const legacyForm = await openEditor(page, legacy.address)
      await expect(legacyForm.getByLabel('Site address')).toHaveValue(legacy.address)
      await expect(legacyForm.getByLabel('Site contact email (optional)')).toHaveValue(legacy.contactEmail)
      const accessNotes = 'Check in at reception.\nUse the side gate.'
      await legacyForm.getByLabel('Access notes (optional)').fill(accessNotes)
      const legacySave = await submit(page)
      expect(legacySave.ok()).toBe(true)
      expect((await legacySave.json()).result).toMatchObject({
        id: legacy.id, address: legacy.address, zip: legacy.zip, contactEmail: legacy.contactEmail, accessNotes,
      })
      await expect(legacyForm).toHaveCount(0)

      const form = await openEditor(page)
      await expect(form.getByLabel('Site address')).toHaveValue(site.address)
      await expect(form.getByLabel('Site contact (optional)')).toHaveValue(site.contact)
      await expect(form.getByLabel('Site contact phone (optional)')).toHaveValue(site.contactPhone)
      await expect(form.getByLabel('Site contact email (optional)')).toHaveValue(site.contactEmail)
      await expect(form.getByLabel('Access notes (optional)')).toHaveValue(site.accessNotes)
      await page.getByRole('button', { name: `History at ${site.address}`, exact: true }).click()
      await expect(page.getByRole('region', { name: `History at ${site.address}`, exact: true })).toContainText(job.title)

      const second = await tabAs(b.office.cookie)
      const staleForm = await openEditor(second)
      await staleForm.getByLabel('Access notes (optional)').fill('Use the old gate.')

      const updated = {
        address: '24 Wharf Rd, Birchgrove NSW 2041', contact: 'Alex Site Manager',
        contactPhone: '02 9555 0199', contactEmail: 'alex@example.test',
        accessNotes: 'Use the side gate on Wharf Lane and ring the service bell.',
      }
      await form.getByLabel('Site address').fill(updated.address)
      await form.getByLabel('Site contact (optional)').fill(updated.contact)
      await form.getByLabel('Site contact phone (optional)').fill(updated.contactPhone)
      await form.getByLabel('Site contact email (optional)').fill(updated.contactEmail)
      await form.getByLabel('Access notes (optional)').fill(updated.accessNotes)
      const saved = await submit(page)
      expect(saved.ok()).toBe(true)
      expect((await saved.json()).result).toMatchObject({ ...updated, id: site.id, customerId: b.customer.id, version: site.version + 1 })
      await expect(form).toHaveCount(0)
      await expect(page.getByRole('region', { name: `History at ${updated.address}`, exact: true })).toContainText(job.title)
      await expect(page.getByText(updated.contactEmail, { exact: false })).toBeVisible()

      // The site's summary can refresh in this tab without changing the draft's version.
      await second.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(second.getByRole('button', { name: `Edit site at ${updated.address}`, exact: true })).toBeVisible()
      await expect(staleForm.getByLabel('Access notes (optional)')).toHaveValue('Use the old gate.')
      const refused = await submit(second)
      expect(refused.request().postDataJSON().payload).toMatchObject({ id: site.id, version: site.version })
      expect(refused.status()).toBe(409)
      expect((await refused.json()).error.code).toBe('STALE')
      await expect(staleForm.getByRole('alert')).toContainText('This record changed since you opened it.')
      await expect(staleForm.getByLabel('Access notes (optional)')).toHaveValue('Use the old gate.')
      await staleForm.getByRole('button', { name: 'Cancel', exact: true }).click()
      await second.getByRole('button', { name: `Edit site at ${updated.address}`, exact: true }).click()
      await expect(second.getByRole('form', { name: `Edit site at ${updated.address}`, exact: true }).getByLabel('Access notes (optional)')).toHaveValue(updated.accessNotes)

      const history = await (await h.request(historyPath, { as: b.office.cookie })).json()
      expect(history.entries).toEqual(originalHistory.entries)
      expect(history.site).toMatchObject({ ...updated, id: site.id, version: site.version + 1 })

      const phone = await tabAs(b.priyaPerson.cookie)
      await phone.setViewportSize({ width: 390, height: 844 })
      await gotoHarness(phone, `${origin}/app?job=${job.id}`)
      const card = phone.getByRole('region', { name: `${job.number} · ${job.title}`, exact: true })
      await expect(card).toContainText(updated.address)
      await expect(card).toContainText(updated.accessNotes)
      await expect(card).not.toContainText(site.accessNotes)
    } finally {
      await closeHarnessContext(context)
    }
  } finally {
    await h.close()
  }
})
