// Pantry's sales ledger calls. Only the installation chooses the address and
// credential. A redirect is never followed, so the credential goes nowhere else.
import type { Bindings } from '../../auth.server'
import { fail } from '../model'
import type { Entry } from './entries'

type Account = { id: string; code: string; name: string }
export type Books = { currency: string; booksStart: string; closedMonths: string[]; incomeAccounts: Account[]; bankAccounts: Account[]; badDebtAccounts: Account[]; taxCodes: { id: string; [key: string]: unknown }[] }
export type Accounts = { income: string | null; bank: string | null; badDebts: string | null; salesTax: string | null }
export type Result = { id: string; status: string; recordedOn?: string; code?: string; message?: string; next?: string }
export const MAX_RECORD = 20, MAX_CHECK = 5000

const envelope = { shape: 'sales-ledger/1', source: 'glove' }

export function pantryOrigin(env: Bindings) {
  if (!env.PANTRY_ORIGIN || !env.PANTRY_INTEGRATION_TOKEN) return null
  let url: URL
  try { url = new URL(env.PANTRY_ORIGIN) } catch { return null }
  const local = env.AUTH_LOCAL === 'true' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
  return url.origin
}

const credentialNext = 'Ask the owner to create a Pantry integration credential with the scopes contacts:write, invoices:write, payments:write and post, and to set PANTRY_ORIGIN (Pantry’s https address) and PANTRY_INTEGRATION_TOKEN in Glove’s private settings.'
const unreachable = () => fail('PANTRY_UNREACHABLE', 'Pantry did not answer, so its result is unknown.', { next: 'Call glove.books.send again with a new idempotency key. Pantry records each entry only once.' }, 502)
const unclear = () => fail('PANTRY_INVALID_RESPONSE', 'Pantry gave an answer Glove cannot read.', { next: 'Check that PANTRY_ORIGIN is a current Pantry, then call again. Pantry records each entry only once.' }, 502)

export function pantry(env: Bindings) {
  const origin = pantryOrigin(env)
  if (!origin) fail('PANTRY_CONNECTION_MISSING', 'Glove is not connected to Pantry.', { next: credentialNext })

  async function call(path: string, body?: unknown): Promise<any> {
    let response: Response
    try {
      response = await fetch(`${origin}/api/pantry/integration/v1/${path}`, {
        method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(30_000),
        headers: { authorization: `Bearer ${env.PANTRY_INTEGRATION_TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
    } catch { return unreachable() }
    if (response.status >= 500) return unreachable()
    if (response.status === 401) fail('PANTRY_CREDENTIAL_REFUSED', 'Pantry does not accept Glove’s credential.', { next: credentialNext })
    if (response.status === 403) fail('PANTRY_SCOPES_MISSING', 'Glove’s Pantry credential may not do this.', { next: credentialNext })
    if (response.status === 404) fail('PANTRY_TOO_OLD', 'This Pantry cannot take Glove’s entries yet. Nothing in this call was recorded.', { next: 'Ask the owner to update Pantry to a version with the sales ledger, and to check that PANTRY_ORIGIN is Pantry’s own address. Then call again.' })
    if (response.status === 429) fail('PANTRY_BUSY', 'Pantry has had too many calls this minute.', { next: 'Wait one minute, then call again.' })
    let answer: any
    try { answer = await response.json() } catch { return unclear() }
    if (response.ok) return answer && typeof answer === 'object' ? answer : unclear()
    const reason = typeof answer?.error === 'string' ? answer.error : answer?.error?.message
    return fail('PANTRY_REFUSED', typeof reason === 'string' ? reason.slice(0, 500) : `Pantry refused the call (${response.status}).`, { next: 'Nothing in this call was recorded. Clear the reason in Pantry, then call again.' })
  }
  const results = async (path: string, body: { entries: Entry[] }): Promise<Result[]> => {
    const answer = await call(path, { ...envelope, ...body })
    const list = answer.results
    return Array.isArray(list) && list.length === body.entries.length && list.every((r, i) => r?.id === body.entries[i].id && typeof r.status === 'string') ? list : unclear()
  }
  return {
    async books(): Promise<Books> {
      const answer = await call('sales-ledger')
      if (![answer.incomeAccounts, answer.bankAccounts, answer.taxCodes].every(Array.isArray) || typeof answer.currency !== 'string') return unclear()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(answer.booksStart ?? '')) fail('PANTRY_NOT_READY', 'Pantry has no start date for its books.', { next: 'Ask the owner to finish setting up the company in Pantry.' })
      return answer
    },
    record: (entries: Entry[], accounts: Accounts, recordLateOn: string | null) => results('sales-ledger', { startedBy: 'agent', accounts, recordLateOn, entries } as { entries: Entry[] }),
    async standing(entries: Entry[]) {
      const found = new Map<string, Result>()
      for (let i = 0; i < entries.length; i += MAX_CHECK) for (const r of await results('sales-ledger/check', { entries: entries.slice(i, i + MAX_CHECK) })) found.set(r.id, r)
      return found
    },
    async check(from: string, to: string, figures: { customersOwe: number; customersOweBefore: number }, entries: Entry[]) {
      const answer = await call('sales-ledger/check', { ...envelope, from, to, figures, entries })
      return typeof answer.agrees === 'boolean' && answer.figures && Array.isArray(answer.differences) ? answer : unclear()
    },
  }
}
