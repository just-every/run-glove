import { Buffer } from 'node:buffer'
import { loadPlans } from '../modules/import-kit/src/d1/plans'
import { importTargets } from './movein/kit'
import { JOBBER_CLIENTS_NAMESPACE, JOBBER_CLIENTS_SYSTEM } from './movein/jobber-clients'
import { keptId } from './movein/repeat'
import { serviceFusion } from './movein/service-fusion'
import { canonicalJson, sha256, type ImportPlan } from '../modules/import-kit/src/d1/index'
import { formatCsv, parseCsv } from './csv-format'
import type { Row } from './model'
import type { privacyScope } from './privacy'

export function jobberClientOwner(entry: ImportPlan['entries'][number]) {
  if (entry.erased || entry.source.namespace !== JOBBER_CLIENTS_NAMESPACE) return undefined
  return entry.source.kind === 'client' ? entry.source.sourceId : (entry.source.payload as { clientId?: string }).clientId
}

/** The ServiceM8 companies that own each retained source record, followed only
 * through typed provider relationships (job to company, payment to job,
 * attachment to company, job or payment, and the attachment a payment names),
 * never arbitrary UUID mentions. */
export function servicem8Owners(plan: ImportPlan) {
  const live = plan.entries.filter(e => !e.erased && e.source.namespace === 'servicem8')
  const jobOwner = new Map<string, string>()
  for (const e of live) if (e.source.kind === 'job') jobOwner.set(e.source.sourceId, (e.source.payload as any).company_uuid)
  const paymentOwner = new Map<string, string>(), namedBy = new Map<string, Set<string>>()
  for (const e of live) if (e.source.kind === 'jobpayment') {
    const p = e.source.payload as any, company = jobOwner.get(p.job_uuid)
    if (!company) continue
    paymentOwner.set(e.source.sourceId, company)
    if (typeof p.attachment_uuid === 'string' && p.attachment_uuid) namedBy.set(p.attachment_uuid, new Set([...namedBy.get(p.attachment_uuid) ?? [], company]))
  }
  return (e: ImportPlan['entries'][number]): string[] => {
    if (e.erased || e.source.namespace !== 'servicem8') return []
    const p = e.source.payload as any
    const one = (company: string | undefined) => company ? [company] : []
    switch (e.source.kind) {
      case 'company': return [e.source.sourceId]
      case 'companycontact': case 'job': return one(p.company_uuid)
      case 'jobpayment': case 'jobmaterial': case 'jobactivity': return one(jobOwner.get(p.job_uuid))
      case 'attachment': return [...new Set([...one(p.related_object === 'company' ? p.related_object_uuid : p.related_object === 'job' ? jobOwner.get(p.related_object_uuid) : p.related_object === 'jobpayment' ? paymentOwner.get(p.related_object_uuid) : undefined), ...namedBy.get(e.source.sourceId) ?? []])]
      default: return []
    }
  }
}

/** Source ownership survives a rejected mapping. Follow only typed provider
 * relationships, never arbitrary UUID mentions or another provider's IDs. */
export function customerPlanEntries(plan: ImportPlan, scope: ReturnType<typeof privacyScope>) {
  const companies = new Set(scope.records.customers.filter(c => c.source?.system === 'ServiceM8').map(c => c.source.id))
  const jobberClients = new Set(scope.records.customers.filter(c => c.source?.system === JOBBER_CLIENTS_SYSTEM).map(c => c.source.id))
  const fusionCustomers = new Set(scope.records.customers.filter(c => c.source?.system === serviceFusion.system).map(c => c.source.id))
  // A later export's copy of a record that already moved in belongs to the customer of that record.
  const movedIn = new Set(Object.values(scope.records).flat().flatMap(r => { const from = r.importSource ?? r.source; return from?.id ? [`${from.system.toLowerCase()} ${from.kind} ${from.id}`] : [] }))
  const owners = servicem8Owners(plan)
  return plan.entries.filter(e => {
    if (e.erased) return false
    if (e.effects.some(effect => scope.ids.has(effect.targetId))) return true
    if (movedIn.has(`${e.source.namespace} ${e.source.kind} ${keptId(e.source.sourceId)}`)) return true
    if (e.source.namespace === JOBBER_CLIENTS_NAMESPACE) return jobberClients.has(jobberClientOwner(e))
    if (e.source.namespace === serviceFusion.namespace) return fusionCustomers.has(e.source.sourceId.split(':', 1)[0])
    if (e.source.namespace !== 'servicem8') return scope.matches(e.source.payload)
    return owners(e).some(company => companies.has(company))
  })
}

