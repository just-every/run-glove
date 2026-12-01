import { eraseLocalCopies, refersErased } from './privacy-cache'
import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { forgetDay, keepDay, offlineSession, readDay } from './offline-day'

export type Rec = { id: string; version: number; [key: string]: any }
export type Glove = {
  reviewJobs?: { id: string; workReady: boolean; reason: string | null }[]; privacyFences?: string[]; version: number; mailCallbacks?: { verifiedAt: string | null; previousUntil: string | null; warning: string | null }; companycamConfigured: boolean; mailConnected?: boolean; smsConnected?: boolean; messages?: Rec[]; messageStates?: Record<string, { status: string; text: string; next: string | null; at: string }>; emailWarnings?: Record<string, { to: string; status: string; text: string; next: string | null }>; actor: { branch?: { id: string | null; version: number }; id: string; name: string; role: string; roleName: string | null; commands: string[]; reads: string[] }
  routes: Rec[]; privacyRequests: Rec[]; quoteLinks: Rec[]; bookingOffers: Rec[]; serviceReports: Rec[]; serviceReportLinks: Rec[]; business: Rec[]; branchAccess: Rec[]; branches: Rec[]; customers: Rec[]; sites: Rec[]; services: Rec[]; technicians: Rec[]; enquiries: Rec[]; quotes: Rec[]; jobs: Rec[]; visits: Rec[]
  payouts: Rec[]; financings: Rec[]; payments: Rec[]; captures: Rec[]; equipment: Rec[]; expenses: Rec[]; invoices: Rec[]; exports: Rec[]; proposals: Rec[]; approvals: Rec[]; imports: Rec[]
  roles: Rec[]; grants: Rec[]; merges: Rec[]; times: Rec[]; forms: Rec[]; stock: Rec[]; stockMoves: Rec[]; warnings: Rec[]; purchaseOrders: Rec[]; rules: Rec[]; ruleRuns: Rec[]; notices: Rec[]; customFields: Rec[]; segments: Rec[]; plans?: Rec[]; agreements?: Rec[]; pushes: Rec[]; manuals: Rec[]; crews?: Rec[]; nameplates: Rec[]; diagnoses: Rec[]; templates: Rec[]; events: Rec[]; operators: Rec[]; grantable?: string[]; integrationTokens?: Rec[]
}
export type Failure = { code: string; message: string; details?: any }
export type Outcome = { ok: true; result: any } | { ok: false; error: Failure }
export type Run = (type: string, payload: object) => Promise<Outcome>

export type PendingCommand = { commandId: string; type: string; payload: Record<string, any> }
export const PendingCommandContext = createContext<PendingCommand | null>(null)

const PENDING = 'glove.pending-command'

export async function send(commandId: string, type: string, payload: object, expectedActorId?: string): Promise<{ status: number; body: any }> {
  const response = await fetch('/api/glove/commands', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ commandId, type, payload, expectedActorId }) })
  return { status: response.status, body: await response.json() as any }
}

/**
 * Records for this person's role, and a command runner. A command whose
 * outcome was lost (connection dropped, server error) keeps its identity in
 * this tab, and "Retry" resends exactly it, recovering the recorded result.
 */
