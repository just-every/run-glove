import { canonicalJson, sha256, type ImportMapping, type SourceBundle } from '../../modules/import-kit/src/d1/index'
import { sourceIdentity } from '../../modules/import-kit/src/provenance/identity'
import type { Row, State } from '../model'
import { dayLabel, localParts } from '../time'

// A second export of the same system, a few days after the first: the old tool ran
// on, and people already worked in Glove. New records move in. A record that moved in
// before stays exactly as Glove has it; where the new export says something else, the
// preview says what, so a person changes it in Glove.

const KEPT = ':review:', CHANGED = 'Changed'
/** Kept because the new export says something else, not because the record itself cannot move in. */
export const isChanged = (reason: string | undefined) => !!reason?.startsWith(`${CHANGED} in `)
/** The old tool's own ID of a record that moved in before and is kept, or undefined for any other record. */
export const keptId = (sourceId: string) => sourceId.includes(KEPT) ? sourceId.slice(0, sourceId.lastIndexOf(KEPT)) : undefined

type Source = { bundle: SourceBundle; mapping: ImportMapping }
type Claim = { identity: string; source_hash: string; effects_hash: string; mapping_version: string; edited: number }

const records = async (db: D1Database, where: string, value: string) => new Map((await db.prepare(`SELECT id,data FROM glove_records WHERE ${where}`).bind(value).all<{ id: string; data: string }>()).results.map(r => [r.id, JSON.parse(r.data) as Row]))

/** What a person compares, in the words of the screens; other fields are named only as details. */
function facts(kind: string, row: Row, name: (id: string) => string): Record<string, string> {
  if (kind === 'visits') return { time: row.local ? `${dayLabel(row.local.date)} ${row.local.start}–${row.local.end}` : '', technician: row.technicianId ? name(row.technicianId) : 'nobody', state: row.status }
  if (kind === 'invoices') return { balance: String(row.openingBalance?.amount ?? '') }
  if (kind === 'customers') return { name: row.name, email: row.email, phone: row.phone, 'billing address': row.billingAddress }
  if (kind === 'sites') return { address: row.address }
  if (kind === 'services') return { name: row.name, price: String(row.unitPrice ?? ''), cost: String(row.unitCost ?? '') }
  if (kind === 'captures') return { text: row.text ?? row.name ?? row.title ?? '' }
  return { title: row.title ?? row.name ?? row.description ?? '', state: row.importedStatus ?? row.status ?? '' }
}
const nouns: Record<string, string> = { workorders: 'Job', visits: 'Visit', customers: 'Customer', sites: 'Address', invoices: 'Invoice', quotes: 'Quote', technicians: 'Technician', enquiries: 'Request', services: 'Price-book item', captures: 'Note or file' }

