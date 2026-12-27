import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, reloadHarness, restartHarness, type HarnessRoute, unrouteHarness } from './harness-route'
import { test, expect, chromium, type Page, type Locator, type Browser } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join, extname, resolve } from 'node:path'
import { createServer } from 'node:http'
import { phoneKeys, vapid, decrypt } from '../fixtures/push-service.mjs'
import { commissionDownloads } from './commission-download-journey'

// The first-release cycle through the real screens: the owner sets up and
// quotes, the dispatcher books with conflict review, the technician records
// evidence on a phone through a connectivity interruption and gets sign-off,
// the office prepares and exports the invoice, and the owner moves in from
// ServiceM8. One screenshot per main screen at each width. CUST-001: a
// business customer with two properties, found by a phone fragment and a
// street, each property's history, and billing apart from site contacts.
// REPORT-001: every figure on the owner's Today against the records it summarizes.
// COST-001: the technician clocks in, runs travel and job timers on two jobs'
// visits (one stretch offline) and clocks out; the desk reads each job's time
// and corrects an entry, which keeps its original. FIELD-002: the owner builds
// an inspection form on the service and the technician fills it on the phone.
// COST-004: the job's estimate and actual cost on the Jobs screen.
// QUOTE-001: a quote saved as a template, and a quote with two options and an
// add-on whose recorded choice is what the customer accepted. BOOK-005: a
// service call made from the customer record, without a quote. MONEY-002: the
// business's EIN, two licenses and logo; a customer's billing and service
// addresses kept apart through edit and export.
// STOCK-001: the office sets up the technician's van and restocks it; a
// material used on the phone comes off the van, which then shows low.
// FIELD-001 (390): a reload with no signal opens the kept day; a visit completed offline lands once and a visit
// moved at the desk meanwhile waits for late-evidence review. DISP-001 (1440): drag to book, drag to another day through a conflict review,
// keyboard move and resize, the month view and job-type colors. DISP-007 (1440): a crew named on Team and booked as one is
// dragged to another day on the week board by crew, moving both members' visits.
// FIELD-004 (1440 and 390): the app is installable from its manifest, the technician turns on notifications (push service fake),
// the dispatcher's move of their visit arrives as a notification that opens the job, and the visit offers tap-to-call and
// tap-to-navigate.

const origin = process.env.GLOVE_BASE_URL || 'http://127.0.0.1:8787'
const shots = process.env.GLOVE_SCREENSHOTS
const fixture = 'tests/fixtures/servicem8-small-hvac/'
const panel = (page: Page, title: string | RegExp) => page.locator('form, section').filter({ has: page.getByRole('heading', { name: title }) }).last()

