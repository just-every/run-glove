import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { business, completedJob, installation } from './harness.mjs'

const at = '2026-11-05T12:00:00.000Z'
const retryAt = '2026-11-05T12:15:00.000Z'
const endpoint = 'https://receiver.example.test/hooks/private-path?key=private-query'

// Fake only the TCP/TLS peer. The worker still validates DNS, chooses the
// dial address and TLS hostname, and writes and reads the actual HTTP bytes.
const socketEdge = {
  name: 'webhook-socket-edge',
  setup(build) {
    build.onResolve({ filter: /^cloudflare:sockets$/ }, args => args.importer.endsWith('/webhook-egress.ts')
      ? { path: 'socket', namespace: 'webhook-test' } : undefined)
    build.onLoad({ filter: /.*/, namespace: 'webhook-test' }, () => ({ loader: 'js', contents: `
      export function connect(address, options) {
        const socket = { opened: Promise.resolve({}), closed: Promise.resolve(), close: async () => {} };
        return { ...socket, startTls(tls) {
          const decoder = new TextDecoder();
          let raw = '';
          return { ...socket,
            writable: new WritableStream({ write(bytes) { raw += decoder.decode(bytes, { stream: true }); } }),
            readable: new ReadableStream({ async pull(controller) {
              const response = await fetch('https://webhook-peer.example.test/socket', {
                method: 'POST', body: JSON.stringify({ address, options, tls, raw }),
              });
              controller.enqueue(new Uint8Array(await response.arrayBuffer()));
              controller.close();
            } }, { highWaterMark: 0 }),
          };
        } };
      }
    ` }))
  },
}

