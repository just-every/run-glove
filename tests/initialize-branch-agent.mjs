import assert from 'node:assert/strict'

let branchAgent
export function takeBranchAgent() {
  const agent = branchAgent
  branchAgent = undefined
  return agent
}

/** Exercise the native invite and confirmation lifecycle in the hosted verifier. */
export default async function ({ request, origin, email, owner, mail }) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' }
  const invited = await request(origin + '/auth/invite', {
    method: 'POST', headers: { ...headers, Cookie: owner.cookie },
    body: JSON.stringify({ email, displayName: 'Casey Coordinator', role: 'member' }),
  })
  assert.equal(invited.status, 202, 'native invitation')
  await invited.body?.cancel()
  const confirmation = mail.read({ limit: 1 })[0]?.text.match(/\/auth\/confirm\?token=([^\s]+)/)
  assert.ok(confirmation, 'captured native invitation')
  const signedIn = await request(origin + '/auth/confirm', {
    method: 'POST', redirect: 'manual', headers,
    body: JSON.stringify({ token: decodeURIComponent(confirmation[1]) }),
  })
  assert.equal(signedIn.status, 303, 'native confirmation')
  const cookie = signedIn.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  assert.ok(cookie, 'confirmed native session')
  const session = await request(origin + '/auth/session', { headers: { Cookie: cookie } })
  assert.equal(session.status, 200)
  branchAgent = { id: (await session.json()).operator.id, cookie }
  return signedIn
}