async function shot(page: Page, width: number, name: string) {
  if (!shots) return
  await mkdir(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${width}-${name}.png`), fullPage: true })
}

/** CUST-001: search and inspect both complete retained native histories. */
async function checkPropertyHistories(page: Page, width: number) {
  // @ts-expect-error Production Worker with native sessions and persistent D1.
  const { installation, business, customerHistoryFixture } = await import('../api/harness.mjs')
  const h = await installation()
  try {
    const b = await business(h)
    const fixture = await customerHistoryFixture(h, b)
    await restartHarness(h)
    await harnessRoute(page, `${origin}/api/glove/**`, async route => {
      const req = route.request(), url = new URL(req.url())
      const response = await h.request(url.pathname + url.search, { as: b.office.cookie, method: req.method(), ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await gotoHarness(page, `${origin}/app#customers`)
    await reloadHarness(page)
    const search = page.getByLabel('Search customers', { exact: true })
    for (const query of ['555-0101', 'Wharf Rd']) {
      await search.fill(query)
      const found = page.getByRole('button', { name: 'Harbourview Dental', exact: true })
      if (width === 1440) await expect(found).toBeVisible()
      await found.click()
      const details = panel(page, 'Harbourview Dental')
      if (width === 1440) {
        await expect(details.getByLabel('Contact person', { exact: true })).toHaveValue('Dr Mei Lin')
        await expect(details.getByLabel('Email for quotes and invoices', { exact: true })).toHaveValue(fixture.contactEmail)
        await expect(details.getByLabel('Billing contact', { exact: true })).toHaveValue('Ravi Patel')
        await expect(details.getByLabel('Accounts-payable email', { exact: true })).toHaveValue(fixture.apEmail)
        await expect(details.getByLabel('Other contacts', { exact: true })).toHaveValue(`Dr Mei Lin, principal, (212) 555-0101\nRavi Patel, accounts payable, , ${fixture.apEmail}`)
        await expect(panel(page, 'Sites')).toContainText('Site contact: Jo Front Desk · (212) 555-0199')
        await expect(panel(page, 'Sites')).toContainText('Site contact: Sam Practice Manager · (212) 555-0188')
      }
      for (const [index, { site, expected }] of fixture.histories.entries()) {
        const toggle = page.getByRole('button', { name: `History at ${site.address}`, exact: true })
        if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
        const history = page.getByRole('region', { name: `History at ${site.address}`, exact: true })
        await history.locator('li').last().waitFor()
        if (width === 1440) await expect(history.locator('li > span:not([class])')).toHaveText(expected.map((e: any) => e.label))
        if (query === 'Wharf Rd') {
          await history.scrollIntoViewIfNeeded()
          await shot(page, width, `cust-001-history-${index + 1}`)
        }
      }
    }
    if (width === 1440) {
      await search.fill('No such synthetic street')
      await expect(page.getByText('No customer matches', { exact: true })).toBeVisible()
      // Losing this branch while another property is open must clear its records,
      // including when the next property's authenticated read is refused.
      const branch = await h.command('branch.save', { name: 'Other branch', prefix: 'OTH', timezone: 'UTC', zips: [] })
      await h.command('branch.limit', { operatorId: b.office.id, branchId: branch.id })
      const site = fixture.histories[0].site
      await page.getByRole('button', { name: `History at ${site.address}`, exact: true }).click()
      const refused = page.getByRole('region', { name: `History at ${site.address}`, exact: true })
      await expect(refused.getByRole('alert')).toHaveText('No such site for you.')
      await expect(refused.locator('li')).toHaveCount(0)
    }
  } finally { await unrouteHarness(page, `${origin}/api/glove/**`); await h.close() }
}

/** Click a control that sends one command and wait for its confirmed outcome. */
async function send(page: Page, control: Locator, ok = true) {
  const response = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
  await control.click()
  const body = await (await response).json()
  expect(body.ok, JSON.stringify(body.error ?? {})).toBe(ok)
  // The app refreshes its records after each answer and refuses a second command until then.
  await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
  return body
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const cents = (total: string) => Math.round(Number(total) * 100)
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

const records = async (page: Page) => (await page.request.get(`${origin}/api/glove/state`)).json()
const clock = (zone: string) => (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
/** A local HH:MM as the desk shows it: "2:01 PM". */
const ampm = (t: string) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}` }
const minutes = (startAt: string, endAt: string) => Math.floor((Date.parse(endAt) - Date.parse(startAt) + 30_000) / 60_000)

/** REPORT-001: open Today and check each tile against the records in GET /api/glove/state, then the journey's own job; answers who is on the clock. */
async function checkToday(page: Page, customer: string | null, jobState?: 'Completed' | 'Invoiced') {
  await gotoHarness(page, `${origin}/app#today`)
  const tile = (name: string) => page.getByRole('region', { name, exact: true })
  await expect(tile("Today's jobs")).toBeVisible()
  const s = await records(page)
  const zone = s.business[0].timezone, local = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
  const date = local(new Date().toISOString())
  const jobIds = new Set(s.visits.filter((v: any) => v.status !== 'cancelled' && local(v.startAt) === date).map((v: any) => v.jobId))
  const todays = s.jobs.filter((j: any) => jobIds.has(j.id)), by = (state: string) => todays.filter((j: any) => j.status === state).length
  await expect(tile("Today's jobs").locator('.tile-figure')).toHaveText(count(todays.length, 'job'))
  await expect(tile("Today's jobs").getByText(`${by('open')} open · ${by('completed')} completed · ${by('invoiced')} invoiced`)).toBeVisible()
  const accepted = s.quotes.filter((q: any) => q.status === 'accepted' && q.acceptance?.at && local(q.acceptance.at) === date)
  await expect(tile('Booked today').locator('.tile-figure')).toHaveText(dollars(accepted.reduce((n: number, q: any) => n + cents((q.acceptance.totals ?? q.revisions.find((r: any) => r.n === q.acceptance.revision).totals).total), 0)))
  await expect(tile('Booked today').getByText(`${count(accepted.length, 'quote')} accepted today`)).toBeVisible()
  const open = s.quotes.filter((q: any) => ['draft', 'approved', 'sent'].includes(q.status))
  await expect(tile('Open quotes').locator('.tile-figure')).toHaveText(count(open.length, 'quote'))
  await expect(tile('Open quotes').getByText(`${dollars(open.reduce((n: number, q: any) => n + cents(q.revisions.at(-1).totals.total), 0))} waiting on an answer or a price`)).toBeVisible()
  const unbilled = s.jobs.filter((j: any) => j.status === 'completed')
  await expect(tile('Completed, not invoiced').locator('.tile-figure')).toHaveText(count(unbilled.length, 'job'))
  // COST-001: exactly the technicians with a shift clocked in and not out.
  const clocked = s.times.filter((x: any) => x.kind === 'shift' && !x.endAt).map((x: any) => s.technicians.find((t: any) => t.id === x.technicianId).name)
  await expect(tile('On the clock').locator('.tile-figure')).toHaveText(count(clocked.length, 'technician'))
  await expect(tile('On the clock').locator('li strong')).toHaveText(clocked)
  if (!customer) return clocked
  // The journey's job: booked today, so on the list in its state, and unbilled until its invoice is exported.
  const mine = s.jobs.find((j: any) => j.customerId === s.customers.find((c: any) => c.name === customer).id && j.title === 'Split system service')
  expect(jobIds.has(mine.id)).toBe(true)
  expect(accepted.some((q: any) => q.id === mine.quoteId)).toBe(true)
  await expect(tile("Today's jobs").locator('li').filter({ hasText: mine.number }).getByText(jobState, { exact: true })).toBeVisible()
  await expect(tile('Completed, not invoiced').locator('li').filter({ hasText: mine.number })).toHaveCount(jobState === 'Completed' ? 1 : 0)
  return clocked
}

/** COST-001: the open job's "Time on this job" shows each travel and on-job entry in its record, with the totals. */
async function checkJobTime(page: Page, title: string, customer: string) {
  const s = await records(page), hhmm = clock(s.business[0].timezone)
  const job = s.jobs.find((j: any) => j.title === title && j.customerId === s.customers.find((c: any) => c.name === customer).id)
  const entries = s.times.filter((x: any) => x.jobId === job.id)
  expect(entries.map((x: any) => x.kind).sort()).toEqual(['job', 'travel'])
  const region = page.getByRole('region', { name: 'Time on this job' })
  const total = (kind: string) => entries.filter((x: any) => x.kind === kind).reduce((n: number, x: any) => n + minutes(x.startAt, x.endAt), 0)
  await expect(region.getByText(`Travel ${total('travel')} min · On the job ${total('job')} min`)).toBeVisible()
  for (const x of entries) {
    const tech = s.technicians.find((t: any) => t.id === x.technicianId).name
    await expect(region.getByText(`${x.kind === 'travel' ? 'Travel' : 'On the job'} · ${tech} · ${ampm(hhmm(x.startAt))} – ${ampm(hhmm(x.endAt))} · ${minutes(x.startAt, x.endAt)} min`)).toBeVisible()
  }
  return { entries, hhmm, zone: s.business[0].timezone }
}

/** A phone signed in as a local dev persona: the checkout's key gate, then one-click entry. */
async function signInPersona(browser: Browser, persona: string, width: number, key: string | null) {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  const phone = await context.newPage()
  await phone.request.post(`${origin}/__dev/key`, { data: { key }, headers: { origin } })
  await gotoHarness(phone, `${origin}/auth/dev/enter?as=${persona}&returnTo=%2Fapp`)
  await phone.waitForURL(url => url.pathname === '/app')
  return { context, phone }
}

test('MONEY-002 / BOOK-005 owner, dispatcher, technician and office journey at 1440px', async ({ browser }) => {
  test.setTimeout(480_000)
  for (const width of [1440, 390]) {
    const entry = process.env.GLOVE_OPEN
    if (!entry) throw new Error('Set GLOVE_OPEN privately to rer dev’s owner-entry URL; this test needs a real local installation.')
    const desk = await browser.newContext({ viewport: { width, height: 1000 } })
    const page = await desk.newPage()
    await gotoHarness(page, `${origin}/`)
    await shot(page, width, 'lobby')
    await gotoHarness(page, `${origin}/signin`)
    await shot(page, width, 'signin')
    try {
      // Open the CLI link as a fresh navigation. The sign-in capture can
      // already be on /__dev/key, where changing only its fragment runs no script.
      await gotoHarness(page, 'about:blank')
      await gotoHarness(page, entry)
      await page.waitForURL(url => !url.hash.includes('rer-dev') && ['/app', '/setup'].includes(url.pathname))
    } catch { throw new Error('Owner entry failed; obtain a fresh local entry privately.') }
    if (new URL(page.url()).pathname === '/setup') {
      await shot(page, width, 'setup')
      await page.getByRole('checkbox').check()
      await finishHarnessSetup(page)
    }
    const key = new URLSearchParams(new URL(entry).hash.slice(1)).get('rer-dev')
    await page.request.post(`${origin}/__dev/key`, { data: { key }, headers: { origin } })
    const tag = crypto.randomUUID().slice(0, 6)
    const phone4 = String(1000 + Math.floor(Math.random() * 9000)), siteA = `14 Harbour St, Balmain NSW 2041 (${tag})`, siteB = `22 Wharf Rd, Birchgrove NSW 2041 (${tag})`
    const customer = `Harbourview Dental ${tag}`, techName = `Priya ${tag}`, inviteEmail = `tech-${tag}@example.test`, code = `SVC-${tag}`
    // The technician's phone signs in as a local dev persona (local mail is suppressed).
    const persona = width === 1440 ? 'member' : 'admin', techEmail = `${persona}@dev.localhost`

    // Keep this real-time journey on one business day. CI once crossed Sydney
    // midnight between booking and Today, correctly leaving the booked job on
    // yesterday's board. Use the supported zone farther from midnight so both
    // the real Worker and the browser keep today's visits and acceptances.
    const now = new Date()
    const distanceFromMidnight = (zone: string) => {
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(now))
      return Math.min(hour, 24 - hour)
    }
    const bookingZone = ['Australia/Sydney', 'America/New_York'].sort((a, b) => distanceFromMidnight(b) - distanceFromMidnight(a))[0]

    // Team: the business, a price book entry with its checklist, a technician who signs in.
    await gotoHarness(page, `${origin}/app#team`)
    await expect(page.getByRole('heading', { name: 'Team and settings' })).toBeVisible()
    const businessForm = panel(page, /^(Set up your business|Business)$/)
    if (await businessForm.getByRole('heading', { name: 'Set up your business', exact: true }).isVisible()) {
      await businessForm.getByLabel('Business name', { exact: true }).fill('Harbour Air & Electrical')
      await businessForm.getByLabel('Billing currency', { exact: true }).selectOption('AUD')
    }
    await businessForm.getByLabel('Timezone for bookings', { exact: true }).selectOption(bookingZone)
    await send(page, businessForm.getByRole('button', { name: 'Save business' }))
    let form = panel(page, 'Add to the price book')
    await form.getByLabel('Code', { exact: true }).fill(code)
    await form.getByLabel('Name', { exact: true }).fill('Split system service')
    await form.getByLabel('Price before tax', { exact: true }).fill('189.00')
    await form.getByLabel('Checklist, one item per line', { exact: true }).fill('*Isolate power\n*Clean filters\nTest run 10 minutes')
    await send(page, form.getByRole('button', { name: 'Add to price book' }))
    // FIELD-002: an inspection form with a conditional question and a reading range, attached to the service.
    const formName = `Inspection ${tag}`
    await page.getByRole('button', { name: 'New form' }).click()
    const builder = page.getByRole('form', { name: 'New form' }), question = (n: number) => builder.getByRole('group', { name: `Question ${n}` })
    await builder.getByLabel('Form name', { exact: true }).fill(formName)
    await question(1).getByLabel('Question', { exact: true }).fill('Unit running on arrival?')
    await question(1).getByLabel('Required', { exact: true }).check()
    await builder.getByRole('button', { name: 'Add question' }).click()
    await question(2).getByLabel('Question', { exact: true }).fill('Fault seen')
    await question(2).getByLabel('Answer type', { exact: true }).selectOption('choice')
    await question(2).getByLabel('Choices, separated by commas', { exact: true }).fill('No cooling, Noise')
    await question(2).getByLabel('Ask only when', { exact: true }).selectOption({ label: 'Unit running on arrival?' })
    await question(2).getByLabel('Has the answer', { exact: true }).selectOption('false')
    await builder.getByRole('button', { name: 'Add question' }).click()
    await question(3).getByLabel('Question', { exact: true }).fill('Suction pressure')
    await question(3).getByLabel('Answer type', { exact: true }).selectOption('reading')
    await question(3).getByLabel('Unit', { exact: true }).fill('psi')
    await question(3).getByLabel('Lowest in range', { exact: true }).fill('110')
    await question(3).getByLabel('Highest in range', { exact: true }).fill('140')
    await builder.getByLabel(`${code} · Split system service`, { exact: true }).check()
    await send(page, builder.getByRole('button', { name: 'Save form' }))
    await expect(page.getByRole('region', { name: 'Forms and inspections' }).getByText(formName, { exact: true })).toBeVisible()
    // MONEY-002: EIN, two contractor licenses and a logo on the business record, kept through a reload.
    form = panel(page, /^Business$/)
    await form.getByLabel('Tax ID (EIN)', { exact: true }).fill('12-3456789')
    for (let n = await form.getByRole('group', { name: /^License \d+$/ }).count(); n < 2; n++) await form.getByRole('button', { name: 'Add a license' }).click()
    for (const [n, trade, number] of [[1, 'HVAC', `TACLA${phone4}C`], [2, 'Electrical', `TECL${phone4}`]]) {
      const license = form.getByRole('group', { name: `License ${n}`, exact: true })
      await license.getByLabel('Trade', { exact: true }).fill(String(trade))
      await license.getByLabel('State', { exact: true }).fill('TX')
      await license.getByLabel('License number', { exact: true }).fill(String(number))
    }
    const logo = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 80; c.height = 40; const x = c.getContext('2d')!; x.fillStyle = '#e8743b'; x.fillRect(0, 0, 80, 40); return c.toDataURL('image/png').split(',')[1] })
    await form.getByLabel('Logo', { exact: true }).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(logo, 'base64') })
    await send(page, form.getByRole('button', { name: 'Save business' }))
    await reloadHarness(page)
    // MONEY-002: saving other settings leaves every omitted identity field intact.
    const savedBusiness = (await records(page)).business[0]
    const identitySave = await page.request.post(`${origin}/api/glove/commands`, { headers: { origin }, data: { commandId: crypto.randomUUID(), type: 'business.save', payload: { name: savedBusiness.name, timezone: savedBusiness.timezone, version: savedBusiness.version } } })
    expect((await identitySave.json()).ok).toBe(true)
    await reloadHarness(page)
    form = panel(page, /^Business$/)
    await expect(form.getByLabel('Tax ID (EIN)', { exact: true })).toHaveValue('12-3456789')
    await expect(form.getByRole('group', { name: 'License 1', exact: true }).getByLabel('License number', { exact: true })).toHaveValue(`TACLA${phone4}C`)
    await expect(form.getByRole('group', { name: 'License 2', exact: true }).getByLabel('License number', { exact: true })).toHaveValue(`TECL${phone4}`)
    await expect(form.getByRole('img', { name: 'Business logo' })).toBeVisible()
    expect((await page.request.get(`${origin}${await form.getByRole('img', { name: 'Business logo' }).getAttribute('src')}`)).headers()['content-type']).toBe('image/png')
    await shot(page, width, 'business-identity')
    form = panel(page, 'Invite someone')
    await form.getByLabel('Name', { exact: true }).fill(`Casey ${tag}`)
    await form.getByLabel('Email', { exact: true }).fill(inviteEmail)
    await form.getByLabel('Role', { exact: true }).selectOption('office')
    await send(page, form.getByRole('button', { name: 'Send invitation' }))
    await expect(page.getByText(inviteEmail)).toBeVisible()
    const { context: phoneContext, phone } = await signInPersona(browser, persona, width, key)
    await reloadHarness(page)
    const techOperator = page.locator('tr').filter({ hasText: techEmail })
    const roleSet = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
    await techOperator.getByRole('combobox', { name: /^Role for / }).selectOption('technician')
    expect((await (await roleSet).json()).ok).toBe(true)
    form = panel(page, 'Add a technician')
    await form.getByLabel('Name on the board', { exact: true }).fill(techName)
    const signsInAs = form.getByLabel('Signs in as (optional)', { exact: true })
    await signsInAs.selectOption(await signsInAs.locator('option', { hasText: techEmail }).getAttribute('value') ?? '')
    await send(page, form.getByRole('button', { name: 'Add technician' }))
    await shot(page, width, 'team')

    // Customers and the site.
    await gotoHarness(page, `${origin}/app#customers`)
    await page.getByRole('button', { name: 'New customer' }).click()
    form = panel(page, 'New customer')
    await form.getByLabel('Name', { exact: true }).fill(customer)
    await form.getByLabel('Contact person', { exact: true }).fill('Dr Mei Lin')
    await form.getByLabel('Email for quotes and invoices', { exact: true }).fill(`accounts-${tag}@harbourview.example`)
    await form.getByLabel('Phone', { exact: true }).fill(`(212) 555-${phone4}`)
    await form.getByLabel('Billing address', { exact: true }).fill(`PO Box ${phone4}, Balmain NSW 2041`)
    await form.getByLabel('Customer type', { exact: true }).selectOption('business')
    await form.getByLabel('Billing contact', { exact: true }).fill('Ravi Patel')
    await form.getByLabel('Accounts-payable email', { exact: true }).fill(`ap-${tag}@harbourview.example`)
    await form.getByLabel('Requires a purchase-order number on invoices').check()
    await form.getByLabel('Other contacts', { exact: true }).fill('Ravi Patel, accounts payable, , ap@harbourview.example')
    await send(page, form.getByRole('button', { name: 'Add customer' }))
    form = panel(page, 'Sites')
    for (const [address, contact] of [[siteA, 'Jo Front Desk'], [siteB, 'Sam Practice Manager']]) {
      await form.getByLabel('Site address', { exact: true }).fill(address)
      await form.getByLabel('Access notes (optional)', { exact: true }).fill('Gate code at reception')
      await form.getByLabel('Site contact (optional)', { exact: true }).fill(contact)
      await send(page, form.getByRole('button', { name: 'Add site' }))
      await expect(form.getByText(address, { exact: true })).toBeVisible()
      await expect(form.getByLabel('Site address', { exact: true })).toHaveValue('')
    }
    // CUST-002: the condenser installed at the site, which the technician's phone shows offline.
    form = panel(page, /^Equipment$/)
    await form.getByLabel('Type', { exact: true }).fill('AC condenser')
    await form.getByLabel('Make', { exact: true }).fill('Trane')
    await form.getByLabel('Serial', { exact: true }).fill(`C-${tag}`)
    await form.getByLabel('Refrigerant', { exact: true }).fill('R-410A')
    await send(page, form.getByRole('button', { name: 'Add equipment' }))
    await expect(form.getByText(`Serial C-${tag}`)).toBeVisible()
    await expect(form.getByLabel('Type', { exact: true })).toHaveValue('')
    await form.getByLabel('Site', { exact: true }).selectOption({ label: siteB })
    await form.getByLabel('Type', { exact: true }).fill('Furnace')
    await form.getByLabel('Make', { exact: true }).fill('Carrier')
    await send(page, form.getByRole('button', { name: 'Add equipment' }))
    await shot(page, width, 'customers')

    // Request → quote → approved price → recorded as sent → accepted.
    await gotoHarness(page, `${origin}/app#quotes`)
    form = panel(page, 'Record a request')
    await form.getByLabel('Customer', { exact: true }).selectOption({ label: customer })
    await form.getByLabel('Site', { exact: true }).selectOption({ index: 1 })
    await form.getByLabel('What the customer needs', { exact: true }).fill('Surgery 2 split system blowing warm air')
    await send(page, form.getByRole('button', { name: 'Record request' }))
    await page.locator('li').filter({ hasText: customer }).getByRole('button', { name: 'Quote it' }).click()
    form = panel(page, `Quote for ${customer}`)
    await form.getByLabel('Site', { exact: true }).selectOption({ index: 1 })
    await form.getByLabel('Title', { exact: true }).fill('Split system service')
    await form.getByLabel('From the price book', { exact: true }).selectOption({ label: `${code} · Split system service` })
    await send(page, form.getByRole('button', { name: 'Save draft' }))
    await send(page, page.getByRole('button', { name: /^Approve revision 1 at/ }))
    await send(page, page.getByRole('button', { name: 'Record as sent' }))
    await expect(page.getByText(/Delivery is not confirmed/)).toBeVisible()
    await send(page, page.getByRole('button', { name: 'Record acceptance' }))
    await expect(page.getByText(/accepted by Dr Mei Lin \(phone\)/)).toBeVisible()
    await shot(page, width, 'quotes')

    // Dispatch: job from the accepted quote, a booking, and a reviewed conflict.
    await gotoHarness(page, `${origin}/app#dispatch`)
    await send(page, page.locator('.queue li').filter({ hasText: customer }).getByRole('button', { name: 'Create job' }))
    await page.locator('.queue li').filter({ hasText: customer }).getByRole('button', { name: 'Book a visit' }).click()
    form = panel(page, 'Book a visit')
    await form.getByLabel('Technician', { exact: true }).selectOption({ label: techName })
    await form.getByLabel('Starts', { exact: true }).fill('09:00')
    await form.getByLabel('Ends', { exact: true }).fill('10:30')
    await send(page, form.getByRole('button', { name: 'Book visit' }))
    await expect(page.getByRole('heading', { name: 'Book a visit' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Book visit', exact: true }).first().click()
    form = panel(page, 'Book a visit')
    await form.getByLabel('Job', { exact: true }).selectOption(await form.getByLabel('Job', { exact: true }).locator('option', { hasText: customer }).first().getAttribute('value') ?? '')
    await form.getByLabel('Technician', { exact: true }).selectOption({ label: techName })
    await form.getByLabel('Starts', { exact: true }).fill('10:00')
    await form.getByLabel('Ends', { exact: true }).fill('11:00')
    await send(page, form.getByRole('button', { name: 'Book visit' }), false)
    await expect(page.getByRole('heading', { name: 'Dispatch conflict' })).toBeVisible()
    await expect(page.getByText(new RegExp(`${techName} already has`))).toBeVisible()
    await shot(page, width, 'dispatch')
    await send(page, page.getByRole('button', { name: 'Review and confirm change' }))
    await expect(page.getByRole('region', { name: techName }).getByText('Conflict').first()).toBeVisible()

    // COST-001: a second job today for the same technician, through the public commands.
    const command = async (type: string, payload: object) => { const body = await (await page.request.post(`${origin}/api/glove/commands`, { data: { commandId: crypto.randomUUID(), type, payload }, headers: { origin } })).json(); expect(body.ok, JSON.stringify(body.error ?? {})).toBe(true); return body.result }
    const before = await records(page), zone = before.business[0].timezone
    const second = await command('quote.draft', { customerId: before.customers.find((c: any) => c.name === customer).id, siteId: before.sites.find((x: any) => x.address === siteA).id, title: 'Second unit check', lines: [{ description: 'Split system service', quantity: '1', unitPrice: '189.00', serviceId: before.services.find((x: any) => x.code === code).id }] })
    const approved = await command('quote.approve', { quoteId: second.id, version: second.version, revision: 1 })
    await command('quote.accept', { quoteId: second.id, version: approved.version, revision: 1, method: 'phone', customerName: 'Dr Mei Lin' })
    const secondJob = await command('job.create', { quoteId: second.id })
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    await command('visit.book', { jobId: secondJob.id, technicianId: before.technicians.find((t: any) => t.name === techName).id, date: day, start: '13:00', end: '14:00' })

    // DISP-001 at 1440: an unscheduled job dragged onto the technician at 3 pm, dragged in the week to another day
    // through a conflict review, moved back and lengthened with the keyboard, then found in the month, colored by job type.
    if (width === 1440) {
      const techId = before.technicians.find((t: any) => t.name === techName).id
      const short = (d: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(new Date(`${d}T00:00:00Z`)).filter(p => p.type !== 'literal').map(p => p.value).join(' ')
      const saturday = new Date(`${day}T00:00:00Z`).getUTCDay() === 6, other = new Date(Date.parse(`${day}T00:00:00Z`) + (saturday ? -1 : 1) * 86400000).toISOString().slice(0, 10)
      const third = await command('quote.draft', { customerId: before.customers.find((c: any) => c.name === customer).id, siteId: before.sites.find((x: any) => x.address === siteA).id, title: 'Board drag check', lines: [{ description: 'Split system service', quantity: '1', unitPrice: '189.00', serviceId: before.services.find((x: any) => x.code === code).id }] })
      const thirdApproved = await command('quote.approve', { quoteId: third.id, version: third.version, revision: 1 })
      await command('quote.accept', { quoteId: third.id, version: thirdApproved.version, revision: 1, method: 'phone', customerName: 'Dr Mei Lin' })
      const dragJob = await command('job.create', { quoteId: third.id })
      await command('visit.book', { jobId: secondJob.id, technicianId: techId, date: other, start: '15:00', end: '16:00' })
      const answer = (ok: boolean) => page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST').then(r => r.json()).then(b => { expect(b.ok, JSON.stringify(b.error ?? {})).toBe(ok); return b })
      const settled = () => expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false')
      const visitOf = async () => (await records(page)).visits.find((v: any) => v.jobId === dragJob.id && v.status !== 'cancelled')
      await gotoHarness(page, `${origin}/app#dispatch`)
      const timeline = page.getByRole('region', { name: techName }).locator('.timeline')
      // The day board scrolls sideways inside its card; bring 3 pm into view before aiming at it.
      await page.locator('.schedule .hours span', { hasText: /^3 PM$/ }).scrollIntoViewIfNeeded()
      const [three, row] = [await page.locator('.schedule .hours span', { hasText: /^3 PM$/ }).boundingBox(), await timeline.boundingBox()]
      let posted = answer(true)
      await page.locator('.queue li').filter({ hasText: dragJob.number }).dragTo(timeline, { targetPosition: { x: three!.x - row!.x + 3, y: 60 } })
      await posted; await settled()
      expect(await visitOf()).toMatchObject({ technicianId: techId, local: { date: day, start: '15:00', end: '16:00' } })
      const chip = page.getByRole('button', { name: new RegExp(`^${dragJob.number} Board drag check, `) })
      await page.getByRole('group', { name: 'Board view' }).getByRole('button', { name: 'Week' }).click()
      await chip.dragTo(page.getByRole('gridcell', { name: `${techName} ${short(other)}` }))
      await page.getByLabel('Reason for the move', { exact: true }).fill('Customer asked for another day')
      posted = answer(false)
      await page.getByRole('button', { name: 'Move visit' }).click()
      await posted; await settled()
      await expect(page.getByRole('heading', { name: 'Dispatch conflict' })).toBeVisible()
      await send(page, page.getByRole('button', { name: 'Review and confirm change' }))
      expect((await visitOf()).local).toEqual({ date: other, start: '15:00', end: '16:00', timezone: bookingZone })
      await chip.focus()
      await page.keyboard.press(saturday ? 'ArrowRight' : 'ArrowLeft')
      await expect(page.getByText(`Moving ${dragJob.number} to ${techName}, ${short(day)} 3:00 PM – 4:00 PM · Enter to review, Escape to cancel`)).toBeVisible()
      await page.keyboard.press('Enter')
      await page.getByLabel('Reason for the move', { exact: true }).fill('Back to today after all')
      await send(page, page.getByRole('button', { name: 'Move visit' }))
      await page.getByRole('group', { name: 'Board view' }).getByRole('button', { name: 'Day' }).click()
      await chip.focus()
      await page.keyboard.press('Shift+ArrowRight')
      await page.keyboard.press('Enter')
      await page.getByLabel('Reason for the move', { exact: true }).fill('Needs a longer slot')
      await send(page, page.getByRole('button', { name: 'Move visit' }))
      const moved = await visitOf()
      expect([moved.local, moved.assignments.length]).toEqual([{ date: day, start: '15:00', end: '16:15', timezone: bookingZone }, 4])
      await page.getByRole('group', { name: 'Board view' }).getByRole('button', { name: 'Month' }).click()
      await expect(page.getByRole('gridcell', { name: short(day) }).getByRole('button', { name: new RegExp(`^${dragJob.number} `) })).toBeVisible()
      await page.getByLabel('Color by').selectOption('type')
      await expect(page.getByRole('list', { name: 'Job types' }).getByRole('listitem')).not.toHaveCount(0)
      await expect(chip).toHaveClass(/type-\d/)
      // DISP-007 at 1440: a two-person crew named on Team, booked as one, dragged to another day on the week board by crew.
      const mate = await command('technician.save', { name: `Crew mate ${tag}` })
      await gotoHarness(page, `${origin}/app#team`)
      const crews = page.getByRole('region', { name: 'Crews' })
      await crews.getByLabel('Crew name', { exact: true }).fill(`Install ${tag}`)
      await crews.getByLabel(techName, { exact: true }).check()
      await crews.getByLabel(`Crew mate ${tag}`, { exact: true }).check()
      await send(page, crews.getByRole('button', { name: 'Save crew' }))
      const crew = (await records(page)).crews.find((c: any) => c.name === `Install ${tag}`)
      const fourth = await command('quote.draft', { customerId: before.customers.find((c: any) => c.name === customer).id, siteId: before.sites.find((x: any) => x.address === siteA).id, title: 'Crew install', lines: [{ description: 'Split system service', quantity: '1', unitPrice: '189.00', serviceId: before.services.find((x: any) => x.code === code).id }] })
      const fourthApproved = await command('quote.approve', { quoteId: fourth.id, version: fourth.version, revision: 1 })
      await command('quote.accept', { quoteId: fourth.id, version: fourthApproved.version, revision: 1, method: 'phone', customerName: 'Dr Mei Lin' })
      const crewJob = await command('job.create', { quoteId: fourth.id })
      const crewBooking = await command('visit.book', { jobId: crewJob.id, crewId: crew.id, date: day, start: '07:00', end: '08:00' })
      await gotoHarness(page, `${origin}/app#dispatch`)
      await page.getByRole('group', { name: 'Board view' }).getByRole('button', { name: 'Week' }).click()
      await page.getByLabel('Rows').selectOption('crews')
      await page.getByRole('button', { name: new RegExp(`^${crewJob.number} Crew install, Crew Install ${tag}, `) }).dragTo(page.getByRole('gridcell', { name: `Crew Install ${tag} ${short(other)}` }))
      await page.getByLabel('Reason for the move', { exact: true }).fill('Crew needed elsewhere today')
      await send(page, page.getByRole('button', { name: 'Move visit' }))
      const crewVisits = (await records(page)).visits.filter((v: any) => v.crew?.groupId === crewBooking.id)
      expect(crewVisits.map((v: any) => [v.technicianId, v.local.date, v.local.start]).sort()).toEqual([[techId, other, '07:00'], [mate.id, other, '07:00']].sort())
      await shot(page, width, 'dispatch-week-by-crew')
      await page.getByLabel('Rows').selectOption('technicians')
      await expect(page.locator('.board-month .chip[class*="tone-"]')).toHaveCount(0)
      await shot(page, width, 'dispatch-board')
    }

    // QUOTE-001: the first quote saved as a template; a second quote with two options and an add-on, and the customer's choice.
    await gotoHarness(page, `${origin}/app#quotes`)
    await page.locator('tr').filter({ hasText: 'Split system service' }).filter({ hasText: 'Accepted' }).first().getByRole('button').click()
    await page.getByLabel('Template name', { exact: true }).fill(`Tune-up ${tag}`)
    await send(page, page.getByRole('button', { name: 'Save as template' }))
    await page.getByRole('button', { name: 'New quote' }).click()
    form = panel(page, 'New quote')
    await form.getByLabel('Customer', { exact: true }).selectOption({ label: customer })
    await form.getByLabel('Site', { exact: true }).selectOption({ label: siteA })
    await form.getByLabel('Title', { exact: true }).fill('Second opinion')
    await form.getByRole('button', { name: 'Add an option' }).click()
    const choice = (name: string) => form.getByRole('group', { name, exact: true })
    await choice('Option 1').getByLabel('Option name', { exact: true }).fill('Good')
    await choice('Option 1').getByLabel('From the price book', { exact: true }).selectOption({ label: `${code} · Split system service` })
    await choice('Option 2').getByLabel('Option name', { exact: true }).fill('Better')
    await choice('Option 2').getByLabel('Description', { exact: true }).fill('Service and coil clean')
    await choice('Option 2').getByLabel('Unit price', { exact: true }).fill('260.00')
    await form.getByRole('button', { name: 'Add an add-on' }).click()
    await choice('Add-on 1').getByLabel('Add-on name', { exact: true }).fill('Surge protector')
    await choice('Add-on 1').getByLabel('Description', { exact: true }).fill('Surge protector')
    await choice('Add-on 1').getByLabel('Unit price', { exact: true }).fill('95.00')
    await send(page, form.getByRole('button', { name: 'Save draft' }))
    await send(page, page.getByRole('button', { name: 'Approve revision 1 (2 options, 1 add-on)' }))
    await page.getByLabel('Better · $286.00', { exact: true }).check()
    await page.getByLabel('Add-on: Surge protector', { exact: true }).check()
    await send(page, page.getByRole('button', { name: 'Record acceptance' }))
    await expect(page.getByText('Chosen: Better + Surge protector · $390.50 incl. tax')).toBeVisible()
    await shot(page, width, 'quote-options')

    // STOCK-001: a price-book material, the technician's van with a par level, and a restock, on the Stock screen.
    const material = `Run capacitor ${tag}`, vanName = `Van ${tag}`
    await command('service.save', { code: `CAP-${tag}`, name: material, kind: 'material', unit: 'each', unitCost: '12.00', unitPrice: '38.00', tax: 'GST' })
    await gotoHarness(page, `${origin}/app#stock`)
    form = page.getByRole('form', { name: 'Add a van or warehouse' })
    await form.getByLabel('Location name', { exact: true }).fill(vanName)
    await form.getByLabel("Technician's van", { exact: true }).selectOption({ label: techName })
    await form.getByLabel('Par level for (optional)', { exact: true }).selectOption({ label: `CAP-${tag} · ${material}` })
    await form.getByLabel('Par level', { exact: true }).fill('2')
    await send(page, form.getByRole('button', { name: 'Add location' }))
    form = page.getByRole('form', { name: 'Count, restock or transfer' })
    await form.getByLabel('Location', { exact: true }).selectOption({ label: vanName })
    await form.getByLabel('Material', { exact: true }).selectOption({ label: `CAP-${tag} · ${material}` })
    await form.getByLabel('Quantity', { exact: true }).fill('3')
    await send(page, form.getByRole('button', { name: 'Record' }))
    const vanPanel = page.getByRole('region', { name: vanName, exact: true })
    await expect(vanPanel.getByText('3 each (par 2)')).toBeVisible()
    await expect(vanPanel.getByText('Low', { exact: true })).toHaveCount(0)

    // The technician's phone, through a connectivity interruption.
    await gotoHarness(phone, `${origin}/app`)
    await expect(phone.getByRole('heading', { name: 'Your visits' })).toBeVisible()
    const clockStatus = phone.getByRole('region', { name: 'Time', exact: true }).getByRole('status'), timerStatus = phone.getByRole('region', { name: 'Timers' }).getByRole('status')
    const sent = () => expect(phone.getByText(/waiting to send|Sending/)).toHaveCount(0, { timeout: 30_000 })
    await phone.getByRole('button', { name: 'Clock in' }).click()
    await expect(clockStatus).toHaveText(/^On the clock since \d{1,2}:\d\d [AP]M$/)
    await phone.getByRole('button', { name: / 9:00 AM – 10:30 AM/ }).click()
    await phone.getByRole('button', { name: 'Start travel' }).click()
    await expect(timerStatus).toHaveText(/^Travel timer running since/)
    await phone.getByRole('button', { name: 'Record arrival' }).click()
    await expect(phone.getByText(/Arrival recorded at/)).toBeVisible()
    await phone.getByRole('button', { name: 'Start job timer' }).click()
    await expect(timerStatus).toHaveText(/^Job timer running since/)
    await sent()
    // FIELD-002: the fault question appears only once the unit is not running; the reading is out of range.
    const inspection = phone.getByRole('region', { name: formName })
    await expect(inspection.getByLabel('Fault seen', { exact: true })).toHaveCount(0)
    await inspection.getByLabel('No', { exact: true }).check()
    await inspection.getByLabel('Fault seen', { exact: true }).selectOption('No cooling')
    await inspection.getByLabel('Suction pressure (psi)', { exact: true }).fill('152')
    await inspection.getByRole('button', { name: `Save ${formName}` }).click()
    await sent()
    await expect(inspection.getByText('1 reading out of range')).toBeVisible()
    await phoneContext.setOffline(true)
    await expect(phone.getByRole('region', { name: 'Equipment' }).getByText(`Serial C-${tag}`)).toBeVisible()
    await phone.getByLabel('Isolate power', { exact: true }).check()
    await phone.getByLabel('Clean filters', { exact: true }).check()
    await phone.getByLabel('Note', { exact: true }).fill('Filters heavily clogged; recommend 6-monthly service')
    await phone.getByRole('button', { name: 'Add note' }).click()
    const png = await phone.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const x = c.getContext('2d')!; x.fillStyle = '#7aa0b8'; x.fillRect(0, 0, 64, 48); x.fillStyle = '#f2f2f2'; x.fillRect(8, 10, 48, 20); return c.toDataURL('image/png').split(',')[1] })
    await phone.getByRole('region', { name: 'Photos' }).locator('input[type=file]').setInputFiles({ name: 'indoor-unit.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await phone.getByLabel('Describe it', { exact: true }).fill('R32 refrigerant')
    await phone.getByLabel('Quantity', { exact: true }).fill('0.5')
    await phone.getByRole('button', { name: 'Add material' }).click()
    await expect(phone.getByText('Offline — 5 items waiting to send.')).toBeVisible()
    await shot(phone, width, 'technician-offline')
    await phoneContext.setOffline(false)
    await expect(phone.getByText(/waiting to send|Sending/)).toHaveCount(0, { timeout: 30_000 })
    await phone.getByRole('button', { name: 'Complete visit' }).click()
    await phone.getByLabel('Work done', { exact: true }).fill('Cleaned filters and coil; unit cooling to 12°C')
    await phone.getByLabel('Customer name', { exact: true }).fill('Dr Mei Lin')
    await expect(phone.getByRole('button', { name: 'Save completion' })).toBeDisabled()
    await expect(phone.getByText('You can save once the customer has signed in the box')).toBeVisible()
    await phone.locator('canvas.signature').scrollIntoViewIfNeeded()
    const pad = (await phone.locator('canvas.signature').boundingBox())!
    await phone.mouse.move(pad.x + 20, pad.y + pad.height * 0.6)
    await phone.mouse.down()
    for (const [dx, dy] of [[60, -20], [120, 10], [180, -25], [240, 5]]) await phone.mouse.move(pad.x + dx, pad.y + pad.height * 0.5 + dy)
    await phone.mouse.up()
    await expect(phone.getByText('You can save once the customer has signed in the box')).toHaveCount(0)
    await phone.getByRole('button', { name: 'Save completion' }).click()
    await expect(phone.getByText(/waiting to send|Sending/)).toHaveCount(0, { timeout: 30_000 })
    await phone.getByRole('button', { name: '‹ Your visits' }).click()
    await shot(phone, width, 'technician-visits')
    // COST-001: the second job's travel and job timers through an offline stretch, then clock out.
    await phone.getByRole('button', { name: / 1:00 PM – 2:00 PM/ }).click()
    await phoneContext.setOffline(true)
    await phone.getByRole('button', { name: 'Start travel' }).click()
    await phone.getByRole('button', { name: 'Start job timer' }).click()
    await expect(phone.getByText('Offline — 2 items waiting to send.')).toBeVisible()
    await expect(timerStatus).toHaveText(/^Job timer running since/)
    await shot(phone, width, 'technician-timers')
    await phoneContext.setOffline(false)
    await sent()
    // STOCK-001: two capacitors used on this visit come off the van.
    await phone.getByLabel('Item', { exact: true }).selectOption({ label: material })
    await phone.getByLabel('Quantity', { exact: true }).fill('2')
    await phone.getByRole('button', { name: 'Add material' }).click()
    await sent()

    // FIELD-001 at 390: the day loads, the phone loses signal and reloads, a visit is completed with its checklist, form and a
    // photo with no signal while the desk moves another visit to someone else; on reconnect everything lands once and the
    // moved visit's items wait for the dispatcher's review.
    if (width === 390) {
      const s0 = await records(page), techId = s0.technicians.find((t: any) => t.name === techName).id, otherTech = s0.technicians.find((t: any) => t.active && t.id !== techId)
      const offlineCustomer = await command('customer.save', { name: `Gate Lodge ${tag}` }), offlineSite = await command('site.save', { customerId: offlineCustomer.id, address: `3 Gate Lodge Rd (${tag})` })
      const offlineJob = async (title: string) => {
        const q = await command('quote.draft', { customerId: offlineCustomer.id, siteId: offlineSite.id, title, lines: [{ description: 'Split system service', quantity: '1', unitPrice: '189.00', serviceId: s0.services.find((x: any) => x.code === code).id }] })
        const a = await command('quote.approve', { quoteId: q.id, version: q.version, revision: 1 })
        await command('quote.accept', { quoteId: q.id, version: a.version, revision: 1, method: 'phone', customerName: 'Dr Mei Lin' })
        return command('job.create', { quoteId: q.id })
      }
      const one = await offlineJob('Offline day one'), two = await offlineJob('Offline day two')
      const v1 = await command('visit.book', { jobId: one.id, technicianId: techId, date: day, start: '16:00', end: '16:45' })
      const v2 = await command('visit.book', { jobId: two.id, technicianId: techId, date: day, start: '17:00', end: '17:45' })
      const formAttempts: string[] = []
      const interruptForm = async (route: HarnessRoute) => {
        const body = route.request().postDataJSON()
        if (body?.type !== 'visit.capture' || body.payload.visitId !== v1.id || body.payload.kind !== 'form') return route.continue()
        formAttempts.push(body.commandId)
        if (formAttempts.length > 1) return route.continue()
        // Let the real local app finish the request, but lose its reply.
        const response = await route.fetch({ maxRedirects: 0 })
        await phoneContext.setOffline(true)
        await route.abort('connectionreset')
        expect(response.ok()).toBe(true)
      }
      await harnessRoute(phone, `${origin}/api/glove/commands`, interruptForm)
      await gotoHarness(phone, `${origin}/app`)
      await expect(phone.getByRole('button', { name: / 4:00 PM – 4:45 PM/ })).toBeVisible()
      await phoneContext.setOffline(true)
      await reloadHarness(phone)
      await expect(phone.getByText(/^No signal: showing your day as of/)).toBeVisible()
      await phone.getByRole('button', { name: / 5:00 PM – 5:45 PM/ }).click()
      await phone.getByRole('button', { name: 'Record arrival' }).click()
      await phone.getByLabel('Note', { exact: true }).fill('Gate locked; waited for the tenant')
      await phone.getByRole('button', { name: 'Add note' }).click()
      await phone.getByRole('button', { name: '‹ Your visits' }).click()
      // Meanwhile the desk gives the 5 pm visit to another technician.
      const change = async (acknowledge: string[] = []): Promise<any> => (await page.request.post(`${origin}/api/glove/commands`, { data: { commandId: crypto.randomUUID(), type: 'visit.change', payload: { visitId: v2.id, version: v2.version, technicianId: otherTech.id, reason: 'Tenant asked for the morning crew', acknowledge } }, headers: { origin } })).json()
      let moved = await change()
      if (!moved.ok && moved.error.code === 'CONFLICT_REVIEW') moved = await change(moved.error.details.conflicts.map((c: any) => c.code))
      expect(moved.ok, JSON.stringify(moved.error ?? {})).toBe(true)
      await phone.getByRole('button', { name: / 4:00 PM – 4:45 PM/ }).click()
      await phone.getByRole('button', { name: 'Record arrival' }).click()
      await phone.getByLabel('Isolate power', { exact: true }).check()
      await phone.getByLabel('Clean filters', { exact: true }).check()
      const offlineForm = phone.getByRole('region', { name: formName })
      await offlineForm.getByLabel('Yes', { exact: true }).check()
      await offlineForm.getByLabel('Suction pressure (psi)', { exact: true }).fill('120')
      await offlineForm.getByRole('button', { name: `Save ${formName}` }).click()
      // Correct the same unsent copy twice, including after reopening the kept day.
      for (const [from, to] of [['120', '122'], ['122', '124']]) {
        await expect(offlineForm.getByText(`Suction pressure: ${from} psi`)).toBeVisible()
        if (from === '122') {
          await reloadHarness(phone)
          await phone.getByRole('button', { name: / 4:00 PM – 4:45 PM/ }).click()
        }
        await offlineForm.getByRole('button', { name: `Edit ${formName}` }).click()
        await expect(offlineForm).toContainText('Booking revision 1')
        const reading = offlineForm.getByLabel('Suction pressure (psi)', { exact: true })
        await expect(reading).toHaveValue(from)
        await reading.fill(to)
        await offlineForm.getByRole('button', { name: `Save changes to ${formName}` }).click()
      }
      await expect(offlineForm.getByText('Suction pressure: 124 psi')).toBeVisible()
      await phone.getByRole('region', { name: 'Photos' }).locator('input[type=file]').setInputFiles({ name: 'outdoor-unit.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
      await expect(phone.getByAltText('Site photo waiting to send')).toBeVisible()
      await phone.getByRole('button', { name: 'Complete visit' }).click()
      await phone.getByLabel('Work done', { exact: true }).fill('Serviced with no signal on site')
      await phone.getByLabel('The customer is not here to sign').check()
      await phone.getByLabel('Why there is no sign-off', { exact: true }).fill('Tenant at work; gate code from the office')
      await phone.getByRole('button', { name: 'Save completion' }).click()
      await expect(phone.getByText('Offline — 8 items waiting to send.')).toBeVisible()
      // The list of visits says which one is finished, before the office has it.
      await phone.getByRole('button', { name: '‹ Your visits' }).click()
      const finished = phone.getByRole('button', { name: / 4:00 PM – 4:45 PM · finished, waiting to send$/ })
      await expect(finished).toBeVisible()
      await finished.click()
      await shot(phone, width, 'technician-offline-day')
      // The phone still has the earlier booking. The return visit must stay
      // open even though this technician has finished their stop.
      await phone.getByRole('button', { name: '‹ Your visits' }).click()
      await phone.getByRole('button', { name: / 5:00 PM – 5:45 PM/ }).click()
      await phone.getByRole('button', { name: 'Complete visit' }).click()
      await phone.getByLabel('Work done', { exact: true }).fill('Checked the west entrance')
      await phone.getByLabel('This finishes the job').uncheck()
      await phone.getByLabel('The customer is not here to sign').check()
      await phone.getByLabel('Why there is no sign-off', { exact: true }).fill('Gate locked')
      await phone.getByRole('button', { name: 'Save completion' }).click()
      await expect(phone.getByText('Offline — 9 items waiting to send.')).toBeVisible()
      const waiting = phone.locator('details').filter({ hasText: 'Waiting items by visit' })
      await waiting.getByText('Waiting items by visit').click()
      const stops = waiting.getByRole('listitem')
      await expect(stops).toHaveCount(2)
      await expect(stops.filter({ hasText: two.number })).toContainText('Arrival, Note, Completion')
      await expect(stops.filter({ hasText: one.number })).toContainText(formName)
      await expect(stops.filter({ hasText: one.number })).toContainText('Booking revision 1')
      await phoneContext.setOffline(false)
      await expect(phone.getByText('Offline — 4 items waiting to send.')).toBeVisible()
      expect(formAttempts).toHaveLength(1)
      const interrupted = await records(page)
      expect(interrupted.captures.filter((x: any) => x.id === formAttempts[0])).toMatchObject([{ jobId: one.id, visitId: v1.id, kind: 'form' }])
      await reloadHarness(phone)
      await expect(phone.getByText('Offline — 4 items waiting to send.')).toBeVisible()
      // Reload opens the kept list. Reopen the interrupted visit to check
      // the saved answers before reconnecting, then return from it below.
      await expect(phone.getByRole('heading', { name: 'Your visits', exact: true })).toBeVisible()
      await finished.click()
      await expect(offlineForm.getByText('Suction pressure: 124 psi')).toBeVisible()
      await expect(offlineForm.getByRole('button', { name: /^Edit / })).toHaveCount(0)
      await phoneContext.setOffline(false)
      await sent()
      await unrouteHarness(phone, `${origin}/api/glove/commands`, interruptForm)
      expect(formAttempts).toEqual([formAttempts[0], formAttempts[0]])
      const refused = phone.getByRole('alert').filter({ hasText: `Completion of ${two.number}` })
      await expect(refused).toContainText('Checked the west entrance')
      await expect(refused).toContainText('no longer yours to complete')
      await refused.getByRole('button', { name: 'Dismiss' }).click()
      const after = await records(page), kinds = (visitId: string) => after.captures.filter((x: any) => x.visitId === visitId).map((x: any) => x.kind).sort()
      expect(kinds(v1.id)).toEqual(['arrival', 'checklist', 'checklist', 'completion', 'form', 'photo'])
      const submitted = after.captures.filter((x: any) => x.visitId === v1.id)
      expect(submitted.every((x: any) => x.jobId === one.id && !x.late)).toBe(true)
      expect(submitted.filter((x: any) => x.kind === 'form').map((x: any) => x.id)).toEqual([formAttempts[0]])
      expect(submitted.find((x: any) => x.kind === 'form').answers).toContainEqual(expect.objectContaining({ label: 'Suction pressure', value: '124' }))
      expect(after.visits.find((v: any) => v.id === v1.id).status).toBe('completed')
      expect(kinds(v2.id)).toEqual(['arrival', 'note'])
      expect(after.visits.find((v: any) => v.id === v2.id).lateEvidence.filter((x: any) => !x.reviewed)).toHaveLength(2)
      const late = after.captures.filter((x: any) => x.visitId === v2.id)
      expect(late.every((x: any) => x.jobId === two.id && x.late)).toBe(true)
      expect(after.visits.find((v: any) => v.id === v2.id).lateEvidence.map((x: any) => x.captureId).sort()).toEqual(late.map((x: any) => x.id).sort())
      await gotoHarness(page, `${origin}/app#dispatch`)
      await expect(page.getByRole('region', { name: 'Late evidence to review' })).toContainText(two.number)
      await page.getByRole('button', { name: new RegExp(`^${two.number} Offline day two, `) }).click()
      await expect(page.getByText('2 field items arrived after this visit changed.')).toBeVisible()
      await expect(page.getByText(/Gate locked; waited for the tenant/)).toBeVisible()
      await expect(page.getByText('Marking these items reviewed does not complete the visit or the job.')).toBeVisible()
      await send(page, page.getByRole('button', { name: 'Mark reviewed' }))
      const reviewed = await records(page)
      const kept = reviewed.visits.find((v: any) => v.id === v2.id)
      expect(kept.lateEvidence.filter((x: any) => x.reviewed)).toHaveLength(2)
      expect(kept).toMatchObject({ status: 'booked', arrival: null, completion: null })
      expect(reviewed.jobs.find((j: any) => j.id === two.id).status).toBe('open')
      await expect(page.getByRole('region', { name: 'Late evidence to review' }).getByText(two.number)).toHaveCount(0)
      await page.getByText('Reviewed field items (2)').click()
      await expect(page.getByText(/Gate locked; waited for the tenant/)).toBeVisible()

      await test.step('FIELD-001 a return to the same hours keeps older phone evidence separate from a new arrival', async () => {
        const returned = await command('visit.change', { visitId: kept.id, version: kept.version, technicianId: techId, reason: 'Original technician available again', acknowledge: ['evidence'] })
        expect(returned.assignments).toHaveLength(3)
        expect(returned.local).toEqual(v2.local)
        // Submit the two older command shapes through the technician's
        // own session. Inspect the server decisions independently of the UI.
        const field = async (type: string, payload: object) => phone.request.post(`${origin}/api/glove/commands`, {
          headers: { origin }, data: { commandId: crypto.randomUUID(), type, payload: { visitId: v2.id, deviceTime: v2.startAt, ...payload } },
        })
        const arrival = await field('visit.arrive', {})
        expect(await arrival.json()).toMatchObject({ ok: true, result: { late: true } })
        const note = await field('visit.capture', { kind: 'note', text: 'Inspect the side gate', bookedFor: v2.local })
        expect(await note.json()).toMatchObject({ ok: true, result: { late: true } })
        await gotoHarness(phone, `${origin}/app?job=${two.id}`)
        await expect(phone.getByText(/Your arrival was saved for review only. Check with dispatch/)).toBeVisible()
        await expect(phone.getByRole('button', { name: 'Complete visit' })).toBeDisabled()
        await reloadHarness(page)
        await page.getByRole('button', { name: new RegExp(`^${two.number} Offline day two, `) }).click()
        const pending = page.locator('.visit-panel .problem.late')
        await expect(pending).toContainText('Current visit booked · Booking revision 3')
        await expect(pending).toContainText('Arrival kept as evidence only')
        await expect(pending).toContainText('Original booking unknown')
        await expect(pending).toContainText('Inspect the side gate')
        await expect(pending).toContainText('Booking revision unknown')
        await send(page, pending.getByRole('button', { name: 'Mark reviewed' }))
        await gotoHarness(phone, `${origin}/app?job=${two.id}`)
        await expect(phone.getByText('Late evidence reviewed by dispatch')).toBeVisible()
        await expect(phone.getByText(/Your arrival was saved for review only/)).toHaveCount(0)
        await expect(phone.getByRole('button', { name: 'Complete visit' })).toBeDisabled()
        await phone.getByRole('button', { name: 'Record arrival' }).click()
        await expect(phone.getByText(/Arrival recorded at/)).toBeVisible()
        const refusal = await field('visit.complete', { summary: 'Earlier stop', jobComplete: false, signoff: { absentReason: 'Gate locked' } })
        expect(refusal.status()).toBe(409)
        expect(await refusal.json()).toMatchObject({ ok: false, error: { code: 'VISIT_MOVED' } })
        const current = await records(page), live = current.visits.find((v: any) => v.id === v2.id)
        expect(live).toMatchObject({ status: 'arrived', completion: null })
        expect(current.captures.find((c: any) => c.id === live.arrival.captureId)).toMatchObject({ late: false, bookedFor: { revision: 3 } })
        expect(live.lateEvidence.filter((x: any) => x.reviewed)).toHaveLength(4)
        expect(current.jobs.find((j: any) => j.id === two.id).status).toBe('open')
      })
    }
    // FIELD-004 (1440 and 390): the push service fake on this computer receives what Glove sends and hands it to the phone's service worker.
    {
      const pushed: { authorization: string; encoding: string; body: Buffer }[] = []
      const service = createServer((req, res) => { const chunks: Buffer[] = []; req.on('data', c => chunks.push(c)); req.on('end', () => { pushed.push({ authorization: String(req.headers.authorization), encoding: String(req.headers['content-encoding']), body: Buffer.concat(chunks) }); res.writeHead(201).end() }) })
      await new Promise<void>(resolve => service.listen(0, '127.0.0.1', resolve))
      // The headless shell refuses notifications, so this phone is Playwright's own Chromium in its new headless mode.
      // Keep headless notifications in Chromium's own notification center,
      // where enumeration does not depend on a desktop notification daemon.
      const pushBrowser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : { channel: 'chromium' }), headless: true, args: ['--use-mock-keychain', '--password-store=basic', '--no-sandbox', '--disable-features=NativeNotifications'] })
      try {
        const { context: pushContext, phone: pushPhone } = await signInPersona(pushBrowser, persona, width, key)
        const device = await phoneKeys(), endpoint = `http://127.0.0.1:${(service.address() as any).port}/push/${tag}`
        const notifications = pushPhone.getByRole('region', { name: 'Notifications' })
        const pngSize = async (path: string) => { const r = await pushContext.request.get(`${origin}${path}`); expect(r.status(), path).toBe(200); expect(r.headers()['content-type'], path).toContain('image/png'); const b = await r.body(); return [b.readUInt32BE(16), b.readUInt32BE(20)] }
        // The records the phone's visit needs: a photo question on the service's form and a model connection (the nameplate card needs one; it is never called here).
        const s1 = await records(page), techId = s1.technicians.find((t: any) => t.name === techName).id, serviceId = s1.services.find((x: any) => x.code === code).id
        const harbour = s1.customers.find((c: any) => c.name === customer), site = s1.sites.find((x: any) => x.address === siteA)
        const photoForm = `Condenser ${tag}`, photoQuestion = `Condenser photo ${tag}`
        await command('form.save', { name: photoForm, serviceIds: [serviceId], questions: [{ type: 'photo', label: photoQuestion, required: false }] })
        await command('model.connect', { url: 'https://models.example.test/v1', model: 'synthetic-glove-233', key: 'synthetic-glove-234' })
        const accepted = async (customerId: string, siteId: string, title: string) => {
          const q = await command('quote.draft', { customerId, siteId, title, lines: [{ description: 'Split system service', quantity: '1', unitPrice: '189.00', serviceId }] })
          const a = await command('quote.approve', { quoteId: q.id, version: q.version, revision: 1 })
          await command('quote.accept', { quoteId: q.id, version: a.version, revision: 1, method: 'phone', customerName: 'Dr Mei Lin' })
          return command('job.create', { quoteId: q.id })
        }
        // The desk's dispatch commands: a schedule conflict (the crew drag at 1440 leaves tomorrow's 7 am taken) is reviewed and acknowledged, as the board does.
        const dispatch = async (type: string, payload: object) => {
          const post = async (acknowledge: string[]): Promise<any> => (await page.request.post(`${origin}/api/glove/commands`, { data: { commandId: crypto.randomUUID(), type, payload: { ...payload, acknowledge } }, headers: { origin } })).json()
          let body = await post([])
          if (!body.ok && body.error.code === 'CONFLICT_REVIEW') body = await post(body.error.details.conflicts.map((x: any) => x.code))
          expect(body.ok, JSON.stringify(body.error ?? {})).toBe(true)
          return body.result
        }
        const tomorrow = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
        let pushJob: any, publicKey = '', registrationId = ''
        const worker = await pushContext.newCDPSession(pushPhone)
        const cdp = await pushContext.newCDPSession(pushPhone)
        const backgroundWorker = () => pushContext.serviceWorkers().find(w => w.url() === `${origin}/glove-sw.js`)
        // Chromium forgets a notice when a page asks for the list while that notice is still being shown.
        // So each delivery waits until Glove's own worker has shown it, and only then is the list read.
        const deliver = async (data: string) => {
          const background = backgroundWorker() ?? await pushContext.waitForEvent('serviceworker', { predicate: w => w.url() === `${origin}/glove-sw.js` })
          const count = () => background.evaluate(() => (globalThis as any).noticesShown as number)
          await background.evaluate(() => {
            const scope = globalThis as any
            if (scope.noticesShown !== undefined) return
            const show = scope.registration.showNotification.bind(scope.registration)
            scope.noticesShown = 0
            scope.registration.showNotification = async (...notice: unknown[]) => { await show(...notice); scope.noticesShown++ }
          })
          const before = await count()
          await worker.send('ServiceWorker.deliverPushMessage', { origin, registrationId, data })
          await expect.poll(count).toBe(before + 1)
        }
        const shown = () => pushPhone.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => [n.title, n.body, n.data?.jobId]))

        await test.step('FIELD-004 point 1: the phone reads the manifest with no installability errors, turns on notifications, and the dispatcher\'s move shows as exactly that notification', async () => {
          await gotoHarness(page, `${origin}/app#team`)
          await send(page, page.getByRole('button', { name: 'Turn on phone notifications' }))
          publicKey = (await records(page)).business[0].webPush.publicKey
          // The subscription the push service hands this phone, with the test's keys (headless Chromium has no push service).
          await pushContext.grantPermissions(['notifications'], { origin })
          await pushContext.addInitScript(({ endpoint, keys }) => {
            const subscription = { endpoint, expirationTime: null, options: null, getKey: () => null, toJSON: () => ({ endpoint, expirationTime: null, keys }), unsubscribe: async () => { localStorage.removeItem('test.push'); return true } }
            PushManager.prototype.subscribe = async function (options?: PushSubscriptionOptionsInit) { localStorage.setItem('test.push', btoa(String.fromCharCode(...new Uint8Array(options!.applicationServerKey as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')); return subscription as unknown as PushSubscription }
            PushManager.prototype.getSubscription = async function () { return (localStorage.getItem('test.push') ? subscription : null) as unknown as PushSubscription }
          }, { endpoint, keys: device.keys })
          await gotoHarness(pushPhone, `${origin}/app`)
          // Installable: the manifest Chromium reads, with no installability errors but the test profile's own incognito one.
          const manifest = await cdp.send('Page.getAppManifest')
          expect(manifest.url).toBe(`${origin}/manifest.webmanifest`)
          expect(JSON.parse(manifest.data!)).toMatchObject({ name: 'Glove', start_url: '/app', display: 'standalone' })
          await expect.poll(async () => (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map(e => e.errorId).filter(id => id !== 'in-incognito')).toEqual([])
          await notifications.getByRole('button', { name: 'Turn on notifications' }).click()
          await expect(notifications.getByRole('status')).toHaveText('On for this phone: new, moved and canceled visits.')
          expect(await pushPhone.evaluate(() => localStorage.getItem('test.push'))).toBe(publicKey)
          // The dispatcher books tomorrow's visit for this technician, then moves it.
          pushJob = await accepted(harbour.id, site.id, 'Push visit')
          const booked = await dispatch('visit.book', { jobId: pushJob.id, technicianId: techId, date: tomorrow, start: '07:00', end: '08:00' })
          await dispatch('visit.change', { visitId: booked.id, version: booked.version, start: '07:30', end: '08:30', reason: 'Customer asked for later' })
          expect(pushed).toHaveLength(2)
          const messages = await Promise.all(pushed.map(async p => ({ ...JSON.parse(await decrypt(p.body, device)), key: (await vapid(p.authorization)).k, encoding: p.encoding })))
          expect(messages).toEqual([{ title: 'Glove', body: 'New visit on your schedule', jobId: pushJob.id, key: publicKey, encoding: 'aes128gcm' }, { title: 'Glove', body: 'Visit moved', jobId: pushJob.id, key: publicKey, encoding: 'aes128gcm' }])
          // The push service delivers the move to the phone's service worker, which shows the notification.
          // Attach to the actual background before delivering the network-edge fake.
          // A registration announcement alone does not acknowledge receipt of a push.
          const background = backgroundWorker() ?? await pushContext.waitForEvent('serviceworker', { predicate: w => w.url() === `${origin}/glove-sw.js` })
          await background.evaluate(() => {
            const scope = globalThis as any
            scope.syntheticGlovePush = null
            scope.addEventListener('push', (event: any) => { scope.syntheticGlovePush = event.data?.text() ?? '' }, { once: true })
          })
          const registration = new Promise<string>(resolve => worker.on('ServiceWorker.workerRegistrationUpdated', e => { const r = e.registrations.find(x => x.scopeURL === `${origin}/` && !x.isDeleted); if (r) resolve(r.registrationId) }))
          await worker.send('ServiceWorker.enable')
          registrationId = await registration
          const payload = await decrypt(pushed[1].body, device)
          await deliver(payload)
          await expect.poll(() => background.evaluate(() => (globalThis as any).syntheticGlovePush)).toBe(payload)
          await expect.poll(shown).toEqual([['Glove', 'Visit moved', pushJob.id]])
          await reloadHarness(pushPhone)
          await expect(notifications.getByText(/^Handed to the push service · /)).toBeVisible()
        })

        await test.step('FIELD-004 point 2: the app installs from its manifest (Glove, /app, standalone, 192 and 512 px icons) and carries the tags iPhone reads', async () => {
          const manifest = JSON.parse((await cdp.send('Page.getAppManifest')).data!)
          expect(manifest).toMatchObject({ name: 'Glove', short_name: 'Glove', id: '/app', start_url: '/app', scope: '/', display: 'standalone' })
          expect(manifest.icons.map((i: any) => [i.sizes, i.type, i.src])).toEqual([['192x192', 'image/png', '/brand/icon-192.png'], ['512x512', 'image/png', '/brand/icon-512.png']])
          expect(await pngSize('/brand/icon-192.png')).toEqual([192, 192])
          expect(await pngSize('/brand/icon-512.png')).toEqual([512, 512])
          await expect(pushPhone.locator('link[rel=manifest]')).toHaveAttribute('href', '/manifest.webmanifest')
          await expect(pushPhone.locator('link[rel=apple-touch-icon]')).toHaveAttribute('href', '/apple-touch-icon.png')
          expect((await pngSize('/apple-touch-icon.png'))[0]).toBeGreaterThanOrEqual(180)
          await expect(pushPhone.locator('meta[name=apple-mobile-web-app-capable]')).toHaveAttribute('content', 'yes')
          await expect(pushPhone.locator('meta[name=apple-mobile-web-app-title]')).toHaveAttribute('content', 'Glove')
        })

        await test.step('FIELD-004 point 3: every field photo input on the phone (visit photo, form photo question, unit photo, nameplate and receipt photo) opens the rear camera', async () => {
          await gotoHarness(pushPhone, `${origin}/app?job=${pushJob.id}`)
          await expect(pushPhone.getByRole('heading', { name: `${pushJob.number} · Push visit` })).toBeVisible()
          await pushPhone.getByRole('region', { name: 'Equipment' }).getByRole('button', { name: 'New equipment' }).click()
          const inputs = [
            pushPhone.getByRole('region', { name: 'Photos' }).locator('input[type=file]'),
            pushPhone.getByRole('region', { name: photoForm }).getByLabel(photoQuestion, { exact: true }),
            pushPhone.getByRole('region', { name: 'Equipment' }).locator('input[type=file]'),
            pushPhone.getByRole('region', { name: 'Nameplate' }).locator('input[type=file]'),
            pushPhone.getByRole('region', { name: 'Expenses' }).locator('input[type=file]'),
          ]
          for (const input of inputs) { await expect(input).toHaveAttribute('type', 'file'); await expect(input).toHaveAttribute('capture', 'environment'); await expect(input).toHaveAttribute('accept', 'image/*') }
          // These five are all the field photo inputs on the visit (the technician's own portrait upload on this screen is a profile photo, not a field photo).
          const field = pushPhone.locator('input[type=file][accept="image/*"]')
          await expect(field).toHaveCount(5)
          for (let i = 0; i < 5; i++) await expect(field.nth(i)).toHaveAttribute('capture', 'environment')
          await shot(pushPhone, width, 'technician-push')
        })

        const { plusJob, plusPhone, booked: secondVisit } = await test.step('Book another visit for the closed app and international phone checks', async () => {
          const plusPhone = `+1 (917) 555-${String((Number(phone4) + 1111) % 9000 + 1000)}`, plusSite = `9 Lighthouse Rd, Balmain NSW 2041 (${tag})`
          const plusCustomer = await command('customer.save', { name: `Lakeview Plumbing ${tag}`, phone: plusPhone })
          const plusAt = await command('site.save', { customerId: plusCustomer.id, address: plusSite })
          const plusJob = await accepted(plusCustomer.id, plusAt.id, 'Plus one visit')
          const booked = await dispatch('visit.book', { jobId: plusJob.id, technicianId: techId, date: tomorrow, start: '09:00', end: '10:00' })
          return { plusJob, plusPhone, booked }
        })

        await test.step('FIELD-004 point 4: tapping the shown notification (notificationclick for the real notification inside its service worker) lands the open signed-in app on that job\'s visit', async () => {
          // The open app is on the visit list; a fresh delivery replaces the notification the job's tag holds, then it is tapped.
          await gotoHarness(pushPhone, `${origin}/app`)
          await expect(notifications.getByRole('status')).toHaveText('On for this phone: new, moved and canceled visits.')
          await deliver(await decrypt(pushed[1].body, device))
          await expect.poll(shown).toEqual([['Glove', 'Visit moved', pushJob.id]])
          expect(backgroundWorker(), 'the phone\'s service worker').toBeTruthy()
          // Chromium has no way to press a notification without a person, so the event is built for the real Notification and dispatched in the worker.
          const tap = () => backgroundWorker()!.evaluate(async () => {
            const scope = globalThis as any
            const [notification] = await scope.registration.getNotifications()
            const waits: Promise<unknown>[] = []
            const event = new scope.NotificationEvent('notificationclick', { notification })
            const wait = event.waitUntil.bind(event)
            event.waitUntil = (p: Promise<unknown>) => { waits.push(p); try { wait(p) } catch { /* a constructed event is not active */ } }
            scope.dispatchEvent(event)
            return Promise.all(waits).then(() => 'handler finished', (e: Error) => `handler refused: ${e.name}`)
          })
          const openOutcome = await tap()
          await expect(pushPhone).toHaveURL(`${origin}/app?job=${pushJob.id}`)
          await expect(pushPhone.getByRole('heading', { name: `${pushJob.number} · Push visit` })).toBeVisible()
          await expect.poll(shown).toEqual([])
          // Closing the first notification and immediately replaying its tag races Chromium's
          // dismissal. Move a different booked visit so the closed-app tap has its own notification.
          const beforeMove = pushed.length
          await dispatch('visit.change', { visitId: secondVisit.id, version: secondVisit.version, start: '09:30', end: '10:30', reason: 'Later arrival' })
          expect(pushed).toHaveLength(beforeMove + 1)
          await deliver(await decrypt(pushed[beforeMove].body, device))
          await expect.poll(shown).toEqual([['Glove', 'Visit moved', plusJob.id]])
          // Chromium cannot supply a person's tap to openWindow. Record its outcome.
          const closedApp = await pushContext.newPage()
          await pushPhone.close()
          const opened = pushContext.waitForEvent('page', { timeout: 4000 }).then(p => p.url(), () => 'no window opened')
          const outcome = await tap()
          const recorded = `open app: ${openOutcome}; closed app, notificationclick without a person's tap: ${outcome}; ${await opened}`
          test.info().annotations.push({ type: 'FIELD-004 point 4', description: recorded })
          console.log(`FIELD-004 point 4 (${width}) ${recorded}`)
          await closedApp.close()
        })

        await test.step('FIELD-004 point 5: Call customer carries the stored phone\'s digits with its leading + and Navigate to site opens Google Maps directions to the exact site address', async () => {
          const visitPage = await pushContext.newPage()
          await gotoHarness(visitPage, `${origin}/app?job=${pushJob.id}`)
          await expect(visitPage.getByRole('link', { name: 'Call customer' })).toHaveAttribute('href', `tel:212555${phone4}`)
          await gotoHarness(visitPage, `${origin}/app?job=${plusJob.id}`)
          await expect(visitPage.getByRole('heading', { name: `${plusJob.number} · Plus one visit` })).toBeVisible()
          await expect(visitPage.getByRole('link', { name: 'Call customer' })).toHaveAttribute('href', `tel:+${plusPhone.replace(/\D/g, '')}`)
          await gotoHarness(visitPage, `${origin}/app?job=${pushJob.id}`)
          const maps = visitPage.getByRole('group', { name: 'Directions to the site' }).getByRole('link', { name: 'Google Maps' })
          await expect(maps).toHaveAttribute('href', `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(siteA)}&travelmode=driving`)
          // The link opens in the maps app or a new tab; this computer answers the Google page itself.
          await pushContext.route('https://www.google.com/maps/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Maps</title>' }))
          const [directions] = await Promise.all([visitPage.waitForEvent('popup'), maps.click()])
          await directions.waitForLoadState()
          const opened = new URL(directions.url())
          expect([opened.origin + opened.pathname, opened.searchParams.get('api'), opened.searchParams.get('destination'), opened.searchParams.get('travelmode')]).toEqual(['https://www.google.com/maps/dir/', '1', siteA, 'driving'])
          await visitPage.close()
        })

        await test.step('FIELD-004 point 2: an iPhone browser that cannot show pushes is told they need Glove on its Home Screen and iOS 16.4 or later', async () => {
          const iphone = await pushBrowser.newContext({ viewport: { width, height: 900 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' })
          await iphone.addInitScript(() => { delete (window as any).PushManager })
          const iphonePage = await iphone.newPage()
          await iphonePage.request.post(`${origin}/__dev/key`, { data: { key }, headers: { origin } })
          await gotoHarness(iphonePage, `${origin}/auth/dev/enter?as=${persona}&returnTo=%2Fapp`)
          await iphonePage.waitForURL(url => url.pathname === '/app')
          const notice = iphonePage.getByRole('region', { name: 'Notifications' })
          await expect(notice).toContainText('Glove is added to its Home Screen')
          await expect(notice).toContainText('iOS 16.4 or later')
          await expect(notice.getByRole('button', { name: 'Turn on notifications' })).toHaveCount(0)
          await iphone.close()
        })
        // Turning notifications off deletes the key and every phone's subscription, so the next width starts clean.
        await command('push.setup', { off: true })
      } finally { await pushBrowser.close(); await new Promise(resolve => service.close(resolve)) }
    }
    if (width === 390) {
      // Back to the 1 pm visit, whose job timer is still running.
      await phone.getByRole('button', { name: '‹ Your visits' }).click()
      await expect(phone.getByRole('heading', { name: 'Your visits', exact: true })).toBeInViewport()
      await phone.getByRole('button', { name: / 1:00 PM – 2:00 PM/ }).click()
      await expect(phone.getByRole('button', { name: '‹ Your visits' })).toBeInViewport()
    }
    expect(await checkToday(page, null)).toContain(techName)
    await phone.getByRole('button', { name: 'Stop timer' }).click()
    await expect(timerStatus).toHaveText('No timer running on this visit')
    await phone.getByRole('button', { name: '‹ Your visits' }).click()
    await phone.getByRole('button', { name: 'Clock out' }).click()
    await expect(clockStatus).toHaveText(/^Off the clock/)
    await sent()
    await expect(phone.getByRole('region', { name: vanName }).getByText(`Low: ${material} (1 each)`)).toBeVisible()
    await closeHarnessContext(phoneContext)

    // The job record: evidence, sign-off and timeline.
    await gotoHarness(page, `${origin}/app#jobs`)
    await page.locator('tr').filter({ hasText: customer }).filter({ hasText: 'Split system service' }).getByRole('button').click()
    await expect(page.getByRole('heading', { name: 'Field evidence' })).toBeVisible()
    await expect(page.getByRole('img', { name: 'Signature of Dr Mei Lin' })).toBeVisible()
    await expect(page.getByText('Suction pressure: 152 psi — out of range 110–140 psi')).toBeVisible()
    await expect(page.getByText(/completed the visit — signed off by Dr Mei Lin/)).toBeVisible()
    await shot(page, width, 'jobs')
    await checkJobTime(page, 'Split system service', customer)
    // COST-001: the second job's time, and a desk correction that keeps the phone's original.
    await page.locator('tr').filter({ hasText: customer }).filter({ hasText: 'Second unit check' }).getByRole('button').click()
    const { entries, hhmm, zone: jobZone } = await checkJobTime(page, 'Second unit check', customer)
    const onJob = entries.find((x: any) => x.kind === 'job'), corrected = new Date(Date.parse(onJob.startAt) + 45 * 60_000).toISOString()
    const timeRow = page.getByRole('region', { name: 'Time on this job' }).locator('li').filter({ hasText: 'On the job ·' })
    await timeRow.getByRole('button', { name: 'Correct' }).click()
    await timeRow.getByLabel('End date', { exact: true }).fill(new Intl.DateTimeFormat('en-CA', { timeZone: jobZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(corrected)))
    await timeRow.getByLabel('End time', { exact: true }).fill(hhmm(corrected))
    await timeRow.getByLabel('Reason for the correction', { exact: true }).fill('Timer stopped late; left site after 45 minutes')
    await send(page, timeRow.getByRole('button', { name: 'Save correction' }))
    await expect(timeRow.getByText(`On the job · ${techName} · ${ampm(hhmm(onJob.startAt))} – ${ampm(hhmm(corrected))} · 45 min`)).toBeVisible()
    await expect(timeRow.getByText(`Original from the phone: ${ampm(hhmm(onJob.startAt))} – ${ampm(hhmm(onJob.endAt))}`)).toBeVisible()
    await expect(timeRow.getByText(/^Corrected by .*: Timer stopped late; left site after 45 minutes/)).toBeVisible()
    const kept = (await records(page)).times.find((x: any) => x.id === onJob.id)
    expect(kept.original).toEqual({ startAt: onJob.startAt, endAt: onJob.endAt })
    await shot(page, width, 'job-time')
    // COST-004: the job's estimate and actual, from the cost door.
    const costed = (await (await page.request.get(`${origin}/api/glove/jobs/${onJob.jobId}/cost`)).json()).costing
    const costing = page.getByRole('region', { name: 'Estimate and actual' })
    for (const [label, value] of [['Revenue before tax', costed.revenue], ['Estimated cost', costed.estimate.cost], ['Actual cost', costed.actual.cost]]) await expect(costing.getByRole('row', { name: `${label} ${dollars(cents(value))}` })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Job costing' })).toBeVisible()
    await gotoHarness(page, `${origin}/app#stock`)
    await expect(vanPanel.locator('li').filter({ hasText: material }).getByText('1 each (par 2)')).toBeVisible()
    await expect(vanPanel.locator('li').filter({ hasText: material }).getByText('Low', { exact: true })).toBeVisible()
    await shot(page, width, 'stock')
    expect(await checkToday(page, customer, 'Completed')).not.toContain(techName)
    await shot(page, width, 'today')

    // Invoice: prepare, approve, export once.
    await gotoHarness(page, `${origin}/app#invoices`)
    // The technician's free-text material is not in the price book: the office prices it.
    const ready = page.locator('li').filter({ hasText: customer })
    await send(page, ready.getByRole('button', { name: 'Prepare invoice' }), false)
    await ready.getByLabel('Unit price', { exact: true }).last().fill('95.00')
    await send(page, ready.getByRole('button', { name: 'Prepare invoice with these lines' }))
    await page.locator('tr').filter({ hasText: customer }).getByRole('button').click()
    // The business customer requires a purchase-order number before approval.
    await page.getByLabel('Purchase-order number', { exact: true }).fill(`PO-${tag}`)
    await send(page, page.getByRole('button', { name: /^Approve revision 1 at/ }))
    await expect(page.getByText(`Purchase order PO-${tag}`)).toBeVisible()
    await send(page, page.getByRole('button', { name: /^Export \d+ approved$/ }))
    await expect(page.getByRole('link', { name: 'Download CSV' }).first()).toBeVisible()
    await shot(page, width, 'invoices')
    await checkToday(page, customer, 'Invoiced')

    // CUST-001: find the customer by a phone fragment and by a street, then each property's history.
    await gotoHarness(page, `${origin}/app#customers`)
    const search = page.getByLabel('Search customers', { exact: true })
    await search.fill(`555-${phone4}`)
    await expect(page.locator('tr').filter({ hasText: customer })).toBeVisible()
    await search.fill(`Wharf Rd, Birchgrove NSW 2041 (${tag}`)
    await expect(page.locator('tr').filter({ hasText: customer })).toBeVisible()
    await search.fill(`No such street ${tag}`)
    await expect(page.getByText('No customer matches')).toBeVisible()
    await search.fill('Wharf Rd')
    await page.locator('tr').filter({ hasText: customer }).getByRole('button').click()
    const details = panel(page, customer)
    await expect(details.getByLabel('Billing contact', { exact: true })).toHaveValue('Ravi Patel')
    await expect(details.getByLabel('Accounts-payable email', { exact: true })).toHaveValue(`ap-${tag}@harbourview.example`)
    // MONEY-002: billing and service addresses stay apart through an edit and the customer export.
    await details.getByLabel('Contact person', { exact: true }).fill('Dr Mei Lin DDS')
    await send(page, details.getByRole('button', { name: 'Save changes' }))
    await expect(panel(page, customer).getByLabel('Billing address', { exact: true })).toHaveValue(`PO Box ${phone4}, Balmain NSW 2041`)
    const exported = await (await page.request.get(`${origin}/api/glove/customers.csv`)).text()
    const rows = exported.trim().split('\n').map(r => r.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')))
    const [head, mine] = [rows[0], rows.filter(r => r.includes(customer))]
    expect(mine.map(r => [r[head.indexOf('Billing address')], r[head.indexOf('Site address')]])).toEqual([[`PO Box ${phone4}, Balmain NSW 2041`, siteA], [`PO Box ${phone4}, Balmain NSW 2041`, siteB]])
    const sites = panel(page, 'Sites')
    await expect(sites.getByText('Site contact: Jo Front Desk')).toBeVisible()
    await expect(sites.getByText('Site contact: Sam Practice Manager')).toBeVisible()
    await sites.getByRole('button', { name: `History at ${siteA}` }).click()
    let history = page.getByRole('region', { name: `History at ${siteA}` })
    for (const entry of ['Request (phone): Surgery 2 split system blowing warm air', 'Split system service', 'Isolate power: done', 'Photo', 'Filters heavily clogged', 'Completed: Cleaned filters and coil', 'INV-', 'AC condenser Trane']) await expect(history.getByText(entry).first()).toBeVisible()
    await expect(history.getByText(/^request \(inbound, phone, .+\): Surgery 2 split system blowing warm air/)).toBeVisible()
    await shot(page, width, 'customer-history')
    await sites.getByRole('button', { name: `History at ${siteB}` }).click()
    history = page.getByRole('region', { name: `History at ${siteB}` })
    await expect(history.getByText('Furnace Carrier')).toBeVisible()
    await expect(history.getByText('Split system service')).toHaveCount(0)

    // BOOK-005: a service call straight from the customer record, with a price-book fee line and no quote.
    const call = page.getByRole('form', { name: 'New service call' })
    await call.getByLabel('Service call site', { exact: true }).selectOption({ label: siteB })
    await call.getByLabel('What the call is for', { exact: true }).fill('Water heater leaking')
    await call.getByRole('button', { name: 'Add a fee line' }).click()
    await call.getByLabel('From the price book', { exact: true }).selectOption({ label: `${code} · Split system service` })
    await send(page, call.getByRole('button', { name: 'Create service call' }))
    await page.waitForURL(url => url.hash.startsWith('#jobs/'))
    await expect(page.getByRole('heading', { name: /· Water heater leaking$/ })).toBeVisible()
    await expect(page.getByText('Service call without a quote · prices are approved on its invoice')).toBeVisible()
    await expect(page.getByText(/created as a service call without a quote by .* with Split system service; no price is approved until its invoice is/)).toBeVisible()
    await shot(page, width, 'service-call')

    // Move in from ServiceM8: preview, then commit exactly that preview.
    await gotoHarness(page, `${origin}/app#move-in`)
    const files = await Promise.all(['company', 'companycontact', 'staff', 'job', 'jobactivity', 'jobmaterial', 'attachment'].map(async kind => ({ name: `${kind}.json`, mimeType: 'application/json', buffer: await readFile(`${fixture}${kind}.json`) })))
    await page.getByLabel('Export files', { exact: true }).setInputFiles(files)
    await send(page, page.getByRole('button', { name: 'Preview', exact: true }))
    await expect(page.getByRole('heading', { name: /Attachments not included/ }).first()).toBeVisible()
    await send(page, page.getByRole('button', { name: 'Commit exactly this preview' }))
    await expect(page.getByText('Committed').first()).toBeVisible()
    await shot(page, width, 'move-in')

    await gotoHarness(page, `${origin}/app#activity`)
    await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible()
    await shot(page, width, 'activity')
    await checkPropertyHistories(page, width)
    await desk.close()
  }
})


test('COST-001 / COST-002, COST-006, COST-007 a technician clocks their first shift before any visit is assigned at 1440 and 390', async ({ browser }) => {
  // @ts-expect-error Production Worker with native sessions and D1; no product mocks.
  const { installation, business, acceptedQuote } = await import('../api/harness.mjs')
  const h = await installation({ at: '2026-11-05T12:00:00.000Z' })
  try {
    const b = await business(h)
    const localDay = '2026-11-05'
    const monday = new Date(`${localDay}T00:00:00Z`)
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
    const currentWeek = monday.toISOString().slice(0, 10)
    const context = await browser.newContext(), page = await context.newPage()
    let as = h.owner(), offline = false, loseNext = false
    const transmitted: any[] = []
    try {
      await page.clock.setFixedTime(new Date('2026-11-05T12:00:00.000Z'))
      if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
      await gotoHarness(page, process.env.GLOVE_OPEN)
      await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
      if (new URL(page.url()).pathname === '/setup') {
        await page.getByRole('checkbox').check()
        await finishHarnessSetup(page)
      }
      const serve = async (route: HarnessRoute) => {
        const req = route.request(), url = new URL(req.url())
        if (offline) { await route.abort('internetdisconnected'); return }
        const body = req.postData() ? JSON.parse(req.postData()!) : undefined
        if (url.pathname.endsWith('/commands')) transmitted.push(body)
        const response = await h.request(url.pathname + url.search, { as, method: req.method(), ...(body ? { body } : {}) })
        // Drop only the transport answer after the real Worker has committed.
        if (loseNext && body?.type === 'timer.start') { loseNext = false; await route.abort('connectionreset'); return }
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      }
      await harnessRoute(page, `${origin}/api/glove/**`, serve)
      const ready = async (navigate: () => Promise<unknown>) => {
        const records = page.waitForResponse(r => r.url() === `${origin}/api/glove/state` && r.status() === 200)
        await navigate()
        await (await records).finished()
      }
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 })
        as = b.priyaPerson.cookie
        await ready(() => gotoHarness(page, `${origin}/app`))
        await ready(() => reloadHarness(page))
        await expect(page.getByText('No visits booked for you', { exact: true })).toBeVisible()
        await expect(page.getByText('Your sign-in is not linked to a technician yet', { exact: true })).toHaveCount(0)
        const time = page.getByRole('region', { name: 'Time', exact: true })
        await expect(time.getByRole('status')).toHaveText('Off the clock')
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await shot(page, width, 'first-shift-off-clock')
        await time.getByRole('button', { name: 'Clock in', exact: true }).click()
        await expect(time.getByRole('status')).toHaveText(/^On the clock since .*M$/)
        await ready(() => reloadHarness(page))
        await expect(time.getByRole('status')).toHaveText(/^On the clock since .*M$/)
        expect((await h.request(`/api/glove/timesheets?week=${currentWeek}`, { as }).then((r: Response) => r.json())).timesheets.map((x: any) => [x.technicianId, x.onTheClock])).toEqual([[b.priya.id, true]])
        await shot(page, width, 'first-shift-on-clock')
        await time.getByRole('button', { name: 'Clock out', exact: true }).click()
        await expect(time.getByRole('status')).toHaveText('Off the clock')
        await b.priyaPerson.run('clock.in', { deviceTime: `2026-11-0${width === 1440 ? 2 : 3}T08:00:00+11:00` })
        await b.priyaPerson.run('clock.out', { deviceTime: `2026-11-0${width === 1440 ? 2 : 3}T16:00:00+11:00` })
        as = h.owner()
        await ready(() => gotoHarness(page, `${origin}/app#reports`))
        await ready(() => reloadHarness(page))
        const sheets = page.getByRole('region', { name: 'Timesheets', exact: true })
        await sheets.getByLabel('Week of', { exact: true }).fill('2026-11-02')
        const row = sheets.getByRole('listitem', { name: 'Timesheet for Priya N.', exact: true })
        await expect(row).toContainText(`${width === 1440 ? '8.00' : '16.00'} h worked`)
        await expect(row).toContainText('Not approved')
        await row.scrollIntoViewIfNeeded()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await shot(page, width, 'first-shift-timesheet')
      }
      // Functional assertions at one width; the same changed screens are also
      // captured at phone width without registering a duplicate journey.
      await page.setViewportSize({ width: 1440, height: 1000 })
      const proof = async (name: string) => {
        await shot(page, 1440, name)
        await page.setViewportSize({ width: 390, height: 1000 })
        await shot(page, 390, name)
        await page.setViewportSize({ width: 1440, height: 1000 })
      }
      const jobs = []
      for (const [title, start, end] of [['Synthetic Glove timer first', '08:00', '09:00'], ['Synthetic Glove timer second', '10:00', '11:00']]) {
        const job = await b.dispatcher.run('job.create', { quoteId: (await acceptedQuote(h, b, title)).id })
        const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: localDay, start, end })
        jobs.push({ job, visit })
      }
      as = b.priyaPerson.cookie
      await ready(() => gotoHarness(page, `${origin}/app`))
      const clock = page.getByRole('region', { name: 'Time', exact: true })
      const timers = page.getByRole('region', { name: 'Timers', exact: true })
      const phoneAt = async (at: string) => page.clock.setFixedTime(new Date(at))
      const sent = async () => {
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('glove.outbox') ?? '[]').length)).toBe(0)
        await expect(page.getByText(/waiting to send|Sending/)).toHaveCount(0)
      }
      const dashboard = async (timer: any) => {
        const response = await h.request('/api/glove/dashboard')
        expect((await response.json()).onClock).toEqual({ count: timer === false ? 0 : 1, list: timer === false ? [] : [{ technicianId: b.priya.id, technician: 'Priya N.', since: '2026-11-04T21:00:00.000Z', timer }] })
      }
      await dashboard(false)
      await phoneAt('2026-11-04T21:00:00.000Z')
      await clock.getByRole('button', { name: 'Clock in', exact: true }).click()
      await sent()
      await dashboard(null)
      await proof('time-clocked-in')
      await page.getByRole('button', { name: new RegExp(jobs[0].job.number + ' · Synthetic Glove timer first') }).click()
      await phoneAt('2026-11-04T21:00:10.000Z')
      await timers.getByRole('button', { name: 'Start travel', exact: true }).click()
      await sent()
      await dashboard({ kind: 'travel', job: jobs[0].job.number })
      await phoneAt('2026-11-04T21:10:39.000Z')
      await timers.getByRole('button', { name: 'Start job timer', exact: true }).click()
      await sent()
      await dashboard({ kind: 'job', job: jobs[0].job.number })
      await page.getByRole('button', { name: 'Record arrival', exact: true }).click()
      await sent()
      for (const item of jobs[0].job.checklist.filter((x: any) => x.required)) {
        await page.getByLabel(item.label, { exact: true }).check()
        await sent()
      }
      await page.getByRole('button', { name: 'Complete visit', exact: true }).click()
      await page.getByLabel('Work done', { exact: true }).fill('Synthetic Glove first visit complete')
      await page.getByLabel('The customer is not here to sign', { exact: true }).check()
      await page.getByLabel('Why there is no sign-off', { exact: true }).fill('Customer away')
      await phoneAt('2026-11-04T21:31:09.000Z')
      await page.getByRole('button', { name: 'Save completion', exact: true }).click()
      await sent()
      await dashboard(null)
      await page.getByRole('button', { name: '‹ Your visits', exact: true }).click()
      await page.getByRole('button', { name: new RegExp(jobs[1].job.number + ' · Synthetic Glove timer second') }).click()
      const beforeOffline = await h.state()
      offline = true
      await context.setOffline(true)
      await phoneAt('2026-11-04T21:40:00.000Z')
      await timers.getByRole('button', { name: 'Start travel', exact: true }).click()
      await phoneAt('2026-11-04T21:50:30.000Z')
      await timers.getByRole('button', { name: 'Start job timer', exact: true }).click()
      await phoneAt('2026-11-04T21:51:59.000Z')
      await timers.getByRole('button', { name: 'Stop timer', exact: true }).click()
      await phoneAt('2026-11-04T21:52:00.000Z')
      await timers.getByRole('button', { name: 'Start job timer', exact: true }).click()
      await expect(timers.getByRole('status')).toHaveText('Job timer running since 8:52 AM')
      await proof('time-offline-timers')
      await page.getByRole('button', { name: '‹ Your visits', exact: true }).click()
      await phoneAt('2026-11-04T21:53:30.000Z')
      await clock.getByRole('button', { name: 'Clock out', exact: true }).click()
      await expect(clock.getByRole('status')).toHaveText('Off the clock · waiting to send')
      const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('glove.outbox') ?? '[]'))
      expect(queued.map((q: any) => [q.type, q.payload.kind, q.payload.deviceTime, q.actorId])).toEqual([
        ['timer.start', 'travel', '2026-11-04T21:40:00.000Z', b.priyaPerson.id],
        ['timer.start', 'job', '2026-11-04T21:50:30.000Z', b.priyaPerson.id],
        ['timer.stop', undefined, '2026-11-04T21:51:59.000Z', b.priyaPerson.id],
        ['timer.start', 'job', '2026-11-04T21:52:00.000Z', b.priyaPerson.id],
        ['clock.out', undefined, '2026-11-04T21:53:30.000Z', b.priyaPerson.id],
      ])
      expect(new Set(queued.map((q: any) => q.commandId)).size).toBe(5)
      expect(await h.state()).toEqual(beforeOffline)
      await dashboard(null)
      await proof('time-offline-clocked-out')
      offline = false
      loseNext = true
      await context.setOffline(false)
      await expect.poll(async () => (await h.state()).times.filter((x: any) => x.id === queued[0].commandId).length).toBe(1)
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('glove.outbox') ?? '[]').length)).toBe(5)
      await context.setOffline(true)
      await context.setOffline(false)
      await sent()
      await dashboard(false)
      expect(transmitted.filter(q => q.commandId === queued[0].commandId)).toEqual([queued[0], queued[0]].map(q => ({ commandId: q.commandId, type: q.type, payload: q.payload })))
      const kept = await h.state()
      const second = kept.times.filter((x: any) => x.jobId === jobs[1].job.id)
      expect(second.map((x: any) => [x.id, x.kind, x.startAt, x.endAt, x.startReceivedAt, x.endReceivedAt]).sort()).toEqual([
        [queued[0].commandId, 'travel', '2026-11-04T21:40:00.000Z', '2026-11-04T21:50:30.000Z', '2026-11-05T12:00:00.000Z', '2026-11-05T12:00:00.000Z'],
        [queued[1].commandId, 'job', '2026-11-04T21:50:30.000Z', '2026-11-04T21:51:59.000Z', '2026-11-05T12:00:00.000Z', '2026-11-05T12:00:00.000Z'],
        [queued[3].commandId, 'job', '2026-11-04T21:52:00.000Z', '2026-11-04T21:53:30.000Z', '2026-11-05T12:00:00.000Z', '2026-11-05T12:00:00.000Z'],
      ].sort())
      // Drain browser reads before replacing the Worker they dispatch to.
      await gotoHarness(page, 'about:blank')
      await unrouteHarness(page)
      await restartHarness(h)
      expect(await h.state()).toEqual(kept)
      await harnessRoute(page, `${origin}/api/glove/**`, serve)
      as = h.owner()
      await ready(() => gotoHarness(page, `${origin}/app#today`))
      await expect(page.getByRole('region', { name: 'On the clock', exact: true })).toContainText('0 technicians')
      await proof('time-desk-clock')
      for (const [i, travel, jobMinutes] of [[0, 10, 21], [1, 11, 3]]) {
        await ready(() => gotoHarness(page, `${origin}/app#jobs/${jobs[i].job.id}`))
        const time = page.getByRole('region', { name: 'Time on this job', exact: true })
        await expect(time.getByText(`Travel ${travel} min · On the job ${jobMinutes} min`, { exact: true })).toBeVisible()
        await proof(`time-job-${i + 1}`)
      }
      const row = page.getByRole('region', { name: 'Time on this job', exact: true }).getByRole('listitem').filter({ hasText: 'Travel ·' })
      await row.getByRole('button', { name: 'Correct', exact: true }).click()
      await row.getByLabel('End time', { exact: true }).fill('08:55')
      await row.getByLabel('Reason for the correction', { exact: true }).fill('Checked the synthetic work sheet')
      await send(page, row.getByRole('button', { name: 'Save correction', exact: true }))
      await expect(row.getByText('Original from the phone: 8:40 AM – 8:50 AM', { exact: true })).toBeVisible()
      await expect(page.getByText('Travel 15 min · On the job 3 min', { exact: true })).toBeVisible()
      await proof('time-corrected')
    } finally { await unrouteHarness(page); await closeHarnessContext(context) }
  } finally { await h.close() }
  await commissionDownloads(browser)
})


