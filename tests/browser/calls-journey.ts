import { closeHarnessContext, gotoHarness, unrouteHarness } from './harness-route'
import { expect, type Browser, type Page } from '@playwright/test'
import { action, deskPage, origin, phoneScreen } from './desk-fixture'
// @ts-expect-error Production HTTP with native sessions and network-edge providers.
import { installation, business } from '../api/harness.mjs'
// @ts-expect-error The provider's side of a call, following Glove's own answers. No number is dialled.
import { caller, phoneAccount } from '../fixtures/twilio-calls.mjs'

// COMM-009: the owner puts a number on Glove on one page; the office rings
// back the strangers nobody could take.

const phones = ['+1 312 555 0201', '+1 312 555 0202']
const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const button = (scope: ReturnType<typeof region>, name: string) => scope.getByRole('button', { name, exact: true })

export async function callsBrowser(browser: Browser) {
  const account = phoneAccount({ accountSid: 'AC' + '5'.repeat(32), authToken: '6'.repeat(32), number: '+13125550300' })
  const h = await installation({ at: '2030-03-11T15:00:00.000Z', edge: account }) // Monday, 10:00 in Chicago
  try {
    const b = await business(h, { name: 'Lakeside Plumbing & Heat', currency: 'USD', timezone: 'America/Chicago' })
    const send = async (request: Request) => h.mf.dispatchFetch(request.url, { method: request.method, headers: Object.fromEntries(request.headers), body: await request.text() })
    let calls = 0
    const miss = async (from: string) => { const call = caller(send, h.origin, account, { from, id: `desk-${++calls}` }); await call.arrive(); await call.nobodyAnswers() }
    const getThrough = async (from: string) => { const call = caller(send, h.origin, account, { from, id: `desk-${++calls}` }); await call.arrive(); await call.pickUp(); await call.stepEnds('completed', { seconds: 60 }) }
    await ownerSetsUp(browser, h, account, miss, getThrough)
    await h.request('/__test/clock', { method: 'POST', body: { at: '2030-03-11T15:20:00.000Z' } })
    await miss('+13125550777'); await miss('+13125550778'); await miss('anonymous')
    await officeCallsBack(browser, h, b, miss, getThrough)
    await ownerLetsRingAgain(browser, h)
  } finally { await h.close() }
}

