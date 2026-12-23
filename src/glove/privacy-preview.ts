import { customerPlanEntries, jobberClientOwner, servicem8Owners, sourceAttachmentNames } from './privacy-imports'
import { JOBBER_CLIENTS_SYSTEM } from './movein/jobber-clients'
import { sharedSignedQuotes } from './privacy-signed-quotes'
import { Buffer } from 'node:buffer'
import { loadPlans } from '../modules/import-kit/src/d1/plans'
import { retirementScope } from '../modules/import-kit/src/d1/retirement-scope'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import type { privacyScope } from './privacy-scope'
import { balances } from './balances'
import { collections, groupBy, type State } from './model'
import { keptId } from './movein/repeat'
import { readServiceFusion, serviceFusion } from './movein/service-fusion'

/** BOOK-018, COMM-029: connected tools that keep their own copy, with the ids that find it there. Glove cannot erase it. */
async function otherTools(db: D1Database, scope: ReturnType<typeof privacyScope>) {
  const sent = (await db.prepare("SELECT receiver,event_id,unit,customer_id,copy FROM glove_tool_deliveries WHERE copy!='none' AND customer_id IN (SELECT value FROM json_each(?)) ORDER BY seq").bind(JSON.stringify([...scope.customers])).all<{ receiver: string; event_id: string; unit: string | null; customer_id: string; copy: string }>()).results
  const forms = scope.records.enquiries.filter(e => e.website).map(e => scope.redact(e.website.eventId as string))
  return [
    ...[...groupBy(sent, row => row.receiver)].map(([receiver, rows]) => ({ tool: 'review tool', receiver, status: rows.some(r => r.copy === 'held') ? 'holds a copy' : 'may hold a copy', customers: [...new Set(rows.map(r => r.customer_id))], jobs: [...new Set(rows.map(r => r.unit).filter(Boolean))], events: rows.map(r => r.event_id) })),
    ...(forms.length ? [{ tool: 'company website', status: 'holds a copy', events: forms }] : []),
  ]
}

/** Preview the exact kit decisions, including its multi-target refusal. No
 * content is changed or held in a saved privacy-request record. */