test('COST-004 uncosted estimate lines are named on the job at 1440 and 390', async ({ browser }) => {
  // @ts-expect-error Production Worker/native sessions/D1 fixture.
  const { installation, business } = await import('../api/harness.mjs')
  const h = await installation()
  try {
    const b = await business(h)
    const job = await h.command('job.create', { customerId: b.customer.id, siteId: b.site.id, title: 'Uncosted survey', lines: [{ description: 'Site survey without a cost', quantity: '1', unitPrice: '89.00' }, { description: 'Disposal without a cost', quantity: '2', unitPrice: '0.00' }] })
    const context = await browser.newContext(), page = await context.newPage()
    try {
      if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
      await gotoHarness(page, process.env.GLOVE_OPEN)
      await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
      if (new URL(page.url()).pathname === '/setup') {
        await page.getByRole('checkbox').check()
        await finishHarnessSetup(page)
      }
      await harnessRoute(page, `${origin}/api/glove/**`, async route => {
        const req = route.request(), url = new URL(req.url())
        const response = await h.request(url.pathname + url.search, { method: req.method(), ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      })
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 })
        await gotoHarness(page, `${origin}/app#jobs/${job.id}`)
        await reloadHarness(page)
        const panel = page.getByRole('region', { name: 'Estimate and actual', exact: true })
        await expect(panel.getByText('Site survey without a cost · quantity 1', { exact: true })).toBeVisible()
        await expect(panel.getByText('Disposal without a cost · quantity 2', { exact: true })).toBeVisible()
        await expect(panel.getByText('Estimated lines without a unit cost count at $0.00:', { exact: true })).toBeVisible()
        await expect(panel.getByRole('row', { name: 'Estimated cost $0.00', exact: true })).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await shot(page, width, 'uncosted-estimate-lines')
      }
    } finally { await unrouteHarness(page); await closeHarnessContext(context) }
  } finally { await h.close() }
})

