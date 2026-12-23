import { useRef, useState } from 'react'
import { when, type Glove, type Rec, type Run } from './api'
import { Badge, Empty, Field, Problem, useAction } from './controls'
import { can } from './roles'
import { CsvImport, CsvPreview } from './csv-import'

const serviceFusionFormat = 'servicefusion'
const providerLists: Record<string, string[]> = { housecallpro: ['customers','employees','jobs','services','materials','leads'], jobber: ['clients', 'properties', 'users', 'requests', 'jobs', 'visits', 'invoices', 'quotes'], servicetitan: ['customers','contacts','locations','technicians','services','materials','leads','jobs','appointments','appointment-assignments','estimates','invoices','equipment','membership-types','invoice-templates','memberships','recurring-services','recurring-service-events'], servicem8: ['company', 'companycontact', 'staff', 'job', 'jobactivity', 'jobmaterial', 'jobpayment', 'attachment'], workiz: ['clients', 'users', 'items', 'leads', 'jobs', 'estimates', 'invoices'], fieldpulse: ['customers', 'locations', 'users', 'items', 'jobs', 'estimates', 'invoices', 'comments'] }

// Moving in from ServiceM8 (the saved API lists and any attachment files) or a
// customer CSV (CUST-003): preview exactly what Glove would write, commit that
// exact preview, and undo it if it was wrong.

const lists = ['company', 'companycontact', 'staff', 'job', 'jobactivity', 'jobmaterial', 'jobpayment', 'attachment']
const uuid = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/

async function readFiles(files: FileList, format: string) {
  const out: { name: string; text?: string; base64?: string }[] = [], skipped: string[] = []
  for (const file of Array.from(files)) {
    if (format === 'jobber-clients') {
      if (!/\.csv$/i.test(file.name)) { skipped.push(`${file.name} (expected a CSV file)`); continue }
      try { out.push({ name: file.name, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()) }) }
      catch { skipped.push(`${file.name} (could not read as UTF-8)`) }
      continue
    }
    if (format === serviceFusionFormat) {
      if (!/\.xlsx$/i.test(file.name)) { skipped.push(file.name); continue }
      const bytes = new Uint8Array(await file.arrayBuffer())
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      out.push({ name: file.name, base64: btoa(binary) })
      continue
    }
    const name = file.name.toLowerCase(), list = providerLists[format].find(k => new RegExp(`^${k}(?:-\\d+)?\\.json$`).test(name))
    if (list || format === 'housecallpro' && /^job-invoices-[a-zA-Z0-9_-]+\.json$/.test(name) || format === 'jobber' && (/^(?:products-services(?:-\d+)?|invoice-balances)\.csv$/.test(name)) || format === 'servicetitan' && /^job-(?:notes|attachments)-[a-zA-Z0-9_-]+\.json$/.test(file.name) || format === 'fieldpulse' && ['invoice-balances.csv', 'recurring-jobs.csv'].includes(name)) { out.push({ name, text: await file.text() }); continue }
    if (format !== 'servicem8') {
      if (format === 'servicetitan' && !file.name.endsWith('.json')) {
        const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte)
        out.push({ name: `attachments/${file.name}`, base64: btoa(binary) }); continue
      }
      const attachment = /^attachment-([a-zA-Z0-9_-]{1,150})\.[^.]+$/.exec(file.name)
      if (!attachment) { skipped.push(file.name); continue }
      const bytes = new Uint8Array(await file.arrayBuffer())
      let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte)
      out.push({ name: `attachments/${attachment[1]}`, base64: btoa(binary) }); continue
    }
    const id = uuid.exec(file.name.toLowerCase())
    if (!id) { skipped.push(file.name); continue }
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    out.push({ name: `attachments/${id[1]}`, base64: btoa(binary) })
  }
  return { out, skipped }
}

