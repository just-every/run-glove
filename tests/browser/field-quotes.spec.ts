import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { action, deskPage, origin } from './desk-fixture'
import { closeHarnessContext, gotoHarness, harnessRoute, reloadHarness } from './harness-route'
// @ts-expect-error This fixture uses real native sessions and production Worker routes.
import { business, installation } from '../api/harness.mjs'

function responseFor(page: Page, type: string) {
  return page.waitForResponse(response => response.url() === `${origin}/api/glove/commands` && response.request().postDataJSON()?.type === type)
}

test('QUOTE-006 phone drafts reach the desk for approval and withdrawal closes the open composer', async ({ browser }) => {
  const h = await installation()
  try {
    const b = await business(h)
    const job = await b.dispatcher.run('job.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Cooling system repair' })
    const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-10-29', start: '09:00', end: '10:00' })
    const request = await b.office.run('enquiry.create', { customerId: b.customer.id, siteId: b.site.id, source: 'phone', description: 'Replacement assessment' })
    const assessment = await b.dispatcher.run('assessment.book', { enquiryId: request.id, technicianId: b.priya.id, date: '2026-10-29', start: '11:00', end: '12:00' })
    const at = '2026-10-29T00:00:00Z'
    await b.priyaPerson.run('visit.arrive', { visitId: assessment.visit.id, deviceTime: at })
    await b.priyaPerson.run('visit.capture', { visitId: assessment.visit.id, deviceTime: at, kind: 'note', text: 'Existing ductwork can be reused' })
    await b.priyaPerson.run('visit.complete', { visitId: assessment.visit.id, deviceTime: at, summary: 'Assessment complete', signoff: { absentReason: 'Customer away' } })

    const { context, page: desk } = await deskPage(browser, h, 1440)
    let phoneContext: BrowserContext | undefined
    try {
      // Separate browser storage so the desk's refresh cannot clear the phone's kept day.
      phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await context.storageState() })
      const phone = await phoneContext.newPage()
      let loseDraftReply = false
      await harnessRoute(phone, `${origin}/api/glove/**`, async route => {
        const req = route.request(), url = new URL(req.url())
        const response = await h.request(url.pathname + url.search, { as: b.priyaPerson.cookie, method: req.method(), ...(req.postData() ? { body: req.postDataJSON() } : {}) })
        if (loseDraftReply && req.postDataJSON()?.type === 'fieldQuote.draft') {
          loseDraftReply = false
          expect(response.status).toBe(200)
          await route.abort('failed')
          return
        }
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      })
      await gotoHarness(phone, `${origin}/app?job=${job.id}`)
      const composer = phone.getByRole('region', { name: 'Field quotes', exact: true })
      const open = composer.getByRole('button', { name: 'Open field quote composer' })
      const close = composer.getByRole('button', { name: 'Close field quote composer' })
      const submit = composer.getByRole('button', { name: 'Submit draft for desk approval' })
      await open.click()
      await expect(composer.getByRole('alert')).toContainText('The owner has not enabled field pricing')
      await expect(composer.getByLabel('Price-book item')).toHaveCount(0)
      await close.click()

      await gotoHarness(desk, `${origin}/app#team`)
      const policy = desk.getByRole('form', { name: `Field pricing for ${b.priya.name}` })
      const enabled = policy.getByLabel('Allow online field pricing')
      await expect(enabled).not.toBeChecked()
      await enabled.check()
      await policy.getByLabel('Minimum (% of book price)').fill('90')
      await policy.getByLabel('Maximum (% of book price)').fill('110')
      await action(desk, policy.getByRole('button', { name: 'Save field pricing' }))
      await expect(policy).toContainText('Allowed for the linked sign-in')

      await open.click()
      await expect(composer).toContainText('90%–110% of book price')
      await composer.getByLabel('Title', { exact: true }).fill('Additional cooling work')
      await composer.getByLabel('Draft type').selectOption('changeOrder')
      const first = composer.getByRole('group', { name: 'Option 1', exact: true })
      await first.getByLabel('Option name (optional)').fill('Service existing unit')
      await first.getByLabel('Price-book item').selectOption(b.service.id)
      await expect(first.getByRole('option', { name: /Split system service.*\$189\.00/ })).toBeAttached()
      await composer.getByRole('button', { name: 'Add option' }).click()
      const second = composer.getByRole('group', { name: 'Option 2', exact: true })
      await second.getByLabel('Option name (optional)').fill('Recharge refrigerant')
      await second.getByLabel('Price-book item').selectOption(b.refrigerant.id)
      await second.getByLabel('Quantity').fill('2')
      await second.getByLabel('Unit price (optional)').fill('120.00')
      expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

      loseDraftReply = true
      const firstSubmission = phone.waitForRequest(req => req.url() === `${origin}/api/glove/commands` && req.postDataJSON()?.type === 'fieldQuote.draft')
      await submit.click()
      const retry = composer.getByRole('button', { name: 'Retry submission' })
      await expect(retry).toBeVisible()
      const [committed] = (await h.state()).quotes
      expect(committed.title).toBe('Additional cooling work')

      await phoneContext.setOffline(true)
      await expect(composer.getByRole('status')).toHaveText('Field pricing requires a connection.')
      await expect(composer.getByLabel('Price-book item')).toHaveCount(0)
      expect(await phone.evaluate(() => {
        const day = JSON.parse(localStorage.getItem('glove.day') ?? 'null')
        return {
          unpricedDay: !!day && day.state.quotes.length === 0 && day.state.services.every((service: { unitPrice?: string }) => service.unitPrice === undefined),
          outboxHasDraft: (localStorage.getItem('glove.outbox') ?? '').includes('fieldQuote.draft'),
          sessionHasPendingCommand: sessionStorage.getItem('glove.pending-command') !== null,
        }
      })).toEqual({ unpricedDay: true, outboxHasDraft: false, sessionHasPendingCommand: false })
      await phoneContext.setOffline(false)
      await expect(retry).toBeVisible()
      const posted = responseFor(phone, 'fieldQuote.draft')
      await retry.click()
      const replay = await posted
      expect(replay.request().postDataJSON()).toEqual((await firstSubmission).postDataJSON())
      const draft = await replay.json()
      expect(draft).toMatchObject({ ok: true, result: { status: 'draft', outsideRange: true, deskApprovalRequired: true } })
      expect(draft.result.id).toBe(committed.id)
      await expect(composer.getByRole('status')).toContainText(`${draft.result.number} submitted for desk approval`)

      await gotoHarness(desk, `${origin}/app#quotes`)
      const row = desk.getByRole('row').filter({ hasText: 'Additional cooling work' })
      await expect(row).toContainText('Outside field pricing bounds')
      await row.getByRole('button').click()
      const detail = desk.getByRole('region', { name: `${draft.result.number} · Additional cooling work` })
      await expect(detail).toContainText(`Field change order for ${job.number}`)
      await expect(detail).toContainText('Service existing unit')
      await expect(detail).toContainText('Recharge refrigerant')
      await expect(detail).toContainText('Price not approved')
      await expect(detail.getByRole('button', { name: 'Approve revision 1 (2 options)' })).toBeVisible()
      const storedChange = (await h.state()).quotes.find((quote: { id: string }) => quote.id === draft.result.id)
      expect(storedChange).toMatchObject({ fieldQuote: { kind: 'changeOrder', visitId: visit.id, technicianId: b.priya.id, outsideRange: true }, acceptance: null, jobId: null })

      await gotoHarness(phone, `${origin}/app?job=${assessment.job.id}`)
      await expect(phone.getByRole('status').filter({ hasText: 'Visit completed' })).toBeVisible()
      await open.click()
      await composer.getByLabel('Title', { exact: true }).fill('Replacement after assessment')
      await expect(composer.getByLabel('Draft type')).toHaveCount(0)
      await first.getByLabel('Price-book item').selectOption(b.service.id)
      const postedAssessment = responseFor(phone, 'fieldQuote.draft')
      await submit.click()
      const assessmentDraft = await (await postedAssessment).json()
      expect(assessmentDraft).toMatchObject({ ok: true, result: { status: 'draft', outsideRange: false } })
      await expect(composer.getByRole('status')).toContainText(`${assessmentDraft.result.number} submitted for desk approval`)
      const stored = (await h.state()).quotes.find((quote: { id: string }) => quote.id === assessmentDraft.result.id)
      expect(stored).toMatchObject({ fieldQuote: { kind: 'quote', visitId: assessment.visit.id }, assessment: { notes: ['Existing ductwork can be reused'] } })

      await gotoHarness(phone, `${origin}/app?job=${job.id}`)
      await open.click()
      await expect(composer).toContainText(`${draft.result.number} · Additional cooling work · draft`)
      await composer.getByLabel('Title', { exact: true }).fill('Draft after withdrawal')
      await first.getByLabel('Price-book item').selectOption(b.service.id)
      await gotoHarness(desk, `${origin}/app#team`)
      await enabled.uncheck()
      await action(desk, policy.getByRole('button', { name: 'Save field pricing' }))
      await expect(policy).toContainText('Off.')

      const rejected = responseFor(phone, 'fieldQuote.draft')
      await submit.click()
      const refusal = await rejected
      expect(refusal.status()).toBe(403)
      expect(await refusal.json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
      await expect(composer.getByRole('alert')).toContainText('The owner has not enabled field pricing')
      await expect(composer.getByLabel('Price-book item')).toHaveCount(0)
      await gotoHarness(desk, `${origin}/app#quotes`)
      await reloadHarness(desk)
      await expect(desk.getByRole('row').filter({ hasText: 'Draft after withdrawal' })).toHaveCount(0)
      expect((await h.state()).quotes.map((quote: { id: string }) => quote.id)).toEqual([draft.result.id, assessmentDraft.result.id])
    } finally {
      try { if (phoneContext) await closeHarnessContext(phoneContext) } finally { await closeHarnessContext(context) }
    }
  } finally { await h.close() }
})
