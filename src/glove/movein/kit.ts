import { readD1ImportOriginals, planD1Import, createD1ImportJob, applyD1ImportBatches, undoD1Import, canonicalJson, sha256, type D1TargetAdapter, type D1ImportContext, type D1Sql, type TargetRow, type ImportPlan, type SourceBundle, type ImportMapping } from '../../modules/import-kit/src/d1/index'
import { RPC_LIMIT } from '../../modules/d1-transport/index.mjs'
import { authority } from '../access'
import { load } from '../storage'
import { recordChanges, type RecordChange } from '../timeline'
import { batchDuplicates, duplicatesOf } from '../duplicates'
import { fail, text, find, expectVersion, put, bump, event, newId, business, collections, type Context, type Row, type Collection, type State } from '../model'
import { readBundle, mapping, MAPPING_VERSION, NAMESPACE, JOB_TARGET } from './servicem8'
import { readCsv, columnMapping, CSV_NAMESPACE, CSV_MAPPING_VERSION } from './csv'
import { parseCsv } from '../csv-format'
import { calendarDate } from '../receivables'
import { localParts } from '../time'
import { readServiceTitan, servicetitanMapping } from './servicetitan'
import { readWorkiz, workizMapping } from './workiz'
import { readFieldPulse, fieldpulseMapping } from './fieldpulse'
import { readHousecall, housecallMapping } from './housecall'
import { readJobber, jobberMapping } from './jobber'
import { JOBBER_CLIENTS_NAMESPACE, JOBBER_CLIENTS_SYSTEM, JOBBER_CLIENTS_VERSION, readJobberClients } from './jobber-clients'
import { readServiceFusion, reviewServiceFusion, serviceFusion, serviceFusionCustomerName } from './service-fusion'

// Glove's side of Base's import kit: a dry-run preview of a ServiceM8 move-in
// or a customer CSV (CUST-003, movein/csv.ts), then a journaled commit (each batch writes Glove records, source identities,
// provenance and exact original files together), then undo that removes exactly
// what the move-in wrote and refuses when Glove work now depends on it.

const DESTINATION = 'glove'
const sql = (text: string, ...params: unknown[]): D1Sql => ({ sql: text, params })
// Base's kit refuses target kinds named like background jobs ("jobs"), so field
// jobs travel through the journal as "workorders" and are stored as Glove jobs.
const kindOf = (target: string) => target === JOB_TARGET ? 'jobs' : target
const targetOf = (kind: string) => kind === 'jobs' ? JOB_TARGET : kind

/** Imported records live in glove_records with the journal's applied revision. */
export const importTargets: D1TargetAdapter = {
  async read(db, destination, kind, id) {
    const row = await db.prepare('SELECT data,revision,version FROM glove_records WHERE kind=? AND id=?').bind(kindOf(kind), id).first<any>()
    if (!row || JSON.parse(row.data).erasedAt) return undefined
    return { destination, targetKind: kind, targetId: id, value: JSON.parse(row.data), revision: row.revision ?? `glove:${row.version}` }
  },
  matches(row, _destination, kind, id) {
    if (!row) return sql("NOT EXISTS(SELECT 1 FROM glove_records WHERE kind=? AND id=? AND json_extract(data,'$.erasedAt') IS NULL)", kindOf(kind), id)
    return sql("EXISTS(SELECT 1 FROM glove_records WHERE kind=? AND id=? AND COALESCE(revision,'glove:'||version)=? AND data=?)", kindOf(kind), id, row.revision, JSON.stringify(row.value))
  },
  write(row) {
    const value = row.value as Row
    return [sql('INSERT INTO glove_records(kind,id,version,data,revision) VALUES(?,?,?,?,?)', kindOf(row.targetKind), row.targetId, value.version, canonicalJson(row.value), row.revision), sql('UPDATE glove_meta SET version=version+1 WHERE id=1')]
  },
  remove(_destination, kind, id) {
    return [sql('DELETE FROM glove_records WHERE kind=? AND id=?', kindOf(kind), id), sql('UPDATE glove_meta SET version=version+1 WHERE id=1')]
  },
  async list(db, destination) {
    const rows = (await db.prepare('SELECT kind,id,data,revision FROM glove_records WHERE revision IS NOT NULL ORDER BY kind,id').all<any>()).results
    return rows.map((r): TargetRow => ({ destination, targetKind: targetOf(r.kind), targetId: r.id, value: JSON.parse(r.data), revision: r.revision }))
  },
  matchesCount(count) { return sql('(SELECT COUNT(*) FROM glove_records WHERE revision IS NOT NULL)=?', count) },
}

/** Who may write: a command's live session and role, as a scalar SQL predicate. */
export type Guard = { sql: string; params: unknown[] }