export async function erasurePreview(db: D1Database, s: State, scope: ReturnType<typeof privacyScope>, version: number) {
  const rows = (await db.prepare("SELECT * FROM ik_jobs WHERE destination='glove' ORDER BY id").all<any>()).results
  const plans = await loadPlans(rows, db)
  const values = [...scope.personal]
  const refusal = rows.filter(row => plans.get(row.id)!.entries.some(e => !e.erased && (e.effects.some(f => f.targetKind === 'customers' && f.targetId === [...scope.customers][0]) && e.effects.length !== 1 || e.effects.some(f => scope.ids.has(f.targetId) && f.attachment))))
  const retiring = await retirementScope(db, 'glove', [...values, ...refusal.map(row => row.operation_key)])
  const retiredBatches = rows.filter(row => retiring.jobs.includes(row.id)).map(row => ({ jobId: row.id, operationKey: row.operation_key, name: s.imports.find(r => r.jobId === row.id)?.system ?? row.namespace, reason: refusal.includes(row) ? 'The import kit cannot tombstone this multi-target or attached source record.' : 'An exact subject identifier is in the batch header or its dependent custody.' }))
  const sourceIds = rows.flatMap(row => customerPlanEntries(plans.get(row.id)!, scope).filter(e => e.effects.every(f => scope.ids.has(f.targetId))).map(e => canonicalJson([e.source.namespace, e.source.kind, e.source.sourceId])))
  const fusionIds = new Set(scope.records.customers.filter(c => c.source?.system === serviceFusion.system).map(c => c.source.id))
  const stagedWorkbooks = s.imports.filter(batch => batch.system === serviceFusion.system && batch.status === 'previewed' && batch.files)
    .filter(batch => readServiceFusion(batch.files).bundle.records.some(record => fusionIds.has(record.sourceId.split(':', 1)[0]) || scope.matches(record.payload)))
    .map(batch => ({ batchId: batch.id, name: batch.fileSummary[0].name }))
  const sourceOriginalHashes = rows.flatMap(row => { const plan = plans.get(row.id)!, names = sourceAttachmentNames(customerPlanEntries(plan, scope).filter(e => e.effects.every(f => scope.ids.has(f.targetId)))); return plan.source.artifacts.filter(a => names.has(a.name)).map(a => a.sha256) })
  const fields = new Map<string, { path: (string | number)[]; value: string; optional: boolean }>()
  const discover = (v: any, path: (string | number)[] = []) => {
    if (typeof v === 'string' && scope.matches(v) && path.length) fields.set(canonicalJson([path, v]), { path, value: v, optional: true })
    else if (Array.isArray(v)) v.forEach(x => discover(x, [...path, '*']))
    else if (v && typeof v === 'object') for (const [key, value] of Object.entries(v)) discover(value, [...path, key])
  }
  // A peer owns a source record by its mapped customer effect or by the typed provider relationship that already scopes the export.
  const serviceM8Customers = new Map(s.customers.filter(c => c.source?.system === 'ServiceM8').map(c => [c.source.id, c.id]))
  const jobberClients = new Map(s.customers.filter(c => c.source?.system === JOBBER_CLIENTS_SYSTEM).map(c => [c.source.id, c.id]))
  // A later export leaves a customer it already moved in as it is, so that record has no effect of its own; it is still that customer's.
  const movedIn = new Map(s.customers.filter(c => c.source).map(c => [`${c.source.system} ${c.source.kind} ${c.source.id}`, c.id]))
  const kept = (system: string | undefined, { kind, sourceId }: { kind: string; sourceId: string }) => { const id = keptId(sourceId); return id === undefined ? undefined : movedIn.get(`${system} ${kind} ${id}`) }
  const sharedOriginals: { jobId: string; operationKey: string; name: string; peers: number; peerIds: string[]; sha256: string }[] = []
  const peers = new Set<string>()
  for (const row of rows) {
    const plan = plans.get(row.id)!
    // The kit withdraws every artifact that holds a record it tombstones, so the preview names those too.
    const tombstoned = new Set(customerPlanEntries(plan, scope).filter(e => e.effects.every(f => scope.ids.has(f.targetId))).map(e => e.source.artifactHash))
    for (const entry of plan.entries) { discover(entry.source.payload); for (const effect of entry.effects) discover(effect.value) }
    for (const artifact of plan.source.artifacts) {
      if (artifact.original?.status !== 'available') continue
      const affected = sourceOriginalHashes.includes(artifact.sha256) || tombstoned.has(artifact.sha256) || retiring.jobs.includes(row.id) || plan.entries.some(e => !e.erased && e.source.artifactHash === artifact.sha256 && e.effects.some(f => scope.ids.has(f.targetId))) || scope.matches(artifact.name) || scope.matches(Buffer.from(artifact.original.base64, 'base64').toString('utf8'))
      if (!affected) continue
      const owners = servicem8Owners(plan)
      const affectedPeers = new Set(plan.entries.filter(e => !e.erased && (e.source.artifactHash === artifact.sha256 || sourceAttachmentNames([e]).has(artifact.name))).flatMap(e => [
        ...e.effects.filter(f => f.targetKind === 'customers').map(f => f.targetId),
        ...owners(e).map(company => serviceM8Customers.get(company)),
        jobberClients.get(jobberClientOwner(e)),
        kept(s.imports.find(b => b.jobId === row.id)?.system, e.source),
      ].filter((id): id is string => !!id && !scope.customers.has(id))))
      for (const id of affectedPeers) peers.add(id)
      sharedOriginals.push({ jobId: row.id, operationKey: row.operation_key, name: artifact.name, sha256: artifact.sha256, peers: affectedPeers.size, peerIds: [...affectedPeers].sort() })
    }
  }
  for (const table of ['ik_provenance', 'ik_d1_history']) for (const row of (await db.prepare(`SELECT record_json FROM ${table}`).all<any>()).results) discover(JSON.parse(row.record_json).before?.value)
  const sharedSignedCopies = sharedSignedQuotes(s, scope)
  for (const copy of sharedSignedCopies) for (const id of copy.peerIds) peers.add(id)
  const signedQuoteIds = new Set([...scope.records.quotes.map(q => q.id), ...sharedSignedCopies.map(q => q.quoteId)])
  const counts: Record<string, number> = Object.fromEntries(collections.map(k => [k, scope.records[k].length + s[k].filter(r => !scope.selected.has(`${k}:${r.id}`) && scope.matches(r)).length]).filter(([, n]) => Number(n) > 0))
  const certificateIds = new Set((await db.prepare('SELECT id,customer_id FROM glove_tax_certificates').all<any>()).results.filter(r => scope.customers.has(r.customer_id)).map(r => r.id))
  for (const table of ['glove_quote_signed_chunks', 'glove_files', 'glove_tax_certificates', 'glove_tax_certificate_chunks', 'glove_events', 'glove_commands', 'glove_companycam_uploads', 'glove_tool_deliveries', 'rer_mail_event_states', 'rer_mail_event_receipts']) {
    const data = (await db.prepare(`SELECT * FROM ${table}`).all<any>()).results
    counts[table] = data.filter(r => table === 'glove_quote_signed_chunks' ? signedQuoteIds.has(r.quote_id) : scope.matches(r) || table === 'glove_tax_certificate_chunks' && certificateIds.has(r.file_id)).length
  }
  counts.importBatches = stagedWorkbooks.length + rows.filter(row => retiring.jobs.includes(row.id) || scope.matches(plans.get(row.id))).length
  // Erasure keeps these bills without a name; they leave what customers owe and take no payment any more.
  const openInvoices = balances(s).invoices.filter(i => scope.customers.has(i.customerId) && Number(i.due) > 0).map(({ id, number, due, currency }) => ({ id, number, due, currency }))
  const visible = { customerIds: [...scope.customers].sort(), counts, openInvoices, retiredBatches, sharedOriginals, sharedSignedCopies, stagedWorkbooks, peersAffected: peers.size, otherTools: await otherTools(db, scope) }
  return { ...visible, sourceIds, sourceOriginalHashes, fields: [...fields.values()], fingerprint: sha256(canonicalJson({ version, customerIds: visible.customerIds, retiredBatches, sharedOriginals, sharedSignedCopies, stagedWorkbooks, otherTools: visible.otherTools, imports: rows.map(r => [r.id, r.fingerprint]) })) }
}
