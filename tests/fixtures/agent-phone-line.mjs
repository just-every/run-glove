import { randomUUID } from 'node:crypto'
import { caller } from './twilio-calls.mjs'

// The synthetic business number of the agent journey. Its provider is played
// here by signed callbacks alone: nothing is dialled and nobody is asked.
export const phoneLine = { accountSid: 'AC' + '5'.repeat(32), authToken: '6'.repeat(32), number: '+13125550300' }

let callers = 0
/** Somebody new rings the business number and nobody picks up. */
export async function missedCall(request, origin) {
  const send = async signed => request(signed.url, { method: signed.method, headers: Object.fromEntries(signed.headers), body: await signed.text() })
  const from = `+1312556${String(1000 + ++callers)}`, call = caller(send, origin, phoneLine, { from, id: randomUUID() })
  const heard = await call.arrive()
  if (heard.status !== 200 || !heard.rings.length) throw Error('The synthetic call did not reach the business number')
  await call.nobodyAnswers()
  return from
}
