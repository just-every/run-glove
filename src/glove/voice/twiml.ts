import type { Row } from '../model'
import type { Line } from './policy'

// COMM-009: the few words of TwiML Glove answers with. It never records and
// never takes a message; the only questions it asks are of the firm's own staff.

const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
export const xml = (body = '') => new Response(`<Response>${body}</Response>`, { headers: { ...headers, 'content-type': ['text', 'xml'].join('/') } })
export const status = (code: number) => new Response(null, { status: code, headers })
export const reject = () => status(401)

const esc = (value: string) => value.replace(/[<>&"']/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[ch]!))
export const hangup = '<Hangup/>'
/** Turned away before it is answered, which is the one answer the provider does not charge for. */
export const busy = '<Reject reason="busy"/>'

/** A name can be pasted with a control character, which XML does not allow. */
const firm = (b: Row | null) => esc(String(b?.name ?? '').replace(/\p{Cc}+/gu, ' ').trim() || 'this business')
/** Nobody can call back a caller whose number Glove does not know, so that one is not left waiting for it. */
const andThen = (caller: string | null) => caller ? ', but we have noted that you rang.' : '. We cannot see your number, so please call us again.'
export const sorry = (b: Row | null, caller: string | null) => `<Say>Sorry, nobody at ${firm(b)} can take your call right now${andThen(caller)}</Say>${hangup}`
export const closed = (b: Row | null, caller: string | null) => `<Say>${firm(b)} is closed right now${andThen(caller)}</Say>${hangup}`

const address = (line: Line, path: string, params: Record<string, string | number>) => {
  const url = new URL(`/api/glove/voice/${path}`, line.origin)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
  return esc(url.href)
}

export const ringSeconds = (phones: string[]) => phones.length > 1 ? 30 : 20
/** Rings one step's phones. With `screen`, a phone has the call only once somebody presses 1, so a mobile's own voicemail never takes it. */
export function dial(line: Line, callId: string, step: number, phones: string[], { screen, minutes }: { screen: boolean; minutes: number }) {
  const numbers = phones.map((phone, index) => {
    const leg = { callId, step, phone: index }
    return `<Number${screen ? ` url="${address(line, 'screen', leg)}" method="POST"` : ''} statusCallback="${address(line, 'leg', leg)}" statusCallbackMethod="POST" statusCallbackEvent="answered completed">${esc(phone)}</Number>`
  })
  return `<Dial action="${address(line, 'dial', { callId, step })}" method="POST" timeout="${ringSeconds(phones)}" timeLimit="${minutes * 60}" answerOnBridge="true" callerId="${esc(line.number)}">${numbers.join('')}</Dial>`
}
/** Asked of whoever picks up one of the firm's phones, never of the caller. */
export const screenPrompt = (line: Line, b: Row | null, leg: { callId: string; step: number; phone: number }) =>
  `<Gather numDigits="1" timeout="8" method="POST" action="${address(line, 'accept', leg)}"><Say>A call for ${firm(b)}. Press 1 to take it.</Say></Gather>${hangup}`
