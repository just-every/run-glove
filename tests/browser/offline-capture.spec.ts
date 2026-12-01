import { expect, test } from '@playwright/test'
import { offlineSessionCookie } from '../../src/glove/offline-session'
import type { Queued } from '../../src/ui/outbox'
import { origin } from './desk-fixture'
import { closeHarnessContext, finishHarnessSetup, gotoHarness, harnessRoute, reloadHarness } from './harness-route'

test('GLOVE-06 expired sign-in pauses offline captures until the original technician returns', async ({ browser }) => {
  // @ts-expect-error Production Worker, native sessions and D1 fixture.
  const { installation, business, acceptedQuote } = await import('../api/harness.mjs')
  const h = await installation()
  const context = await browser.newContext({ viewport: { width: 390, height: 1000 } })
  const phone = await context.newPage()
  try {
    const b = await business(h)
    const job = await h.command('job.create', { quoteId: (await acceptedQuote(h, b)).id })
    const visit = await b.dispatcher.run('visit.book', { jobId: job.id, technicianId: b.priya.id, date: '2026-11-04', start: '09:00', end: '10:00' })
    let cookie = b.priyaPerson.cookie
    let allowState = true
    let loseReply = false
    let holdNextState: ((actorId: string) => Promise<void>) | undefined
    const attempts: { id: string; status: number }[] = []
    const readQueue = (): Promise<Queued[]> => phone.evaluate(() => JSON.parse(localStorage.getItem('glove.outbox') ?? '[]'))
    const renewSession = async (person: { session: { operator: { email: string } } }) => {
      const email = person.session.operator.email
      const issued = await h.request('/auth/magic-link', { method: 'POST', as: '', body: { email, returnTo: '/app' } })
      expect(issued.status).toBe(202)
      const link = h.mails.findLast((mail: { to: string[] }) => mail.to.includes(email))?.text.match(/\/auth\/confirm\?token=([^\s]+)/)
      if (!link) throw new Error('The native sign-in email did not arrive.')
      const confirmed = await h.request('/auth/confirm', { method: 'POST', as: '', body: { token: decodeURIComponent(link[1]) } })
      expect(confirmed.status).toBe(303)
      const cookies: string[] = confirmed.headers.getSetCookie().map((value: string) => value.split(';')[0])
      cookie = cookies.join('; ')
      const marker = cookies.find(value => /^glove_offline_session_\d+=/.test(value))?.split('=')[1]
      expect(Boolean(marker), 'native confirmation marks the new session for offline cache custody').toBe(true)
      return marker!
    }
    const freshSignIn = async (person: Parameters<typeof renewSession>[0]) => {
      await renewSession(person)
      await gotoHarness(phone, `${origin}/app`)
    }
    await harnessRoute(phone, `${origin}/api/glove/**`, async route => {
      const req = route.request(), url = new URL(req.url())
      // Let the command 401 reach the phone before the parallel state refresh.
      if (!allowState && url.pathname === '/api/glove/state') { await route.abort('internetdisconnected'); return }
      const hold = url.pathname === '/api/glove/state' ? holdNextState : undefined
      if (hold) holdNextState = undefined
      const command = req.postDataJSON()
      const response = await h.request(url.pathname + url.search, { method: req.method(), as: cookie, ...(command ? { body: command } : {}) })
      if (command?.type === 'visit.capture' || command?.type === 'visit.arrive') {
        attempts.push({ id: command.commandId, status: response.status })
        if (loseReply) {
          loseReply = false
          await response.arrayBuffer()
          await route.abort('internetdisconnected')
          return
        }
      }
      const headers = Object.fromEntries(response.headers)
      const body = Buffer.from(await response.arrayBuffer())
      if (hold) {
        await hold(JSON.parse(body.toString()).actor.id)
        headers['x-glove-test-delayed-state'] = '1'
      }
      await route.fulfill({ status: response.status, headers, body })
    })
    if (!process.env.GLOVE_OPEN) throw new Error('Private owner entry required.')
    await gotoHarness(phone, process.env.GLOVE_OPEN)
    await phone.waitForURL(url => ['/setup', '/app'].includes(url.pathname) && !url.hash.includes('rer-dev'))
    if (new URL(phone.url()).pathname === '/setup') {
      await phone.getByRole('checkbox').check()
      await finishHarnessSetup(phone)
    }
    await gotoHarness(phone, `${origin}/app`)
    const openVisit = () => phone.getByRole('button', { name: new RegExp(`${job.number} · ${job.title}`) }).click()
    await openVisit()
    await context.setOffline(true)
    const firstCapture = Date.now() - 60_000
    const at = async (index: number) => phone.clock.setFixedTime(new Date(firstCapture + index * 1000))
    const photo = async (color: string) => {
      const base64 = await phone.evaluate(color => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 32
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 32, 32)
        return canvas.toDataURL('image/png').split(',')[1]
      }, color)
      await phone.getByRole('region', { name: 'Photos' }).locator('input[type=file]').setInputFiles({ name: 'site.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') })
    }
    const waiting = (count: number) => expect(phone.getByText(`Offline — ${count} item${count === 1 ? '' : 's'} waiting to send.`)).toBeVisible()
    await at(0); await phone.getByRole('button', { name: 'Record arrival' }).click()
    await at(1); await phone.getByLabel('Isolate power', { exact: true }).check()
    await at(2); await photo('#7aa0b8')
    await waiting(3)
    await at(3); await phone.getByLabel('Clean filters', { exact: true }).check()
    await at(4); await photo('#d47862')
    await waiting(5)
    await at(5); await phone.getByLabel('Note', { exact: true }).fill('Filter condition before service')
    await phone.getByRole('button', { name: 'Add note' }).click()
    await at(6); await phone.getByLabel('Describe it', { exact: true }).fill('Replacement filter')
    await phone.getByRole('button', { name: 'Add material' }).click()
    await waiting(7)
    const queued = await readQueue()
    expect(queued.map(item => item.payload.kind ?? item.type)).toEqual(['visit.arrive', 'checklist', 'photo', 'checklist', 'photo', 'note', 'material'])
    const times = queued.map(item => item.payload.deviceTime)
    expect(times).toEqual(queued.map((_, index) => new Date(firstCapture + index * 1000).toISOString()))

    // Keep the stale browser cookie and expire its underlying native session.
    await h.db.prepare('UPDATE oa_sessions SET expires_at = ? WHERE id = ?').bind(Date.now() - 1000, b.priyaPerson.session.id).run()
    allowState = false
    await context.setOffline(false)
    await expect(phone.getByRole('alert')).toHaveText('Your sign-in expired')
    expect(attempts).toEqual([{ id: queued[0].commandId, status: 401 }])
    expect(await readQueue()).toEqual(queued)
    await expect(phone.getByRole('region', { name: 'Photos' })).toHaveCount(0)
    await expect(phone.getByText('Filter condition before service')).toHaveCount(0)
    expect(await phone.evaluate(() => localStorage.getItem('glove.day'))).toBeNull()
    allowState = true
    await phone.getByRole('link', { name: 'Sign in again' }).click()
    await phone.waitForURL(url => url.pathname === '/signin' && url.searchParams.get('returnTo') === '/app')
    await expect(phone.getByRole('heading', { name: 'Sign in to Glove' })).toBeVisible()

    await freshSignIn(b.tomPerson)
    await expect(phone.getByText('Tom Brooks', { exact: true })).toBeAttached()
    await expect(phone.getByText('No visits booked for you')).toBeVisible()
    await expect(phone.getByText(/waiting to send|Sending|Not accepted/)).toHaveCount(0)
    expect(await readQueue()).toEqual(queued)
    expect(attempts).toHaveLength(1)
    const staleTab = await h.request('/api/glove/commands', { method: 'POST', as: cookie, body: {
      commandId: queued[0].commandId, type: queued[0].type, payload: queued[0].payload, expectedActorId: b.priyaPerson.id,
    } })
    expect(staleTab.status).toBe(401)
    expect((await h.state()).captures).toHaveLength(0)

    loseReply = true
    const failed = phone.waitForEvent('requestfailed', request => request.url().endsWith('/api/glove/commands'))
    await freshSignIn(b.priyaPerson)
    await failed
    await waiting(7)
    expect(await readQueue()).toEqual(queued)
    // The first command landed, but the phone must retry its original identity.
    expect((await h.state()).captures.map((item: { id: string }) => item.id)).toEqual([queued[0].commandId])
    await context.setOffline(true)
    await expect.poll(() => phone.evaluate(() => navigator.onLine)).toBe(false)
    await context.setOffline(false)
    await expect.poll(readQueue, { timeout: 30_000 }).toEqual([])
    await reloadHarness(phone)
    await openVisit()
    await expect(phone.getByLabel('Isolate power', { exact: true })).toBeChecked()
    await expect(phone.getByLabel('Clean filters', { exact: true })).toBeChecked()
    await expect(phone.getByRole('region', { name: 'Photos' }).locator('img')).toHaveCount(2)
    await expect(phone.getByText(/waiting to send|Sending|Not accepted/)).toHaveCount(0)
    expect(attempts).toEqual([
      { id: queued[0].commandId, status: 401 },
      { id: queued[0].commandId, status: 200 },
      ...queued.map(item => ({ id: item.commandId, status: 200 })),
    ])
    const timeline = await (await h.request(`/api/glove/jobs/${job.id}/timeline`)).json()
    expect(timeline.events.filter((event: { subjectKind: string }) => event.subjectKind === 'capture').map((event: { subjectId: string }) => event.subjectId)).toEqual(queued.map(item => item.commandId))
    const captures = (await h.state()).captures
    expect(captures).toHaveLength(queued.length)
    for (const item of queued) {
      const capture = captures.find((record: { id: string }) => record.id === item.commandId)
      expect(capture).toMatchObject({ visitId: visit.id, technicianId: b.priya.id, deviceTime: item.payload.deviceTime })
      if (item.payload.kind === 'photo') {
        const path = `/api/glove/files/${capture.file.fileId}`
        const file = await h.request(path, { as: cookie })
        expect(Buffer.from(await file.arrayBuffer()).toString('base64')).toBe(item.payload.photo.base64)
        expect((await h.request(path, { as: b.tomPerson.cookie })).status).toBe(404)
      }
    }

    await test.step('a delayed state response cannot restore the previous technician after a sign-in change', async () => {
      await phone.evaluate(() => {
        const fetchFromPage = window.fetch
        window.fetch = async (...args) => {
          const response = await fetchFromPage.call(window, ...args)
          if (response.headers.has('x-glove-test-delayed-state')) {
            const body = await response.json()
            response.json = async () => body
            // Observe the delivery after the app's promise continuations run.
            setTimeout(() => { document.documentElement.dataset.delayedStateDelivered = 'true' }, 0)
          }
          return response
        }
      })
      const held = Promise.withResolvers<string>()
      const release = Promise.withResolvers<void>()
      holdNextState = (actorId) => { held.resolve(actorId); return release.promise }
      try {
        await phone.evaluate(() => { location.hash = 'before-switch' })
        expect(await held.promise).toBe(b.priyaPerson.id)
        // A sign-in in another tab changes the credentials of subsequent requests.
        await renewSession(b.tomPerson)
        await phone.evaluate(() => { location.hash = 'after-switch' })
        await expect(phone.getByText('Tom Brooks', { exact: true })).toBeAttached()
      } finally { release.resolve() }
      await expect(phone.locator('html')).toHaveAttribute('data-delayed-state-delivered', 'true')
      expect(await phone.evaluate(() => JSON.parse(localStorage.getItem('glove.day') ?? 'null')?.actorId)).toBe(b.tomPerson.id)
      await expect(phone.getByText('Tom Brooks', { exact: true })).toBeAttached()
      await expect(phone.getByText(job.title)).toHaveCount(0)
    }, { timeout: 30_000 })

    await test.step('a new sign-in losing its first state response cannot open the previous cached day', async () => {
      await freshSignIn(b.priyaPerson)
      await expect(phone.getByText('Priya Nair', { exact: true })).toBeAttached()
      expect(await phone.evaluate(() => JSON.parse(localStorage.getItem('glove.day') ?? 'null')?.actorId)).toBe(b.priyaPerson.id)
      const marker = await renewSession(b.tomPerson)
      // The Worker fixture uses a different origin from the browser's app shell.
      await context.addCookies([{ name: offlineSessionCookie(new URL(origin)), value: marker, url: origin }])
      allowState = false
      await gotoHarness(phone, `${origin}/app`)
      await expect(phone.getByRole('button', { name: 'Try again' })).toBeVisible()
      await expect(phone.getByText('Priya Nair', { exact: true })).toHaveCount(0)
      expect(await phone.evaluate(() => localStorage.getItem('glove.day'))).toBeNull()
      allowState = true
      await phone.getByRole('button', { name: 'Try again' }).click()
      await expect(phone.getByText('Tom Brooks', { exact: true })).toBeAttached()
    })
  } finally {
    await context.setOffline(false)
    try { await closeHarnessContext(context) } finally { await h.close() }
  }
})
