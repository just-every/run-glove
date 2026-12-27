import type { Currency } from '../glove/currency'
import { useEffect, useState, type ReactNode } from 'react'
import { dateLabel, timeRange, type Glove, type Run } from './api'
import { Badge, Empty, useMoney } from './controls'
import { MissedCalls } from './missed-calls'
import { TodayRows } from './today-rows'
import { MorningBrief } from './morning-brief'
import { CallAlerts } from './push'
import { clockTime } from './clock'

// The owner's home (REPORT-001): calls to ring back (COMM-009), today's jobs and their state, who is on the
// clock (COST-001), what was booked today, open quotes and completed jobs
// waiting for an invoice, from
// GET /api/glove/dashboard. Each figure links to the screen holding its records.

type Dashboard = {
  receivables: { currency: Currency; total: string }[]
  paidToday?: { mode: 'test'; total: string; tips: string }
  date: string
  jobs: { count: number; states: Record<'open' | 'completed' | 'invoiced', number>; list: { id: string; number: string; title: string; customer: string; status: string; visits: { id: string; start: string; end: string; technician: string; status: string }[] }[] }
  booked: { count: number; total: string; quotes: { id: string; number: string; customer: string }[] }
  openQuotes: { count: number; total: string }
  onClock: { count: number; list: { technicianId: string; technician: string; since: string; timer: { kind: string; job: string } | null }[] }
  agreementsDue: { count: number; list: { id: string; customer: string; plan: string; next: string; left: number }[] }
  unbilled: { count: number; list: { id: string; number: string; customer: string; invoiceId: string | null; visits?: number }[] }
}

const tone = { open: 'gold', completed: 'green', invoiced: 'grey' } as const
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const approvedOnly = 'Invoice approved, not exported'
/** What a completed job still needs: an invoice, the owner's approval of it, or its export. */
function invoiceWords(s: Glove, jobId: string) {
  const states = s.invoices.filter(i => i.jobId === jobId).map(i => i.status)
  return states.includes('draft') ? 'Invoice waits for approval' : states.includes('approved') ? approvedOnly : states.length ? 'Invoice prepared' : 'No invoice yet'
}

function Tile({ id, title, figure, href, children }: { id: string; title: string; figure: string; href: string; children?: ReactNode }) {
  return <section className="panel tile" aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    <p className="tile-figure"><a href={href}>{figure}</a></p>
    {children}
  </section>
}

export function Today({ s, run }: { s: Glove; run: Run }) {
  const money = useMoney()
  const zone = s.business[0]?.timezone ?? 'America/Chicago'
  const [board, setBoard] = useState<{ data: Dashboard | null; error: string }>({ data: null, error: '' })
  useEffect(() => {
    let live = true
    fetch('/api/glove/dashboard', { credentials: 'same-origin', cache: 'no-store' })
      .then(async response => { const body: any = await response.json(); if (!response.ok) throw new Error(body?.error?.message ?? 'Today could not load.'); return body as Dashboard })
      .then(data => { if (live) setBoard({ data, error: '' }) }, (error: Error) => { if (live) setBoard(b => ({ ...b, error: error.message })) })
    return () => { live = false }
  }, [s.version])
  const d = board.data, onlyExport = d?.unbilled.list.filter(j => !j.visits && invoiceWords(s, j.id) === approvedOnly).length ?? 0
  return <div className="page">
    <section className="titlebar"><div><h1>Today</h1><p className="subtitle">{d ? dateLabel(d.date) : 'Your business today'}</p></div></section>
    <MissedCalls s={s} run={run} />
    <CallAlerts s={s} />
    {board.error && <div className="problem" role="alert"><strong>{board.error}</strong></div>}
    {!d && !board.error && <p role="status">Loading today…</p>}
    {d && <div className="tiles figures">
      <Tile id="tile-receivables" title="Receivables" figure={d.receivables.length ? d.receivables.map(t => `${t.currency} ${money(t.total, t.currency)}`).join(' · ') : money('0.00')} href="#reports"><p className="muted">Unpaid approved invoices, after confirmed payments, credits and refunds.</p></Tile>
      {d.paidToday && <Tile id="tile-paid" title="Paid today (Stripe test mode)" figure={money(d.paidToday.total, 'USD')} href="#invoices"><p className="muted">Confirmed in Stripe test mode; pending payments are excluded. Tips {money(d.paidToday.tips, 'USD')} are separate.</p></Tile>}
      <Tile id="tile-booked" title="Booked today" figure={money(d.booked.total)} href="#quotes">
        <p className="muted">{plural(d.booked.count, 'quote')} accepted today</p>
      </Tile>
      <Tile id="tile-quotes" title="Open quotes" figure={plural(d.openQuotes.count, 'quote')} href="#quotes">
        <p className="muted">{money(d.openQuotes.total)} waiting on an answer or a price</p>
      </Tile>
    </div>}
    <MorningBrief s={s} />
    {d && <div className="tiles">
      <Tile id="tile-jobs" title="Today's jobs" figure={plural(d.jobs.count, 'job')} href="#jobs">
        <p className="muted">{d.jobs.states.open} open · {d.jobs.states.completed} completed · {d.jobs.states.invoiced} invoiced</p>
        {d.jobs.list.length ? <TodayRows label="today’s jobs">{d.jobs.list.map(j => <li key={j.id}><span><a href={`#jobs/${j.id}`}>{j.number}</a> · {j.customer}<br /><span className="muted">{j.visits.map(v => `${timeRange(v.start, v.end)} ${v.technician}`).join(', ')}</span></span><Badge tone={tone[j.status as keyof typeof tone] ?? 'grey'}>{j.status}</Badge></li>)}</TodayRows> : <Empty title="No visits today" glyph="calendar" />}
      </Tile>
      <Tile id="tile-unbilled" title="Completed, not invoiced" figure={plural(d.unbilled.count, 'job')} href="#invoices">
        {onlyExport > 0 && <p className="muted">{onlyExport} {onlyExport === 1 ? 'has' : 'have'} an approved invoice and only {onlyExport === 1 ? 'waits' : 'wait'} here until you export it under Invoices.</p>}
        {d.unbilled.list.length > 0 && <TodayRows label="completed jobs">{d.unbilled.list.map(j => <li key={j.id}><span><a href={`#jobs/${j.id}`}>{j.number}</a> · {j.customer}</span><span className="muted">{j.visits ? `${plural(j.visits, 'visit')} to invoice` : invoiceWords(s, j.id)}</span></li>)}</TodayRows>}
      </Tile>
      <Tile id="tile-clock" title="On the clock" figure={plural(d.onClock.count, 'technician')} href="#jobs">
        {d.onClock.list.length > 0 && <TodayRows label="technicians">{d.onClock.list.map(t => <li key={t.technicianId}><span><strong>{t.technician}</strong><br /><span className="muted">since {clockTime(t.since, zone)}</span></span><span className="muted">{t.timer ? `${t.timer.kind === 'travel' ? 'Travel' : 'On the job'} · ${t.timer.job}` : 'No timer'}</span></li>)}</TodayRows>}
      </Tile>
      <Tile id="tile-agreements" title="Agreement visits due" figure={plural(d.agreementsDue.count, 'visit')} href="#dispatch">
        {d.agreementsDue.list.length > 0 && <TodayRows label="agreement visits">{d.agreementsDue.list.map(a => <li key={a.id}><span>{a.customer} · {a.plan}</span><span className="muted">Due {new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${a.next}T00:00:00Z`))}</span></li>)}</TodayRows>}
      </Tile>
    </div>}
  </div>
}