/** A preview compares Glove with a later export in sentences; the erased customer's sentences go whole, not only their name. */
export function withoutChanges(batch: Row, scope: ReturnType<typeof privacyScope>): Row {
  const p = batch.preview
  if (!p?.changed && !p?.gone) return batch
  const others = (list?: Row[]) => list?.filter(entry => !scope.matches(entry))
  return { ...batch, preview: { ...p, changed: others(p.changed), gone: others(p.gone), records: p.records.map((r: Row) => scope.matches(r.rejection) ? { ...r, rejection: 'Erased' } : r) } }
}

/** Files named by retained source objects remain in custody even when no
 * native capture was created for the source. */
export function sourceAttachmentNames(entries: ImportPlan['entries']) {
  return new Set(entries.filter(e => e.source.namespace === 'servicem8').flatMap(e => {
    const p = e.source.payload as any
    const uuid = e.source.kind === 'jobpayment' ? p.attachment_uuid : e.source.kind === 'attachment' ? e.source.sourceId : null
    return typeof uuid === 'string' && uuid ? [`attachments/${uuid}`] : []
  }))
}

/** Read all retained plan encodings with the pinned kit's hash checks. Export
 * only this person's source records; shared files are projected by format. */
export async function customerImportData(db: D1Database, scope: ReturnType<typeof privacyScope>) {
  const rows = (await db.prepare('SELECT * FROM ik_jobs WHERE destination=?').bind('glove').all<any>()).results
  const plans = await loadPlans(rows, db)
  const affected = rows.filter(row => customerPlanEntries(plans.get(row.id)!, scope).length)
  const custody: any[] = [], originals: any[] = [], omissions: any[] = []
  for (const row of affected) {
    const plan = plans.get(row.id)!
    const mine = customerPlanEntries(plan, scope)
    const safe = mine.filter(e => e.effects.every(effect => scope.ids.has(effect.targetId)))
    const foreignAttachments = sourceAttachmentNames(plan.entries.filter(e => !e.erased && !safe.includes(e)))
    for (const e of mine) if (!safe.includes(e)) omissions.push({ jobId: row.id, sourceIdentity: e.identity, reason: 'Shared source record requires owner review; peer data withheld.' })
    custody.push({ jobId: row.id, records: safe.map(e => ({ source: e.source, unmapped: e.unmapped, rejection: e.rejection })) })
    for (const e of safe) for (const effect of e.effects) if (effect.attachment) originals.push({ jobId: row.id, kind: 'attachment', targetId: effect.targetId, mediaType: effect.attachment.mediaType, sha256: effect.attachment.sha256, bytes: effect.attachment.base64, projection: false })
    // Downloaded provider attachments belong to captures or private source records.
    // They have no source row of their own, so select them through this customer's effects.
    const attachmentNames = new Set<string>()
    for (const e of safe) for (const effect of e.effects) {
      const value = effect.value as any
      const attachments = [...(effect.targetKind === 'captures' && value?.kind === 'attachment' ? [value] : []), ...(value?.importedAttachments ?? [])]
      for (const value of attachments) {
      if (value.bytes?.status !== 'retained' || attachmentNames.has(value.bytes.artifact)) continue
      attachmentNames.add(value.bytes.artifact)
      const artifact = plan.source.artifacts.find(a => a.name === value.bytes.artifact && a.sha256 === value.bytes.sha256)
      if (!artifact || artifact.original?.status !== 'available' || foreignAttachments.has(artifact.name)) {
        omissions.push({ jobId: row.id, artifact: value.bytes.artifact, sourceSha256: value.bytes.sha256, reason: foreignAttachments.has(value.bytes.artifact) ? 'Shared source attachment requires owner review; peer data withheld.' : 'The retained attachment original is unavailable or was withdrawn for customer privacy.' })
        continue
      }
      originals.push({ jobId: row.id, kind: 'attachment', name: artifact.name, targetId: effect.targetId, sha256: artifact.sha256, size: artifact.size, projection: false, bytes: artifact.original.base64 })
      }
    }
    for (const name of sourceAttachmentNames(safe)) {
      if (attachmentNames.has(name)) continue
      const artifact = plan.source.artifacts.find(a => a.name === name)
      if (!artifact || artifact.original?.status !== 'available' || foreignAttachments.has(name)) {
        omissions.push({ jobId: row.id, artifact: name, sourceSha256: artifact?.sha256, reason: foreignAttachments.has(name) ? 'Shared source attachment requires owner review; peer data withheld.' : 'The source attachment original is unavailable or was withdrawn for customer privacy.' })
        continue
      }
      attachmentNames.add(name)
      originals.push({ jobId: row.id, kind: 'attachment', name, sha256: artifact.sha256, size: artifact.size, projection: false, bytes: artifact.original.base64 })
    }
    for (const artifact of plan.source.artifacts) {
      const chosen = safe.filter(e => e.source.artifactHash === artifact.sha256)
      if (!chosen.length) continue
      const all = plan.entries.filter(e => !e.erased && e.source.artifactHash === artifact.sha256)
      const workbook = chosen.some(e => e.source.namespace === serviceFusion.namespace)
      let bytes: Buffer, projection = workbook || chosen.length !== all.length
      if (!projection && artifact.original?.status === 'available') bytes = Buffer.from(artifact.original.base64, 'base64')
      else if (chosen.every(e => e.source.namespace === 'csv' || e.source.namespace === JOBBER_CLIENTS_NAMESPACE) && artifact.original?.status === 'available') {
        const original = parseCsv(Buffer.from(artifact.original.base64, 'base64').toString('utf8'))
        const indices = new Set(chosen.flatMap(e => (e.source.payload as any).rows ?? [e.source.location.row]))
        bytes = Buffer.from(formatCsv([original[0], ...original.slice(1).filter((_, index) => indices.has(index + 2))]))
      } else {
        // Retain selected source records, including unmapped fields. A workbook
        // may also contain titles, hidden sheets, and other data outside its rows.
        bytes = Buffer.from(JSON.stringify(chosen.map(e => e.source.payload), null, 2))
        projection = true
      }
      if (artifact.original?.status === 'unavailable') omissions.push({ jobId: row.id, artifact: artifact.name, sourceSha256: artifact.sha256, reason: 'The byte-exact shared source was withdrawn for customer privacy; only a per-record projection remains.' })
      const name = workbook ? artifact.name.replace(/\.xlsx$/i, '.json') : artifact.name
      originals.push({ jobId: row.id, kind: 'artifact', name, sourceSha256: artifact.sha256, sha256: sha256(bytes), size: bytes.length, projection, bytes: Buffer.from(bytes).toString('base64') })
    }
  }
  for (const row of (await db.prepare("SELECT data FROM glove_records WHERE kind='imports'").all<any>()).results) {
    const batch = JSON.parse(row.data)
    for (const lost of batch.privacyOmissions ?? []) if (lost.peerIds.some((id: string) => scope.customers.has(id))) omissions.push({ jobId: batch.jobId, artifact: lost.name, sourceSha256: lost.sha256, reason: 'The byte-exact shared source was withdrawn for customer privacy; only per-record data remains.' })
  }
  // The kit renames a withdrawn artifact in its own custody; the batch's recorded real name and the
  // kit's name carry the same source digest, so each withdrawn file is named once, by its real name.
  const named = new Set(omissions.filter(o => o.artifact && !String(o.artifact).startsWith('erased-artifact:')).map(o => `${o.jobId}:${o.sourceSha256}`))
  const seen = new Set<string>()
  const distinct = omissions.filter(o => {
    if (String(o.artifact ?? '').startsWith('erased-artifact:') && named.has(`${o.jobId}:${o.sourceSha256}`)) return false
    const key = canonicalJson([o.jobId, o.artifact ?? null, o.sourceSha256 ?? null, o.sourceIdentity ?? null])
    return seen.has(key) ? false : (seen.add(key), true)
  })
  return { affected, custody, originals, omissions: distinct }
}

/** The product erases its owned rows in the guarded native batch; the kit
 * field-redacts peer imports and keeps their applied revision for Undo. */
export function privacyTargets(ids: string[]) {
  const excluded = JSON.stringify(ids)
  return {
    ...importTargets,
    async list(db: Parameters<typeof importTargets.list>[0], destination: string) {
      return (await importTargets.list(db, destination)).filter(r => !ids.includes(r.targetId))
    },
    matchesCount(count: number) { return { sql: '(SELECT COUNT(*) FROM glove_records WHERE revision IS NOT NULL AND id NOT IN (SELECT value FROM json_each(?)))=?', params: [excluded, count] } },
    write(row: Parameters<typeof importTargets.write>[0]) {
      return [{ sql: 'UPDATE glove_records SET data=? WHERE kind=? AND id=? AND revision=?', params: [canonicalJson(row.value), row.targetKind === 'workorders' ? 'jobs' : row.targetKind, row.targetId, row.revision] }]
    },
  }
}
