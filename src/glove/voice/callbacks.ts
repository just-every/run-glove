import { newId, type Row } from '../model'
import { digest, record } from '../sms-shared'
import { verifyTwilioSignature } from '../sms-events'
import { providerEvent } from '../timeline'
import { currentStatusOwner, statusOwnerAuthority } from '../visit-status-policy'
import { waitingCalls } from './desk'
import { callerOf, isCallers } from './numbers'
import { phoneBook } from './phone-book'
import { keySql, limitsOf, lineKey, lineOf, planOf, routeOf, standing, stepAfter, type Line } from './policy'
import { busy, closed, dial, hangup, reject, screenPrompt, sorry, status, xml } from './twiml'

// COMM-009, COMM-028: the phone provider's signed calls to Glove. Every caller
// rings the firm's phones; only the owner's saved settings choose which.
//   inbound  a call arrives
//   screen   one of the firm's phones picked up: ask for a 1
//   accept   the key that phone pressed
//   leg      a phone picked up or hung up
//   dial     one step of phones is over

const paths = { '/api/glove/voice/inbound': 'inbound', '/api/glove/voice/dial': 'dial', '/api/glove/voice/leg': 'leg', '/api/glove/voice/screen': 'screen', '/api/glove/voice/accept': 'accept' } as const
type Kind = typeof paths[keyof typeof paths]
const callSid = /^CA[0-9a-f]{32}$/i
const terminal = ['completed', 'busy', 'no-answer', 'failed', 'canceled']
const day = 24 * 3_600_000
/** Callers who heard busy are still listed, up to this many calls a day. One caller, or all who withhold their number, fill at most a few of them; callers the firm's own main number passed on are not one caller. */
const listedBusy = 200, listedBusyEach = 10
/** One number uses at most a quarter of the day's calls, so it cannot keep everybody else out. */
const perCaller = (perDay: number) => Math.max(10, Math.ceil(perDay / 4))

async function boundedForm(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== ['application', 'x-www-form-urlencoded'].join('/')) return null
  const reader = request.body?.getReader(); if (!reader) return null
  const parts: Uint8Array[] = []; let size = 0
  for (;;) {
    const part = await reader.read(); if (part.done) break
    size += part.value.length
    if (size > 16384) { await reader.cancel(); return null }
    parts.push(part.value)
  }
  const bytes = new Uint8Array(size); let offset = 0
  for (const part of parts) { bytes.set(part, offset); offset += part.length }
  return new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

type Callback = { kind: Kind; url: URL; href: string; signature: string; form: URLSearchParams }
type Known = Callback & { db: D1Database; b: Row; line: Line; key: string; version: number | undefined; now: string }
/** What a callback changes: the call as it becomes, the answer, and the event that says so. */
type Change = { old: Row | null; row: Row; response: string; event: { kind: string; receipt: string; summary: string; data: Record<string, unknown> }; rings: boolean }
type Answer = Response | Change

/** Voice callbacks authenticate before reads of caller data or any business effect. `missed` hears of each call once it is saved as missed. */
export async function voiceEvents(request: Request, db: D1Database, missed: (callId: string) => void): Promise<Response | null> {
  const url = new URL(request.url), kind = paths[url.pathname as keyof typeof paths]
  if (!kind) return null
  if (request.method !== 'POST') return status(405)
  let form: URLSearchParams | null
  try { form = await boundedForm(request) } catch { return reject() }
  if (!form) return reject()
  const callback = { kind, url, href: request.url, signature: request.headers.get('x-twilio-signature') ?? '', form }
  // The desk may save something in the same instant. A caller is waiting, so look again rather than drop the call.
  for (let attempt = 0; attempt < 6; attempt++) {
    const answer = await answerCallback(callback, db, missed)
    if (answer) return answer
  }
  return status(503)
}