test('DATA-001, DATA-005, DATA-006, DATA-007, DATA-008 the owner exports and explicitly erases a merged customer with durable outcomes at 1440 and 390', async ({ browser }) => {
  // @ts-expect-error Production Worker/native sessions/D1 fixture.
  const { installation, business } = await import('../api/harness.mjs')
  for (const width of [1440, 390]) {
    const h = await test.step('DATA-001 native privacy installation', () => installation())
    const context = await browser.newContext({ viewport: { width, height: 1000 } }), page = await context.newPage()
    try {
      const b = await test.step('DATA-001 independent native people and customer', () => business(h))
      const duplicate = await h.command('customer.save', { name: 'Synthetic merged identity', email: 'synthetic-glove-8@example.test' })
      await h.command('customer.merge', { survivorId: b.customer.id, mergedIds: [duplicate.id], versions: { [b.customer.id]: b.customer.version, [duplicate.id]: duplicate.version } })
      const staged = await h.command('import.stage', { format: 'csv', files: [{ name: 'synthetic-glove-26.csv', text: `ID,Name,Email,Address\n${b.customer.id},Harbourview Dental,accounts@harbourview.example,17 Synthetic Road\n,Synthetic Peer,synthetic-glove-27@example.test,18 Synthetic Road\n` }], mapping: { customerId: 'ID', name: 'Name', email: 'Email', siteAddress: 'Address' } })
      await h.command('import.commit', { batchId: staged.id, version: staged.version, fingerprint: staged.preview.fingerprint })
      if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
      await gotoHarness(page, process.env.GLOVE_OPEN)
      await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
      if (new URL(page.url()).pathname === '/setup') { await page.getByRole('checkbox').check(); await finishHarnessSetup(page) }
      await harnessRoute(context, `${origin}/api/glove/**`, async route => {
        const req = route.request(), url = new URL(req.url())
        const response = await h.request(url.pathname + url.search, { method: req.method(), ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      })
      await gotoHarness(page, `${origin}/app#customers/${b.customer.id}`)
      await reloadHarness(page)
      await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 })
      const privacy = page.getByRole('region', { name: 'Customer privacy', exact: true })
      await test.step('DATA-001 point 8: the owner sees how the latest backup prevents restoration of erased data', async () => {
        await expect(privacy.getByText(/Keep the latest backup as the erasure journal when restoring older backups/)).toBeVisible()
      })
      await expect(privacy.getByRole('button', { name: 'Erase customer personal data' })).toBeDisabled()
      const downloading = page.waitForEvent('download')
      await send(page, privacy.getByRole('button', { name: 'Export customer data' }))
      const download = await downloading, chunks: Buffer[] = []
      const stream = await download.createReadStream()
      for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
      const exported = JSON.parse(Buffer.concat(chunks).toString())
      expect(exported.customerIds.sort()).toEqual([b.customer.id, duplicate.id].sort())
      expect(exported.records.customers.map((c: any) => c.name)).toContain('Harbourview Dental')
      await expect(privacy.getByLabel('Privacy request outcomes')).toContainText('Export complete')
      await shot(page, width, 'customer-privacy-export')
      await send(page, privacy.getByRole('button', { name: 'Preview erasure', exact: true }))
      await expect(privacy.getByLabel('Erasure preview')).toContainText('What will be erased')
      await expect(privacy.getByLabel('Erasure preview')).toContainText('synthetic-glove-26.csv')
      await expect(privacy.getByLabel('Erasure preview')).toContainText('1 peer customers affected')
      await shot(page, width, 'customer-privacy-preview')
      if (process.env.GLOVE_SCREENSHOTS) await privacy.screenshot({ path: join(process.env.GLOVE_SCREENSHOTS, `${width}-customer-privacy-preview-panel.png`) })
      await privacy.getByLabel('I am acting on this customer’s erasure request, including all merged identities and affected originals.').check()
      await privacy.getByLabel('Type ERASE to confirm').fill('ERASE')
      await send(page, privacy.getByRole('button', { name: 'Erase customer personal data' }))
      await expect(privacy.getByRole('status')).toHaveText('Personal data erased. Anonymous invoices and tax totals remain.')
      await expect(privacy.getByLabel('Privacy request outcomes')).toContainText('Erasure complete')
      await expect(privacy.getByLabel('Privacy request outcomes')).toContainText('Export complete')
      await test.step('DATA-001 point 8: export and erasure outcomes remain additive after the destructive action', async () => {
        await reloadHarness(page)
        await expect(page.locator('.glove-app')).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 })
        await expect(privacy.getByLabel('Privacy request outcomes')).toContainText('Erasure complete')
        await expect(privacy.getByLabel('Privacy request outcomes')).toContainText('Export complete')
      })
      await expect(page.getByRole('heading', { name: 'Harbourview Dental', exact: true })).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await shot(page, width, 'customer-privacy-erased')
    } finally { await unrouteHarness(context); await closeHarnessContext(context); await h.close() }
  }
})

