import assert from 'node:assert/strict'
import { caller } from './twilio-calls.mjs'

// COMM-009, DATA-010: a phone line, its key and a missed call cross a real
// installation archive: the call and the settings survive, the key does not.

const line = { accountSid: 'AC' + '8'.repeat(32), authToken: '9'.repeat(32), number: '+13125550340' }
const phones = ['+13125550341']
const version = async owner => (await owner.get('/api/glove/state')).business[0].version
const missed = running => caller(running.provider, running.origin, line, { from: '+13125550342', id: 'archive' })

export async function connectPhoneLine(running, owner) {
  await owner.cmd('voice.connect', { version: await version(owner), provider: 'twilio', ...line })
  await owner.cmd('voice.configure', { version: await version(owner), enabled: true, approved: true, phones, mode: 'order', screen: true })
  const call = missed(running), ringing = await call.arrive()
  await call.nobodyAnswers()
  const [waiting] = (await owner.get('/api/glove/state')).missedCalls.waiting
  assert.equal(waiting.caller, '+13125550342')
  return { secret: line.authToken, ringing, waiting }
}

export async function restoredPhoneLine(running, owner, source) {
  assert.deepEqual((await owner.get('/api/glove/state')).missedCalls.waiting, [source.waiting], 'a missed call still waits after a restore')
  const setup = await owner.get('/api/glove/voice/setup')
  assert.deepEqual([setup.line.number, setup.line.connected, setup.voice.phones], [line.number, false, phones])
  assert.equal(setup.steps.find(step => step.id === 'account').state, 'todo', 'the owner is told to enter the key again')
  const later = caller(running.provider, running.origin, line, { from: '+13125550342', id: 'after-restore' })
  assert.equal((await later.arrive()).status, 401, 'no call is believed before the owner connects the number again')
  // The provider reaches the restored installation with a step of the call from before the backup.
  const earlier = missed(running), action = new URL(source.ringing.action)
  earlier.now = { ...source.ringing, action: new URL(action.pathname + action.search, running.origin).href }
  assert.equal((await earlier.stepEnds()).status, 401, 'a call from before the restore changes nothing')
}
