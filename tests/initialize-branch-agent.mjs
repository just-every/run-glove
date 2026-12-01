import assert from 'node:assert/strict'

let branchAgent
export function takeBranchAgent() {
  const agent = branchAgent
  branchAgent = undefined
  return agent
}

/** Exercise the native invite and confirmation lifecycle in the hosted verifier. */
async function initialize({ request, origin, email, owner, mail }) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' }
  const invited = await request(origin + '/auth/invite', {
    method: 'POST', headers: { ...headers, Cookie: owner.cookie },
    body: JSON.stringify({ email, displayName: 'Casey Coordinator', role: 'member' }),
  })
  if (invited.status !== 202) throw new Error(`Native invitation returned HTTP ${invited.status} (${(await invited.json()).error})`)
  await invited.body?.cancel()
  const confirmation = mail.read({ limit: 1 })[0]?.text.match(/\/auth\/confirm\?token=([^\s]+)/)
  assert.ok(confirmation, 'captured native invitation')
  const signedIn = await request(origin + '/auth/confirm', {
    method: 'POST', redirect: 'manual', headers,
    body: JSON.stringify({ token: decodeURIComponent(confirmation[1]) }),
  })
  if (signedIn.status !== 303) throw new Error(`Native confirmation returned HTTP ${signedIn.status}`)
  const cookie = signedIn.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  assert.ok(cookie, 'confirmed native session')
  const session = await request(origin + '/auth/session', { headers: { Cookie: cookie } })
  assert.equal(session.status, 200)
  branchAgent = { id: (await session.json()).operator.id, cookie }
  return signedIn
}

export default async function (context) {
  try { return await initialize(context) }
  catch (error) {
    console.log(`Branch-agent fixture: ${error.message}`)
    throw error
  }
}