export function MoveIn({ s, run }: { s: Glove; run: Run }) {
  const upload = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<{ name: string; text?: string; base64?: string }[]>([])
  const [skipped, setSkipped] = useState<string[]>([])
  const [fileProblem, setFileProblem] = useState('')
  const [label, setLabel] = useState('')
  const [format, setFormat] = useState('servicem8')
  const [balanceAsOf, setBalanceAsOf] = useState('')
  const { error, act } = useAction()
  const owner = can(s.actor, 'import.stage')
  const jobberClients = format === 'jobber-clients'
  const workbook = format === serviceFusionFormat
  async function chooseFiles(input: HTMLInputElement) {
    const selection = input.files
    setFiles([])
    setSkipped([])
    setFileProblem('')
    if (!selection?.length) return
    if (workbook && selection[0].size > 1_400_000) {
      setFileProblem('The Customer List is over 1.4 MB. Export a smaller creation-date range.')
      return
    }
    try {
      const read = await readFiles(selection, format)
      if (upload.current !== input || input.files !== selection) return
      setFiles(read.out)
      setSkipped(read.skipped)
    } catch {
      if (upload.current === input && input.files === selection) setFileProblem('The selected files could not be read. Choose them again.')
    }
  }
  return <div className="page">
    <section className="titlebar"><div><h1>Move in</h1><p className="subtitle">Bring saved records from Housecall Pro, Jobber, ServiceM8, FieldPulse, Workiz, ServiceTitan or Service Fusion, or customers from a CSV</p></div></section>
    <div className="two-col">
      <div>
        {owner ? <form className="panel" onSubmit={e => { e.preventDefault(); void act(run('import.stage', { label, files, format, ...(balanceAsOf && !jobberClients && !workbook ? { balanceAsOf } : {}) }), () => { setFiles([]); setLabel(''); if (upload.current) upload.current.value = '' }) }}>
          <h2>Preview a move-in</h2>
          <Field label="Move-in source">{p => <select {...p} value={format} onChange={e => { setFormat(e.target.value); setFiles([]); setSkipped([]); setFileProblem('') }}><option value="housecallpro">Housecall Pro</option><option value="jobber-clients">Jobber client CSV</option><option value="jobber">Jobber (saved API responses)</option><option value="servicem8">ServiceM8</option><option value="fieldpulse">FieldPulse</option><option value="workiz">Workiz</option><option value="servicetitan">ServiceTitan</option><option value={serviceFusionFormat}>Service Fusion Customer List</option></select>}</Field>
          {workbook ? <p>Choose the Customer List Excel (.xlsx) report from Service Fusion's Reports Dashboard. <a target="_blank" rel="noreferrer" href="https://run-glove.com/docs/move-in#service-fusion-customer-list">Export instructions</a></p> : jobberClients ? <p>In Jobber, go to Clients → More Actions → Export Clients and select CSV. Add the files Jobber emails you, then preview the customers and properties before committing. <a target="_blank" rel="noreferrer" href="https://run-glove.com/docs/move-in#jobber-client-csv">File formats and limits</a></p> : <>
            <p>Choose saved API responses: {providerLists[format].map(l => `${l}.json`).join(', ')}. {format === 'housecallpro' && 'Include job-invoices-JOBID.json for each job. Service plans, estimates and future recurring rules are not mapped yet.'} {format === 'jobber' && 'Also include products-services.csv from Products & Services. For invoices include invoice-balances.csv from the invoice report. Notes stay on their original source records; downloaded attachments and priced or text-only quote rows are retained as read-only history. Missing attachment bytes, optional priced quote lines and future recurring rules need review.'} {format === 'fieldpulse' && 'For invoices, also include invoice-balances.csv from the invoice report. For recurring definitions, include recurring-jobs.csv from the Recurring Jobs report.'} Nothing is written until you commit the preview. <a target="_blank" rel="noreferrer" href="https://run-glove.com/docs/move-in">File formats and limits</a></p>
            <p>Keep downloaded attachments named attachment-ID.ext. Staff move in without a sign-in. Imports do not send messages, charge customers or post invoices to accounting.</p><Field label="Balances as of" hint="The date of the source balance snapshot; defaults to today in your business timezone.">{p => <input {...p} type="date" value={balanceAsOf} onChange={e => setBalanceAsOf(e.target.value)} />}</Field>
          </>}
          <Field label="Export files">{p => <input {...p} ref={upload} type="file" multiple={!workbook} key={format} accept={workbook ? '.xlsx' : jobberClients ? '.csv' : '.json,.csv,image/*,application/pdf'} onChange={e => void chooseFiles(e.currentTarget)} />}</Field>
          {files.length > 0 && <p className="muted">{files.length} file{files.length === 1 ? '' : 's'} ready: {files.map(f => f.name).join(', ')}</p>}
          {skipped.length > 0 && <p className="field-error">{jobberClients ? 'Files left out: ' : 'Not a supported list or attachment, so left out: '}{skipped.join(', ')}</p>}
          {fileProblem && <p className="field-error" role="alert">{fileProblem}</p>}
          <Field label="Name this move-in (optional)">{p => <input {...p} value={label} onChange={e => setLabel(e.target.value)} placeholder="ServiceM8 export, October" />}</Field>
          <Problem error={error} />
          <div className="actions"><button className="primary" type="submit" disabled={!files.length}>Preview</button></div>
        </form> : <section className="panel"><p>The owner moves records in. You can see past move-ins here.</p></section>}
        {owner && <section className="panel" aria-label="Cutover checklist">
          <h2>Cutover checklist</h2>
          <p>Work through this guide with your old system and payment processor. Glove does not switch them off or transfer payment details.</p>
          <ol>
            <li>Request the old processor’s secure export directly to Stripe. Stripe’s PAN import can take about 10 business days. Never upload card or bank numbers to Glove.</li>
            <li>Agree a freeze window from the processor export until the Stripe import is complete. Card updates made in the old system during that window are not carried over; collect them again securely.</li>
            <li>Choose the cutover date and stop the old system’s recurring charges, reminders and accounting sync at the agreed time. Keep its history available for reconciliation.</li>
            <li>Save a final dated export, preview it here and reconcile open balances, agreements, entitlements and equipment before committing. Review every rejected or unmapped record.</li>
            <li>Review and confirm the QuickBooks links before posting. Opening balances are history, never new sales to post again.</li>
            <li>Reconcile Stripe’s processor mapping and original authorizations before enabling any renewal charges. Hold every agreement without a verified method; importing records alone never enables autopay.</li>
          </ol>
          <p>Saved-method mapping and automated cutover tracking are not available yet. Keep your processor’s confirmation and freeze-window dates with your business records.</p>
        </section>}
        {owner && <CsvImport s={s} run={run} />}
      </div>
      <div>
        {!s.imports.length ? <Empty title="No move-ins yet" /> : [...s.imports].reverse().map(batch => <Batch key={batch.id + batch.version} s={s} batch={batch} run={run} />)}
      </div>
    </div>
  </div>
}