/** Keep what moved in before out of the way of the new records, and say where this export differs from Glove. */
export async function reviewRepeat(db: D1Database, destination: string, system: string, read: Source): Promise<Source> {
  const keys = read.bundle.records.map(r => sourceIdentity(destination, r.namespace, r.kind, r.sourceId))
  const claims = new Map((await db.prepare(`SELECT s.identity,s.source_hash,s.effects_hash,s.mapping_version,
    EXISTS(SELECT 1 FROM ik_provenance p LEFT JOIN glove_records r ON r.id=p.target_id AND r.kind=CASE p.target_kind WHEN 'workorders' THEN 'jobs' ELSE p.target_kind END
      WHERE p.source_identity=s.identity AND p.reversed=0 AND (r.revision IS NULL OR r.revision<>json_extract(p.record_json,'$.appliedRevision'))) AS edited
    FROM ik_sources s WHERE s.identity IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(keys)).all<Claim>()).results.map(c => [c.identity, c]))
  const kept = new Map<string, ReturnType<ImportMapping['map']> & { identity: string; changed: boolean }>()
  const reviewed = read.bundle.records.map((record, index) => {
    const claim = claims.get(keys[index])
    if (!claim) return record
    const mapped = read.mapping.map(record), changed = claim.source_hash !== record.payloadHash
    if (!changed && !claim.edited && claim.mapping_version === read.mapping.version && claim.effects_hash === sha256(canonicalJson(mapped.effects))) return record
    const sourceId = `${record.sourceId}${KEPT}${record.payloadHash}`
    const recurrence = mapped.effects.flatMap(({ value }) => { const field = (value as Row).importedRecurrence?.unmapped; return field ? [{ field: `recurrence: ${field}`, reason: 'Kept for review.' }] : [] })
    kept.set(sourceId, { ...mapped, unmapped: [...mapped.unmapped ?? [], ...recurrence], identity: keys[index], changed })
    return { ...record, sourceId }
  })
  if (!kept.size) return read
  // What each kept source record became. A visit given to another technician plans as another Glove record, so compare by source.
  const became = (await db.prepare('SELECT source_identity AS source,target_kind AS kind,target_id AS id FROM ik_provenance WHERE reversed=0 AND source_identity IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...kept.values()].map(k => k.identity))).all<{ source: string; kind: string; id: string }>()).results
  const now = await records(db, 'id IN (SELECT value FROM json_each(?))', JSON.stringify(became.map(b => b.id)))
  const people = await records(db, 'kind=?', 'technicians'), customers = await records(db, 'kind=?', 'customers'), jobs = await records(db, 'kind=?', 'jobs')
  const name = (id: string) => people.get(id)?.name ?? 'another technician'
  const differences = ({ identity, effects }: { identity: string; effects: ReturnType<ImportMapping['map']>['effects'] }) => {
    const live = became.filter(b => b.source === identity && now.has(b.id) && !now.get(b.id)!.erasedAt)
    const planned = new Set(effects.map(e => e.targetId)), free = live.filter(b => !planned.has(b.id))
    const pairs = live.length ? effects.map(e => {
      const other = live.some(b => b.id === e.targetId) ? -1 : free.findIndex(b => b.kind === e.targetKind)
      return { kind: e.targetKind, old: now.get(e.targetId) ?? (other < 0 ? undefined : now.get(free.splice(other, 1)[0].id)), next: e.value as Row | undefined }
    }).concat(free.map(b => ({ kind: b.kind, old: now.get(b.id), next: undefined }))) : []
    return pairs.flatMap(({ kind, old, next }) => {
      const here = old ? facts(kind, old, name) : {}, there = next ? facts(kind, next, name) : {}, unlike = Object.keys({ ...here, ...there }).filter(k => String(here[k] ?? '') !== String(there[k] ?? ''))
      if (!unlike.length) return []
      const row = (old ?? next)!, job = row.jobId ? jobs.get(row.jobId) : undefined, whose = customers.get(row.customerId ?? job?.customerId)?.name
      const what = [nouns[kind] ?? kind, row.number ?? job?.number, row.title ?? row.name ?? job?.title ?? row.address, whose && `for ${whose}`].filter(Boolean).join(' ')
      const said = (side: Record<string, string>, present: unknown) => present ? unlike.map(k => `${k} ${side[k] || 'empty'}`).join(', ') : 'nothing like it'
      return [`${what}: Glove has ${said(here, old)}; this export has ${said(there, next)}.`]
    })
  }
  return {
    bundle: { ...read.bundle, records: reviewed },
    mapping: { ...read.mapping, map(record) {
      const before = kept.get(record.sourceId)
      if (!before) return read.mapping.map(record)
      const { unmapped = [], rejection } = before
      if (rejection) return { effects: [], unmapped, rejection }
      const unlike = before.changed ? differences(before) : []
      return unlike.length
        ? { effects: [], unmapped, rejection: `${CHANGED} in ${system} since it moved in. ${unlike.join(' ')} Glove keeps its own: change it in Glove if this export is right.` }
        : { effects: [], unmapped: [...unmapped, { field: '', reason: 'Already moved in; left exactly as Glove has it.' }] }
    } },
  }
}

/** Visits still ahead that moved in from this system and are no longer in its files: cancelled or deleted there since. */
export function goneSince({ visits, jobs, customers, technicians }: State, system: string, sourceIds: Set<string>, now: string, zone: string) {
  const today = localParts(now, zone).date
  return visits.filter(v => v.source?.system === system && v.status === 'booked' && v.local.date >= today && !sourceIds.has(v.source.id)).map(v => {
    const job = jobs.find(j => j.id === v.jobId)
    return { visitId: v.id, visit: `${job?.number ?? ''} ${job?.title ?? 'Visit'}`.trim(), customer: customers.find(c => c.id === job?.customerId)?.name ?? '', time: `${dayLabel(v.local.date)} ${v.local.start}–${v.local.end}`, technician: technicians.find(t => t.id === v.technicianId)?.name ?? '' }
  })
}
