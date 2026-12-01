import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, unrouteHarness } from './harness-route'
import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
// @ts-expect-error Real production Worker and provider-edge fixtures.
import { installation, business, mailEvents, postEvents } from '../api/harness.mjs'
// @ts-expect-error Real invoice command flow.
import { paidInvoice } from '../fixtures/payment-journey.mjs'

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
test('COMM-003 automatic appointment emails let customers confirm or ask the office to reschedule', async ({ browser }) => {
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
  const today = day(1), bookedDay = day(3), movedDay = day(4)
  const h = await installation({ at: `${today}T09:00:00Z` })
  const ownerContext = await browser.newContext(), customerContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  try {
    const b = await business(h, { currency: 'USD', timezone: 'UTC' })
    await h.command('mail.connect', { provider: 'sendgrid', apiKey: 'synthetic-glove-1', eventKey: mailEvents('sendgrid').eventKey, fromEmail: 'office@example.test' })
    const templates = {
      confirmation: 'Booked for {{date}} at {{time}}.', moved: 'Moved to {{date}} at {{time}}.',
      cancelled: 'Cancelled for {{date}}.', visitReminder: 'Upcoming visit on {{date}} at {{time}}.',
      paymentReminder: 'Payment reminder for {{number}}.', quoteFollowup: 'Please contact us about {{number}}.',
      reportReady: 'Your service report for {{title}} is ready.',
    }
    await h.command('reminder.configure', { version: (await h.state()).business[0].version, enabled: true, approved: true, templates, visitHours: [24], paymentDays: [], quoteDays: [] })
    await h.command('reminder.consent', { customerId: b.customer.id, version: b.customer.version, purpose: 'visits', enabled: true, reference: 'Customer requested visit emails' })
    await b.office.run('reminder.configure', { enabled: true, approved: true, visitReplyLinks: true }, { error: 'FORBIDDEN' })

    const owner = await ownerContext.newPage()
    if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
    try { await gotoHarness(owner, process.env.GLOVE_OPEN); await owner.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev')) } catch { throw new Error('Private owner entry failed.') }
    if (new URL(owner.url()).pathname === '/setup') { await owner.getByRole('checkbox').check(); await finishHarnessSetup(owner) }
    await harnessRoute(owner, `${origin}/api/glove/**`, async route => {
      const request = route.request(), url = new URL(request.url())
      const response = await h.request(url.pathname + url.search, { method: request.method(), ...(request.postData() ? { body: request.postDataJSON() } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(owner, `${origin}/app#team`)
    const settings = owner.getByRole('region', { name: 'Automatic customer email', exact: true })
    await settings.getByText('Edit templates and reminder schedules', { exact: true }).click()
    const optIn = settings.getByRole('checkbox', { name: 'Include a private reply link in booking, move and reminder emails' })
    await expect(optIn).not.toBeChecked()
    await optIn.check()
    await settings.getByRole('button', { name: 'Preview all messages', exact: true }).click()
    await settings.getByText('Visit confirmation preview', { exact: true }).click()
    await expect(settings.getByRole('region', { name: 'Automatic email previews' })).toContainText('[Private visit response link]')
    await settings.getByRole('checkbox', { name: 'I approve these exact templates and reminder schedules.' }).check()
    await settings.getByRole('button', { name: 'Approve changes to automatic email', exact: true }).click()
    await expect(settings.getByRole('status')).toContainText('Saved.')

    const customer = await customerContext.newPage()
    await harnessRoute(customer, `${origin}/api/glove/public/visit-response`, async route => {
      const request = route.request()
      const response = await h.request('/api/glove/public/visit-response', { as: '', method: request.method(), headers: { authorization: request.headers().authorization ?? '' }, ...(request.postData() ? { body: request.postDataJSON() } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    const mailLink = (opening: string) => {
      const sent = h.email.sent.find((m: any) => m.body.content[0].value.startsWith(opening))
      const link = sent?.body.content[0].value.match(/https?:\/\/[^\s]+\/visit#token=glv_[A-Za-z0-9_-]{43}/)?.[0]
      if (!link) throw new Error(`Missing reply link in ${opening} email.`)
      return new URL(link)
    }
    const open = async (link: URL) => {
      await customer.goto('about:blank')
      await gotoHarness(customer, `${origin}${link.pathname}${link.hash}`)
    }
    const job = await h.command('job.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Annual service visit' })
    const booked = await h.command('visit.book', { jobId: job.id, technicianId: b.priya.id, date: bookedDay, start: '11:00', end: '12:00' })
    await h.scheduled(`${today}T09:00:00Z`)
    const bookingLink = mailLink('Booked for')
    await open(bookingLink)
    await expect(customer.getByRole('heading', { name: job.title })).toBeVisible()
    await customer.getByRole('button', { name: 'Confirm this visit', exact: true }).click()
    await expect(customer.getByRole('status')).toContainText('Your confirmation is recorded.')

    const current = (await h.state()).visits.find((v: any) => v.id === booked.id)
    const moved = await h.command('visit.change', { visitId: booked.id, version: current.version, date: movedDay, start: '13:00', end: '14:00', reason: 'Office arranged a different window' })
    await open(bookingLink)
    await expect(customer.getByRole('alert')).toContainText('This visit link is unavailable.')
    await expect(customer.getByRole('button', { name: 'Ask to reschedule', exact: true })).toHaveCount(0)
    await h.scheduled(`${today}T09:00:00Z`)
    const movedLink = mailLink('Moved to')
    const reminderAt = `${day(3)}T13:00:00Z`
    await h.setTime(reminderAt)
    await h.scheduled(reminderAt)
    const reminderLink = mailLink('Upcoming visit')

    await open(movedLink)
    await expect(customer.getByText(/1:00 PM/)).toBeVisible()
    await customer.getByRole('button', { name: 'Ask to reschedule', exact: true }).click()
    await expect(customer.getByRole('status')).toContainText('The existing booking remains in place')
    await open(reminderLink)
    await expect(customer.getByRole('status')).toContainText('Your reschedule request is with the office')
    const replayStatus = await customer.evaluate(async () => {
      const token = new URLSearchParams(location.hash.slice(1)).get('token')
      const response = await fetch('/api/glove/public/visit-response', { method: 'POST', credentials: 'omit', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'reschedule' }) })
      return response.status
    })
    expect(replayStatus).toBe(200)

    const state = await h.state()
    expect(state.enquiries.filter((e: any) => e.visitId === moved.id)).toMatchObject([{ jobId: job.id, source: 'email', status: 'new' }])
    expect(state.notices.filter((n: any) => n.visitId === moved.id && n.enquiryId)).toHaveLength(1)
    expect(state.visits.find((v: any) => v.id === moved.id)).toMatchObject({ status: 'booked', startAt: moved.startAt, endAt: moved.endAt, technicianId: moved.technicianId })
    await gotoHarness(owner, `${origin}/app#jobs/${job.id}`)
    await expect(owner.locator('.job-detail')).toContainText('Customer asked to reschedule; existing booking unchanged')
    const exported = await h.request('/api/glove/export').then((r: Response) => r.text())
    expect([bookingLink, movedLink, reminderLink].some(link => exported.includes(link.hash.slice('#token='.length)))).toBe(false)
  } finally {
    try { await closeHarnessContext(ownerContext) } finally {
      try { await closeHarnessContext(customerContext) } finally { await h.close() }
    }
  }
})

test('PAY-005, QUOTE-004 and COMM-003, COMM-019, COMM-020 owner templates, text consent, visit replies, report notices and stopped states at 1440 and 390', async ({ browser }) => {
  // Visit-link commit fences use SQLite's real clock. Keep the fixture's
  // visits ahead of it, while the provider scenarios retain a controlled clock.
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
  const date = day(7), past = day(5)
  const h = await installation({ at: `${date}T10:00:00.000Z` }), context = await browser.newContext(), page = await context.newPage()
  try {
    const b = await business(h, { currency: 'USD', timezone: 'UTC', address: '1400 Synthetic Street, Austin TX 78701' }), signer = mailEvents('sendgrid')
    await h.command('mail.connect', { provider: 'sendgrid', apiKey: 'synthetic-glove-1', eventKey: signer.eventKey, fromEmail: 'office@example.test' })
    await h.request('/__test/clock', { method: 'POST', body: { at: `${past}T10:00:00Z` } })
    let q = await h.command('quote.draft', { customerId: b.customer.id, siteId: b.site.id, title: 'Heater repair', lines: [{ description: 'Repair heater', quantity: '1', unitPrice: '100.00', tax: 'FREE' }] })
    q = await h.command('quote.approve', { quoteId: q.id, version: q.version, revision: 1 })
    q = await h.command('quote.markSent', { quoteId: q.id, version: q.version, revision: 1, channel: 'email' })
    await h.request('/__test/clock', { method: 'POST', body: { at: `${date}T10:00:00Z` } })
    const inv = await paidInvoice(h, b, date)
    const templates = Object.fromEntries(['confirmation', 'moved', 'cancelled', 'visitReminder', 'paymentReminder', 'quoteFollowup'].map(k => [k, 'Please contact us about {{number}}.']))
    await h.command('reminder.configure', { version: (await h.state()).business[0].version, enabled: true, approved: true, templates, visitHours: [], paymentDays: [-14], quoteDays: [1] })
    for (const purpose of ['payments', 'quotes']) {
      const c = (await h.state()).customers.find((c: any) => c.id === b.customer.id)
      await h.command('reminder.consent', { customerId: c.id, version: c.version, purpose, enabled: true, reference: 'Customer requested these emails' })
    }
    await h.scheduled(`${date}T10:00:00Z`)
    if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
    try { await gotoHarness(page, process.env.GLOVE_OPEN); await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev')) } catch { throw new Error('Private owner entry failed.') }
    if (new URL(page.url()).pathname === '/setup') { await page.getByRole('checkbox').check(); await finishHarnessSetup(page) }
    let changeBeforeReviewSend = false
    await harnessRoute(page, `${origin}/api/glove/**`, async route => {
      const req = route.request(), u = new URL(req.url())
      if (changeBeforeReviewSend && u.pathname === '/api/glove/commands' && req.postDataJSON()?.type === 'review.request') {
        changeBeforeReviewSend = false
        const current = (await h.state()).business[0]
        await h.command('review.configure', { ...current.reviewRequests, version: current.version, enabled: true, approved: true })
      }
      const response = await h.request(u.pathname + u.search, { method: req.method(), ...(u.pathname.startsWith('/api/glove/public/') ? { as: '', headers: { authorization: req.headers().authorization ?? '' } } : {}), ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    const capture = async (width: number, label: string, selector: string) => {
      await page.locator(selector).scrollIntoViewIfNeeded()
      if (process.env.GLOVE_SCREENSHOTS) { await mkdir(process.env.GLOVE_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.GLOVE_SCREENSHOTS, `${width}-reminders-${label}.png`), fullPage: false }) }
      const overflow = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(n => { const r = n.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 }).slice(0, 12).map(n => ({ tag: n.tagName, className: n.className, right: Math.round(n.getBoundingClientRect().right) })))
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify({ width, label, overflow, sizes: await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth, x: scrollX, containers: [...document.querySelectorAll('body *')].filter(n => n.scrollWidth > n.clientWidth + 5).slice(-15).map(n => ({tag:n.tagName, cls:n.className, w:n.clientWidth, sw:n.scrollWidth, text:n.textContent?.slice(0,100)})) })) })).toBe(true)
      const iconOnly = await page.locator('button:visible,a:visible').evaluateAll(nodes => nodes.filter(n => !(n as HTMLElement).innerText.trim() && !n.querySelector('img[alt]:not([alt=""])')).map(n => n.getAttribute('aria-label')))
      expect(iconOnly).toEqual([])
    }
    await gotoHarness(page, `${origin}/app#team`)
    const settings = page.getByRole('region', { name: 'Automatic customer email', exact: true })
    await settings.getByText('Edit templates and reminder schedules', { exact: true }).click()
    await settings.getByLabel('Visit reminder', { exact: true }).fill('Please have access ready for {{date}} at {{time}}.')
    await settings.getByLabel('Service report ready', { exact: true }).fill('Your completed service report for {{title}} is ready.')
    const previewResponse = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
    await settings.getByRole('button', { name: 'Preview all messages', exact: true }).click()
    expect((await (await previewResponse).json()).ok).toBe(true)
    await settings.getByText('Visit reminder preview', { exact: true }).click()
    await expect(settings.getByRole('region', { name: 'Automatic email previews', exact: true })).toContainText('stop automatic emails')
    for (const width of [1440]) {
      await page.setViewportSize({ width, height: 1050 })
      await capture(width, 'template-preview', '[aria-label="Automatic email previews"]')
    }
    await settings.getByRole('checkbox', { name: 'I approve these exact templates and reminder schedules.' }).check()
    const savedResponse = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
    await settings.getByRole('button', { name: 'Approve changes to automatic email', exact: true }).click()
    expect((await (await savedResponse).json()).ok).toBe(true)
    await expect(settings.getByRole('status')).toContainText('Saved.')
    expect((await h.state()).business[0].messageAutomation.templates.visitReminder).toBe('Please have access ready for {{date}} at {{time}}.')
    for (const width of [1440]) {
      await page.setViewportSize({ width, height: 1050 })
      await gotoHarness(page, `${origin}/app#invoices/${inv.id}`)
      const invoiceEmail = page.getByRole('region', { name: `Email ${inv.number}`, exact: true })
      await expect(invoiceEmail).toContainText('1 reminder steps reserved')
      await expect(invoiceEmail).toContainText('Accepted by SendGrid; delivery not yet reported')
      await capture(width, 'invoice', `[aria-label="Email ${inv.number}"]`)
      await gotoHarness(page, `${origin}/app#quotes`)
      await page.getByRole('button', { name: `${q.number} · Heater repair`, exact: true }).click()
      const quoteEmail = page.getByRole('region', { name: `Email ${q.number}`, exact: true })
      await expect(quoteEmail).toContainText('1 of 1 quote follow-up steps reserved')
      await expect(quoteEmail).toContainText('Accepted by SendGrid; delivery not yet reported')
      await capture(width, 'quote', `[aria-label="Email ${q.number}"]`)
      await gotoHarness(page, `${origin}/app#reports`)
      await page.getByLabel('Aging as of', { exact: true }).fill(date)
      await expect(page.getByRole('region', { name: 'Receivables aging', exact: true })).toContainText('1 reminder steps reserved')
      await capture(width, 'aging', '[aria-labelledby="aging-title"]')
    }
    const send = async (button: ReturnType<typeof page.getByRole>, keyboard = false) => {
      const response = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
      if (keyboard) { await button.focus(); await expect(button).toBeFocused(); await button.press('Enter') }
      else await button.click()
      const body = await (await response).json(); expect(body.ok, JSON.stringify(body.error ?? {})).toBe(true)
      await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
      return body.result
    }
    const both = async (label: string, selector: string) => {
      await capture(1440, label, selector)
      if (process.env.GLOVE_SCREENSHOTS) {
        await page.setViewportSize({ width: 390, height: 1050 })
        await page.locator(selector).scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(process.env.GLOVE_SCREENSHOTS, `390-reminders-${label}.png`), fullPage: false })
        await page.setViewportSize({ width: 1440, height: 1050 })
      }
    }
    let customer = (await h.state()).customers.find((c: any) => c.id === b.customer.id)
    customer = await h.command('customer.save', { ...customer, phone: '+13125550123' })
    await h.command('reminder.consent', { customerId: customer.id, version: customer.version, purpose: 'visits', enabled: true, reference: 'Customer asked for visit confirmations and reports' })
    await gotoHarness(page, `${origin}/app#team`)
    const texts = page.getByRole('region', { name: 'Customer texts', exact: true })
    await texts.getByText('Manage Twilio connection', { exact: true }).click()
    await texts.getByLabel('Twilio account SID', { exact: true }).fill(h.twilio.accountSid)
    await texts.getByLabel('Twilio auth token', { exact: true }).fill(h.twilio.authToken)
    await texts.getByLabel('Registered US Twilio number', { exact: true }).fill(h.twilio.fromNumber)
    await texts.getByRole('checkbox', { name: 'I confirm this number is live and its registration or toll-free verification is complete.' }).check()
    await send(texts.getByRole('button', { name: 'Connect registered number', exact: true }))
    await expect(texts).toContainText('Channel disabled')
    await both('texts-connected-disabled', '[aria-label="Customer texts"] h2')
    await texts.getByRole('checkbox', { name: 'I approve enabling customer texts from this registered number.' }).check()
    await send(texts.getByRole('button', { name: 'Enable customer texts', exact: true }))
    await expect(texts).toContainText('Channel enabled')
    await both('texts-enabled', '[aria-label="Customer texts"] h2')
    await gotoHarness(page, `${origin}/app#customers`)
    await page.getByRole('button', { name: b.customer.name, exact: true }).click()
    const textConsent = page.getByRole('region', { name: 'Customer text consent', exact: true })
    await textConsent.getByText('Visit text consent · No active consent', { exact: true }).click()
    const consentForm = textConsent.getByRole('form', { name: 'Visit text consent', exact: true })
    await consentForm.getByLabel('Visit consent source', { exact: true }).fill('Customer asked during the booking call')
    await consentForm.getByLabel('Visit consent wording', { exact: true }).fill('Please text my service visit notices to this number. STOP ends texts.')
    await consentForm.getByLabel('Visit customer time zone', { exact: true }).fill('UTC')
    await consentForm.getByRole('checkbox').check()
    await send(consentForm.getByRole('button', { name: 'Record visits text consent', exact: true }))
    await expect(textConsent).toContainText('Recorded for current phone')
    await both('customer-text-consent', '[aria-label="Customer text consent"]')
    const tomorrow = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
    const visitJob = await h.command('job.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Customer-confirmed heater maintenance' })
    let visit = await h.command('visit.book', { jobId: visitJob.id, technicianId: b.priya.id, date: tomorrow, start: '11:00', end: '12:00' })
    await h.scheduled(`${date}T10:00:00Z`)
    expect(h.twilio.calls.some((c: any) => c.body?.Body?.includes('Reply STOP'))).toBe(true)
    await gotoHarness(page, `${origin}/app#jobs/${visitJob.id}`)
    await send(page.getByRole('button', { name: 'Email visit response link', exact: true }))
    const visitToken = /#token=(glv_[A-Za-z0-9_-]{43})/.exec(h.email.sent.at(-1).body.content[0].value)![1]
    await gotoHarness(page, `${origin}/visit#token=${visitToken}`)
    await expect(page.getByRole('heading', { name: 'Your visit', exact: true })).toBeVisible()
    await both('visit-response-choice', '[aria-label="Your visit"]')
    await page.getByRole('button', { name: 'Ask to reschedule', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('existing booking remains in place')
    await both('visit-reschedule-requested', '[aria-label="Your visit"]')
    expect((await h.state()).enquiries.filter((e: any) => e.visitId === visit.id)).toHaveLength(1)
    expect((await h.state()).visits.find((v: any) => v.id === visit.id).startAt).toBe(visit.startAt)
    await gotoHarness(page, `${origin}/app#jobs/${visitJob.id}`)
    await expect(page.locator('.job-detail')).toContainText('Customer asked to reschedule; existing booking unchanged')
    await both('desk-reschedule-request', `[aria-label="Customer response for ${visit.local.date} ${visit.local.start}"]`)
    const later = new Date(Date.parse(`${date}T00:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10)
    const second = await h.command('visit.book', { jobId: visitJob.id, technicianId: b.tom.id, date: later, start: '11:00', end: '12:00' })
    await h.command('visit.replyLink', { visitId: second.id, version: second.version })
    const confirmToken = /#token=(glv_[A-Za-z0-9_-]{43})/.exec(h.email.sent.at(-1).body.content[0].value)![1]
    await gotoHarness(page, `${origin}/visit#token=${confirmToken}`)
    await page.getByRole('button', { name: 'Confirm this visit', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Your confirmation is recorded.')
    await both('visit-confirmed', '[aria-label="Your visit"]')
    const report = (await h.state()).serviceReports.find((r: any) => r.jobId === inv.jobId)
    expect(report).toBeTruthy()
    await gotoHarness(page, `${origin}/app#jobs/${inv.jobId}`)
    await send(page.getByRole('button', { name: 'Email report link', exact: true }))
    await expect(page.getByRole('region', { name: 'Email service report', exact: true })).toContainText('Accepted by SendGrid')
    await both('desk-report-emailed', '[aria-label="Service reports"]')
    const reportToken = /#token=(glr_[A-Za-z0-9_-]{43})/.exec(h.email.sent.at(-1).body.content[0].value)![1]
    await gotoHarness(page, `${origin}/report#token=${reportToken}`)
    await expect(page.getByRole('region', { name: 'Work summary', exact: true })).toBeVisible()
    await both('received-report', '[aria-label="Service report"]')
    const policy = (await h.state()).business[0]
    await h.command('reminder.configure', { version: policy.version, ...policy.messageAutomation, enabled: true, approved: true, quoteCallDays: [1] })
    await h.scheduled(`${date}T10:00:00Z`)
    await gotoHarness(page, `${origin}/app#quotes`)
    await page.getByRole('button', { name: `${q.number} · Heater repair`, exact: true }).click()
    await expect(page.getByRole('region', { name: `Call tasks for ${q.number}`, exact: true })).toContainText('Waiting for a person to call')
    await both('quote-call-task', `[aria-label="Call tasks for ${q.number}"]`)
    await send(page.getByRole('button', { name: 'Complete call task', exact: true }))
    await expect(page.getByRole('region', { name: `Call tasks for ${q.number}`, exact: true })).toContainText('Task completed')
    await both('quote-call-task-completed', `[aria-label="Call tasks for ${q.number}"]`)
    await h.command('invoice.dispute', { invoiceId: inv.id, version: (await h.state()).invoices.find((i: any) => i.id === inv.id).version, disputed: true, reason: 'Customer questions the balance' })
    await h.command('quote.decline', { quoteId: q.id, version: (await h.state()).quotes.find((r: any) => r.id === q.id).version, revision: 1, method: 'phone', customerName: 'Customer', reason: 'Declined' })
    for (const width of [1440]) {
      await page.setViewportSize({ width, height: 1050 })
      await gotoHarness(page, `${origin}/app#invoices/${inv.id}`)
      await expect(page.getByRole('region', { name: `Email ${inv.number}`, exact: true })).toContainText('Stopped: invoice disputed')
      await capture(width, 'invoice-stopped', `[aria-label="Email ${inv.number}"]`)
      await gotoHarness(page, `${origin}/app#quotes`)
      await page.getByRole('button', { name: `${q.number} · Heater repair`, exact: true }).click()
      await expect(page.getByRole('region', { name: `Email ${q.number}`, exact: true })).toContainText('Stopped: customer answered')
      await capture(width, 'quote-stopped', `[aria-label="Email ${q.number}"]`)
      await gotoHarness(page, `${origin}/app#reports`)
      await page.getByLabel('Aging as of', { exact: true }).fill(date)
      await expect(page.getByRole('region', { name: 'Receivables aging', exact: true })).toContainText('Stopped: invoice disputed')
      await capture(width, 'aging-stopped', '[aria-labelledby="aging-title"]')
    }
    const followupMail = h.email.sent.find((m: any) => m.body.content[0].value.includes('/email-preferences#token='))
    const stopToken = /#token=(gle_[A-Za-z0-9_-]{43})/.exec(followupMail.body.content[0].value)![1]
    const preferencePage = await gotoHarness(page, `${origin}/email-preferences#token=${stopToken}`)
    expect(await preferencePage!.text()).not.toContain('window is not defined')
    await expect(page.getByRole('button', { name: 'Stop quote follow-up emails', exact: true })).toBeVisible()
    await both('email-withdrawal-choice', '[aria-label="Email preferences"]')
    await page.getByRole('button', { name: 'Stop quote follow-up emails', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Quote follow-up emails are stopped.')
    await both('email-withdrawal-stopped', '[aria-label="Email preferences"]')
    // COMM-008, COMM-026, COMM-027 uses the same private preference page for its separate review purpose.
    const paid = await paidInvoice(h, b, new Date(Date.parse(date + 'T00:00:00Z') + 5 * 86400000).toISOString().slice(0, 10))
    const invPaid = (await h.state()).invoices.find((i: any) => i.id === paid.id)
    await h.command('payment.record', { invoiceId: paid.id, version: invPaid.version, amount: invPaid.revisions.at(-1).totals.total, method: 'cash', reference: 'synthetic-glove-901' })
    const secondPaid = await paidInvoice(h, b, day(13))
    const secondCurrent = (await h.state()).invoices.find((i: any) => i.id === secondPaid.id)
    await h.command('payment.record', { invoiceId: secondPaid.id, version: secondCurrent.version, amount: secondCurrent.revisions.at(-1).totals.total, method: 'cash', reference: 'synthetic-glove-902' })
    await page.setViewportSize({ width: 1440, height: 1050 })
    await gotoHarness(page, `${origin}/app#team`)
    const review = page.getByRole('region', { name: 'Review email', exact: true })
    await review.getByText('Edit review wording and period', { exact: true }).click()
    const reviewWording = 'Please share your service experience with our team.'
    await review.getByLabel('Review request wording', { exact: true }).fill(reviewWording)
    await review.getByLabel('Google review link', { exact: true }).fill('https://g.page/r/synthetic-glove-1/review')
    await review.getByLabel('Business postal address', { exact: true }).fill('1600 Synthetic Street, Austin TX 78701')
    await review.getByLabel('Customer review period in days', { exact: true }).fill('45')
    await review.getByLabel('Owner review trigger', { exact: true }).selectOption('completion')
    await expect(review.getByRole('region', { name: 'Review email preview' })).toContainText(reviewWording)
    await expect(review.getByRole('region', { name: 'Review email preview' })).toContainText('private unsubscribe link')
    const beforeReview = h.email.sent.length
    const reviewApproval = review.getByRole('checkbox', { name: 'I approve this uniform request and postal footer.' })
    await reviewApproval.focus()
    await expect(reviewApproval).toBeFocused()
    await reviewApproval.press('Space')
    await expect(reviewApproval).toBeChecked()
    await send(review.getByRole('button', { name: 'Save manual review email', exact: true }))
    expect(h.email.sent.length).toBe(beforeReview)
    expect((await h.state()).business[0].reviewRequests).toMatchObject({ periodDays: 45, trigger: 'completion', template: reviewWording })
    await both('review-settings', '[aria-label="Review email preview"]')
    await page.setViewportSize({ width: 1440, height: 1050 })
    await review.getByLabel('Review customer', { exact: true }).selectOption(b.customer.id)
    await expect(review).toContainText('No active review permission for current email')
    await review.getByLabel('Review permission source or reference', { exact: true }).fill('Customer asked for review email during the completion call')
    await review.getByRole('checkbox', { name: 'The customer affirmatively permitted review email at this current address.' }).check()
    const oldEmail = b.customer.email
    const permissionSource = review.getByLabel('Review permission source or reference', { exact: true })
    let changedCustomer = (await h.state()).customers.find((c: any) => c.id === b.customer.id)
    await h.command('customer.save', { ...changedCustomer, email: 'current-review@example.test' })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(review).toContainText('Current email: current-review@example.test')
    await expect(review.getByRole('checkbox', { name: 'The customer affirmatively permitted review email at this current address.' })).not.toBeChecked()
    await expect(review.getByRole('button', { name: 'Record review permission', exact: true })).toBeDisabled()
    await expect(permissionSource).toHaveValue('')
    await both('review-address-changed', '[aria-label="Review email permission"]')
    changedCustomer = (await h.state()).customers.find((c: any) => c.id === b.customer.id)
    await h.command('customer.save', { ...changedCustomer, email: oldEmail })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(review).toContainText(`Current email: ${oldEmail}`)
    await expect(review.getByRole('checkbox', { name: 'The customer affirmatively permitted review email at this current address.' })).not.toBeChecked()
    await expect(review.getByRole('button', { name: 'Record review permission', exact: true })).toBeDisabled()
    await both('review-permission-reconfirmation', '[aria-label="Review email permission"]')
    await page.setViewportSize({ width: 1440, height: 1050 })
    await expect(permissionSource).toHaveValue('')
    await permissionSource.fill('Customer asked for review email during the completion call')
    await review.getByRole('checkbox', { name: 'The customer affirmatively permitted review email at this current address.' }).check()
    await send(review.getByRole('button', { name: 'Record review permission', exact: true }))
    await expect(review).toContainText('Review permission recorded for current email')
    const recorded = (await h.state()).customers.find((c: any) => c.id === b.customer.id).automaticEmail.reviews
    expect(recorded).toMatchObject({ enabled: true, address: b.customer.email, reference: 'Customer asked for review email during the completion call', at: `${date}T10:00:00.000Z` })
    await send(review.getByRole('button', { name: 'Withdraw review permission', exact: true }), true)
    await expect(review).toContainText('No active review permission for current email')
    await review.getByLabel('Review permission source or reference', { exact: true }).fill('Customer renewed permission after withdrawal')
    await review.getByRole('checkbox', { name: 'The customer affirmatively permitted review email at this current address.' }).check()
    await send(review.getByRole('button', { name: 'Record review permission', exact: true }))
    const choices = await review.getByLabel('Completed and paid job', { exact: true }).locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value).filter(Boolean))
    expect(choices.sort()).toEqual([paid.jobId, secondPaid.jobId].sort())
    await review.getByLabel('Completed and paid job', { exact: true }).selectOption(paid.jobId)
    await review.getByRole('checkbox', { name: `Send the saved uniform request to ${b.customer.email} for this job.` }).check()
    const configured = (await h.state()).business[0]
    await h.command('review.configure', { ...configured.reviewRequests, version: configured.version, enabled: true, approved: true })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(review.getByRole('checkbox', { name: `Send the saved uniform request to ${b.customer.email} for this job.` })).not.toBeChecked()
    await expect(review.getByRole('button', { name: 'Send one review email', exact: true })).toBeDisabled()
    await review.getByRole('checkbox', { name: `Send the saved uniform request to ${b.customer.email} for this job.` }).check()
    changeBeforeReviewSend = true
    const staleSend = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
    await review.getByRole('button', { name: 'Send one review email', exact: true }).click()
    expect((await (await staleSend).json()).error.code).toBe('STALE')
    await expect(review).toContainText('Reload and confirm the current review request before sending.')
    expect(h.email.sent.length).toBe(beforeReview)
    await expect(review.getByRole('checkbox', { name: `Send the saved uniform request to ${b.customer.email} for this job.` })).not.toBeChecked()
    await expect(review.getByRole('button', { name: 'Send one review email', exact: true })).toBeDisabled()
    await both('review-stale-confirmation', '[aria-label="Review email"] .problem')
    await page.setViewportSize({ width: 1440, height: 1050 })
    await review.getByRole('checkbox', { name: `Send the saved uniform request to ${b.customer.email} for this job.` }).check()
    await send(review.getByRole('button', { name: 'Send one review email', exact: true }), true)
    expect(h.email.sent.length).toBe(beforeReview + 1)
    expect(h.email.sent.at(-1).body.content[0].value).toContain(reviewWording + '\nhttps://g.page/r/synthetic-glove-1/review')
    expect(h.email.sent.at(-1).body.content[0].value).toContain('1600 Synthetic Street')
    await expect(review.getByLabel('Review provider outcomes')).toContainText('Accepted by SendGrid; delivery not yet reported')
    await review.getByLabel('Completed and paid job', { exact: true }).selectOption(secondPaid.jobId)
    await expect(review).toContainText('Request unavailable: period already requested.')
    await expect(review.getByRole('button', { name: 'Send one review email', exact: true })).toBeDisabled()
    const sentReview = (await h.state()).messages.find((m: any) => m.kind === 'reviewRequest')
    const bouncedAt = `${date}T10:00:00.000Z`
    const callback = await postEvents(h, signer.signed([{ rer_delivery_id: sentReview.id, email: sentReview.to, event: 'bounce', timestamp: Date.parse(bouncedAt) / 1000, sg_event_id: 'synthetic-glove-903', sg_message_id: `sg-receipt-${h.email.sent.length}.filter` }], { at: Date.parse(bouncedAt) / 1000 }))
    expect(callback.status).toBe(200)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(review.getByLabel('Review provider outcomes')).toContainText('Bounced:')
    await expect(review.getByLabel('Review provider outcomes')).toContainText('This attempt used the customer review period.')
    await expect(review.getByLabel('Review provider outcomes')).toContainText('Glove will not retry')
    await expect(review.getByLabel('Review provider outcomes')).not.toContainText('send again')
    await expect(review.getByRole('button', { name: 'Send one review email', exact: true })).toBeDisabled()
    await both('review-period-and-outcome', '[aria-label="Review provider outcomes"]')
    await page.setViewportSize({ width: 1440, height: 1050 })
    const reviewToken = /#token=(gle_[A-Za-z0-9_-]{43})/.exec(h.email.sent.at(-1).body.content[0].value)![1]
    await gotoHarness(page, `${origin}/email-preferences#token=${reviewToken}`)
    await expect(page.getByRole('button', { name: 'Stop review requests', exact: true })).toBeVisible()
    await both('review-withdrawal-choice', '[aria-label="Email preferences"]')
    await page.getByRole('button', { name: 'Stop review requests', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Review requests are stopped.')
    await both('review-withdrawal-stopped', '[aria-label="Email preferences"]')

    const rateCustomer = await h.command('customer.save', { name: 'Synthetic review customer', email: 'rate-review@example.test' })
    const rateSite = await h.command('site.save', { customerId: rateCustomer.id, address: '1700 Synthetic Street' })
    const rateInvoice = await paidInvoice(h, { ...b, customer: rateCustomer, site: rateSite }, day(14))
    await h.command('payment.record', { invoiceId: rateInvoice.id, version: rateInvoice.version, amount: rateInvoice.revisions.at(-1).totals.total, method: 'cash', reference: 'synthetic-glove-903' })
    await h.command('review.consent', { customerId: rateCustomer.id, version: rateCustomer.version, enabled: true, reference: 'Customer explicitly permitted review email' })
    h.email.status[rateCustomer.email] = 429
    await page.setViewportSize({ width: 1440, height: 1050 })
    await gotoHarness(page, `${origin}/app#team`)
    await review.getByLabel('Review customer', { exact: true }).selectOption(rateCustomer.id)
    await review.getByLabel('Completed and paid job', { exact: true }).selectOption(rateInvoice.jobId)
    await review.getByRole('checkbox', { name: `Send the saved uniform request to ${rateCustomer.email} for this job.` }).check()
    await send(review.getByRole('button', { name: 'Send one review email', exact: true }), true)
    const outcomes = review.getByLabel('Review provider outcomes')
    await expect(outcomes).toContainText('Not sent: SendGrid is limiting sends')
    await expect(outcomes).toContainText('45-day customer period')
    const periodEndDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.parse(`${date}T10:00:00Z`) + 45 * 86400000))
    await expect(outcomes).toContainText(periodEndDate)
    await expect(outcomes).not.toContainText('Send again in a few minutes')
    await expect(review.getByRole('button', { name: 'Send one review email', exact: true })).toBeDisabled()
    expect(h.email.sent.length).toBe(beforeReview + 2)
    const rateState = await h.state(), currentRateCustomer = rateState.customers.find((c: any) => c.id === rateCustomer.id)
    expect((await h.command('review.request', { jobId: rateInvoice.jobId, confirmation: { businessVersion: rateState.business[0].version, customerVersion: currentRateCustomer.version, address: currentRateCustomer.email } })).reason).toBe('period already requested')
    expect(h.email.sent.length).toBe(beforeReview + 2)
    await both('review-rate-limited-period', '[aria-label="Review provider outcomes"]')

  } finally { await unrouteHarness(page); await closeHarnessContext(context); await h.close() }
})

import { visitStatusBrowser } from './visit-status-journey'
test('COMM-004, COMM-021 owner previews status templates; technician shares photo and ETA, arrival and the exact completed report at 1440 and 390', async ({ browser }) => visitStatusBrowser(browser))

import { voiceBrowser } from './voice-journey'
test('COMM-009, COMM-028 native call history is Owner-only while the desk retains text history', async ({ browser }) => voiceBrowser(browser))