/** One reading of the records and one guarded write; null when they changed in between. */
async function answerCallback(callback: Callback, db: D1Database, missed: (callId: string) => void): Promise<Response | null> {
  const { url, form, kind } = callback
  const version = (await db.prepare('SELECT version FROM glove_meta WHERE id=1').first<{ version: number }>())?.version
  const b = await record(db, 'business'), line = lineOf(b), key = line && await lineKey(db, line)
  // Restore imports no provider key; reconnect changes the connection identity.
  if (!b || !line || !key) return reject()
  if (url.origin !== line.origin || url.username || url.password || !verifyTwilioSignature(callback.href, form, callback.signature, key) || form.get('AccountSid') !== line.accountSid || !callSid.test(form.get('CallSid') ?? '')) return reject()
  const known: Known = { ...callback, db, b, line, key, version, now: new Date().toISOString() }
  const answer = kind === 'inbound' ? await arrive(known) : kind === 'dial' ? await stepOver(known) : await onLeg(known)
  if (answer instanceof Response) return answer
  if (!await save(known, answer)) return null
  if (answer.row.outcome === 'missed') missed(answer.row.id)
  return xml(answer.response)
}

const identity = (line: Line, sid: string) => `voice:${digest(`${line.accountSid}:${sid}`)}`
const fingerprintOf = (form: URLSearchParams) => digest([...form.entries()].sort(([a], [z]) => a.localeCompare(z)).map(([k, v]) => `${k.length}:${k}${v.length}:${v}`).join(''))
const connected = (b: Row, line: Line) => b.voice?.enabled && b.voice.connectionId === line.connectionId
/** The settings still name this number, and the owner who approved them still holds that authority. */
const routing = async ({ db, b, line }: Known) => !!connected(b, line) && await currentStatusOwner(db, b.voice)

/** A call already on a customer keeps ringing only while it is still theirs: by their number, or because a person said so. */
async function stillTheirs({ db, b }: Known, call: Row) {
  if (!call.customerId) return true
  const customer = await record(db, 'customers', call.customerId)
  return !!customer && !customer.erasedAt && (!!call.chosen || !customer.mergedInto && isCallers(b, call.caller, customer.phone))
}
/** Whose call this is: whom a person said on a call of this caller's that still waits, or the only customer whose own phone it is. Nobody can be told from a number several customers share. */
async function callerCustomer({ db, b, now }: Known, caller: string): Promise<{ customerId: string | null; chosen?: true; sharedNumber?: true }> {
  const customers = (await db.prepare("SELECT data FROM glove_records WHERE kind='customers'").all<{ data: string }>()).results.map(r => JSON.parse(r.data) as Row), book = phoneBook(b, customers)
  // Kept on the call: whoever has the number later, this one may have been any of them.
  if (book.shared(caller)) return { customerId: null, sharedNumber: true }
  const calls = (await db.prepare("SELECT data FROM glove_records WHERE kind='conversations' AND json_extract(data,'$.provider')='twilio' AND json_extract(data,'$.caller')=?").bind(caller).all<{ data: string }>()).results.map(r => JSON.parse(r.data) as Row)
  const said = waitingCalls(calls, now).find(call => call.chosen && call.customerId)?.customerId as string | undefined
  return said ? { customerId: said, chosen: true } : { customerId: customers.find(c => !c.erasedAt && !c.mergedInto && isCallers(b, caller, c.phone))?.id ?? null }
}