async function ownerSetsUp(browser: Browser, h: any, account: any, miss: (from: string) => Promise<void>, getThrough: (from: string) => Promise<void>) {
  const { context, page } = await deskPage(browser, h, 1440)
  try {
    await gotoHarness(page, `${origin}/app#team`)
    await region(page, 'Calls').getByRole('link', { name: 'Set up calls', exact: true }).click()
    const number = region(page, 'Your number'), rung = region(page, 'Whose phones ring'), when = region(page, 'When they ring'), save = region(page, 'Save'), twilio = region(page, 'At Twilio')
    await expect(save).toContainText('Connect your number above first.')
    await phoneScreen(page, 1440, 'calls-empty')
    await number.getByLabel('Account SID', { exact: true }).fill(account.accountSid)
    await number.getByLabel('Auth Token', { exact: true }).fill('short')
    await number.getByLabel('Twilio number', { exact: true }).fill('+1 (312) 555-0300')
    await action(page, button(number, 'Connect the number'), false)
    await expect(number.getByLabel('Auth Token', { exact: true })).toHaveAccessibleDescription(/32 letters and digits/)
    await number.getByLabel('Auth Token', { exact: true }).fill(account.authToken)
    await action(page, button(number, 'Connect the number'))
    await expect(number).toContainText('The Auth Token is stored and never shown again.')
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain(account.authToken)

    await expect(rung.getByRole('checkbox', { name: /presses 1/ })).toBeChecked()
    await rung.getByLabel('Phone 1', { exact: true }).fill('312-555-0202')
    await button(rung, 'Add a phone').click()
    await rung.getByLabel('Phone 2', { exact: true }).fill('(312) 555-0202')
    await when.getByRole('radio', { name: 'Only in our hours' }).check()
    await expect(when.getByLabel('Monday from', { exact: true })).toHaveValue('08:00')
    await expect(when.getByRole('group', { name: 'Sunday', exact: true })).toContainText('Closed')
    await when.getByLabel('Friday until', { exact: true }).fill('00:00')
    await when.getByRole('radio', { name: 'At every hour' }).check()
    await when.getByRole('radio', { name: 'Only in our hours' }).check()
    await expect(when.getByLabel('Friday until', { exact: true })).toHaveValue('00:00')
    await save.getByRole('checkbox').check()
    await button(save, 'Save and start ringing').click()
    await expect(rung.getByLabel('Phone 2', { exact: true })).toHaveAccessibleDescription('This phone is already on the list.')
    await rung.getByLabel('Phone 2', { exact: true }).fill(phones[0])
    await button(rung, 'Move phone 2 up').click()
    await expect(rung.getByLabel('Phone 1', { exact: true })).toHaveValue(phones[0])
    const approval = save.getByRole('checkbox', { name: `I approve: when somebody calls +1 312 555 0300, ring ${phones[0]}, then ${phones[1]}. Outside our hours no phone rings.`, exact: true })
    await expect(approval).not.toBeChecked()
    await expect(button(save, 'Save and start ringing')).toBeDisabled()
    await approval.check()
    await action(page, button(save, 'Save and start ringing'))
    await expect(save).toContainText('Saved. These settings are in use.')
    // A badge that says the phones ring is believed, so it waits until Twilio sends the calls here.
    await expect(page.getByText('Not ready yet: see “Is everything ready?”', { exact: true })).toBeVisible()
    expect((await h.state()).business[0].voice.hours.at(-1)).toEqual({ day: 'fri', start: '08:00', end: '24:00' })
    await expect(when.getByLabel('Friday until', { exact: true })).toHaveValue('00:00')

    await button(twilio, 'Check the setup').click()
    await expect(twilio).toContainText('Twilio does not know yet where to send this number’s calls.')
    account.line.voice_url = await twilio.getByLabel('Address for Twilio', { exact: true }).inputValue()
    await button(twilio, 'Check the setup').click()
    await expect(twilio).toContainText('Twilio sends calls to +1 312 555 0300 to Glove.')
    await expect(twilio.getByRole('listitem').filter({ hasText: 'Nothing is set at Twilio for the time Glove cannot be reached.' })).toContainText('To do')
    await expect(twilio.getByLabel('Text for the TwiML Bin', { exact: true })).toHaveValue(`<Response><Dial>${(await h.state()).business[0].voice.phones[0]}</Dial></Response>`)
    await expect(twilio.getByRole('status', { name: 'Last check', exact: true })).toContainText(/^Checked /)
    account.line.voice_fallback_url = 'https://handler.example.test/rings-the-owner'
    await button(twilio, 'Check the setup').click()
    await expect(twilio.getByRole('listitem').filter({ hasText: 'Something is set at Twilio for the time Glove cannot be reached.' })).toContainText('Done')
    await expect(page.getByText('Your phones ring', { exact: true })).toBeVisible()
    const last = region(page, 'Try it first').getByRole('status', { name: 'Last call', exact: true })
    await expect(last).toContainText('None yet.')
    await miss('+13125550779')
    await expect(last).toContainText('+1 312 555 0779, Mar 11, 10:00 AM: not taken. Nobody answered.', { timeout: 15_000 })
    const taken = region(page, 'Calls taken this week')
    await expect(taken).toContainText('None yet. Calls nobody took are on Today.')
    // Somebody took this one: the owner sees whose phone it was, and that nobody has written the caller down.
    await getThrough('+13125550788')
    const line = taken.getByRole('listitem').filter({ hasText: '+1 312 555 0788' })
    await expect(line).toContainText(`Mar 11, 10:00 AM, 1 min. Taken by ${phones[0]}`, { timeout: 15_000 })
    await expect(line).toContainText('Not a customer in Glove yet.')
    // An agent suggests; the owner looks at the difference and decides.
    await h.command('voice.propose', { mode: 'together', screen: true, hours: [], outside: 'message', note: 'Two of you are often free at once.' })
    const suggestion = region(page, 'Suggested call settings')
    await expect(suggestion).toContainText('All together', { timeout: 15_000 })
    await expect(suggestion).toContainText('Monday to Thursday 8:00 AM – 5:00 PM, Friday 8:00 AM until midnight')
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1050 })
      for (const [name, part] of [['suggestion', suggestion], ['number', number], ['phones', rung], ['hours', when], ['approval', save], ['twilio', twilio], ['last-call', last], ['taken', taken]] as const) await phoneScreen(page, width, `calls-${name}`, part)
    }
    await button(suggestion, 'Use these settings').click()
    await expect(rung.getByRole('radio', { name: /All together/ })).toBeChecked()
    await expect(save.getByRole('checkbox')).not.toBeChecked()
    await action(page, button(suggestion, 'Set aside'))
    await expect(suggestion).toHaveCount(0)
    // What is typed stays while the owner looks at another page.
    await page.evaluate(() => { location.hash = '#today' })
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible()
    await expect(region(page, 'Missed calls')).toContainText('1 call taken this week may have no job yet. See which phone took it and ask what was promised.')
    await phoneScreen(page, 390, 'today-taken', region(page, 'Missed calls'))
    await page.getByRole('link', { name: 'See which phone took it' }).click()
    // The link leads to the list itself, below the settings on a phone, and not to the top of the page.
    await expect(taken.getByRole('list', { name: 'Still to ask about (1)', exact: true }).getByRole('listitem')).toBeInViewport()
    await expect(rung.getByRole('radio', { name: /All together/ })).toBeChecked()
    await expect(save).toContainText('Your changes are not saved yet.')
    // It stays when somebody else saves meanwhile, until this owner asks for the saved settings.
    const { version } = (await h.state()).business[0]
    await h.command('voice.configure', { version, enabled: true, approved: true, phones: [phones[1]], mode: 'order', screen: true, hours: [], outside: 'message', limits: { atOnce: 4, minutes: 60, perDay: 100 } })
    await expect(save).toContainText('These settings were changed elsewhere since you started.', { timeout: 15_000 })
    await expect(rung.getByLabel('Phone 2', { exact: true })).toHaveValue(phones[1])
    await phoneScreen(page, 390, 'calls-changed-elsewhere', save)
    await button(save, 'Show the saved settings instead').click()
    await expect(rung.getByLabel('Phone 1', { exact: true })).toHaveValue(phones[1])
    await expect(rung.getByLabel('Phone 2', { exact: true })).toHaveCount(0)
    await expect(save).not.toContainText('changed elsewhere')
    account.line.voice_url = 'https://elsewhere.example.test/'
    await button(twilio, 'Check the setup').click()
    await expect(page.getByText('Not ready yet: see “Is everything ready?”', { exact: true })).toBeVisible()
    await phoneScreen(page, 390, 'calls-not-ready')
  } finally { await unrouteHarness(page); await closeHarnessContext(context) }
}

