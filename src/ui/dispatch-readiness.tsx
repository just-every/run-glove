import { useEffect, useState } from 'react'
import type { DispatchReadiness } from '../glove/dispatch-readiness'
import { ampm, dateLabel, type Glove, type Run } from './api'
import { Badge, Problem, useAction } from './controls'
import { can } from './roles'

type Visit = DispatchReadiness['visits'][number]

function ReadinessVisit({ visit, editable, run, open }: { visit: Visit; editable: boolean; run: Run; open: () => void }) {
  const { error, act } = useAction()
  const record = (status: 'confirmed' | 'awaiting reply') => {
    void act(run('visit.recordAccess', { visitId: visit.id, version: visit.version, status }))
  }
  return <li>
    <div className="readiness-visit-heading">
      <a href={`#jobs/${visit.jobId}`}><span className="num">{visit.number}</span> {visit.title}</a>
      <Badge tone={visit.ready ? 'green' : 'gold'}>{visit.ready ? 'Ready' : 'Needs attention'}</Badge>
    </div>
    <p className="muted">{ampm(visit.start)} · {visit.technician?.name ?? 'Unassigned'}</p>
    {visit.bookingResponse === 'confirmed' && <p className="muted">Customer confirmed this booking.</p>}
    {visit.bookingResponse === 'reschedule' && <p>Customer asked to reschedule. <button className="link-button" onClick={open}>Open visit</button></p>}
    <p>{visit.access === 'confirmed' ? 'Access confirmed' : visit.access === 'awaiting reply' ? 'Awaiting reply about access' : 'Access confirmation needed'}
      {visit.access !== 'confirmed' && <> · <a href={`#jobs/${visit.jobId}`}>{visit.access === 'awaiting reply' ? 'Follow up with customer' : 'Check access with customer'}</a></>}
    </p>
    {!visit.technician?.active && <p>Assign an active technician. {visit.bookingResponse !== 'reschedule' && <button className="link-button" onClick={open}>Open visit</button>}</p>}
    {visit.shortParts.length > 0 && <p>Short on parts. {visit.shortParts.map(p => `${p.name} (${p.needed} ${p.unit} needed)`).join(', ')}. <a href="#stock">Check stock for a transfer</a></p>}
    {visit.openOrders.length > 0 && <p>Open purchase orders. {visit.openOrders.map(o => `${o.number} (${o.status})`).join(', ')}. <a href="#stock">Review purchase orders</a></p>}
    {editable && <div className="actions">
      {visit.access !== 'confirmed' && <button onClick={() => record('confirmed')}>Record access confirmed</button>}
      {visit.access !== 'awaiting reply' && <button onClick={() => record('awaiting reply')}>Mark awaiting reply</button>}
    </div>}
    <Problem error={error} />
  </li>
}

export function ReadyForTomorrow({ s, run, branchId, open }: { s: Glove; run: Run; branchId: string; open: (id: string, date: string) => void }) {
  const [result, setResult] = useState<DispatchReadiness | string | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    const query = new URLSearchParams({ branch: branchId || 'main' })
    fetch(`/api/glove/dispatch-readiness?${query}`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async r => {
        if (!r.ok) throw new Error('Dispatch readiness could not load.')
        const body = await r.json() as DispatchReadiness
        if (live) setResult(body)
      })
      .catch(() => { if (live) setResult('Dispatch readiness could not load.') })
    return () => { live = false }
  }, [branchId, s, retry])

  return <section className="panel dispatch-readiness" aria-labelledby="dispatch-readiness-title">
    <h2 id="dispatch-readiness-title">Ready for Tomorrow</h2>
    {result === null && <p role="status">Checking tomorrow’s visits…</p>}
    {typeof result === 'string' && <p role="alert">{result} <button onClick={() => { setResult(null); setRetry(n => n + 1) }}>Try again</button></p>}
    {result && typeof result !== 'string' && <>
      <p className="muted">{dateLabel(result.date)} · Van stock, purchase orders and customer access</p>
      {result.visits.length === 0 ? <p>No visits booked for tomorrow.</p> : <>
        <p role="status">{result.visits.filter(v => v.ready).length} of {result.visits.length} visits ready</p>
        <ul className="readiness-visits" aria-label="Tomorrow’s visits">
          {result.visits.map(v => <ReadinessVisit key={v.id} visit={v} run={run} editable={can(s.actor, 'visit.recordAccess')} open={() => open(v.id, result.date)} />)}
        </ul>
      </>}
    </>}
  </section>
}
