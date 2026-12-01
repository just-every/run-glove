import { useEffect, useState } from 'react'
import type { DispatchReadiness } from '../glove/dispatch-readiness'
import { ampm, dateLabel, type Glove } from './api'
import { Badge } from './controls'

export function ReadyForTomorrow({ s, branchId }: { s: Glove; branchId: string }) {
  const [load, setLoad] = useState<{ branchId: string; board?: DispatchReadiness; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/glove/dispatch-readiness?branch=${encodeURIComponent(branchId || 'main')}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const body = await response.json() as DispatchReadiness & { error?: { message?: string } }
        if (!response.ok) throw new Error(body?.error?.message ?? 'Readiness could not load.')
        if (!controller.signal.aborted) setLoad({ branchId, board: body })
      })
      .catch(error => { if (!controller.signal.aborted) setLoad({ branchId, error: error.message }) })
    return () => controller.abort()
  }, [branchId, s])

  const current = load?.branchId === branchId ? load : undefined
  const board = current?.board
  const ready = board?.visits.filter(v => v.ready).length ?? 0
  return <section className="panel dispatch-readiness" aria-labelledby="dispatch-readiness-title">
    <h2 id="dispatch-readiness-title">Ready for Tomorrow</h2>
    {current?.error && <p className="problem" role="alert">{current.error}</p>}
    {!current && <p className="muted" role="status">Checking tomorrow’s visits…</p>}
    {board && <>
      <p className="muted">{dateLabel(board.date)} · {board.visits.length ? `${ready} ready · ${board.visits.length - ready} need attention` : 'No visits booked'}</p>
      {board.visits.length > 0 && <ul className="readiness-visits">
        {board.visits.map(v => <li key={v.id}>
          <div className="readiness-visit-heading">
            <a href={`#jobs/${v.jobId}`}><span className="num">{v.number}</span> {v.title}</a>
            <Badge tone={v.ready ? 'green' : 'gold'}>{v.ready ? 'Ready' : 'Needs attention'}</Badge>
          </div>
          <p className="muted">{ampm(v.start)} · {v.technician ?? 'No active technician assigned'}</p>
          {v.access === 'confirmed' && <p>Customer confirmed this booking.</p>}
          {v.access === 'awaiting' && <p>Awaiting access confirmation. <a href={`#jobs/${v.jobId}`}>Follow up with customer</a>.</p>}
          {v.access === 'reschedule' && <p>Customer asked to reschedule. <a href={`#jobs/${v.jobId}`}>Review the request</a>.</p>}
          {v.shortParts.length > 0 && <p>Short on parts. {v.shortParts.map(p => `${p.name} (${p.needed} ${p.unit} needed)`).join(', ')}. <a href="#stock">Check stock for a transfer</a>.</p>}
          {v.openOrders.length > 0 && <p>Open purchase orders. {v.openOrders.map(o => `${o.number} (${o.status})`).join(', ')}. <a href="#stock">Review purchase orders</a>.</p>}
          {!v.technician && <p>Review the assignment on the dispatch board.</p>}
        </li>)}
      </ul>}
    </>}
  </section>
}