test('DATA-001, DATA-005, DATA-006, DATA-007, DATA-008 a technician reconnects and erases cached originals and queued captures only for explicitly erased visits at 1440 and 390', async ({ browser }) => {
  // @ts-expect-error Production Worker/native sessions/D1 fixture.
  const { installation, business, acceptedQuote } = await import('../api/harness.mjs')
  for (const width of [1440, 390]) {
    const h = await installation(), b = await business(h)
    const context = await browser.newContext({ viewport: { width, height: 1000 } }), page = await context.newPage()
    const inFlight = new Set<Promise<void>>()
    const settled = async () => { while (inFlight.size) await Promise.all(inFlight) }
    try {
      const job = await h.command('job.create', { quoteId: (await acceptedQuote(h, b)).id })
      const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-11-04', start: '09:00', end: '10:00' })
      const peerCustomer = await h.command('customer.save', { name: 'Synthetic kept client' })
      const peerSite = await h.command('site.save', { customerId: peerCustomer.id, address: '126 Test Street' })
      const peerJob = await h.command('job.create', { customerId: peerCustomer.id, siteId: peerSite.id, title: 'Kept visit', lines: [] })
      const peerVisit = await b.dispatcher.run('visit.book', { jobId: peerJob.id, technicianId: b.priya.id, date: '2026-11-04', start: '11:00', end: '12:00' })
      const peerOriginal = await b.priyaPerson.run('visit.capture', { visitId: peerVisit.id, deviceTime: peerVisit.startAt, kind: 'photo', photo: { mediaType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, caption: 'Kept client original' })
      const original = await b.priyaPerson.run('visit.capture', { visitId: visit.id, deviceTime: visit.startAt, kind: 'photo', photo: { mediaType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, caption: 'Private visit original' })
      if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
      await gotoHarness(page, process.env.GLOVE_OPEN)
      await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev'))
      if (new URL(page.url()).pathname === '/setup') { await page.getByRole('checkbox').check(); await finishHarnessSetup(page) }
      await harnessRoute(context, `${origin}/api/glove/**`, async route => {
        const reply = (async () => {
          const req = route.request(), url = new URL(req.url())
          const response = await h.request(url.pathname + url.search, { method: req.method(), as: b.priyaPerson.cookie, ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
          await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
        })()
        inFlight.add(reply)
        try { await reply } finally { inFlight.delete(reply) }
      })
      await gotoHarness(page, `${origin}/app?job=${job.id}`)
      await expect(page.getByRole('heading', { name: `${job.number} · ${job.title}`, exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => localStorage.getItem('glove.day') ?? '')).toContain('Harbourview Dental')
      await expect.poll(() => page.evaluate(async id => (await caches.open('glove-day-files')).keys().then(keys => keys.some(k => k.url.endsWith(id))), original.file.fileId)).toBe(true)
      // Both keep-files requests must finish before cutting this phone's signal.
      await expect.poll(() => page.evaluate(async id => (await caches.open('glove-day-files')).keys().then(keys => keys.some(k => k.url.endsWith(id))), peerOriginal.file.fileId)).toBe(true)
      await settled()
      await context.setOffline(true)
      await page.getByLabel('Note', { exact: true }).fill('Synthetic private queued customer note')
      await page.getByRole('button', { name: 'Add note', exact: true }).click()
      await expect(page.getByText('Synthetic private queued customer note · waiting to send', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: '‹ Your visits', exact: true }).click()
      await page.getByRole('button', { name: new RegExp(`${peerJob.number} · Kept visit`) }).click()
      await page.getByLabel('Note', { exact: true }).fill('Kept client queued note')
      await page.getByRole('button', { name: 'Add note', exact: true }).click()
      const customer = (await h.state()).customers.find((c: any) => c.id === b.customer.id)
      await h.command('privacy.erase', { customerId: customer.id, version: customer.version, confirm: 'ERASE', fingerprint: (await h.command('privacy.preview', { customerId: customer.id, version: customer.version })).fingerprint })
      await context.setOffline(false)
      // Reconnection starts the real refresh/erasure/outbox work. Reloading
      // immediately can cancel it between server acceptance and local cleanup.
      // Observe completion, then keep all the durable reload assertions below.
      await expect.poll(() => page.evaluate(() => localStorage.getItem('glove.outbox') ?? '[]')).toBe('[]')
      await expect.poll(() => page.evaluate(() => localStorage.getItem('glove.day') ?? '')).not.toContain('Harbourview Dental')
      await expect.poll(() => page.evaluate(async id => (await caches.open('glove-day-files')).keys().then(keys => keys.some(k => k.url.endsWith(id))), original.file.fileId)).toBe(false)
      await settled()
      await reloadHarness(page)
      await expect(page.getByRole('button', { name: new RegExp(`${peerJob.number} · Kept visit`) })).toBeVisible()
      await expect.poll(() => page.evaluate(() => localStorage.getItem('glove.outbox') ?? '[]')).toBe('[]')
      await expect.poll(() => page.evaluate(() => localStorage.getItem('glove.day') ?? '')).not.toContain('Harbourview Dental')
      await expect.poll(() => page.evaluate(async id => (await caches.open('glove-day-files')).keys().then(keys => keys.some(k => k.url.endsWith(id))), original.file.fileId)).toBe(false)
      expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Synthetic private queued customer note')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await shot(page, width, 'privacy-technician-reconnected')
      await expect.poll(async () => (await h.state()).captures.filter((c: any) => c.jobId === peerJob.id && c.kind === 'note').map((c: any) => c.text)).toEqual(['Kept client queued note'])
      expect((await h.state()).captures.some((c: any) => c.jobId === job.id)).toBe(false)
      await expect.poll(() => page.evaluate(async id => (await caches.open('glove-day-files')).keys().then(keys => keys.some(k => k.url.endsWith(id))), peerOriginal.file.fileId)).toBe(true)
      await reloadHarness(page)
      await expect(page.getByRole('button', { name: new RegExp(`${peerJob.number} · Kept visit`) })).toBeVisible()
      expect(await page.evaluate(async id => (await caches.open('glove-day-files')).keys().then(keys => keys.some(k => k.url.endsWith(id))), peerOriginal.file.fileId)).toBe(true)
    } finally { await context.setOffline(false); await settled(); await unrouteHarness(context); await closeHarnessContext(context); await h.close() }
  }
})

// BOOK-004 uses the real Worker and native sessions behind the rendered app,
// as the move-in journeys do; only the source Booking record is synthetic.
test('BOOK-004, BOOK-014, BOOK-015, BOOK-016, BOOK-017 Reserve with Google request intake and external-send attestation at 1440 and 390', async ({ browser }) => {
  const { installation, business } = await import('../api/harness.mjs')
  const { recorded } = await import('../fixtures/leads.mjs')
  for (const width of [1440, 390]) {
    const h = await installation(), context = await browser.newContext({ viewport: { width, height: 1050 } })
    const page = await context.newPage(), errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    // The run site has its own origin; serve the real generated output, as
    // tests/site.mjs does, instead of expecting docs on the application Worker.
    if (!process.env.GLOVE_SITE_ROOT) throw new Error('Generated run site required.')
    const siteRoot = resolve(process.env.GLOVE_SITE_ROOT)
    const site = createServer(async (req, res) => {
      const path = new URL(req.url!, 'http://local.test').pathname
      const types: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon' }
      for (const suffix of ['', '.html']) {
        const file = resolve(siteRoot, '.' + path + suffix)
        if (!file.startsWith(siteRoot + '/')) continue
        try { const bytes = await readFile(file); res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); res.end(bytes); return } catch { /* Try clean URL. */ }
      }
      res.writeHead(404); res.end('Not found')
    })
    await new Promise<void>(done => site.listen(0, '127.0.0.1', done))
    const siteOrigin = `http://127.0.0.1:${(site.address() as { port: number }).port}`
    try {
      await business(h)
      if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
      try { await gotoHarness(page, process.env.GLOVE_OPEN); await page.waitForURL(u => ['/app', '/setup'].includes(u.pathname) && !u.hash.includes('rer-dev')) } catch { throw new Error('Private owner entry failed.') }
      if (new URL(page.url()).pathname === '/setup') {
        await page.getByRole('checkbox').check()
        await finishHarnessSetup(page)
      }
      await harnessRoute(page, `${origin}/api/glove/**`, async route => {
        const req = route.request(), u = new URL(req.url())
        const response = await h.request(u.pathname + u.search, { method: req.method(), ...(req.postData() ? { body: JSON.parse(req.postData()!) } : {}) })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      })
      await gotoHarness(page, `${origin}/app#team`)
      const connections = panel(page, 'Lead sources')
      await connections.getByLabel('Lead source', { exact: true }).selectOption('reserve-google')
      await expect(connections).toContainText('connecting it does not activate Google bookings or confirm a visit')
      const reply = page.waitForResponse(r => r.url() === `${origin}/api/glove/commands` && r.request().method() === 'POST')
      await send(page, connections.getByRole('button', { name: 'Connect Reserve with Google', exact: true }))
      const connected = (await (await reply).json()).result
      await expect(connections).toContainText('This password is shown only now.')
      await connections.getByRole('button', { name: 'I saved it', exact: true }).click()
      await expect(connections).not.toContainText(connected.password)
      await connections.scrollIntoViewIfNeeded()
      await shot(page, width, 'reserve-google-connected')
      if (shots) await connections.screenshot({ path: join(shots, `${width}-reserve-google-connected-panel.png`) })
      const booking = recorded.reserveGoogle()
      const response = await h.mf.dispatchFetch(`${h.origin}/api/glove/leads/reserve-google`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`glove:${connected.password}`).toString('base64')}` }, body: JSON.stringify(booking) })
      expect(response.status).toBe(200)
      const pipeline = page.getByRole('region', { name: 'Request pipeline', exact: true })
      const reloadLeadCards = async () => {
        const loaded = page.waitForResponse(r => r.url() === `${origin}/api/glove/state` && r.status() === 200)
        await reloadHarness(page)
        await loaded
        await expect(pipeline).toBeVisible({ timeout: 30_000 })
      }
      await gotoHarness(page, `${origin}/app#quotes`)
      await reloadLeadCards()
      await expect(pipeline).toContainText('No Glove visit booked.')
      await expect(pipeline).toContainText('Acknowledgment queued')
      await expect(pipeline).toContainText('Reserve with Google')
      const reserveCard = pipeline.locator('.lead-status').filter({ hasText: 'Acknowledgment queued' })
      await expect(reserveCard).toContainText('reply by')
      await expect(reserveCard).toContainText('Thanks for contacting Harbour Air & Electrical! We received your request and will be in touch shortly.')
      await expect(reserveCard).not.toContainText(/(?:delivered|window met|response window satisfied)/i)
      expect(h.email.sent).toHaveLength(0)
      const state = await h.state(), request = state.enquiries.find((e: any) => e.source === 'reserve-google')
      expect(request.acknowledgment.status).toBe('queued')
      expect(state.visits).toHaveLength(0)
      await pipeline.scrollIntoViewIfNeeded()
      await shot(page, width, 'reserve-google-queued')
      await send(page, pipeline.getByRole('button', { name: 'Record acknowledgment sent outside Glove', exact: true }))
      await expect(pipeline).toContainText('not provider-confirmed delivery')
      await expect(pipeline.locator('.lead-status')).toContainText('by Olivia Owner')
      await expect(pipeline.getByRole('button', { name: 'Record acknowledgment sent outside Glove', exact: true })).toHaveCount(0)
      await expect(pipeline.locator('.lead-status')).not.toContainText(/(?:window met|response window satisfied|delivered in Yelp)/i)
      expect(h.email.sent).toHaveLength(0)
      expect((await h.state()).enquiries.find((e: any) => e.id === request.id).acknowledgment.status).toBe('sent')
      await pipeline.scrollIntoViewIfNeeded()
      await shot(page, width, 'reserve-google-attestation')
      const mailConnection = await h.command('mail.connect', { provider: 'postmark', apiKey: 'synthetic-glove-60', fromEmail: ['office', 'example.test'].join('@') })
      const yelp = await h.command('lead.connect', { provider: 'yelp', apiKey: 'synthetic-glove-61' })
      h.leads.yelp.set('synthetic-glove-90', recorded.yelpLead('synthetic-glove-90'))
      const yelpResponse = await h.mf.dispatchFetch(`${h.origin}/api/glove/leads/yelp`, { method: 'POST', headers: { 'content-type': ['application','json'].join('/'), authorization: `Basic ${Buffer.from(`glove:${yelp.password}`).toString('base64')}` }, body: JSON.stringify(recorded.yelpNotice('synthetic-glove-90')) })
      expect(yelpResponse.status).toBe(200)
      await reloadLeadCards()
      const replyButton = pipeline.getByRole('button', { name: 'Email Yelp acknowledgment', exact: true })
      await expect(replyButton).toBeDisabled()
      const yelpCard = pipeline.locator('.lead-status').filter({ hasText: 'I approve this Yelp reply' })
      await expect(yelpCard).toContainText('Acknowledgment queued')
      await expect(yelpCard).toContainText('reply by')
      await pipeline.getByRole('checkbox', { name: 'I approve this Yelp reply', exact: true }).check()
      await shot(page, width, 'yelp-reply-approved')
      await send(page, replyButton)
      await expect(pipeline).toContainText('Accepted by Postmark; delivery not yet reported')
      await expect(pipeline).toContainText('Glove does not confirm receipt in the Yelp conversation')
      expect(h.email.sent).toHaveLength(1)
      const emailedCard = pipeline.locator('.lead-status').filter({ hasText: 'Yelp acknowledgment by email' })
      await expect(emailedCard).toContainText('delivery not yet reported')
      await expect(emailedCard).not.toContainText(/(?:response window satisfied|window met|delivered in Yelp)/i)
      await expect(emailedCard.getByRole('button')).toHaveCount(0)
      const emailedState = await h.state(), emailed = emailedState.enquiries.find((e: any) => e.source === 'yelp')
      expect(emailed.acknowledgment.status).toBe('emailQueued')
      expect(emailedState.messageStates[emailed.acknowledgment.messageId].status).toBe('accepted')
      expect(h.email.sent[0].to).toBe(emailed.lead.reply.address)
      expect(h.email.sent[0].body.TextBody).toBe(emailed.acknowledgment.text)
      await pipeline.scrollIntoViewIfNeeded()
      await shot(page, width, 'yelp-approved-reply')
      const message = emailedState.messages.find((m: any) => m.id === emailed.acknowledgment.messageId)
      const { postmarkCallback } = await import('../fixtures/mail-providers.mjs')
      for (const [index, outcome] of ['delivered', 'bounced'].entries()) {
        const callback = postmarkCallback({ ...message, receipt: `pm-receipt-${h.email.sent.length}` }, mailConnection.callbackPassword, { at: new Date(Date.now() + index * 1000).toISOString(), id: `synthetic-glove-book015-${outcome}`, ...(outcome === 'bounced' ? { details: { RecordType: 'Bounce', Type: 'HardBounce' } } : {}) })
        const response = await h.mf.dispatchFetch(h.origin + '/api/glove/mail/events', { method: 'POST', headers: { 'content-type': ['application', 'json'].join('/'), ...callback.headers }, body: callback.raw })
        expect(response.status).toBe(200)
        expect((await h.state()).messageStates[message.id].status).toBe(outcome)
        await reloadLeadCards()
        await expect(emailedCard).toContainText(outcome === 'delivered' ? 'mail server (reported by Postmark)' : 'Bounced:')
        await expect(emailedCard).toContainText('Glove does not confirm receipt in the Yelp conversation')
        await expect(emailedCard).not.toContainText(/(?:response window satisfied|window met|delivered in Yelp)/i)
        expect((await h.state()).enquiries.find((e: any) => e.id === emailed.id).acknowledgment).toEqual(emailed.acknowledgment)
        const conversation = await (await h.request(`/api/glove/conversation?customerId=${emailed.customerId}`)).json()
        expect(conversation.entries.find((e: any) => e.id === `email:${message.id}`).delivery).toBe((await h.state()).messageStates[message.id].text)
        await restartHarness(h)
        await reloadLeadCards()
        await expect(emailedCard).toContainText(outcome === 'delivered' ? 'mail server (reported by Postmark)' : 'Bounced:')
        await expect(emailedCard).toContainText('Glove does not confirm receipt in the Yelp conversation')
        expect((await h.state()).enquiries.find((e: any) => e.id === emailed.id).acknowledgment).toEqual(emailed.acknowledgment)
        expect(h.email.sent).toHaveLength(1)
      }
      const size = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }))
      expect(size.document).toBeLessThanOrEqual(size.viewport)
      for (const slug of ['lead-sources', 'data-flows']) {
        await gotoHarness(page, `${siteOrigin}/docs/${slug}`)
        await expect(page.locator('body')).toContainText('Reserve with Google')
        if (slug === 'lead-sources') await expect(page.locator('body')).toContainText('outbound update to Google')
        else await expect(page.getByRole('link', { name: 'formats and live-integration limits' })).toHaveAttribute('href', '/docs/lead-sources')
        await shot(page, width, `reserve-google-docs-${slug}`)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      }
      expect(errors).toEqual([])
    } finally { await closeHarnessContext(context); await h.close(); await new Promise<void>(done => site.close(() => done())) }
  }
})