export function useGlove() {
  const [state, setState] = useState<Glove | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [unconfirmed, setUnconfirmed] = useState<PendingCommand | null>(null)
  /** When the shown records are the phone's kept day rather than fresh ones. */
  const [keptAt, setKeptAt] = useState<string | null>(null)
  const [sessionExpired, setSessionExpired] = useState(false)
  const fieldSession = useRef<'active' | 'expired' | null>(null)
  const stateReads = useRef<{ started: number; accepted: number; session?: string }>({ started: 0, accepted: 0 })
  const flight = useRef(false)
  const expireFieldSession = useCallback(() => {
    fieldSession.current = 'expired'
    forgetDay()
    setSessionExpired(true)
    setState(null)
  }, [])
  const refresh = useCallback(async () => {
    const reads = stateReads.current
    const sequence = ++reads.started
    const session = offlineSession()
    // A delayed reply from before an account switch must not restore that person's records.
    const stale = () => fieldSession.current === 'expired' || sequence < reads.accepted || session !== offlineSession()
    if (stale()) return
    if (reads.session !== session) {
      reads.session = session
      fieldSession.current = null
      setState(null)
      setKeptAt(null)
    }
    let response: Response
    try { response = await fetch('/api/glove/state', { credentials: 'same-origin', cache: 'no-store' }) }
    catch (error) {
      if (stale()) return
      // FIELD-001: with no signal a technician's phone opens the day it kept.
      const kept = readDay()
      if (kept) { fieldSession.current = 'active'; setState(current => current ?? kept.state); setKeptAt(kept.savedAt); return }
      throw error
    }
    if (stale()) return
    if (response.status === 401) {
      reads.accepted = sequence
      if (fieldSession.current === 'active') expireFieldSession()
      else {
        if (readDay()) forgetDay()
        window.location.href = '/signin?returnTo=%2Fapp'
      }
      return
    }
    const body = await response.json() as Glove & { error?: Failure }
    if (stale()) return
    if (!response.ok) throw new Error(body?.error?.message ?? 'Records could not load.')
    reads.accepted = sequence
    await eraseLocalCopies(body.privacyFences ?? [])
    if (stale()) return
    setUnconfirmed(prior => prior && refersErased(prior, body.privacyFences ?? []) ? null : prior)
    fieldSession.current = body.actor.role === 'technician' || body.actor.role === 'subcontractor' ? 'active' : null
    setState(body)
    keepDay(body)
    setKeptAt(null)
    setLoadError('')
  }, [expireFieldSession])
  useEffect(() => {
    try { const saved = sessionStorage.getItem(PENDING); if (saved) setUnconfirmed(JSON.parse(saved)) } catch { sessionStorage.removeItem(PENDING) }
    refresh().catch(error => setLoadError(error.message))
    // Technicians record work from their phones: pick it up when the person
    // changes screen, returns to the tab, and every 30 seconds while visible.
    const again = () => { if (document.visibilityState === 'visible' && !flight.current) refresh().catch(() => {}) }
    const timer = window.setInterval(again, 30000)
    window.addEventListener('online', again); window.addEventListener('hashchange', again); window.addEventListener('focus', again); document.addEventListener('visibilitychange', again)
    return () => { window.clearInterval(timer); window.removeEventListener('online', again); window.removeEventListener('hashchange', again); window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again) }
  }, [refresh])
  const attempt = async (commandId: string, type: string, payload: object): Promise<Outcome> => {
    if (flight.current) return { ok: false, error: { code: 'BUSY', message: 'Another action is still running.' } }
    flight.current = true
    setBusy(true); setNotice('')
    if (!['financing.connect', 'sms.connect', 'qbo.connect', 'xero.connect'].includes(type)) sessionStorage.setItem(PENDING, JSON.stringify({ commandId, type, payload }))
    else sessionStorage.removeItem(PENDING) // Provider auth input stays in memory only, never browser storage.
    try {
      const { status, body } = await send(commandId, type, payload)
      if (status >= 500 || body?.error?.code === 'UNCONFIRMED') { setUnconfirmed({ commandId, type, payload }); return { ok: false, error: body.error } }
      sessionStorage.removeItem(PENDING); setUnconfirmed(null)
      await refresh().catch(error => setLoadError(error.message))
      if (body.ok) { setNotice('Saved.'); return { ok: true, result: body.result } }
      return { ok: false, error: body.error }
    } catch {
      setUnconfirmed({ commandId, type, payload })
      return { ok: false, error: { code: 'OFFLINE', message: 'The connection dropped before the result came back. Retry to recover what happened.' } }
    } finally { flight.current = false; setBusy(false) }
  }
  const run: Run = (type, payload) => attempt(crypto.randomUUID(), type, payload)
  const retry = () => unconfirmed ? attempt(unconfirmed.commandId, unconfirmed.type, unconfirmed.payload) : Promise.resolve(null)
  return { state, loadError, busy, notice, setNotice, run, refresh, unconfirmed, retry, keptAt, sessionExpired, expireFieldSession }
}

export const byId = (rows: Rec[], id: string | null | undefined) => rows.find(r => r.id === id)
export const today = (zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
/** A local YYYY-MM-DD date for people: "Thursday 15 October 2026" (long) or "Thu 15 Oct" (short). */
/** "Monday, October 19, 2026", or the board's short "Mon Oct 19". */
export const dateLabel = (date: string, style: 'long' | 'short' = 'long') => style === 'long' ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'full' }).format(new Date(`${date}T00:00:00Z`)) : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(new Date(`${date}T00:00:00Z`)).filter(p => p.type !== 'literal').map(p => p.value).join(' ')
/** A local HH:MM as US screens read it: "10:30 AM". */
export const ampm = (t: string) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}` }
/** "10:30 AM – 12:30 PM". */
export const timeRange = (start: string, end: string) => `${ampm(start)} – ${ampm(end)}`
export const shiftDate = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
export const when = (iso: string | null | undefined, zone: string) => iso ? new Intl.DateTimeFormat('en-US', { timeZone: zone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : ''
/** A role for people; a custom role (custom:<id>) by the name the owner gave it. */
export const roleName = (role: string, roles: Rec[] = []) => role.startsWith('custom:') ? roles.find(r => `custom:${r.id}` === role)?.name ?? 'Custom role' : ({ owner: 'Owner', dispatcher: 'Dispatcher', technician: 'Technician', subcontractor: 'Subcontractor', office: 'Office', agent: 'Agent', viewer: 'Viewer', import: 'Move-in' }[role] ?? role)

/** One job's whole timeline, oldest first, read again whenever the records change. */
export function useTimeline(jobId: string, version: number) {
  const [timeline, setTimeline] = useState<{ events: Rec[] | null; error: string }>({ events: null, error: '' })
  useEffect(() => {
    let live = true
    fetch(`/api/glove/jobs/${encodeURIComponent(jobId)}/timeline`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async response => { const body: any = await response.json(); if (!response.ok) throw new Error(body?.error?.message ?? 'The timeline could not load.'); return body.events as Rec[] })
      .then(events => { if (live) setTimeline({ events, error: '' }) }, (error: Error) => { if (live) setTimeline(t => ({ ...t, error: error.message })) })
    return () => { live = false }
  }, [jobId, version])
  return timeline
}
