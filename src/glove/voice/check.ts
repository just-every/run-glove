import type { Row, State } from '../model'
import { currentStatusOwner } from '../visit-status-policy'
import { reasons } from './desk'
import { bounds, defaults, isOpen, limitsOf, lineKey, lineOf, standing, type Line } from './policy'
import { takenThisWeek } from './taken'

// COMM-009: what still stands between a caller and the firm's phones. Glove
// reads the number's settings at the provider with the owner's key; it changes
// nothing there, orders nothing and places no call.

export type Step = { id: string; state: 'done' | 'todo' | 'unknown'; text: string; next?: string }
type Provider = { reach: 'ok' | 'refused' | 'unreachable'; status?: string; trial?: boolean; number?: Row | null }

async function ask(line: Line, key: string, path: string): Promise<{ status: number; body: any } | null> {
  try {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${line.accountSid}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { authorization: `Basic ${btoa(`${line.accountSid}:${key}`)}`, accept: 'application/json' } })
    return { status: response.status, body: await response.json().catch(() => null) }
  } catch { return null }
}
async function provider(line: Line, key: string): Promise<Provider> {
  const [account, numbers] = await Promise.all([ask(line, key, '.json'), ask(line, key, `/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(line.number)}`)])
  if (account && [401, 403, 404].includes(account.status)) return { reach: 'refused' }
  if (account?.status !== 200 || numbers?.status !== 200 || !Array.isArray(numbers.body?.incoming_phone_numbers)) return { reach: 'unreachable' }
  return { reach: 'ok', status: account.body?.status, trial: account.body?.type === 'Trial', number: numbers.body.incoming_phone_numbers.find((n: Row) => n.phone_number === line.number) ?? null }
}

const local = (origin: string) => new URL(origin).protocol !== 'https:'
export const inboundAddress = (origin: string) => `${origin}/api/glove/voice/inbound`

function numberStep(line: Line, found: Provider): Step {
  const number = found.number, wanted = inboundAddress(line.origin), id = 'address'
  const paste = `In Twilio, open Phone Numbers → Manage → Active numbers → ${line.number}. Under Voice, “A call comes in”, choose Webhook, paste ${wanted}, choose HTTP POST and save.`
  if (!number) return { id, state: 'todo', text: `${line.number} is not in this Twilio account.`, next: 'Buy the number in Twilio, or move your own to it, then check again.' }
  if (number.capabilities?.voice === false) return { id, state: 'todo', text: `${line.number} cannot take calls.`, next: 'Choose a Twilio number with Voice, and connect that one instead.' }
  if (number.trunk_sid) return { id, state: 'todo', text: 'Twilio sends this number’s calls to a SIP trunk, not to Glove.', next: `Remove the trunk from the number first. ${paste}` }
  if (number.voice_application_sid) return { id, state: 'todo', text: 'Twilio sends this number’s calls to a TwiML app, not to Glove.', next: paste }
  if (number.voice_url !== wanted) return { id, state: 'todo', text: number.voice_url ? 'Twilio sends this number’s calls to another address.' : 'Twilio does not know yet where to send this number’s calls.', next: paste }
  if (number.voice_method && number.voice_method !== 'POST') return { id, state: 'todo', text: 'Twilio sends this number’s calls with GET.', next: 'On the same line in Twilio, choose HTTP POST and save.' }
  return { id, state: 'done', text: `Twilio sends calls to ${line.number} to Glove.` }
}
/** What Twilio does while Glove cannot be reached. Glove's own address there would fail with it. */
function outageStep(line: Line, found: Provider): Step {
  const set: string | undefined = found.number?.voice_fallback_url, own = !!set && URL.canParse(set) && new URL(set).host === new URL(line.origin).host, id = 'outage'
  if (set && !own) return { id, state: 'done', text: 'Something is set at Twilio for the time Glove cannot be reached. Glove cannot tell whom it rings.' }
  return { id, state: 'todo', text: `${own ? '“Primary handler fails” at Twilio leads back to Glove itself, which is no help while Glove cannot be reached.' : 'Nothing is set at Twilio for the time Glove cannot be reached.'} Callers then hear an error, and nobody is told that they rang.`,
    next: 'On the same page in Twilio, at “Primary handler fails”, set something that does not depend on Glove, such as a TwiML Bin that rings one of your phones. The Calls page has the text for one.' }
}
/** When the phones ring, as the owner chose it. */
const ringingWords = ({ hours, outside }: Row) => !hours?.length || outside === 'ring' ? ', at every hour of the day and night' : outside === 'onCall' ? ' in your hours, and for the on-call phone outside them' : ' in your hours'

