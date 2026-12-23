import type { Handler } from '../commands/types'
import { days } from '../eligibility'
import { bump, business, event, expectVersion, fail, newId, oneOf, text, type Context, type Row } from '../model'
import { accountPattern, actorRef, owner } from '../sms-shared'
import { ringable } from './numbers'
import { bounds, defaults, lineOf, type Hours } from './policy'

// COMM-009: the owner's phone account, whose phones ring, when, and how much a
// day of calls may cost. An agent may suggest the hours and the ringing; the
// numbers and the key are the owner's alone.

const list = (v: unknown, name: string, max: number): unknown[] => Array.isArray(v) && v.length <= max ? v : fail('INPUT', `${name} is a list of at most ${max}.`, { field: name }, 400)
const clock = (v: unknown, name: string) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fail('INPUT', `${name} is a time (HH:MM).`, { field: name }, 400)

function hoursOf(value: unknown): Hours {
  return list(value ?? [], 'hours', 21).map((h: any, i) => {
    const span = { day: oneOf(h?.day, days, `hours[${i}].day`), start: clock(h?.start, `hours[${i}].start`), end: h?.end === '24:00' ? '24:00' : clock(h?.end, `hours[${i}].end`) }
    return span.end > span.start ? span : fail('INPUT', `hours[${i}] ends after it starts.`, null, 400)
  })
}
function limits(value: any) {
  return Object.fromEntries((['atOnce', 'minutes', 'perDay'] as const).map(key => {
    const [low, high] = bounds[key], given = value?.[key] ?? defaults.limits[key]
    return [key, Number.isInteger(given) && given >= low && given <= high ? given : fail('INPUT', `limits.${key} is a whole number from ${low} to ${high}.`, { field: key }, 400)]
  })) as { atOnce: number; minutes: number; perDay: number }
}
const flag = (value: unknown, name: string) => value === undefined ? false : typeof value === 'boolean' ? value : fail('INPUT', `${name} is true or false.`, { field: name }, 400)
/** What an agent may suggest and the owner decides: when and how the phones ring, never which. */
function ringing(p: any) {
  const settings = {
    mode: oneOf(p.mode ?? defaults.mode, ['order', 'together'] as const, 'mode'), screen: flag(p.screen, 'screen'), hours: hoursOf(p.hours),
    outside: oneOf(p.outside ?? defaults.outside, ['message', 'ring', 'onCall'] as const, 'outside'), limits: limits(p.limits),
  }
  return settings.outside !== 'message' && !settings.hours.length ? fail('INPUT', 'Set the hours first: without them your phones ring at every hour.', { field: 'hours' }, 400) : settings
}

/** The address the provider calls, on this installation's own origin. */
function callbackOrigin(c: Context) {
  let origin: URL
  try { origin = new URL(c.origin ?? '') } catch { return fail('INPUT', 'The installation needs its public callback origin.', null, 400) }
  if (origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/' || origin.protocol !== 'https:' && !(c.local && origin.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname))) fail('INPUT', 'Use the installation HTTPS origin for Twilio callbacks.', null, 400)
  return origin.origin
}

/** A saved on-call phone that is not in use, unless it has become the business number. */
const besideNumber = (onCall: string | null | undefined, number: string) => onCall && onCall !== number ? onCall : null

function connect(c: Context, b: Row, p: any) {
  expectVersion(b, p.version)
  if (p.provider === null) {
    if (!b.phoneLine) fail('VOICE', b.sms ? 'Calls use the number connected for texts. Turn call routing off instead.' : 'No number is connected for calls.')
    c.sql.push({ sql: 'DELETE FROM glove_phone_line_keys WHERE id=1', params: [] })
    event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'voice.disconnected', summary: 'Owner disconnected the number for calls; Glove no longer takes its calls', data: null })
    return bump(c.s, 'business', b, { phoneLine: null, ...(b.voice ? { voice: { ...b.voice, enabled: false } } : {}) })
  }
  oneOf(p.provider, ['twilio'] as const, 'provider')
  const accountSid = text(p.accountSid, 'accountSid', { max: 34 }), authToken = text(p.authToken, 'authToken', { max: 32 }), number = ringable(p.number, 'number')
  if (!accountPattern.test(accountSid)) fail('INPUT', 'The Account SID starts with AC, followed by 32 letters and digits. It is on the first page of the Twilio console.', { field: 'accountSid' }, 400)
  if (!/^[0-9a-f]{32}$/i.test(authToken)) fail('INPUT', 'The Auth Token is 32 letters and digits. It is on the first page of the Twilio console, under the Account SID.', { field: 'authToken' }, 400)
  if ([...(b.voice?.phones ?? []), b.voice?.forward, b.voice?.outside === 'onCall' ? b.voice.onCall : null].includes(number)) fail('INPUT', 'That is one of the phones that ring. Enter the Twilio number customers will call.', { field: 'number' }, 400)
  const phoneLine = { provider: 'twilio', accountSid, number, origin: callbackOrigin(c), connectionId: newId(), connectedAt: c.now, by: actorRef(c) }
  c.sql.push({ sql: 'INSERT INTO glove_phone_line_keys(id,value,set_by,set_at) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,set_by=excluded.set_by,set_at=excluded.set_at', params: [authToken, c.actor.id, c.now] })
  // A new key for the number that already rings through must not silence it.
  const same = !!b.voice && b.voice.connectionId === lineOf(b)?.connectionId && lineOf(b)?.number === number
  event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'voice.connected', summary: `Owner connected a Twilio number for calls${same ? '; its call routing stays as it was' : '; no phone rings until the owner turns call routing on'}`, data: { provider: 'twilio' } })
  return bump(c.s, 'business', b, { phoneLine, ...(b.voice ? { voice: same ? { ...b.voice, connectionId: phoneLine.connectionId } : { ...b.voice, enabled: false } } : {}) })
}