/** What a batch reads from: its kit namespace and mapping, and the bundle it plans (a CSV plans against the Glove records it matches). */
const systems: Record<string, { namespace: string; mappingVersion: string; read(batch: Row, s?: State): { bundle: SourceBundle; mapping: ImportMapping } }> = {
  ServiceM8: { namespace: NAMESPACE, mappingVersion: MAPPING_VERSION, read: batch => { const bundle = readBundle(batch.files); return { bundle, mapping: mapping(bundle, { timezone: batch.timezone, balanceAsOf: batch.balanceAsOf }) } } },
  ServiceTitan: { namespace: 'servicetitan', mappingVersion: 'servicetitan-v2-1', read: batch => { const bundle = readServiceTitan(batch.files); return { bundle, mapping: servicetitanMapping(bundle, { timezone: batch.timezone, balanceAsOf: batch.balanceAsOf }) } } },
  Workiz: { namespace: 'workiz', mappingVersion: 'workiz-v2-1', read: batch => { const bundle = readWorkiz(batch.files); return { bundle, mapping: workizMapping(bundle, { timezone: batch.timezone, balanceAsOf: batch.balanceAsOf }) } } },
  FieldPulse: { namespace: 'fieldpulse', mappingVersion: 'fieldpulse-v1-1', read: batch => { const bundle = readFieldPulse(batch.files); return { bundle, mapping: fieldpulseMapping(bundle, { timezone: batch.timezone, balanceAsOf: batch.balanceAsOf }) } } },
  HousecallPro: { namespace: 'housecallpro', mappingVersion: 'housecallpro-v1-1', read: batch => { const bundle = readHousecall(batch.files); return { bundle, mapping: housecallMapping(bundle, { timezone: batch.timezone, balanceAsOf: batch.balanceAsOf }) } } },
  Jobber: { namespace: 'jobber', mappingVersion: 'jobber-v1-2', read: batch => { const bundle = readJobber(batch.files); return { bundle, mapping: jobberMapping(bundle, { timezone: batch.timezone, balanceAsOf: batch.balanceAsOf }) } } },
  [JOBBER_CLIENTS_SYSTEM]: { namespace: JOBBER_CLIENTS_NAMESPACE, mappingVersion: JOBBER_CLIENTS_VERSION, read: batch => readJobberClients(batch.files, batch.jobberCompositeIds === true, batch.balanceAsOf, batch.currency) },
  CSV: { namespace: CSV_NAMESPACE, mappingVersion: CSV_MAPPING_VERSION, read: (batch, s) => readCsv(s ?? fail('IMPORT_STATE', 'A CSV plans against the current Glove records.'), batch) },
  [serviceFusion.system]: { ...serviceFusion, read: batch => readServiceFusion(batch.files) },
}
const systemOf = (batch: Row) => systems[batch.system] ?? fail('IMPORT_STATE', `Unknown import source ${batch.system}.`)
const noun = (batch: Row) => batch.system === 'CSV' ? 'Customer CSV import' : `${batch.system} move-in`

function kitContext(db: D1Database, batch: Row, guard: Guard): D1ImportContext {
  const system = systemOf(batch)
  return {
    destination: DESTINATION, namespace: system.namespace, mappingVersion: system.mappingVersion, operationKey: `glove-movein:${batch.id}`, batchSize: 50,
    // Keep each request short even when the shared engine can fit more D1 work.
    // Large commits and undos resume through the existing durable journal door.
    maxBatches: 8,
    // A repeat validates the retained original and provenance of each reused
    // source. Bound the publication by bytes as well as by entries.
    ...(batch.system === JOBBER_CLIENTS_SYSTEM && batch.preview?.alreadyMovedIn > 0 ? { maxBatchBytes: RPC_LIMIT } : {}),
    storage: { database: db, targets: importTargets },
    // Restored installations get a new owner operator row; the role survives.
    authorization: { principalId: 'role:owner', predicate: () => ({ sql: guard.sql, params: guard.params }) },
  }
}