async function arrive(known: Known): Promise<Answer> {
  const { db, b, line, form, url, now } = known, sid = form.get('CallSid')!, voice = b.voice
  if (form.get('To') !== line.number || url.search || form.get('CallStatus') !== 'ringing') return reject()
  if (!connected(b, line)) return xml(hangup)
  const id = identity(line, sid), old = await record(db, 'conversations', id), fingerprint = fingerprintOf(form), permitted = await routing(known)
  if (old) {
    if (old.initialFingerprint !== fingerprint) return reject()
    return xml(permitted && old.configId === voice.configId && old.outcome === 'ringing' && old.nextStep === 0 && await stillTheirs(known, old) ? old.initialResponse : hangup)
  }
  // The saved callback identity survives personal-outcome erasure as an inert tombstone.
  if (await db.prepare('SELECT 1 AS ok FROM glove_commands WHERE id=?').bind(id).first()) return xml(hangup)
  const from = callerOf(form.get('From'))
  // One of the firm's phones forwards to this very number: ringing it again would never end.
  if (from === line.number) return xml(busy)
  // A forwarded main line may give its own number instead of the caller's. Anybody can be behind it, so each such call stands alone.
  const passedOn = isCallers(b, from, b.phone), caller = passedOn ? null : from
  if (caller && (b.blockedCallers ?? []).some((blocked: Row) => blocked.number === caller)) return xml(busy)

  const recent = (await db.prepare("SELECT data FROM glove_records WHERE kind='conversations' AND json_extract(data,'$.provider')='twilio' AND json_extract(data,'$.createdAt')>?").bind(new Date(Date.parse(now) - day).toISOString()).all<{ data: string }>()).results.map(r => JSON.parse(r.data) as Row)
  const limits = limitsOf(voice), plan = planOf(voice, b.timezone, now), route = routeOf(voice, plan)
  // Calls that rang and calls that only heard a sentence are counted apart, so a busy night never uses up the day.
  const turnedAway = recent.filter(call => ['busy', 'limit'].includes(call.reason)), spoken = recent.filter(call => ['closed', 'setup'].includes(call.reason))
  const rang = recent.filter(call => !turnedAway.includes(call) && !spoken.includes(call)), silent = !permitted ? 'setup' : !route.length ? 'closed' : null, today = silent ? spoken : rang
  const reason = today.length >= limits.perDay || caller && today.filter(call => call.caller === caller).length >= perCaller(limits.perDay) ? 'limit'
    : silent ?? (rang.filter(call => ['ringing', 'talking'].includes(standing(call, now))).length >= limits.atOnce ? 'busy' : null)
  if ((reason === 'limit' || reason === 'busy') && (turnedAway.length >= listedBusy || !passedOn && turnedAway.filter(call => !call.passedOn && call.caller === caller).length >= listedBusyEach)) return xml(busy)
  // Nobody becomes a customer by calling.
  const whose = caller ? await callerCustomer(known, caller) : { customerId: null }
  const response = !reason ? dial(line, id, 0, route[0], { screen: !!voice.screen, minutes: limits.minutes }) : reason === 'closed' ? closed(b, caller) : reason === 'setup' ? sorry(b, caller) : busy
  const row: Row = {
    id, version: 1, createdAt: now, ...whose, jobId: null, kind: 'call', provider: 'twilio', providerCallId: sid, connectionId: line.connectionId, configId: voice.configId,
    called: line.number, caller, ...(passedOn ? { passedOn } : {}), direction: 'inbound', outcome: reason ? 'missed' : 'ringing', ...(reason ? { reason } : {}), desk: { state: 'waiting' }, durationSeconds: 0, minutes: 0, recording: null, recordingNotice: 'Not recorded', text: 'Call to the business number',
    by: { id: 'provider:Twilio', name: 'Twilio', role: 'provider' }, plan, screen: !!voice.screen, maxMinutes: limits.minutes, nextStep: 0, initialFingerprint: fingerprint, initialResponse: response, routeCount: route.length, receipts: {},
  }
  const why = { limit: 'the day’s call limit was reached', busy: 'every line allowed at once was in use', setup: 'the call settings need the owner', closed: 'the firm is closed' }
  return { old: null, row, response, rings: !reason, event: { kind: reason ? 'voice.missed' : 'voice.received', receipt: 'inbound', summary: reason ? `Twilio reported incoming call ${sid}; no phone rang because ${why[reason]}; recording is off` : `Twilio reported incoming call ${sid}; recording is off`, data: { dialCallId: null, status: 'ringing', ...(reason ? { reason } : {}) } } }
}

