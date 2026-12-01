import { readWorkbook, type Cell } from 'xlvane'
import { canonicalJson, sha256, type ImportMapping, type MappingResult, type SourceBundle } from '../../modules/import-kit/src/d1/index'
import { sourceIdentity } from '../../modules/import-kit/src/provenance/identity'
import { customerFields, siteFields } from '../commands/setup'
import { fail, Problem } from '../model'

export const serviceFusion = {
  namespace: 'servicefusion',
  mappingVersion: 'servicefusion-customer-list-1',
  system: 'Service Fusion',
}

const columns = {
  name: 'Customer Name',
  account: 'Account Number',
  active: 'Is Active',
  first: 'Primary Contact First Name',
  last: 'Primary Contact Last Name',
  phone: 'Primary Contact Phone 1',
  email: 'Primary Contact Email 1',
  street: 'Primary Service Location Address 1',
  unit: 'Primary Service Location Address 2',
  city: 'Primary Service Location City',
  region: 'Primary Service Location State/Province',
  postal: 'Primary Service Location Zip/Postal Code',
}
const mapped = new Set<string>(Object.values(columns))
const maxBytes = 1_400_000
type WorkbookSource = ReturnType<typeof readServiceFusion>

export const serviceFusionCustomerName = (payload: unknown) => (payload as Record<string, string>)[columns.name]

/** A repeat can reuse a live, unchanged claim. Keep conflicting input in
 * custody as rejected rows so it cannot block unrelated new customers. */