async function plan(db: D1Database, batch: Row, guard: Guard, s?: State) {
  let read = systemOf(batch).read(batch, s)
  if (batch.system === JOBBER_CLIENTS_SYSTEM && batch.jobberCompositeIds) {
    // These reports have no Jobber record IDs. A changed row can otherwise
    // look like additional work even at the same position in the same export.
    const anonymous = new Map(read.bundle.records.filter(r => r.kind === 'visits' || r.kind === 'requests')
      .map(r => [r.location.artifact, r.artifactHash]))
    if (anonymous.size) {
      const conflict = await db.prepare(`SELECT o.name FROM ik_originals o JOIN ik_jobs j ON j.id=o.job_id
        JOIN json_each(?) f ON f.key=o.name WHERE j.destination=? AND j.namespace=? AND j.state NOT IN ('undone','rolled_back')
        AND o.kind='artifact' AND o.sha256<>f.value LIMIT 1`).bind(JSON.stringify(Object.fromEntries(anonymous)), DESTINATION, JOBBER_CLIENTS_NAMESPACE).first<{name: string}>()
      if (conflict) fail('IMPORT_SOURCE_CONFLICT', `${conflict.name} differs from the retained visit or request snapshot. Review or undo that batch before replacing it.`)
    }
    const legacy = (await db.prepare(`SELECT json_extract(data,'$.source.id') AS id FROM glove_records
      WHERE kind='customers' AND json_extract(data,'$.source.system')=? AND instr(json_extract(data,'$.source.id'),'_') > 0`).bind(JOBBER_CLIENTS_SYSTEM).all<{id: string}>()).results
    const overlaps = new Set(legacy.flatMap(({ id }) => /^(\d+)_\d+$/.exec(id)?.slice(1) ?? []))
    const conflict = read.bundle.records.find(r => r.kind === 'client' && overlaps.has(r.sourceId))
    if (conflict) fail('IMPORT_SOURCE_CONFLICT', `Jobber client ${conflict.sourceId} was imported by an older Glove with property-level client IDs. Review or undo that move-in before carrying this client again.`, conflict.location)
  }
  if (batch.system === serviceFusion.system) read = await reviewServiceFusion(db, DESTINATION, read)
  if (batch.system === 'ServiceM8') {
    // Main-era journals predate price-line sourceId metadata. Reuse their exact
    // effects only when that old mapping hashes to the existing claim. The kit
    // still checks source content, mapping version, provenance and native edits.
    // Fresh imports retain the enriched values and all their source IDs.
    const identities = read.bundle.records.filter(r => r.kind === 'job').map(r => sha256(canonicalJson([DESTINATION, NAMESPACE, r.kind, r.sourceId])))
    const hashes = new Map<string, string>()
    for (let i = 0; i < identities.length; i += 90) {
      const ids = identities.slice(i, i + 90)
      for (const row of (await db.prepare(`SELECT identity,effects_hash FROM ik_sources WHERE identity IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ identity: string; effects_hash: string }>()).results) hashes.set(row.identity, row.effects_hash)
    }
    const current = read.mapping, legacy = mapping(read.bundle, { timezone: batch.timezone, balanceAsOf: batch.balanceAsOf, priceLineSourceIds: false })
    read.mapping = { version: current.version, map(record) {
      const result = current.map(record), prior = hashes.get(sha256(canonicalJson([DESTINATION, NAMESPACE, record.kind, record.sourceId])))
      if (!prior || sha256(canonicalJson(result.effects)) === prior) return result
      const old = legacy.map(record)
      return sha256(canonicalJson(old.effects)) === prior ? { ...result, effects: old.effects } : result
    } }
  }
  return planD1Import(read.bundle, read.mapping, kitContext(db, batch, guard))
}

/** Source records an earlier move-in already brought in (the kit reuses them unchanged). */
async function claimed(db: D1Database, p: ImportPlan) {
  const entries = new Map(p.entries.map(e => [e.identity, e]))
  const ids = [...entries.keys()], found = new Set<string>()
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90)
    const rows = await db.prepare(`SELECT identity, source_hash, effects_hash, mapping_version FROM ik_sources WHERE identity IN (${part.map(() => '?').join(',')})`).bind(...part).all<{ identity: string; source_hash: string; effects_hash: string; mapping_version: string }>()
    for (const row of rows.results) {
      if (p.namespace === JOBBER_CLIENTS_NAMESPACE) {
        const entry = entries.get(row.identity)!
        if (row.source_hash !== entry.source.payloadHash || row.effects_hash !== sha256(canonicalJson(entry.effects)) || row.mapping_version !== p.mappingVersion) {
          const location = entry.source.location
          fail('IMPORT_SOURCE_CONFLICT', `${location.artifact}, item ${location.row}: This Jobber record differs from an earlier move-in. Review the earlier batch and remove the changed row from this file or undo the earlier move-in before trying again.`, location)
        }
      }
      found.add(row.identity)
    }
  }
  return found
}

function preview(p: ImportPlan, already: Set<string>, displayMapping?: ImportMapping) {
  // Merged identities are retained explicitly in contact and price-line data.
  // Index the planned values, rather than guessing a destination from prose.
  const mergedInto = new Map<string, { kind: string; id: string }[]>()
  // Display the source relationships even when an unchanged legacy record must
  // keep its original effect values (without the newer price-line metadata).
  for (const entry of p.entries) for (const effect of displayMapping?.map(entry.source).effects ?? entry.effects) {
    const ids = new Set<string>()
    const visit = (value: any) => {
      if (!value || typeof value !== 'object') return
      if (typeof value.sourceId === 'string') ids.add(value.sourceId)
      for (const child of Object.values(value)) visit(child)
    }
    visit(effect.value)
    for (const id of ids) mergedInto.set(id, [...(mergedInto.get(id) ?? []), { kind: kindOf(effect.targetKind), id: effect.targetId }])
  }
  const records = p.entries.map(e => {
    const destinations = e.effects.map(x => ({ kind: kindOf(x.targetKind), id: x.targetId }))
    const mergeTargets = e.rejection || destinations.length ? [] : mergedInto.get(e.source.sourceId) ?? []
    const reasons = p.namespace === JOBBER_CLIENTS_NAMESPACE && destinations.length
      ? e.unmapped.map(u => u.field ? `${u.field}: ${u.reason}` : u.reason)
      : e.unmapped.filter(u => !u.field).map(u => u.reason)
    const missingAttachments: { name: string; reason: string }[] = []
    for (const effect of e.effects) {
      const v = effect.value as any
      if (effect.targetKind === 'captures' && v.bytes?.status === 'missing') missingAttachments.push({ name: v.name, reason: v.bytes.reason })
      for (const a of v.importedAttachments ?? []) if (a.bytes?.status === 'missing') missingAttachments.push({ name: a.name, reason: a.bytes.reason })
    }
    // A source attachment can be unused and still be missing its bytes.
    // Account for that omission even when no native capture is planned.
    if (e.source.namespace === NAMESPACE && e.source.kind === 'attachment' && !destinations.length && !p.source.artifacts.some(a => a.name === `attachments/${e.source.sourceId}`)) {
      const attachment = e.source.payload as any
      missingAttachments.push({ name: `${attachment.attachment_name?.trim() || 'attachment'}${attachment.file_type?.trim() || ''}`, reason: 'The file was not included with this move-in.' })
    }
    const alreadyMovedIn = already.has(e.identity) && !(e.source.namespace === serviceFusion.namespace && e.rejection)
    const reusedDestination = alreadyMovedIn && (p.namespace !== JOBBER_CLIENTS_NAMESPACE || destinations.length > 0)
    return { sourceKind: e.source.kind, sourceId: e.source.sourceId, location: e.source.location,
      ...(e.source.namespace === serviceFusion.namespace ? { sourceName: serviceFusionCustomerName(e.source.payload) ?? null } : {}),
      status: reusedDestination ? 'already-moved-in' : e.rejection ? 'rejected' : destinations.length ? 'mapped' : mergeTargets.length ? 'merged' : 'unused',
      alreadyMovedIn, destinations, mergeTargets, rejection: e.rejection ?? null,
      unusedReason: !e.rejection && !destinations.length && !mergeTargets.length ? reasons.join('; ') || 'Retained in the source file; no Glove record is created.' : null,
      reasons, missingAttachments }
  })
  const byKind: Record<string, { input: number; mapped: number; merged: number; rejected: number; unused?: number }> = {}
  const rejections: { kind: string; sourceId: string; reason: string; location: unknown }[] = []
  const unmappedFields = new Map<string, Set<string>>()
  const missingAttachments: { sourceId: string; name: string }[] = []
  const incoming: Row[] = []
  const incomingSites = new Map<string, string[]>()
  let alreadyMovedIn = 0
  for (const [index, e] of p.entries.entries()) {
    if (records[index].alreadyMovedIn) alreadyMovedIn++
    const k = (byKind[e.source.kind] ??= { input: 0, mapped: 0, merged: 0, rejected: 0 })
    k.input++
    if (e.rejection) { k.rejected++; rejections.push({ kind: e.source.kind, sourceId: e.source.sourceId, reason: e.rejection, location: e.source.location }) }
    else if (e.effects.length) k.mapped++
    else if (records[index].mergeTargets.length) k.merged++
    else k.unused = (k.unused ?? 0) + 1
    for (const effect of e.effects) {
      const value = effect.value as any
      if (value.importedRecurrence?.unmapped) (unmappedFields.get(e.source.kind) ?? unmappedFields.set(e.source.kind, new Set()).get(e.source.kind)!).add(`recurrence: ${value.importedRecurrence.unmapped}`)
    }
    for (const u of e.unmapped) if (u.field) (unmappedFields.get(e.source.kind) ?? unmappedFields.set(e.source.kind, new Set()).get(e.source.kind)!).add(u.field)
    if (!already.has(e.identity)) for (const effect of e.effects) {
      const value = effect.value as Row
      if (effect.targetKind === 'customers') incoming.push(value)
      if (e.source.namespace === JOBBER_CLIENTS_NAMESPACE && effect.targetKind === 'sites') {
        const addresses = incomingSites.get(value.customerId) ?? []
        addresses.push(value.address)
        incomingSites.set(value.customerId, addresses)
      }
    }
    for (const attachment of records[index].missingAttachments) missingAttachments.push({ sourceId: e.source.sourceId, name: attachment.name })
  }
  return { records, incoming, incomingSites, fingerprint: p.fingerprint, counts: p.counts, alreadyMovedIn, byKind, effects: p.counts.byKind, rejections, unmappedFields: Object.fromEntries([...unmappedFields].map(([k, v]) => [k, [...v].sort()])), missingAttachments, diagnostics: p.diagnostics.map(d => ({ severity: d.severity, code: d.code, message: d.message, sourceId: d.sourceId })) }
}

/** The dry run of a staged batch: what it would write, already moved in, rejected or unmapped. */
export async function previewMoveIn(db: D1Database, batch: Row, guard: Guard) {
  const planned = await plan(db, batch, guard)
  return reviewPlan(db, batch, planned)
}

async function reviewPlan(db: D1Database, batch: Row, planned: ImportPlan) {
  return preview(planned, await claimed(db, planned), batch.system === 'ServiceM8' ? systemOf(batch).read(batch).mapping : undefined)
}

/** Journal and apply the reviewed plan, resuming the kit job an earlier run of this batch started. */
export async function applyMoveIn(db: D1Database, batch: Row, guard: Guard, fingerprint: string, s?: State) {
  const context = kitContext(db, batch, guard)
  const existing = await db.prepare('SELECT id FROM ik_jobs WHERE operation_key=?').bind(context.operationKey).first<{ id: string }>()
  let jobId = existing?.id
  if (!jobId) {
    const reviewed = await plan(db, batch, guard, s)
    if (reviewed.fingerprint !== fingerprint) fail('IMPORT_STALE', `The ${noun(batch).toLowerCase()} plans differently now (Glove records changed since the preview). Stage it again.`)
    if (batch.system === JOBBER_CLIENTS_SYSTEM) await claimed(db, reviewed)
    jobId = (await createD1ImportJob(reviewed, { ...context, reviewedFingerprint: reviewed.fingerprint })).id
  }
  const done = await applyD1ImportBatches(jobId, context)
  if (done.state !== 'completed') fail('IMPORT_INCOMPLETE', `The ${noun(batch).toLowerCase()} has not finished; run the same commit again to resume it.`, { state: done.state, checkpoint: done.checkpoint, total: done.total })
  return jobId
}

/** import.stage: the dry run. Nothing but the batch record is written. */
export async function stage(db: D1Database, c: Context, p: any) {
  if (p.format === 'csv') return stageCsv(db, c, p)
  const system = p.format === serviceFusion.namespace ? serviceFusion.system
    : p.format === undefined || p.format === 'servicem8' ? 'ServiceM8' : p.format === 'servicetitan' ? 'ServiceTitan' : p.format === 'workiz' ? 'Workiz' : p.format === 'fieldpulse' ? 'FieldPulse' : p.format === 'housecallpro' ? 'HousecallPro' : p.format === 'jobber' ? 'Jobber' : p.format === 'jobber-clients' ? JOBBER_CLIENTS_SYSTEM : fail('IMPORT_FORMAT', 'Choose a supported move-in source.', null, 400)
  const b = business(c.s)
  const batch: Row = { id: newId(), version: 1, createdAt: c.now, stagedAt: c.now, system, ...(system === JOBBER_CLIENTS_SYSTEM ? { jobberCompositeIds: true, currency: b.currency } : {}), ...(system === serviceFusion.system ? {} : { balanceAsOf: calendarDate(p.balanceAsOf ?? localParts(c.now, b.timezone).date) }), label: text(p.label, 'label', { optional: true, max: 200 }) || `${system} move-in`, timezone: b.timezone, files: p.files, status: 'previewed', stagedBy: { id: c.actor.id, name: c.actor.name } }
  const planned = await plan(db, batch, authority(c.actor))
  const { incoming, incomingSites, ...reviewed } = await reviewPlan(db, batch, planned)
  if (system === JOBBER_CLIENTS_SYSTEM && reviewed.alreadyMovedIn === planned.entries.length) {
    const prior = c.s.imports.find(i => i.system === system && i.jobId && i.status === 'committed' && i.preview.fingerprint === reviewed.fingerprint)
    if (prior) {
      event(c, { jobId: null, subjectKind: 'import', subjectId: prior.id, kind: 'import.replayed', summary: 'Identical Jobber files matched the earlier move-in', data: { fingerprint: reviewed.fingerprint } })
      const { files: _files, ...visible } = prior
      return { ...visible, preview: { ...reviewed, possibleDuplicates: [] }, replayed: true }
    }
  }
  // CUST-005: incoming customers that share a phone, email or address with a Glove customer, for review before commit.
  const matches = system === JOBBER_CLIENTS_SYSTEM
    ? batchDuplicates(c.s, incoming.map(customer => ({ customer, addresses: incomingSites.get(customer.id) ?? [] })))
    : incoming.map(customer => duplicatesOf(c.s, customer))
  const possibleDuplicates = incoming.map((x, i) => ({ name: x.name, sourceId: x.source?.id ?? null, duplicates: matches[i] })).filter(x => x.duplicates.length)
  const staged = { ...batch, preview: { ...reviewed, possibleDuplicates }, fileSummary: planned.source.artifacts.map(a => ({ name: a.name, sha256: a.sha256, size: a.size })) }
  if ([serviceFusion.system, JOBBER_CLIENTS_SYSTEM].includes(system) && new TextEncoder().encode(JSON.stringify(staged)).length > 1_950_000) {
    const guidance = system === serviceFusion.system ? 'Export smaller creation-date ranges.' : 'Preview smaller groups of CSV files or split large files at record boundaries.'
    fail('IMPORT_SIZE', `The source files and preview are too large to store together. ${guidance}`, null, 400)
  }
  put(c.s, 'imports', staged)
  event(c, { jobId: null, subjectKind: 'import', subjectId: batch.id, kind: 'import.previewed', summary: `${system} move-in previewed: ${reviewed.counts.input} source records (${reviewed.alreadyMovedIn} already moved in), ${reviewed.counts.effects} Glove records, ${reviewed.rejections.length} rejected, ${reviewed.missingAttachments.length} attachment${reviewed.missingAttachments.length === 1 ? '' : 's'} missing`, data: { fingerprint: reviewed.fingerprint } })
  const { files: _files, ...visible } = c.s.imports.find(i => i.id === batch.id)!
  return visible
}

/** Glove records a plan writes, by kind. */
const tally = (p: ImportPlan) => { const n: Record<string, number> = {}; for (const e of p.entries) for (const x of e.effects) n[x.targetKind] = (n[x.targetKind] ?? 0) + 1; return n }

/** CUST-003: the dry run of a customer CSV; the column mapping is the one chosen, remembered or Glove's own headers. */
async function stageCsv(db: D1Database, c: Context, p: any) {
  const b = business(c.s), file = Array.isArray(p.files) ? p.files[0] : undefined
  let headers: string[] = []
  try { headers = typeof file?.text === 'string' ? (parseCsv(file.text)[0] ?? []).map(h => h.trim()) : [] } catch { /* readCsv reports the parse error */ }
  const batch: Row = { id: newId(), version: 1, createdAt: c.now, stagedAt: c.now, system: 'CSV', label: text(p.label, 'label', { optional: true, max: 200 }) || `Customer CSV ${typeof file?.name === 'string' ? file.name.slice(0, 120) : ''}`.trim(), timezone: b.timezone, files: p.files, mapping: columnMapping(headers, p.mapping, b.csvMapping), status: 'previewed', stagedBy: { id: c.actor.id, name: c.actor.name } }
  const read = readCsv(c.s, batch)
  const planned = await planD1Import(read.bundle, read.mapping, kitContext(db, batch, authority(c.actor)))
  put(c.s, 'imports', { ...batch, preview: { fingerprint: planned.fingerprint, effects: tally(planned), ...read.review }, fileSummary: read.bundle.artifacts.map(a => ({ name: a.name, sha256: a.sha256, size: a.size })) })
  const r = read.review.rows
  event(c, { jobId: null, subjectKind: 'import', subjectId: batch.id, kind: 'import.previewed', summary: `Customer CSV previewed: ${r.total} rows, ${r.new} new, ${r.matched} matched, ${r.rejected} rejected; ${read.review.possibleDuplicates.length} possible duplicate${read.review.possibleDuplicates.length === 1 ? '' : 's'}`, data: { fingerprint: planned.fingerprint } })
  const { files: _files, ...visible } = c.s.imports.find(i => i.id === batch.id)!
  return visible
}

/** Whether a record refers to one of `ids` anywhere in it (top level, visit assignments, approvals, captures). */
function refersTo(value: unknown, ids: Set<string>): string | undefined {
  if (typeof value === 'string') return ids.has(value) ? value : undefined
  if (value && typeof value === 'object') for (const v of Object.values(value)) { const hit = refersTo(v, ids); if (hit) return hit }
  return undefined
}
// Privacy receipts retain historical internal IDs, like timeline events; they
// are audit evidence, not operational dependents that prevent a peer's Undo.
const scanned = collections.filter(kind => kind !== 'imports' && kind !== 'privacyRequests')

/** The records a move-in wrote that are still in Glove. */
async function written(db: D1Database, jobId: string) {
  return new Set((await db.prepare('SELECT target_id AS id FROM ik_provenance WHERE job_id=? AND reversed=0').bind(jobId).all<{ id: string }>()).results.map(r => r.id))
}

/** Glove records outside this move-in that refer to a record it wrote. */
async function dependents(db: D1Database, c: Context, batch: Row) {
  const imported = await written(db, batch.jobId)
  const found: { kind: Collection; id: string; refersTo: string }[] = []
  for (const kind of scanned) for (const r of c.s[kind]) if (!imported.has(r.id)) { const { id: _id, ...rest } = r; const hit = refersTo(rest, imported); if (hit) found.push({ kind, id: r.id, refersTo: hit }) }
  return found
}

/**
 * While an undo is part-way (it runs in passes), the records it has not yet
 * removed are held: a command may neither edit one nor make a record that
 * refers to one. The undo marks its batch 'undoing' under the installation
 * version, so a command that read the records before then is retried.
 */
export async function refuseUndoing(db: D1Database, before: State, c: Context) {
  const undoing = before.imports.filter(i => i.status === 'undoing')
  if (!undoing.length) return
  const held = new Set<string>()
  for (const batch of undoing) for (const id of await written(db, batch.jobId)) held.add(id)
  for (const kind of scanned) {
    const old = new Map(before[kind].map(r => [r.id, JSON.stringify(r)]))
    for (const r of c.s[kind]) {
      if (old.get(r.id) === JSON.stringify(r)) continue
      const { id, ...rest } = r
      const hit = held.has(id) ? id : refersTo(rest, held)
      if (hit) fail('IMPORT_UNDOING', 'This record is being removed by a move-in undo that has not finished. Finish the undo first, or leave this record alone.', { kind, id, record: hit })
    }
  }
}

/** Write the batch record outside a command commit; `version` guards that nothing changed since the records were read. */
async function writeBatch(db: D1Database, c: Context, row: Row, version: number | null) {
  const a = authority(c.actor), unchanged = version === null ? '' : ' AND (SELECT version FROM glove_meta WHERE id=1)=?'
  await db.batch([
    db.prepare(`INSERT INTO glove_guard(id,ok) VALUES(?,CASE WHEN (${a.sql})${unchanged} THEN 1 ELSE 0 END)`).bind(crypto.randomUUID(), ...a.params, ...(version === null ? [] : [version])),
    db.prepare("UPDATE glove_records SET version=?,data=?,revision=NULL WHERE kind='imports' AND id=?").bind(row.version, JSON.stringify(row), row.id),
    db.prepare('UPDATE glove_meta SET version=version+1 WHERE id=1'),
    db.prepare('DELETE FROM glove_guard'),
  ]).catch(() => fail('BUSY', 'Records changed while the undo started. Send the same undo again.'))
  return row
}

/** import.commit and import.undo run the kit journal, then the caller commits the batch record. */
export async function journal(db: D1Database, c: Context, type: 'import.commit' | 'import.undo', p: any) {
  const batch = find(c.s, 'imports', p.batchId)
  const priorCommit = type === 'import.commit' && batch.jobberCompositeIds && batch.status === 'committed' && p.fingerprint === batch.preview.fingerprint
  if (priorCommit && [batch.version, batch.version - 1].includes(p.version)) return { batch, jobId: batch.jobId, summary: '', changes: [], replayed: true }
  // Resuming an undo that is part-way repeats a decision already taken.
  if (!(type === 'import.undo' && batch.status === 'undoing')) expectVersion(batch, p.version)
  const guard = authority(c.actor), context = kitContext(db, batch, guard)
  if (type === 'import.commit') {
    if (batch.status !== 'previewed') fail('IMPORT_STATE', `This ${noun(batch).toLowerCase()} is ${batch.status}.`)
    if (p.fingerprint !== batch.preview.fingerprint) fail('IMPORT_REVIEW', 'Confirm the exact preview you reviewed (its fingerprint).', { fingerprint: batch.preview.fingerprint })
    const jobId = await applyMoveIn(db, batch, guard, batch.preview.fingerprint, c.s)
    return { batch, jobId, summary: committedSummary(batch), changes: recordChanges(c.s, await load(db)) }
  }
  if (batch.status !== 'committed' && batch.status !== 'undoing') fail('IMPORT_STATE', `Only a committed import can be undone; this one is ${batch.status}.`)
  const blocking = await dependents(db, c, batch)
  if (blocking.length) fail('IMPORT_DEPENDENTS', `Glove work now refers to records from this ${noun(batch).toLowerCase()}. Undo would leave it pointing at nothing.`, { dependents: blocking.slice(0, 50), total: blocking.length })
  // Refuse a known native edit before changing the batch or starting reversal.
  // The kit still checks revisions atomically when each undo batch applies.
  const provenance = (await db.prepare("SELECT p.record_json,r.data,COALESCE(r.revision,'glove:'||r.version) AS revision FROM ik_provenance p LEFT JOIN glove_records r ON r.id=p.target_id AND r.kind=CASE p.target_kind WHEN 'workorders' THEN 'jobs' ELSE p.target_kind END WHERE p.job_id=? AND p.reversed=0").bind(batch.jobId).all<{ record_json: string; data: string | null; revision: string | null }>()).results
  for (const row of provenance) {
    const p = JSON.parse(row.record_json)
    if (!row.data || row.revision !== p.appliedRevision || sha256(canonicalJson(JSON.parse(row.data))) !== p.valueHash) fail('NATIVE_EDIT_CONFLICT', 'A moved-in record changed in Glove; undo would remove the edit.', { kind: kindOf(p.targetKind), id: p.targetId })
  }
  const reason = batch.status === 'undoing' ? batch.undoReason : text(p.reason, 'reason', { max: 500 })
  // Mark the batch 'undoing' only if nothing changed since the dependents check read the records.
  const starting = batch.status === 'committed', remaining = (await written(db, batch.jobId)).size
  const held = starting ? await writeBatch(db, c, { ...batch, version: batch.version + 1, status: 'undoing', undoStartedAt: c.now, undoReason: reason }, c.s.version) : batch
  let done
  try { done = await undoD1Import(batch.jobId, context) }
  catch (error) {
    // A refusal before anything was removed (an edited record) leaves the move-in committed.
    if (starting && (await written(db, batch.jobId)).size === remaining) { const { undoStartedAt: _a, undoReason: _r, ...rest } = held; await writeBatch(db, c, { ...rest, version: held.version + 1, status: 'committed' }, null) }
    throw error
  }
  if (done.state !== 'undone') fail('IMPORT_INCOMPLETE', 'Undo has not finished; run the same undo again to resume it.', { state: done.state })
  return { batch, jobId: batch.jobId, summary: `${noun(batch)} undone: ${reason}`, reason, changes: recordChanges(c.s, await load(db)) }
}

export const committedSummary = (batch: Row) => batch.system === 'CSV'
  ? `Customer CSV committed: ${batch.preview.new.length} new customers and ${(batch.preview.effects.sites ?? 0)} sites from ${batch.preview.rows.total} rows (${batch.preview.rows.matched} matched and left as they were, ${batch.preview.rows.rejected} rejected)`
  : `${batch.system} move-in committed: ${batch.preview.counts.input} source records journaled (${batch.preview.alreadyMovedIn} already moved in earlier and left as they were)${[serviceFusion.system, JOBBER_CLIENTS_SYSTEM].includes(batch.system) ? '' : `; every record keeps its ${batch.system} ID`}`

/** After the journal ran: the batch record and its timeline event, committed normally. */
export function settle(c: Context, type: 'import.commit' | 'import.undo', outcome: { batch: Row; jobId: string; summary: string; reason?: string; changes: RecordChange[]; replayed?: boolean }) {
  const batch = find(c.s, 'imports', outcome.batch.id)
  if (outcome.replayed) {
    event(c, { jobId: null, subjectKind: 'import', subjectId: batch.id, kind: 'import.replayed', summary: 'Identical Jobber commit reused the earlier result', data: { fingerprint: batch.preview.fingerprint } })
    const { files: _files, ...visible } = batch
    return { ...visible, replayed: true }
  }
  // The column mapping a committed CSV used is remembered for the next file (CUST-003).
  if (type === 'import.commit' && batch.system === 'CSV') bump(c.s, 'business', business(c.s), { csvMapping: batch.mapping })
  const row = bump(c.s, 'imports', batch, type === 'import.commit' ? { status: 'committed', jobId: outcome.jobId, committedAt: c.now, committedBy: { id: c.actor.id, name: c.actor.name } } : { status: 'undone', undoneAt: c.now, undoneBy: { id: c.actor.id, name: c.actor.name }, undoReason: outcome.reason })
  if (type === 'import.commit' && row.system === serviceFusion.system) delete row.files
  event(c, { jobId: null, subjectKind: 'import', subjectId: row.id, kind: type === 'import.commit' ? 'import.committed' : 'import.undone', summary: outcome.summary, data: { importJob: outcome.jobId, recordChanges: outcome.changes } })
  const { files: _files, ...visible } = row
  return visible
}

/** Download only the job-bound retained bytes, under current move-in authority. */
export async function moveInFile(db: D1Database, batch: Row, guard: Guard, hash: string) {
  if (!batch.jobId || !batch.fileSummary?.some((f: Row) => f.sha256 === hash)) fail('NOT_FOUND', 'No such move-in file.', null, 404)
  const originals = await readD1ImportOriginals(batch.jobId, kitContext(db, batch, guard))
  const file = originals.find(o => o.kind === 'artifact' && o.sha256 === hash)
  if (!file || file.original.status !== 'retained') return fail('NOT_FOUND', 'This original file is unavailable.', null, 404)
  const bytes = Uint8Array.from(atob(file.original.base64), ch => ch.charCodeAt(0))
  const filename = batch.system === serviceFusion.system ? 'move-in-original.xlsx' : 'move-in-original'
  return new Response(bytes, { headers: { 'content-type': ['application', 'octet-stream'].join('/'), 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'", 'x-content-type-options': 'nosniff' } })
}
