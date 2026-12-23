import type { SourceBundle } from '../../modules/import-kit/src/d1/index'
import { sourceIdentity } from '../../modules/import-kit/src/provenance/identity'
import { fail } from '../model'

const NAMED = 12

/**
 * A later export of the old system still holds the customers it always held, also one erased in Glove since. Such files
 * are refused before anything of them is stored, so nobody comes back by a move-in; the rows are named, never the person.
 */
export async function refuseErased(db: D1Database, destination: string, system: string, bundle: SourceBundle) {
  const keys = bundle.records.map(r => sourceIdentity(destination, r.namespace, r.kind, r.sourceId))
  const erased = new Set((await db.prepare('SELECT identity FROM ik_d1_erased_sources WHERE destination=? AND identity IN (SELECT value FROM json_each(?))').bind(destination, JSON.stringify(keys)).all<{ identity: string }>()).results.map(r => r.identity))
  if (!erased.size) return
  const rows = bundle.records.flatMap((r, i) => erased.has(keys[i]) ? [`${r.location.artifact} ${/\.(csv|xlsx)$/i.test(r.location.artifact) ? 'row' : 'item'} ${r.location.row}`] : [])
  fail('IMPORT_SOURCE_ERASED', `These files still hold records of a customer who was erased in Glove: ${rows.slice(0, NAMED).join(', ')}${rows.length > NAMED ? ` and ${rows.length - NAMED} more` : ''}. Nothing of these files was kept. Delete the customer in ${system === 'CSV' ? 'the old system' : system} and export again, or take these records out of the files.`, { rows: rows.length })
}