export async function reviewServiceFusion(db: D1Database, destination: string, read: WorkbookSource): Promise<WorkbookSource> {
  const identity = (record: SourceBundle['records'][number]) => sourceIdentity(destination, record.namespace, record.kind, record.sourceId)
  const keys = read.bundle.records.map(identity)
  const { results } = await db.prepare(`SELECT s.identity,s.source_hash,s.effects_hash,s.mapping_version,
    EXISTS(SELECT 1 FROM ik_provenance p LEFT JOIN glove_records r ON r.kind=p.target_kind AND r.id=p.target_id
      WHERE p.source_identity=s.identity AND p.reversed=0 AND
      (r.revision IS NULL OR r.revision<>json_extract(p.record_json,'$.appliedRevision'))) AS edited
    FROM ik_sources s WHERE s.identity IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(keys))
    .all<{ identity: string; source_hash: string; effects_hash: string; mapping_version: string; edited: number }>()
  const claims = new Map(results.map(row => [row.identity, row]))
  const rejected = new Map<string, string>()
  const records = read.bundle.records.map((record, index) => {
    const claim = claims.get(keys[index])
    if (!claim) return record
    const result = read.mapping.map(record)
    const changed = claim.source_hash !== record.payloadHash || claim.mapping_version !== read.mapping.version || claim.effects_hash !== sha256(canonicalJson(result.effects))
    if (!changed && !claim.edited) return record
    const sourceId = `${record.sourceId}:review:${record.location.row}:${record.payloadHash}`
    rejected.set(sourceId, result.rejection ?? (claim.edited
      ? 'This customer or property changed in Glove. Review the existing records before bringing in changes.'
      : 'This row differs from an earlier move-in for the same customer. Review the existing records before bringing in changes.'))
    return { ...record, sourceId }
  })
  return {
    bundle: { ...read.bundle, records },
    mapping: { ...read.mapping, map(record) {
      const rejection = rejected.get(record.sourceId)
      return rejection ? { effects: [], rejection } : read.mapping.map(record)
    } },
  }
}

function cellText(cell: Cell) {
  const { value, numFmt } = cell
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && numFmt && /^0{2,16}$/.test(numFmt)) {
    return String(value).padStart(numFmt.length, '0')
  }
  return String(value ?? '').trim()
}

function customerList(bytes: Uint8Array) {
  let book
  try {
    book = readWorkbook(bytes, { limits: { maxInputBytes: maxBytes, maxEntryBytes: 12_000_000, maxTotalBytes: 20_000_000, maxCells: 160_000, maxSharedStringChars: 4_000_000 } })
  } catch {
    return fail('IMPORT_PARSE', 'This workbook could not be read. Choose the Service Fusion Customer List report in Excel (.xlsx) format.', null, 400)
  }
  const reports = book.sheets.flatMap(sheet => {
    for (const row of sheet.rows()) {
      if (row[0].row > 20) break
      const headers = row.filter(cell => !cell.formula && cell.type === 'string' && cellText(cell)).map(cell => [cell.col, cellText(cell)] as const)
      const labels = new Set(headers.map(([, label]) => label))
      if (!labels.has(columns.name) || [...labels].filter(label => mapped.has(label)).length < 3) continue
      if (labels.size !== headers.length) fail('IMPORT_PARSE', 'The Customer List has repeated column headings. Export it with distinct columns.', null, 400)
      return [{ sheet, headers: new Map(headers), headerRow: row[0].row }]
    }
    return []
  })
  if (reports.length !== 1) fail('IMPORT_PARSE', 'Choose one Customer List worksheet with Customer Name and at least two other supported report columns. Select all columns when exporting from Service Fusion.', null, 400)
  return reports[0]
}

export function readServiceFusion(files: unknown): { bundle: SourceBundle; mapping: ImportMapping } {
  if (!Array.isArray(files) || files.length !== 1) return fail('IMPORT_FILES', 'Add one Service Fusion Customer List (.xlsx) file.', null, 400)
  const { name, base64 } = files[0] ?? {}
  if (typeof name !== 'string' || !/^[^/\\\u0000-\u001f]{1,175}\.xlsx$/i.test(name) || typeof base64 !== 'string') {
    fail('IMPORT_FILES', 'Add one Service Fusion Customer List (.xlsx) file.', null, 400)
  }
  if (base64.length > Math.ceil(maxBytes / 3) * 4) fail('IMPORT_SIZE', 'The Customer List workbook is over 1.4 MB.', null, 400)
  let binary: string
  try { binary = atob(base64) } catch { return fail('IMPORT_FILES', 'The Customer List workbook is not valid base64.', null, 400) }
  if (binary.length > maxBytes) fail('IMPORT_SIZE', 'The Customer List workbook is over 1.4 MB.', null, 400)
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
  const { sheet, headers, headerRow } = customerList(bytes)
  const artifact = { name, sha256: sha256(bytes), size: bytes.length, original: { status: 'available' as const, base64: btoa(binary) } }
  const bundle: SourceBundle = { artifacts: [artifact], records: [], diagnostics: [] }
  const { namespace, mappingVersion: version, system } = serviceFusion
  const rejections = new Map<string, string>()
  const firstRows = new Map<string, { row: number; hash: string }>()
  const conflicts = new Set<string>()

  for (const cells of sheet.rows()) {
    const row = cells[0].row
    if (row <= headerRow) continue
    const populated = cells.filter(cell => cell.formula || cell.type === 'error' || cellText(cell))
    if (!populated.length) continue
    const payload = Object.fromEntries(populated.flatMap(cell => {
      const label = headers.get(cell.col)
      return label && !cell.formula && cell.type !== 'error' ? [[label, cellText(cell)]] : []
    }))
    const payloadHash = sha256(canonicalJson(payload))
    // Account numbers can be shared. Never attach one account's property or
    // primary contact to another customer on the strength of that number.
    const identity = sha256(canonicalJson([payload[columns.account] ?? '', payload[columns.name] ?? '']))
    const first = firstRows.get(identity)
    let reason: string | undefined
    if (populated.some(cell => cell.formula || cell.type === 'error' || !headers.has(cell.col))) {
      reason = 'The row has a formula, spreadsheet error, or data outside the report columns.'
    } else if (!payload[columns.name]) {
      reason = 'Customer Name is required.'
    } else if (first) {
      reason = first.hash === payloadHash ? `Repeats row ${first.row} exactly.` : `Conflicting details for the same customer as row ${first.row}.`
      if (first.hash !== payloadHash) conflicts.add(identity)
    } else {
      firstRows.set(identity, { row, hash: payloadHash })
    }
    const sourceId = reason ? `${identity}:${row}:${payloadHash.slice(0, 16)}` : identity
    if (reason) rejections.set(sourceId, reason)
    bundle.records.push({ namespace, kind: 'customers', sourceId, payload, payloadHash, artifactHash: artifact.sha256, location: { artifact: name, row } })
  }

  return { bundle, mapping: { version, map(record) {
    const { sourceId } = record
    const rejection = rejections.get(sourceId)
    if (rejection) return { effects: [], rejection }
    if (conflicts.has(sourceId)) return { effects: [], rejection: 'Another row gives conflicting details for this Account Number and Customer Name.' }
    const fields = record.payload as Record<string, string>
    const active = (fields[columns.active] ?? '').toLowerCase()
    if (active && !['yes', 'no', 'true', 'false', '1', '0'].includes(active)) {
      return { effects: [], rejection: 'Is Active must be Yes or No.' }
    }
    const source = { system, kind: record.kind, id: sourceId }
    const id = `${namespace}-customers-${sourceId.slice(0, 24)}`
    const contact = [fields[columns.first], fields[columns.last]].filter(Boolean).join(' ')
    try {
      const customer = customerFields({ name: fields[columns.name], contact, phone: fields[columns.phone], email: fields[columns.email], contacts: [] })
      const effects: MappingResult['effects'] = [{ targetKind: 'customers', targetId: id, value: { id, version: 1, ...customer, archived: ['no', 'false', '0'].includes(active), source } }]
      const postal = fields[columns.postal] ?? ''
      const street = [fields[columns.street], fields[columns.unit]].filter(Boolean)
      if (street.length) {
        const address = [...street, fields[columns.city], [fields[columns.region], postal].filter(Boolean).join(' ')].filter(Boolean).join(', ')
        const zip = /^\d{5}(?:-\d{4})?$/.test(postal) ? postal.slice(0, 5) : ''
        const siteId = `${namespace}-sites-${sourceId.slice(0, 24)}`
        const site = { id: siteId, version: 1, ...siteFields({ address, zip }), zip, customerId: id, source }
        effects.push({ targetKind: 'sites', targetId: siteId, value: site })
      }
      const unmapped = Object.keys(fields).filter(field => !mapped.has(field) || (!street.length && [columns.city, columns.region, columns.postal].some(column => column === field)))
      return { effects, unmapped: unmapped.map(field => ({ field, reason: 'Retained in the original report.' })) }
    } catch (error) {
      if (!(error instanceof Problem)) throw error
      return { effects: [], rejection: error.message }
    }
  } } }
}