function configure(c: Context, b: Row, p: any) {
  expectVersion(b, p.version)
  if (typeof p.enabled !== 'boolean') fail('INPUT', 'enabled is true or false.', null, 400)
  if (!p.enabled) {
    event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'voice.configure', summary: 'Owner disabled incoming call routing', data: { enabled: false } })
    return bump(c.s, 'business', b, { voice: { ...b.voice, enabled: false } })
  }
  const line = lineOf(b)
  if (!line || p.approved !== true) return fail('CONSENT', 'Connect the existing Twilio number and explicitly approve its call routing.')
  if (p.recording === true) fail('RECORDING_POLICY', 'Call recording is unavailable pending recording consent and custody approval.')
  if (!Array.isArray(p.phones) || !p.phones.length || p.phones.length > 6) fail('INPUT', 'Choose one to six office and on-call phones in ring order.', { field: 'phones' }, 400)
  const phones: string[] = p.phones.map((value: unknown, i: number) => ringable(value, `phone ${i + 1}`)), forward = p.forward ? ringable(p.forward, 'forward') : null
  // The on-call phone rings only while it is chosen, and stays saved for when it is chosen again; null forgets it.
  const settings = ringing(p), kept = p.onCall === undefined && settings.outside !== 'onCall'
  const onCall = kept ? besideNumber(b.voice?.onCall, line.number) : settings.outside !== 'onCall' && !p.onCall ? null : ringable(p.onCall, 'the on-call phone')
  const rung = [...phones, ...(forward ? [forward] : [])]
  if (new Set(rung).size !== rung.length || [...rung, onCall].includes(line.number)) fail('INPUT', 'Use distinct destinations other than the business number.', { field: 'phones' }, 400)
  const voice = { enabled: true, configId: newId(), connectionId: line.connectionId, phones, forward, ...settings, onCall, recording: false, by: actorRef(c), operatorVersion: c.actor.operatorVersion, branchRevision: c.actor.branchRevision ?? 0, approvedAt: c.now }
  event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'voice.configure', summary: `Owner approved ${settings.mode === 'together' ? 'office and on-call routing that rings every phone together' : 'ordered office and on-call routing'}; recording and automatic text-back remain off`, data: { enabled: true, destinations: phones.length, forwarding: !!forward, mode: settings.mode, screen: settings.screen, hours: settings.hours.length, outside: settings.outside, limits: settings.limits, recording: false, automaticTextBack: false } })
  return bump(c.s, 'business', b, { voice, voiceProposal: null })
}

function propose(c: Context, b: Row, p: any) {
  const kept = ['phones', 'forward', 'onCall', 'number', 'accountSid', 'authToken', 'enabled', 'approved'].filter(key => p[key] !== undefined)
  if (kept.length) fail('FORBIDDEN', 'The phones that ring, the number, the provider account and turning calls on stay with the owner.', { fields: kept }, 403)
  const voiceProposal = { id: newId(), at: c.now, by: actorRef(c), ...ringing(p), note: text(p.note, 'note', { optional: true, max: 1000 }) }
  event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'voice.proposed', summary: `${c.actor.name} suggested call settings; nothing changes until the owner saves them`, data: { proposalId: voiceProposal.id } })
  bump(c.s, 'business', b, { voiceProposal })
  return voiceProposal
}

export const voiceSettings: Handler = async (c, type, p) => {
  if (!['voice.connect', 'voice.configure', 'voice.propose', 'voice.dismissProposal'].includes(type)) return undefined
  owner(c, type === 'voice.propose')
  if (c.actor.reminderRun) fail('FORBIDDEN', 'A scheduled pass cannot configure or send call replies.', null, 403)
  const b = business(c.s)
  if (type === 'voice.connect') return connect(c, b, p)
  if (type === 'voice.configure') return configure(c, b, p)
  if (type === 'voice.propose') return propose(c, b, p)
  expectVersion(b, p.version)
  event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: type, summary: 'Owner set the suggested call settings aside', data: null })
  return bump(c.s, 'business', b, { voiceProposal: null })
}