test('API-002 point 1 and API-007 points 1–2: signed visit and paid invoice hooks retry by id and refuse a DNS change to a private address', { timeout: 90_000 }, async t => {
  const posts = [], dns = []
  let privateAddress = false
  const h = await installation({ at, workerPlugins: [socketEdge], async outboundFetch(request) {
    const url = new URL(request.url)
    if (url.origin === 'https://cloudflare-dns.com') {
      const name = url.searchParams.get('name'), type = url.searchParams.get('type')
      dns.push([name, type])
      const Answer = type === 'A' ? ['8.8.4.4', '8.8.8.8'].map(data => ({ type: 1, data })) :
        privateAddress && name === 'changing.example.test' ? [{ type: 28, data: 'fd00::1' }] : []
      return Response.json({ Status: 0, Answer })
    }
    if (url.hostname !== 'webhook-peer.example.test') return
    const { address, options, tls, raw } = await request.json()
    const [head, body] = raw.split('\r\n\r\n')
    const [line, ...lines] = head.split('\r\n')
    const headers = Object.fromEntries(lines.map(header => header.split(/: (.*)/s).slice(0, 2)))
    const event = JSON.parse(body)
    posts.push({ address, options, tls, line, headers, body, event })
    if (tls.expectedServerHostname === 'changing.example.test') return new Response('HTTP/1.1 302 Found\r\nLocation: https://127.0.0.1/\r\n\r\n')
    if (event.type === 'visit.booked' && address.hostname === '8.8.4.4') {
      return new Response('HTTP/1.1 503 Unavailable\r\n\r\n')
    }
    return new Response('HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 204 No Content\r\n\r\n')
  } })
  t.after(() => h.close())
  const b = await business(h)
  const branch = await h.command('branch.save', { name: 'Other branch', prefix: 'OTH', timezone: 'UTC', zips: [] })
  const limited = await h.person('Limited owner', 'owner')
  await h.command('branch.limit', { operatorId: limited.id, branchId: branch.id })
  const input = { name: 'Office receiver', endpoint, events: ['visit.booked', 'invoice.paid'], branchId: 'main' }
  for (const permission of ['webhook.subscribe', 'webhook.disable']) {
    assert.ok(!(await h.state()).grantable.includes(permission), 'webhook management is reserved to owners')
    await h.command('role.save', { name: 'Webhook manager', permissions: [permission] }, { error: 'INPUT' })
  }
  const token = await h.command('token.issue', { name: 'Dispatcher integration', role: 'dispatcher' })
  const bearer = { authorization: 'Bearer ' + token.token }
  const forbidden = await h.request('/api/glove/commands', { method: 'POST', as: '', headers: bearer, body: { commandId: randomUUID(), type: 'webhook.subscribe', payload: input } })
  assert.equal(forbidden.status, 403)
  assert.equal((await forbidden.json()).error.code, 'FORBIDDEN')
  await b.office.run('webhook.subscribe', input, { error: 'FORBIDDEN' })
  await limited.run('webhook.subscribe', input, { error: 'FORBIDDEN' })
  for (const bad of ['http://receiver.example.test/', 'https://127.0.0.1/', 'https://[::1]/', 'https://user@receiver.example.test/', 'https://receiver.example.test:8443/']) {
    await h.command('webhook.subscribe', { ...input, endpoint: bad }, { error: 'INPUT' })
  }

  const commandId = randomUUID()
  const receiver = await h.command('webhook.subscribe', input, { commandId })
  assert.ok(/^whsec_[A-Za-z0-9_-]{43}$/.test(receiver.signingSecret))
  assert.equal((await h.command('webhook.subscribe', input, { commandId })).signingSecret, undefined)
  const changing = await h.command('webhook.subscribe', { ...input, name: 'Changing receiver', endpoint: 'https://changing.example.test/hook', events: ['visit.booked'] })
  const other = await h.command('webhook.subscribe', { ...input, name: 'Branch receiver', branchId: branch.id })
  const disabled = await h.command('webhook.subscribe', { ...input, name: 'Disabled receiver' })

  const { visit, job } = await completedJob(h, b)
  await h.command('webhook.disable', { subscriptionId: disabled.id })
  const draft = await b.office.run('invoice.prepare', { jobId: job.id })
  const invoice = await b.office.run('invoice.approve', { invoiceId: draft.id, version: draft.version, revision: 1 })
  const check = { invoiceId: invoice.id, version: invoice.version, method: 'check', reference: 'Check reference is private' }
  await b.office.run('payment.record', { ...check, amount: '50.00' })
  assert.ok(!(await h.state()).webhookDeliveries.some(d => d.type === 'invoice.paid'), 'partial payment does not enqueue')
  const paymentId = randomUUID()
  const settle = { ...check, amount: '157.90' }
  await b.office.run('payment.record', settle, { commandId: paymentId })
  await b.office.run('payment.record', settle, { commandId: paymentId })

  const log = async () => (await h.state()).webhookDeliveries
  const delivery = async (subscription, type) => (await log()).find(d => d.subscriptionId === subscription.id && d.type === type)
  assert.equal(posts.length, 0)
  assert.equal(dns.length, 0)
  assert.equal((await delivery(receiver, 'invoice.paid')).state, 'queued')
  assert.equal((await delivery(disabled, 'visit.booked')).state, 'disabled')
  assert.equal((await log()).some(d => d.subscriptionId === other.id), false)
  for (const state of [await b.office.state(), await limited.state(), await (await h.request('/api/glove/state', { as: '', headers: bearer })).json()]) {
    assert.equal(state.webhookSubscriptions, undefined)
    assert.equal(state.webhookDeliveries, undefined)
  }
  const publicRecords = JSON.stringify([await h.state(), await (await h.request('/api/glove/export')).json()])
  for (const hidden of [receiver.signingSecret, changing.signingSecret, 'private-path', 'private-query']) {
    assert.ok(!publicRecords.includes(hidden), 'secrets stay out of state and exports')
  }

  await Promise.all([h.scheduled(at), h.scheduled(at)])
  const signed = (post, subscription, time, address = '8.8.4.4') => {
    const hostname = new URL(subscription.origin).hostname
    assert.deepEqual(post.address, { hostname: address, port: 443 })
    assert.equal(post.options.secureTransport, 'starttls')
    assert.equal(post.tls.expectedServerHostname, hostname)
    assert.equal(post.headers.Host, hostname)
    assert.equal(post.headers['Content-Length'], String(Buffer.byteLength(post.body)))
    assert.equal(post.headers['Content-Type'], 'application/json')
    assert.equal(post.headers['X-Glove-Timestamp'], String(Date.parse(time) / 1000))
    const signature = createHmac('sha256', subscription.signingSecret).update(post.headers['X-Glove-Timestamp'] + '.' + post.body).digest('hex')
    assert.ok(post.headers['X-Glove-Signature'] === 'v1=' + signature, 'exact bytes and attempt time verify')
  }
  assert.equal(posts.length, 3, JSON.stringify({ dns, log: await log() }))
  const first = posts.find(p => p.tls.expectedServerHostname === 'receiver.example.test' && p.event.type === 'visit.booked')
  const paid = posts.find(p => p.event.type === 'invoice.paid')
  const redirected = posts.find(p => p.tls.expectedServerHostname === 'changing.example.test')
  for (const post of [first, paid]) {
    signed(post, receiver, at)
    assert.ok(post.line === 'POST /hooks/private-path?key=private-query HTTP/1.1')
  }
  signed(redirected, changing, at)
  assert.deepEqual(first.event, { id: first.event.id, type: 'visit.booked', occurredAt: at, data: { visitId: visit.id, jobId: job.id, startAt: visit.startAt, endAt: visit.endAt } })
  assert.deepEqual(paid.event, { id: paid.event.id, type: 'invoice.paid', occurredAt: at, data: { invoiceId: invoice.id, jobId: job.id } })
  assert.equal(redirected.event.id, first.event.id)
  assert.notEqual(paid.event.id, first.event.id)
  assert.equal((await delivery(receiver, 'invoice.paid')).state, 'delivered')
  const failedVisit = await delivery(receiver, 'visit.booked')
  assert.deepEqual([failedVisit.state, failedVisit.nextAttemptAt, failedVisit.attempts[0].httpStatus], ['retrying', retryAt, 503])
  assert.equal((await delivery(changing, 'visit.booked')).attempts[0].httpStatus, 302)

  await h.restart()
  await h.scheduled('2026-11-05T12:14:59.000Z')
  assert.equal(posts.length, 3, 'restart preserves backoff')
  privateAddress = true
  await h.setTime(retryAt)
  await h.scheduled(retryAt)
  assert.equal(posts.length, 4, 'only the receiver with a public address was reached')
  const retry = posts.at(-1)
  signed(retry, receiver, retryAt, '8.8.8.8')
  assert.equal(retry.body, first.body, 'retry reuses the event id and exact body')
  assert.equal(dns.filter(([name, type]) => name === 'changing.example.test' && type === 'AAAA').length, 2)
  const attemptLog = async subscription => {
    const row = await delivery(subscription, 'visit.booked')
    assert.equal(row.eventId, first.event.id)
    return [row.state, row.attempts.map(a => [a.attempt, a.outcome, a.httpStatus])]
  }
  assert.deepEqual(await attemptLog(receiver), ['delivered', [[2, 'delivered', 204], [1, 'http', 503]]])
  assert.deepEqual(await attemptLog(changing), ['refused', [[2, 'refused', null], [1, 'http', 302]]])
  await h.scheduled('2026-11-06T12:00:00.000Z')
  assert.equal(posts.length, 4, 'a refused or delivered event leaves the queue')
})