async function officeCallsBack(browser: Browser, h: any, b: any, miss: (from: string) => Promise<void>, getThrough: (from: string) => Promise<void>) {
  const { context, page } = await deskPage(browser, h, 1440, b.office.cookie)
  try {
    await gotoHarness(page, `${origin}/app#dispatch`)
    await page.getByRole('link', { name: '4 missed calls wait for a call back', exact: true }).click()
    const missed = region(page, 'Missed calls'), line = (name: string) => missed.getByRole('listitem', { name, exact: true })
    const stranger = line('+1 312 555 0777')
    await expect(stranger.getByRole('link', { name: '+1 312 555 0777', exact: true })).toHaveAttribute('href', 'tel:+13125550777')
    await expect(stranger).toContainText('Not a customer yet')
    await expect(line('Number withheld')).toBeVisible()
    await phoneScreen(page, 1440, 'missed-calls', missed)

    // Another look at a line that has changed since is refused in words, then goes through.
    const [row] = (await b.office.state()).missedCalls.waiting.filter((c: any) => c.caller === '+13125550777')
    await b.office.run('call.note', { callId: row.id, version: row.version, note: 'Water under the kitchen sink.' })
    await button(stranger, 'Note').click()
    await stranger.getByLabel('Note', { exact: true }).fill('No answer when I rang, try after four.')
    await button(stranger, 'Link to customer').click()
    await button(stranger, 'Note').click()
    await expect(stranger.getByLabel('Note', { exact: true })).toHaveValue('No answer when I rang, try after four.')
    await action(page, button(stranger, 'Save note'), false)
    await expect(stranger).toContainText('This call changed since you opened it.')
    await action(page, button(stranger, 'Save note'))
    await expect(stranger).toContainText('No answer when I rang, try after four.')

    await button(stranger, 'New customer').click()
    await stranger.getByLabel('Name', { exact: true }).fill('Rosa Lind')
    await phoneScreen(page, 1440, 'missed-call-customer', stranger)
    await action(page, button(stranger, 'Save customer'))
    await button(stranger, 'New job').click()
    await stranger.getByLabel('Address of the work', { exact: true }).fill('9 Elm St, Chicago, IL 60601')
    await action(page, button(stranger, 'Save address'))
    await expect(stranger.getByLabel('What the call is for', { exact: true })).toHaveValue('No answer when I rang, try after four.')
    // The latest note is only a start: the customer reads this line on the invoice, and the form says so.
    await expect(stranger.getByLabel('What the call is for', { exact: true })).toHaveAccessibleDescription(/^The customer reads this on the invoice/)
    await stranger.getByLabel('What the call is for', { exact: true }).fill('Leak under the sink')
    await phoneScreen(page, 1440, 'missed-call-job', stranger)
    const job = await action(page, stranger.getByRole('button', { name: 'Create service call', exact: true }))
    expect(job.serviceCall.callId).toBeTruthy()
    await expect(page).toHaveURL(new RegExp(`#jobs/${job.id}$`))

    await page.setViewportSize({ width: 390, height: 844 })
    await gotoHarness(page, `${origin}/app#today`)
    await expect(missed.getByRole('listitem').filter({ hasText: 'Not a customer yet' })).toHaveCount(2)
    await expect(line('Number withheld')).toContainText('Unknown caller')
    await expect(button(line('Number withheld'), 'Called back')).toHaveCount(0)
    await phoneScreen(page, 390, 'missed-calls', missed)
    // Somebody saves this number as a customer's meanwhile: Glove asks before it adds a second one.
    const known = line('+1 312 555 0778'), number = known.getByRole('link', { name: '+1 312 555 0778', exact: true })
    const [dial, back] = [await number.boundingBox(), await button(known, 'Called back').boundingBox()]
    expect(dial!.height).toBeGreaterThan(back!.height); expect(dial!.width).toBeGreaterThanOrEqual(back!.width)
    await button(known, 'New customer').click()
    await known.getByLabel('Name', { exact: true }).fill('Kit Moss')
    await h.command('customer.save', { name: 'Kit Moss', phone: '(312) 555-0778' })
    await action(page, button(known, 'Save customer'), false)
    await expect(known).toContainText('The number of Kit Moss matches this caller’s.')
    await phoneScreen(page, 390, 'missed-call-duplicate', known)
    await action(page, button(known, 'Link to Kit Moss'))
    await expect(known.getByRole('link', { name: 'Kit Moss', exact: true })).toBeVisible()
    await miss('+13125550778')
    await gotoHarness(page, `${origin}/app#today`); await page.reload()
    await expect(known).toContainText('called 2 times')

    // One tap closes; what was closed by mistake goes back.
    await action(page, button(known, 'Called back'))
    await expect(known).toHaveCount(0)
    await expect(missed.getByRole('heading', { name: /^Missed calls/ })).toBeFocused()
    await missed.getByText('Dealt with this week (2)', { exact: true }).click()
    const settled = missed.getByRole('listitem').filter({ hasText: 'Called back by' })
    await phoneScreen(page, 390, 'missed-calls-settled', settled)
    await action(page, button(settled, 'Put back'))
    await expect(known).toContainText('called 2 times')
    // Nobody has to ring back a caller who got through in the meantime.
    await h.request('/__test/clock', { method: 'POST', body: { at: '2030-03-11T15:30:00.000Z' } })
    await getThrough('+13125550777')
    const spoken = missed.getByRole('listitem').filter({ hasText: 'Rosa Lind' })
    await action(page, button(spoken, 'Put back'), false)
    await expect(spoken).toContainText('This caller has got through since, so nobody waits to be called back.')
    await phoneScreen(page, 390, 'missed-call-got-through', spoken)
    await button(line('Number withheld'), 'Close').click()
    await expect(button(line('Number withheld'), 'Block this number')).toHaveCount(0)
    await action(page, button(line('Number withheld'), 'No need to call back'))
    const nuisance = line('+1 312 555 0779')
    await button(nuisance, 'Close').click()
    await button(nuisance, 'Block this number').click()
    await expect(button(nuisance, 'Do not block')).toBeFocused()
    await button(nuisance, 'Do not block').click()
    await expect(button(nuisance, 'Block this number')).toBeFocused()
    await button(nuisance, 'Block this number').click()
    await expect(nuisance).toContainText('This blocks the number for the whole company: the caller hears a busy tone')
    await phoneScreen(page, 390, 'missed-call-block', nuisance)
    await action(page, button(nuisance, 'Block it'))
    await expect(nuisance).toHaveCount(0)
    await gotoHarness(page, `${origin}/app#calls`)
    await expect(page.getByText('The owner sets up calls', { exact: true })).toBeVisible()
  } finally { await unrouteHarness(page); await closeHarnessContext(context) }
}

async function ownerLetsRingAgain(browser: Browser, h: any) {
  const { context, page } = await deskPage(browser, h, 390)
  try {
    await gotoHarness(page, `${origin}/app#calls`)
    const blocked = region(page, 'Blocked numbers')
    await expect(blocked).toContainText('+1 312 555 0779')
    await phoneScreen(page, 390, 'calls-blocked', blocked)
    await action(page, button(blocked, 'Let ring again'))
    await expect(blocked).not.toContainText('+1 312 555 0779')
    const stop = region(page, 'Stop the ringing')
    await expect(stop).toContainText('They do not silence your phones.')
    await button(stop, 'Turn ringing off').click()
    await action(page, button(stop, 'Turn it off'))
    await expect(page.getByText('Ringing is off', { exact: true })).toBeVisible()
    await button(region(page, 'Your number'), 'Disconnect').click()
    await action(page, button(region(page, 'Your number'), 'Disconnect the number'))
    await expect(region(page, 'Your number').getByLabel('Account SID', { exact: true })).toHaveValue('')
  } finally { await unrouteHarness(page); await closeHarnessContext(context) }
}
