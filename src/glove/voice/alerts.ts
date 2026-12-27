import type { Bindings } from '../../auth.server'
import branding from '../../branding.json'
import { branchLimit } from '../access'
import { branchState } from '../branch-access'
import type { Row, State } from '../model'
import { deliver, signer, sweep } from '../push'
import { load } from '../storage'
import { providerEvent } from '../timeline'
import { waitingCalls } from './desk'
import { standing } from './policy'

// COMM-009: a person who deals with missed calls can have a device tell them
// that one came in. Each person turns it on for each device; it starts off.
// The alert is one fixed line, because a locked screen shows it to anybody:
// never who rang, when or how often. It is sent after the call is saved, so a
// push service that fails or is slow neither loses the call nor holds up the
// caller, and once for each call, however often the provider repeats itself.

/** All a device is ever told. `view` is where a tap leads. */
const alert = JSON.stringify({ title: branding.name, body: 'A call was missed. Open to see who to call back.', view: 'missed-calls' })
/** The provider can leave out its last word, so nobody saves that call as missed. The scheduled round looks this far back for one. */
const lookBack = 60 * 60_000
/** Told of once: the event that says so is the claim. */
const told = (callId: string) => `${callId}:alert`

/** Whether this call is on the missed-call list this person reads. Somebody limited to a branch does not see a stranger's. */
const onTheirList = async (db: D1Database, s: State, operatorId: string, call: Row, now: string) =>
  waitingCalls(branchState(s, { id: operatorId, branch: (await branchLimit(db, operatorId)).branch }).conversations, now, s.conversations).some(waiting => waiting.id === call.id)

/** One alert to each device of each person who chose it and still sees this call. */
export async function alertMissedCall(env: Bindings, callId: string) {
  const db = env.DB
  try {
    const s = await load(db), call = s.conversations.find(c => c.id === callId), by = await signer(env, s.business[0]), at = new Date().toISOString()
    if (!call || !by) return
    // Whoever signed out, lost the role or turned it off is gone from here on.
    await sweep(db)
    const chosen = (await db.prepare("SELECT id,operator_id AS operatorId,endpoint,p256dh,auth FROM glove_push_subscriptions WHERE topic='calls'").all<Row>()).results, sees = new Map<string, boolean>()
    for (const { operatorId } of chosen) if (!sees.has(operatorId)) sees.set(operatorId, await onTheirList(db, s, operatorId, call, at))
    const devices = chosen.filter(d => sees.get(d.operatorId))
    if (!devices.length) return
    const id = told(call.id)
    const claim = await providerEvent(db, { id, at, commandId: id, provider: branding.name, system: true, subjectKind: 'conversation', subjectId: call.id, kind: 'call.alerted', summary: `A missed call: one alert to ${devices.length === 1 ? '1 device' : `${devices.length} devices`}`, data: { customerId: call.customerId, devices: devices.length } }).run()
    if (!claim.meta.changes) return
    await Promise.all(devices.map(d => deliver(db, d, alert, by, { commandId: id, jobId: null, data: {}, urgency: 'high' })))
  } catch (error) {
    console.error('glove missed-call alert not sent', error instanceof Error ? error.name : 'error')
  }
}

/** The scheduled round: calls that went silent, which only time shows were missed. */
export async function alertSilentCalls(env: Bindings, at: string) {
  try {
    if (!await env.DB.prepare("SELECT 1 AS some FROM glove_push_subscriptions WHERE topic='calls' LIMIT 1").first()) return
    const silent = (await env.DB.prepare("SELECT data FROM glove_records c WHERE kind='conversations' AND json_extract(data,'$.provider')='twilio' AND json_extract(data,'$.outcome')='ringing' AND json_extract(data,'$.createdAt')>? AND NOT EXISTS(SELECT 1 FROM glove_events WHERE id=c.id||':alert')").bind(new Date(Date.parse(at) - lookBack).toISOString()).all<{ data: string }>()).results.map(r => JSON.parse(r.data) as Row)
    for (const call of silent) if (standing(call, at) === 'missed') await alertMissedCall(env, call.id)
  } catch (error) {
    console.error('glove missed-call alerts not checked', error instanceof Error ? error.name : 'error')
  }
}
