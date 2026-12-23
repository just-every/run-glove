import { days } from '../eligibility'
import type { State } from '../model'
import { callerWords } from '../voice/desk'
import { bounds } from '../voice/policy'
import { settledAs } from '../voice/desk-commands'
import { clock, customer, facts, flag, free, known, many, object, oneOf, standard, string, version, type Args, type Effect, type Office } from './office-tool'

// COMM-009 through the agent door: what an agent does with a call nobody took,
// and what it may suggest about how the firm's phones ring. It never calls or
// texts anybody, blocks a caller, names a phone or turns calls on.

const call = (args: Args): ['conversations', string] => ['conversations', args.callId]
const change = (type: string) => (args: Args, s: State) => ({ type, payload: { ...args, version: version(s, ...call(args)) } })
const from = (s: State, args: Args) => callerWords(known(s, ...call(args)))
/** The caller's saved customer, or the number they rang from. */
const caller = (s: State, args: Args) => { const saved = customer(s, known(s, ...call(args)).customerId); return 'id' in saved ? saved : { name: from(s, args) } }
const plain = (args: Args, s: State, ...items: Parameters<typeof facts>): Effect => ({ classes: [standard()], summary: { target: caller(s, args), items: facts(...items) } })
const settled: Record<(typeof settledAs)[number], string> = { calledBack: 'somebody called back', noNeed: 'no call back needed', unwanted: 'unwanted call' }
const within = ([minimum, maximum]: readonly [number, number]) => ({ type: 'integer', minimum, maximum })

export const callTools: Office[] = [
  { name: 'glove.calls.note', title: 'Note something on a missed call', clauses: ['COMM-009'], classes: ['standard'],
    description: 'Adds a note to a call nobody took, for whoever calls back. The call keeps waiting. It calls and texts nobody.',
    schema: object({ callId: string(), note: string(2000) }, ['callId', 'note']), record: call, command: change('call.note'),
    effect: (args, { before }) => plain(args, before, `Note on the missed call from ${from(before, args)}`, args.note) },
  { name: 'glove.calls.link', title: 'Say which customer a missed call is from', clauses: ['COMM-009'], classes: ['standard'],
    description: 'Links a missed call to a customer already in Glove. candidates in the read are customers with that number: link only when you know it was them, because several people can share a number.',
    schema: object({ callId: string(), customerId: string() }, ['callId', 'customerId']), record: call, command: change('call.link'),
    effect: (args, { before }) => plain(args, before, `The missed call from ${from(before, args)} was ${known(before, 'customers', args.customerId).name}`) },
  { name: 'glove.calls.customer', title: 'Add the caller as a customer', clauses: ['COMM-009', 'CUST-001'], classes: ['standard'],
    description: 'Adds a customer with the number the call came from and links the call to them. Use it only when a person learned who rang. phone counts only for a withheld number. A number that is already a customer’s is refused as duplicate: link the call to them, or repeat with another true for a different person.',
    schema: object({ callId: string(), name: string(), kind: oneOf('residential', 'business'), email: free(), address: free(500), phone: free(40), another: flag }, ['callId', 'name']), record: call, command: change('call.customer'),
    effect: (args, { before }) => plain(args, before, `New customer ${args.name} from the missed call from ${from(before, args)}`, args.address, args.email) },
  { name: 'glove.calls.close', title: 'Close a missed call', clauses: ['COMM-009'], classes: ['standard'],
    description: 'Takes a missed call off the list. how is calledBack only when a person really spoke with the caller; noNeed when no call back is needed; unwanted for a sales or nuisance call. Say in note who spoke with them and what was said. Closing blocks nobody.',
    schema: object({ callId: string(), how: oneOf(...settledAs), note: free(2000) }, ['callId', 'how']), record: call, command: change('call.close'),
    effect: (args, { before }) => plain(args, before, `Close the missed call from ${from(before, args)}: ${settled[args.how as keyof typeof settled]}`, args.note) },
  { name: 'glove.calls.reopen', title: 'Put a closed call back', clauses: ['COMM-009'], classes: ['standard'],
    description: 'Puts a call that was closed by mistake back on the list of calls to return.',
    schema: object({ callId: string() }, ['callId']), record: call, command: change('call.reopen'),
    effect: (args, { before }) => plain(args, before, `Put the missed call from ${from(before, args)} back on the list`) },
  { name: 'glove.phone.propose', title: 'Suggest how the firm’s phones ring', clauses: ['COMM-009'], classes: ['standard'],
    description: 'Only for the owner’s agent. Suggests all call settings together: order or together, whether whoever picks up presses 1 first (screen), the hours in the business’s time zone (none means always), what happens outside them, and the limits. Outside the hours, ring and onCall need hours. Read glove.phone.read first and repeat what should stay. Nothing changes until the owner saves it. The phones that ring, the business number, the provider account and turning calls on are the owner’s alone.',
    schema: object({ mode: oneOf('order', 'together'), screen: flag, hours: many(object({ day: oneOf(...days), start: clock, end: clock }, ['day', 'start', 'end']), 21), outside: oneOf('message', 'ring', 'onCall'),
      limits: object({ atOnce: within(bounds.atOnce), minutes: within(bounds.minutes), perDay: within(bounds.perDay) }), note: free(1000) }, ['mode', 'screen', 'hours', 'outside']),
    record: () => null, command: args => ({ type: 'voice.propose', payload: args }),
    effect: args => ({ classes: [standard()], summary: { target: { name: 'Call settings' }, items: facts(args.mode === 'together' ? 'Ring every phone together' : 'Ring the phones in order', args.screen ? 'Whoever picks up presses 1' : 'Whoever picks up has the call',
      args.hours.length ? args.hours.map((span: Args) => `${span.day} ${span.start}–${span.end}`).join(', ') : 'At every hour', `Outside the hours: ${{ message: 'a closing message', ring: 'ring the same phones', onCall: 'ring the on-call phone' }[args.outside as string]}`, args.note) } }),
    answer: () => ['business', 'business'] },
]