async function stepOver(known: Known): Promise<Answer> {
  const { db, b, line, form, url } = known, voice = b.voice, sid = form.get('CallSid')!, id = identity(line, sid), old = await record(db, 'conversations', id)
  if (form.get('To') !== line.number) return reject()
  if (old && !await stillTheirs(known, old)) return xml(hangup)
  const step = Number(url.searchParams.get('step')), dialled = form.get('DialCallStatus') ?? '', seconds = form.get('DialCallDuration') ?? '0'
  if (url.searchParams.size !== 2 || url.searchParams.get('callId') !== id || !Number.isInteger(step) || step < 0 || !old || step >= old.routeCount || old.connectionId !== line.connectionId || !old.passedOn && old.caller !== callerOf(form.get('From')) || form.has('DialCallSid') && !callSid.test(form.get('DialCallSid')!) || !terminal.includes(dialled) || !/^\d{1,5}$/.test(seconds)) return reject()
  const fingerprint = fingerprintOf(form), previous = old.receipts[`dial:${step}`], permitted = await routing(known) && old.configId === voice.configId
  if (previous) return previous.fingerprint === fingerprint ? xml(permitted && old.outcome === 'ringing' && old.nextStep === (previous.nextStep ?? step + 1) ? previous.response : hangup) : reject()
  // The provider says so when the two never spoke: the caller hung up while the phone was being answered.
  const spoke = form.get('DialBridged') !== 'false', ended = old.outcome === 'answered' && old.nextStep === step
  // The phone that had the call may already have reported its end.
  if (ended && spoke) return xml(hangup)
  if (old.nextStep !== step || old.outcome !== 'ringing' && !ended) return reject()
  // With the press-1 question a phone that merely picked up has not taken the call; a mobile's voicemail picks up too.
  const answered = spoke && (!!old.takenAt || !old.screen && dialled === 'completed')
  const route = permitted ? routeOf(voice, old.plan ?? 'open') : [], nextStep = stepAfter(route, step, dialled === 'completed')
  const gone = !!form.get('CallStatus') && form.get('CallStatus') !== 'in-progress' && form.get('CallStatus') !== 'ringing'
  const missed = !answered && (gone || !permitted || nextStep >= old.routeCount || !route[nextStep]), rings = !answered && !missed
  const response = answered ? hangup : missed ? sorry(b, old.caller) : dial(line, id, nextStep, route[nextStep], { screen: !!old.screen, minutes: old.maxMinutes ?? limitsOf(voice).minutes })
  const outcome = answered ? 'answered' : missed ? 'missed' : 'ringing', durationSeconds = answered ? Number(seconds) : 0
  // Somebody, or a mobile's voicemail, picked up at this step or an earlier one and never pressed 1.
  const notTaken = !!old.screen && !old.takenAt && dialled === 'completed', reason = gone ? 'hungUp' : notTaken || Object.values<Row>(old.receipts).some(receipt => receipt.notTaken) ? 'notTaken' : 'unanswered'
  const row: Row = { ...old, version: old.version + 1, nextStep, outcome, progressAt: known.now, ...(answered ? {} : { takenAt: null, takenBy: null }), ...(missed ? { reason } : {}), durationSeconds, minutes: durationSeconds / 60, receipts: { ...old.receipts, [`dial:${step}`]: { fingerprint, response, nextStep, providerCallId: form.get('DialCallSid'), status: dialled, durationSeconds: Number(seconds), ...(notTaken ? { notTaken } : {}) } } }
  return { old, row, response, rings, event: { kind: answered ? 'voice.answered' : missed ? 'voice.missed' : 'voice.routeFailed', receipt: `dial:${step}`, summary: `Twilio reported call ${sid}: ${outcome}, ${durationSeconds} seconds; leg ${form.get('DialCallSid') ?? 'none'}`, data: { dialCallId: form.get('DialCallSid'), status: dialled } } }
}