/** What happened to the latest call to this number, also one from before its key was entered again. */
function lastCall(s: State, line: Line, now: string) {
  const call = s.conversations.filter(c => c.provider === 'twilio' && c.direction === 'inbound' && (c.called === line.number || c.connectionId === line.connectionId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  return call ? { at: call.createdAt, caller: call.caller, passedOn: !!call.passedOn, state: standing(call, now), reason: call.reason ?? null, why: standing(call, now) === 'missed' ? reasons[call.reason ?? 'unanswered'] : null, durationSeconds: call.durationSeconds } : null
}

/** The setup page's own reading. `ask` also looks at the provider. */
export async function voiceSetup(db: D1Database, s: State, now: string, origin: string, asked: boolean) {
  const b = s.business[0], line = lineOf(b), key = line && await lineKey(db, line), voice = b?.voice
  const steps: Step[] = []
  if (local(line?.origin ?? origin)) steps.push({ id: 'online', state: 'todo', text: 'This Glove runs on one computer, so Twilio cannot reach it.', next: 'Put Glove online on its own web address first. Everything else on this page can be filled in now.' })
  else if (line && line.origin !== origin) steps.push({ id: 'online', state: 'todo', text: 'Glove has moved to another web address since the number was connected.', next: 'Connect the number again, then paste the new address in Twilio.' })
  steps.push(!line ? { id: 'account', state: 'todo', text: 'No phone account is connected.', next: 'Enter your Twilio account and number under Your number.' }
    : key ? { id: 'account', state: 'done', text: `${line.number} is connected.` }
      : { id: 'account', state: 'todo', text: 'The key for this number is not stored here.', next: line.forTexts ? 'Connect the number again under Customer texts.' : 'Connect the number again. After Glove is restored from a backup, keys are always entered afresh.' })
  if (line && key) {
    const found = asked ? await provider(line, key) : null
    if (!found) steps.push({ id: 'address', state: 'unknown', text: 'Not checked yet whether Twilio sends the calls here.', next: 'Press Check the setup.' })
    else if (found.reach === 'refused') steps.push({ id: 'key', state: 'todo', text: 'Twilio refused the Account SID and Auth Token.', next: 'Copy both again from the first page of the Twilio console and connect the number again.' })
    else if (found.reach === 'unreachable') steps.push({ id: 'address', state: 'unknown', text: 'Twilio did not answer the check.', next: 'Try again in a minute.' })
    else {
      if (found.status && found.status !== 'active') steps.push({ id: 'active', state: 'todo', text: `Twilio says this account is ${found.status}.`, next: 'Open the Twilio console and follow what it asks for, usually a payment.' })
      if (found.trial) steps.push({ id: 'trial', state: 'todo', text: 'This is a Twilio trial account. It plays a trial notice and rings only phones you have verified there.', next: 'Upgrade the account in Twilio before customers call this number.' })
      const address = numberStep(line, found)
      steps.push(address, ...(address.state === 'done' ? [outageStep(line, found)] : []))
    }
  }
  const approved = !!voice?.enabled && !!line && voice.connectionId === line.connectionId, current = approved && await currentStatusOwner(db, voice)
  const rung = current ? voice.phones.length + (voice.forward ? 1 : 0) : 0
  steps.push(current ? { id: 'phones', state: 'done', text: `Ringing is on, for ${rung} phone${rung === 1 ? '' : 's'}${ringingWords(voice)}.${voice.screen ? '' : ' Whoever picks up has the call. A mobile’s own voicemail can take one that way, and that caller is not under Missed calls.'}` }
    : approved ? { id: 'phones', state: 'todo', text: 'The owner who turned calls on has changed their account since, so no phone rings. Callers hear that nobody can answer, and stand under Missed calls.', next: 'Save the phones once more to turn ringing back on.' }
      : { id: 'phones', state: 'todo', text: voice ? 'Ringing is off. Glove hangs up on whoever calls this number.' : 'No phones are chosen, so Glove hangs up on whoever calls this number.', next: 'Choose whose phones ring, then save.' })
  const last = line && lastCall(s, line, now)
  if (line) steps.push(last ? { id: 'tried', state: 'done', text: 'A call has come through this number.' } : { id: 'tried', state: 'todo', text: 'No call has come through this number yet.', next: `Call ${line.number} from a phone that is not on the list, before you give it to customers or move your main number.` })
  return {
    version: b?.version ?? null, line: line ? { number: line.number, accountSid: line.accountSid, forTexts: line.forTexts, connected: !!key } : null, textsNumber: b?.sms?.fromNumber ?? null,
    voice: voice ? { enabled: !!voice.enabled, phones: [...voice.phones ?? [], ...(voice.forward ? [voice.forward] : [])], mode: voice.mode ?? defaults.mode, screen: !!voice.screen, hours: voice.hours ?? [], outside: voice.outside ?? defaults.outside, onCall: voice.onCall ?? null, limits: limitsOf(voice) } : null,
    proposal: b?.voiceProposal ?? null, blocked: (b?.blockedCallers ?? []).filter((entry: Row) => entry.number.startsWith('+')).map((entry: Row) => ({ number: entry.number, at: entry.at, by: entry.by.name })),
    ringsNow: current && isOpen(voice, b.timezone, now), address: inboundAddress(line?.origin ?? origin), bounds, defaults, steps, ready: steps.every(step => step.state === 'done'), checked: asked, lastCall: last, ...takenThisWeek(s, now),
  }
}
