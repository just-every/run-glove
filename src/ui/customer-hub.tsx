import { formatMoney } from '../glove/currency'
import { useEffect, useState, type ReactNode } from 'react'
import { dateLabel, timeRange } from './api'
import { DocumentLines, QuoteOptions } from './customer-hub-documents'
import type { customerHubProjection } from '../glove/customer-hub'
import './style'

type Hub = ReturnType<typeof customerHubProjection> & { business: string; expiresInMs: number }
const unavailable = 'This customer hub link is unavailable. Ask the business for a new link.'
const loadError = 'Your hub could not load. Reopen your link to try again.'

export function CustomerHub() {
  const [hub, setHub] = useState<Hub | null>(null), [error, setError] = useState('')
  useEffect(() => {
    let pending: AbortController | undefined, expiry: number | undefined
    const clear = () => {
      pending?.abort()
      window.clearTimeout(expiry)
      setHub(null)
      setError('')
    }
    const expire = () => { setHub(null); setError(unavailable) }
    const open = async () => {
      clear()
      const token = new URLSearchParams(location.hash.slice(1)).get('token')
      if (!token || !/^glh_[A-Za-z0-9_-]{43}$/.test(token)) { setError(unavailable); return }
      const request = new AbortController()
      pending = request
      try {
        const started = performance.now()
        const response = await fetch('/api/glove/public/customer-hub', { credentials: 'omit', cache: 'no-store', signal: request.signal, headers: { Authorization: `Bearer ${token}` } })
        if (!response.ok) throw new Error(response.status === 404 ? unavailable : loadError)
        const content: Hub = await response.json()
        if (request.signal.aborted) return
        const remaining = content.expiresInMs - (performance.now() - started)
        if (remaining <= 0) { expire(); return }
        setHub(content)
        expiry = window.setTimeout(expire, remaining)
      } catch (cause) {
        if (!request.signal.aborted) setError(cause instanceof Error && cause.message === unavailable ? unavailable : loadError)
      }
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void open() }
    window.addEventListener('hashchange', open)
    window.addEventListener('focus', open)
    window.addEventListener('pagehide', clear)
    window.addEventListener('pageshow', restore)
    void open()
    return () => {
      pending?.abort()
      window.clearTimeout(expiry)
      window.removeEventListener('hashchange', open)
      window.removeEventListener('focus', open)
      window.removeEventListener('pagehide', clear)
      window.removeEventListener('pageshow', restore)
    }
  }, [])
  return <main className="glove-app" style={{ display: 'block', minHeight: '100vh' }}>
    <div className="page" style={{ width: '100%', maxWidth: 800, margin: '0 auto', boxSizing: 'border-box', overflowWrap: 'anywhere' }}>
      <header className="panel">{hub && <p>{hub.business}</p>}<h1>Your customer hub</h1>{hub && <p>{hub.customer.name}</p>}</header>
      {error && <p className="problem" role="alert">{error}</p>}
      {!hub && !error && <p role="status">Loading your hub…</p>}
      {hub && <>
        <HubRows title="Quotes" rows={hub.quotes} empty="No quotes yet.">{quote => <>
          <h3>{quote.number} · {quote.title}</h3><p>Revision {quote.revision} · {quote.status}</p>
          {quote.status === 'accepted' ? <><h4>Accepted work · {formatMoney(quote.totals.total, quote.totals.currency)}</h4><DocumentLines currency={quote.totals.currency} lines={quote.lines} /></> : <QuoteOptions quote={quote} />}
        </>}</HubRows>
        <HubRows title="Upcoming visits" rows={hub.visits} empty="No upcoming visits.">{visit => <>
          <h3>{visit.title}</h3><p>{dateLabel(visit.date)} · {timeRange(visit.start, visit.end)} · {visit.timezone}</p>
        </>}</HubRows>
        <HubRows title="Invoices" rows={hub.invoices} empty="No invoices yet.">{invoice => <>
          <h3>{invoice.number}</h3><p>Revision {invoice.revision} · Total {formatMoney(invoice.totals.total, invoice.totals.currency)}</p>
          {invoice.dates?.dueOn && <p>Due {dateLabel(invoice.dates.dueOn)}</p>}
          <DocumentLines currency={invoice.totals.currency} lines={invoice.lines} />
        </>}</HubRows>
        <HubRows title="Receipts" rows={hub.receipts} empty="No confirmed payments yet.">{receipt => <>
          <h3>{formatMoney(receipt.amount, receipt.currency)} {receipt.currency}</h3>
          <p>Invoice {hub.invoices.find(invoice => invoice.id === receipt.invoiceId)?.number}{receipt.confirmedAt && <> · Received {dateLabel(receipt.confirmedAt.slice(0, 10))}</>}</p>
        </>}</HubRows>
      </>}
    </div>
  </main>
}

function HubRows<T extends { id: string }>({ title, rows, empty, children }: { title: string; rows: T[]; empty: string; children: (row: T) => ReactNode }) {
  return <section className="panel" aria-label={title}>
    <h2>{title}</h2>
    {rows.length ? <ul className="rows">{rows.map(row => <li key={row.id}><div>{children(row)}</div></li>)}</ul> : <p className="muted">{empty}</p>}
  </section>
}
