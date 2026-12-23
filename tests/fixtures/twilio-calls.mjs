import { createHash } from 'node:crypto'
import { twilioCallback } from './twilio.mjs'

// One caller on the provider's side of a call. It follows the TwiML Glove
// answers with, as the provider would: it rings what it is told to ring and
// posts back what happened, signed. No number is ever dialled.

const callSid = value => 'CA' + createHash('sha256').update(`synthetic-glove-${value}`).digest('hex').slice(0, 32)
const decoded = value => value.replaceAll('&amp;', '&').replaceAll('&apos;', "'").replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
const attribute = (tag, name) => { const found = new RegExp(`${name}="([^"]*)"`).exec(tag); return found && decoded(found[1]) }

/** What one TwiML answer does. */
export function heard(twiml) {
  const dial = /<Dial [^>]*>/.exec(twiml)?.[0]
  return {
    twiml,
    said: [...twiml.matchAll(/<Say>([^<]*)<\/Say>/g)].map(match => decoded(match[1])).join(' ') || null,
    rejected: twiml.includes('<Reject reason="busy"/>'),
    hungUp: twiml.includes('<Hangup/>'),
    action: dial ? attribute(dial, 'action') : null,
    seconds: dial ? Number(attribute(dial, 'timeout')) : null,
    limit: dial ? Number(attribute(dial, 'timeLimit')) : null,
    shows: dial ? attribute(dial, 'callerId') : null,
    rings: [...twiml.matchAll(/<Number([^>]*)>([^<]*)<\/Number>/g)].map(match => ({ number: decoded(match[2]), screen: attribute(match[1], 'url'), status: attribute(match[1], 'statusCallback') })),
    accept: attribute(/<Gather [^>]*>/.exec(twiml)?.[0] ?? '', 'action'),
  }
}

/** `send` posts a Request to the installation; `line` is { accountSid, authToken, number }. */
export function caller(send, origin, line, { from = '+13125550999', id }) {
  const sid = callSid(`call-${id}`)
  const post = async (url, fields) => {
    const response = await send(twilioCallback(url, { AccountSid: line.accountSid, ...fields }, line.authToken))
    return { status: response.status, ...heard(await response.text()) }
  }
  const call = {
    sid, now: null,
    /** The call arrives. */
    async arrive(extra = {}) { return call.now = await post(new URL('/api/glove/voice/inbound', origin).href, { CallSid: sid, CallStatus: 'ringing', From: from, To: line.number, ...extra }) },
    /** One of the ringing phones picks up; with the press-1 question it hears that first. */
    async pickUp(index = 0, { press = '1' } = {}) {
      const phone = call.now.rings[index], leg = { CallSid: callSid(`leg-${id}-${phone.number}`), ParentCallSid: sid, From: line.number, To: phone.number }
      const started = await post(phone.status, { ...leg, CallStatus: 'in-progress' })
      if (!phone.screen) return started
      const asked = await post(phone.screen, { ...leg, CallStatus: 'in-progress' })
      return press === null || !asked.accept ? asked : post(asked.accept, { ...leg, CallStatus: 'in-progress', Digits: press })
    },
    /** That phone hangs up, or the caller does. */
    async hangUp(index = 0, seconds = 60) {
      const phone = call.now.rings[index]
      return post(phone.status, { CallSid: callSid(`leg-${id}-${phone.number}`), ParentCallSid: sid, From: line.number, To: phone.number, CallStatus: 'completed', CallDuration: String(seconds) })
    },
    /** The step is over: every phone rang out, was busy, or the talk ended. */
    async stepEnds(status = 'no-answer', { seconds = 0, bridged, parent = 'in-progress' } = {}) {
      return call.now = await post(call.now.action, { CallSid: sid, CallStatus: parent, From: from, To: line.number, DialCallSid: callSid(`leg-${id}-${call.now.rings[0].number}`), DialCallStatus: status, DialCallDuration: String(seconds), ...(bridged === undefined ? {} : { DialBridged: String(bridged) }) })
    },
    /** Nobody picks up at any step. */
    async nobodyAnswers() { while (call.now.rings.length) await call.stepEnds(); return call.now },
  }
  return call
}

/** The provider's account and number pages, as its REST answers show them. */
export function phoneAccount({ accountSid, authToken, number }) {
  const account = { sid: accountSid, status: 'active', type: 'Full' }
  const line = { phone_number: number, capabilities: { voice: true, sms: true }, voice_url: '', voice_method: 'POST', voice_application_sid: null, trunk_sid: null }
  const reads = []
  return {
    accountSid, authToken, number, account, line, reads, unavailable: false,
    answer(request) {
      const url = new URL(request.url), base = `/2010-04-01/Accounts/${accountSid}`
      if (url.origin !== 'https://api.twilio.com' || request.method !== 'GET' || !url.pathname.startsWith(base)) return null
      reads.push(url.pathname + url.search)
      if (this.unavailable) return new Response(null, { status: 503 })
      if (request.headers.get('authorization') !== `Basic ${btoa(`${accountSid}:${authToken}`)}`) return Response.json({ code: 20003 }, { status: 401 })
      if (url.pathname === `${base}.json`) return Response.json(account)
      if (url.pathname === `${base}/IncomingPhoneNumbers.json`) return Response.json({ incoming_phone_numbers: url.searchParams.get('PhoneNumber') === line.phone_number ? [line] : [] })
      return null
    },
  }
}