function Batch({ s, batch, run }: { s: Glove; batch: Rec; run: Run }) {
  const [reason, setReason] = useState(''), [progress, setProgress] = useState('')
  const { error, setError, act } = useAction()
  /** A large move-in is written in passes: keep going while each one gets further, and show how far it is. */
  async function commit() {
    setError(null); setProgress('Moving your records in. Keep this page open.')
    for (let reached = -1; ;) {
      const outcome = await run('import.commit', { batchId: batch.id, version: batch.version, fingerprint: batch.preview.fingerprint })
      const at = !outcome.ok && outcome.error.code === 'IMPORT_INCOMPLETE' ? outcome.error.details?.checkpoint : undefined
      if (typeof at !== 'number' || at <= reached) { if (!outcome.ok) setError(outcome.error); break }
      reached = at; setProgress(`Moving your records in: ${at} of ${batch.preview.counts.input} done. Keep this page open.`)
    }
    setProgress('')
  }
  const p = batch.preview, zone = s.business[0]?.timezone ?? 'America/Chicago'
  const owner = can(s.actor, 'import.commit')
  const position = batch.system === 'Service Fusion' ? 'row' : 'item'
  // A later export of the same system: most of its records are in Glove already.
  const repeat = p.alreadyMovedIn > 0
  if (batch.status === 'privacy-withdrawn') return <section className="panel" aria-label={batch.label}>
    <h2>{batch.label}</h2>
    <p>{batch.system} · {when(batch.createdAt, zone)}</p>
  </section>
  return <section className="panel" aria-label={batch.label}>
    <h2>{batch.label} <Badge tone={batch.status === 'committed' ? 'green' : batch.status === 'undone' ? 'grey' : 'gold'}>{{ previewed: 'Preview', committed: 'Committed', undoing: 'Undo part-way', undone: 'Undone' }[batch.status as string]}</Badge></h2>
    <p className="muted">Previewed {when(batch.stagedAt, zone)} by {batch.stagedBy.name}{batch.committedBy ? ` · committed by ${batch.committedBy.name}` : ''}{batch.undoneBy ? ` · undone by ${batch.undoneBy.name}: ${batch.undoReason}` : ''}</p>
    {batch.system === 'CSV' ? <CsvPreview p={p} /> : <>
    <div className="table-wrap"><table className="table"><thead><tr><th>{batch.system} list</th><th>Records</th>{repeat && <th>Already in Glove</th>}<th>Become Glove records</th><th>Merged</th><th>Unused</th><th>Rejected</th></tr></thead><tbody>
      {Object.entries(p.byKind as Record<string, Rec>).map(([kind, n]) => {
        const count = (...status: string[]) => p.records.filter((r: Rec) => r.sourceKind === kind && status.includes(r.status)).length
        return <tr key={kind}><td>{kind}</td><td data-label="Records">{n.input}</td>{repeat && <td data-label="Already in Glove">{count('already-moved-in', 'changed')}</td>}<td data-label="Become Glove records">{repeat ? count('mapped') : n.mapped}</td><td data-label="Merged">{n.merged}</td><td data-label="Unused">{repeat ? count('unused') : n.unused ?? 0}</td><td data-label="Rejected">{n.rejected}</td></tr>
      })}
    </tbody></table></div>
    {p.records?.length > 0 && <details className="details" open={batch.status === 'previewed'}><summary>Every source record ({p.records.length})</summary>
      <p>Review where each record goes. Unused records stay in the original files.</p>
      <ol aria-label="Source record review" style={{ paddingLeft: '1.5rem', overflowWrap: 'anywhere' }}>{p.records.map((r: Rec, i: number) => <li key={i} style={{ marginBottom: '1rem' }}>
        <strong>{r.sourceName ?? `${r.sourceKind} ${r.sourceId}`}</strong>
        <div>{r.location?.artifact} · {position} {r.location?.row}</div>
        <div>{r.alreadyMovedIn ? 'Already moved in; left unchanged' : r.status === 'mapped' ? 'Becomes Glove records' : r.status === 'merged' ? 'Merged' : r.status === 'rejected' ? 'Rejected' : r.status === 'changed' ? 'Changed since it moved in; left as Glove has it' : 'Unused'}</div>
        {r.destinations.map((d: Rec) => <div key={d.kind + d.id}>Destination: {d.kind} {d.id}</div>)}
        {r.mergeTargets.map((d: Rec) => <div key={d.kind + d.id}>Merge target: {d.kind} {d.id}</div>)}
        {r.rejection && <div>{r.status === 'changed' ? '' : 'Rejection: '}{r.rejection}</div>}
        {r.unusedReason && <div>Unused reason: {r.unusedReason}</div>}
        {r.reasons.filter((reason: string) => reason !== r.unusedReason).map((reason: string) => <div key={reason}>{reason}</div>)}
        {r.missingAttachments.map((a: Rec) => <div key={a.name}>Missing attachment: {a.name} · {a.reason}</div>)}
      </li>)}</ol>
    </details>}
    {p.alreadyMovedIn > 0 && <p>{p.alreadyMovedIn} of these were moved in before and will be left exactly as they are.</p>}
    {p.possibleDuplicates?.length > 0 && <><h3>Possible duplicates of your customers ({p.possibleDuplicates.length})</h3><p className="muted">These move in as new customers; review and merge them on the Customers screen afterwards.</p><ul>{p.possibleDuplicates.map((d: Rec) => <li key={d.sourceId ?? d.name}>{d.name}: shares a {[...new Set(d.duplicates.flatMap((x: Rec) => x.matches))].join(', ')} with {d.duplicates.map((x: Rec) => x.name).join(', ')}</li>)}</ul></>}
    {p.changed?.length > 0 && <><h3>Changed in {batch.system} since they moved in ({p.changed.length})</h3><p className="muted">This move-in leaves these as Glove has them. Make each change in Glove yourself if the new files are right.</p><ul>{p.changed.map((r: Rec) => <li key={r.kind + r.sourceId}>{r.reason}</li>)}</ul></>}
    {p.gone?.length > 0 && <><h3>Booked in Glove, no longer in these files ({p.gone.length})</h3><p className="muted">Cancelled or deleted in {batch.system} since? Glove still sends the technician until you cancel the visit.</p><ul>{p.gone.map((v: Rec) => <li key={v.visitId}>{v.visit} for {v.customer}: {v.time}{v.technician ? `, ${v.technician}` : ''}</li>)}</ul></>}
    {p.rejections.length > 0 &&<><h3>Rejected ({p.rejections.length})</h3><ul>{p.rejections.map((r: Rec) => <li key={r.kind + r.sourceId}>{r.kind} {r.location?.artifact} {position} {r.location?.row}: {r.reason}</li>)}</ul></>}
    {p.diagnostics?.filter((d: Rec) => d.code === 'UNMAPPED_COLUMNS').map((d: Rec) => <p key={d.message}>{d.message}</p>)}
    {p.missingAttachments.length > 0 && <><h3>Attachments not included ({p.missingAttachments.length})</h3><p className="muted">These stay listed on their original source records as missing until you add the files.</p><ul>{p.missingAttachments.map((a: Rec) => <li key={a.sourceId}>{a.name}</li>)}</ul></>}
    {Object.keys(p.unmappedFields).length > 0 && <details className="details"><summary>{batch.system} fields Glove does not use</summary><ul>{Object.entries(p.unmappedFields as Record<string, string[]>).map(([k, f]) => <li key={k}>{k}: {f.join(', ')}</li>)}</ul></details>}
    </>}
    {batch.balanceAsOf && <p>Opening balances as of {batch.balanceAsOf}; imported balances are history, never new sales.</p>}
    {batch.fileSummary?.length > 0 && <details className="details"><summary>Original files and checksums</summary><ul>{batch.fileSummary.map((f: Rec) => <li key={f.name}>{owner && batch.jobId && !batch.privacyOmissions ? <a href={`/api/glove/imports/${batch.id}/files/${f.sha256}`}>{f.name}</a> : f.name} · {f.size} bytes · <span style={{ overflowWrap: 'anywhere' }}>{f.sha256}</span></li>)}</ul></details>}
    <Problem error={error} />
    {progress && <p role="status">{progress}</p>}
    {owner && batch.status === 'previewed' && <div className="actions"><button className="primary" disabled={!!progress} onClick={() => void commit()}>Commit exactly this preview</button></div>}
    {owner && batch.status === 'undoing' && <><p>The undo stopped part-way ({batch.undoReason}). Until it finishes, its records cannot be changed or used in new work.</p>
      <div className="actions"><button className="primary" onClick={() => act(run('import.undo', { batchId: batch.id, version: batch.version, reason: batch.undoReason }))}>Finish the undo</button></div></>}
    {owner && batch.status === 'committed' && <form className="inline-form" onSubmit={e => { e.preventDefault(); void act(run('import.undo', { batchId: batch.id, version: batch.version, reason })) }}>
      <Field label={batch.system === 'CSV' ? 'Why undo this import' : 'Why undo this move-in'}>{f => <input {...f} value={reason} onChange={e => setReason(e.target.value)} required />}</Field>
      <button type="submit">{batch.system === 'CSV' ? 'Undo import' : 'Undo move-in'}</button>
    </form>}
  </section>
}
