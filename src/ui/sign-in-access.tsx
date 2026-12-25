import type { Rec } from './api'
import { Confirm } from './confirm'

// Ends or gives back one person's sign-in, for somebody who leaves the firm.
// The account and everything they recorded stay; every session of theirs ends
// with the change.

const problems: Record<string, string> = {
  authority_changed: 'This changed while you were looking. Reload and try again.',
  invitation_required: 'This person has to accept a new invitation. Invite them again below.',
}

/** `by` is the sign-in role of whoever is looking: an owner decides about everybody, an admin only about members. `approvedRinging`: the phones ring on this person's word. */
export function SignInAccess({ person, by, approvedRinging, setError, refresh }: { person: Rec; by: string | undefined; approvedRinging: boolean; setError: (error: any) => void; refresh: () => Promise<void> }) {
  const first = String(person.name).split(/\s+/)[0]
  async function set(status: 'active' | 'inactive') {
    setError(null)
    const response = await fetch('/auth/operator/status', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operatorId: person.id, status }) }).catch(() => null)
    const body = await response?.json().catch(() => null) as { error?: string } | null
    if (!response?.ok) setError({ code: 'SIGN_IN', message: problems[body?.error ?? ''] ?? `${person.name}'s sign-in was not changed.` })
    await refresh()
  }
  if (person.nativeRole === 'owner' || person.status === 'invited' || by !== 'owner' && !(by === 'admin' && person.nativeRole === 'member')) return null
  if (person.status === 'inactive') return <button type="button" onClick={() => void set('active')}>Let {first} sign in again</button>
  return <Confirm ask={`End ${first}'s sign-in`} question={`${person.name} is signed out on every phone and computer and cannot sign in again. Their visits and records stay. If their phone rings for calls, take it off the Calls page too.${approvedRinging ? ` ${first} saved the phones that ring for your callers, so none rings from now on: save them again on the Calls page straight away.` : ''}`} yes="End sign-in" danger onYes={() => void set('inactive')} />
}