/** One of the firm's own phones: it picked up, pressed a key or hung up. */
async function onLeg(known: Known): Promise<Answer> {
  const { db, b, line, form, url, kind, now } = known, parent = form.get('ParentCallSid') ?? '', leg = form.get('CallSid')!
  const id = url.searchParams.get('callId') ?? '', step = Number(url.searchParams.get('step')), phone = Number(url.searchParams.get('phone'))
  if (!callSid.test(parent) || id !== identity(line, parent) || url.searchParams.size !== 3 || !Number.isInteger(step) || step < 0 || !Number.isInteger(phone) || phone < 0) return reject()
  const old = await record(db, 'conversations', id)
  if (!old || old.connectionId !== line.connectionId || step >= old.routeCount) return xml(hangup)
  const current = old.outcome === 'ringing' && old.nextStep === step && !old.takenAt && await stillTheirs(known, old)
  if (kind === 'screen') return xml(current && old.screen ? screenPrompt(line, b, { callId: id, step, phone }) : hangup)
  // Which phone it is, by the settings the call began with: the owner may have saved others while it rang.
  const number = old.configId === b.voice?.configId ? routeOf(b.voice, old.plan ?? 'open')[step]?.[phone] ?? null : null
  const taken = (): Change => ({ old, row: { ...old, version: old.version + 1, takenAt: now, takenBy: { step, phone, number, providerCallId: leg } }, response: '', rings: false, event: { kind: 'voice.taken', receipt: `taken:${step}:${phone}`, summary: `One of the firm's phones took call ${parent}`, data: { dialCallId: leg, status: 'in-progress' } } })
  const holds = old.takenBy?.providerCallId === leg
  if (kind === 'accept') return holds ? xml() : current && old.screen && form.get('Digits') === '1' ? taken() : xml(hangup)
  const callStatus = form.get('CallStatus')
  if (callStatus === 'in-progress') return current && !old.screen ? taken() : xml()
  // The provider may never report the step when the caller hangs up first, so the phone that had the call ends it.
  const seconds = form.get('CallDuration') ?? '0'
  // Without the press-1 question its end can also arrive before the news that it picked up.
  const had = holds && old.outcome === 'ringing' || current && !old.screen && Number(seconds) > 0
  if (callStatus !== 'completed' || !had || !/^\d{1,5}$/.test(seconds)) return xml()
  return { old, row: { ...old, version: old.version + 1, outcome: 'answered', durationSeconds: Number(seconds), minutes: Number(seconds) / 60 }, response: '', rings: false, event: { kind: 'voice.answered', receipt: `ended:${step}:${phone}`, summary: `Twilio reported call ${parent}: answered, ${Number(seconds)} seconds; leg ${leg}`, data: { dialCallId: leg, status: 'completed' } } }
}

/** One batch, guarded by everything the answer was worked out from. False when any of it changed. */
async function save({ db, b, line, key, version, now }: Known, { old, row, event, rings }: Change) {
  const guards = [
    rings ? statusOwnerAuthority(b.voice) : { sql: '1', params: [] },
    { sql: '(SELECT version FROM glove_meta WHERE id=1)=?', params: [version] },
    { sql: "EXISTS(SELECT 1 FROM glove_records WHERE kind='business' AND id=? AND version=? AND data=?)", params: [b.id, b.version, JSON.stringify(b)] },
    { sql: `(${keySql(line)})=?`, params: [key] },
    old ? { sql: "EXISTS(SELECT 1 FROM glove_records WHERE kind='conversations' AND id=? AND version=? AND data=?)", params: [row.id, old.version, JSON.stringify(old)] } : { sql: "NOT EXISTS(SELECT 1 FROM glove_records WHERE kind='conversations' AND id=?)", params: [row.id] },  ]
  const receipt = `${row.id}:${event.receipt}`
  try {
    await db.batch([
      db.prepare(`INSERT INTO glove_guard(id,ok) VALUES(?,CASE WHEN ${guards.map(g => `(${g.sql})`).join(' AND ')} THEN 1 ELSE 0 END)`).bind(newId(), ...guards.flatMap(g => g.params)),
      db.prepare("INSERT INTO glove_records(kind,id,version,data) VALUES('conversations',?,?,?) ON CONFLICT(kind,id) DO UPDATE SET version=excluded.version,data=excluded.data,revision=NULL").bind(row.id, row.version, JSON.stringify(row)),
      ...(old ? [] : [db.prepare('INSERT INTO glove_commands(id,actor_id,type,digest,result,created_at) VALUES(?,?,?,?,?,?)').bind(row.id, 'provider:Twilio', 'voice.callback', row.initialFingerprint, JSON.stringify({ ok: true, result: { id: row.id, customerId: row.customerId } }), now)]),
      providerEvent(db, { id: receipt, at: now, commandId: receipt, provider: 'Twilio', subjectKind: 'conversation', subjectId: row.id, kind: event.kind, summary: event.summary, data: { customerId: row.customerId, providerCallId: row.providerCallId, ...event.data, durationSeconds: row.durationSeconds, recording: false } }),
      db.prepare('UPDATE glove_meta SET version=version+1 WHERE id=1'), db.prepare('DELETE FROM glove_guard'),
    ])
    return true
  } catch { return false }
}
