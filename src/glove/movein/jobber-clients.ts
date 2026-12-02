import { Buffer } from 'node:buffer'
import { canonicalJson, sha256, type MappingResult, type SourceBundle, type SourceRecord } from '../../modules/import-kit/src/d1/index'
import { customerFields, siteFields } from '../commands/setup'
import { parseCsv } from '../csv-format'
import { address as addressKey } from '../duplicates'
import { fail, Problem, type Row } from '../model'
import { address } from './export-mapping'
import { addJobberReports, jobberReportKind, jobberStreetKey, type JobberReportFile } from './jobber-reports'
import { addJobberStaff } from './jobber-staff'

export const JOBBER_CLIENTS_NAMESPACE = 'jobber-clients'
export const JOBBER_CLIENTS_VERSION = 'jobber-clients-v1'
export const JOBBER_CLIENTS_SYSTEM = 'Jobber client CSV'

const nameColumns = ['name', 'first name', 'last name', 'company name']
const phoneColumns = ['main phone', 'mobile phone', 'work phone', 'home phone', 'other phone', 'fax phone']
const addressColumns = ['street', 'street 2', 'city', 'state', 'zip', 'country']
const knownColumns = new Set(['j_id', ...nameColumns, 'is company?', 'archived', 'email', ...phoneColumns, ...addressColumns, ...addressColumns.map(name => `billing ${name}`)])
function headerKey(name: string) {
  const column = name.trim().toLowerCase()
  if (['client full name (display only)', 'display name', 'full name'].includes(column)) return 'name'
  if (column === 'j-id' || column === 'jobber client id') return 'j_id'
  if (column === 'archived (true/false)') return 'archived'
  if (column.startsWith('client ')) {
    const field = column.slice('client '.length)
    return knownColumns.has(field) ? field : column
  }
  const addressPrefix = /^(?:property|service) /
  const unprefixed = column.replace(addressPrefix, '')
    .replace(/^(billing )?(?:street 1|address|address 1)$/, '$1street')
    .replace(/^(billing )?address 2$/, '$1street 2')
    .replace(/^(billing )?(?:province|state\/province)$/, '$1state')
    .replace(/^(billing )?(?:zip code|zip\/postal code|postal code)$/, '$1zip')
  return !addressPrefix.test(column) || addressColumns.includes(unprefixed) ? unprefixed : column
}

const key = (values: string[]) => sha256(canonicalJson(values)).slice(0, 24)
const customerId = (sourceId: string) => `jobber-csv-customer-${key([sourceId])}`

function flag(value: string, label: string) {
  if (!value || /^false$/i.test(value)) return false
  if (/^true$/i.test(value)) return true
  return fail('IMPORT_FIELD', `${label} must be TRUE or FALSE.`, null, 400)
}

function clientRow(row: Record<string, string>) {
  const get = (column: string) => row[column]?.trim() ?? ''
  const place = (prefix = '') => address(...addressColumns.map(column => get(prefix + column)))
  const person = [get('first name'), get('last name')].filter(Boolean).join(' ')
  const company = get('company name')
  const displayName = get('name')
  const isCompany = get('is company?') ? flag(get('is company?'), 'Is Company?') : !!company && !person
  const name = isCompany ? company || displayName || person : person || displayName || company
  const contact = isCompany ? person || (displayName !== name ? displayName : '') : ''
  const sourceOnlyNames = [displayName && displayName !== name && displayName !== contact ? 'Display name' : '', company && company !== name ? 'Company name' : ''].filter(Boolean)
  const emails = [...new Set(get('email').split(',').map(email => email.trim()).filter(Boolean))]
  const phones = [...new Set(phoneColumns.map(get).filter(Boolean))]
  const customer = {
    ...customerFields({ name, kind: isCompany ? 'business' : 'residential', contact, email: emails[0], phone: phones[0], billingAddress: place('billing '), contacts: [
      ...emails.slice(1).map(email => ({ name, email, role: 'Additional email' })),
      ...phones.slice(1).map(phone => ({ name, phone, role: 'Additional phone' })),
    ] }),
    archived: flag(get('archived'), 'Archived'),
  }
  if (!get('street') && place()) fail('IMPORT_FIELD', 'A property with an address needs a Street value.', null, 400)
  const zip = /^(\d{5})(?:-\d{4})?$/.exec(get('zip'))?.[1] ?? ''
  const site = get('street') ? { ...siteFields({ address: place(), zip }), zip, branchId: null } : null
  const location = {
    sourceStreetKey: jobberStreetKey(address(get('street'), get('street 2'))),
    sourceCity: get('city').normalize('NFC').toLowerCase(),
    sourceRegion: get('state').normalize('NFC').toLowerCase(),
    sourcePostal: get('zip').normalize('NFC').toLowerCase(),
  }
  return { customer, site, sourceOnlyNames, location, sourceNames: [displayName, company, person].filter(Boolean) }
}

/** Read the emailed Jobber CSV files. A stable client claim is independent of
 * its property rows, so a later file can add a site without re-creating it. */
export function readJobberClients(files: unknown, compositeIds = false, balanceAsOf = '', currency = 'USD') {
  if (!Array.isArray(files) || !files.length || files.length > 200) return fail('IMPORT_FILES', 'Add between 1 and 200 Jobber client CSV files.', null, 400)
  const bundle: SourceBundle = { records: [], artifacts: [], diagnostics: [] }
  const mappings = new Map<string, MappingResult>(), clients = new Map<string, string>(), properties = new Set<string>(), names = new Set<string>()
  const customers: Row[] = [], sites: Row[] = [], reports: JobberReportFile[] = [], staff: { name: string; text: string }[] = []
  function add(kind: string, sourceId: string, payload: SourceRecord['payload'], row: number, artifactHash: string, name: string, result: MappingResult) {
    bundle.records.push({ namespace: JOBBER_CLIENTS_NAMESPACE, kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash, location: { artifact: name, row } })
    mappings.set(`${kind}:${sourceId}`, result)
  }
  let bytesReceived = 0, inputRows = 0

  for (const file of files) {
    const name = typeof file?.name === 'string' ? file.name : ''
    const userList = compositeIds && /^users(?:-\d+)?\.json$/.test(name)
    if ((!userList && !/^[^/\\\u0000-\u001f]{1,180}\.csv$/i.test(name)) || typeof file.text !== 'string') fail('IMPORT_FILES', 'Add the CSV files emailed by Jobber after Export Clients.', null, 400)
    if (names.has(name)) fail('IMPORT_FILES', `${name} was added twice.`, null, 400)
    names.add(name)
    const bytes = Buffer.from(file.text, 'utf8'), artifactHash = sha256(bytes)
    if (bytes.toString('utf8') !== file.text) fail('IMPORT_PARSE', `${name}: expected valid UTF-8 text.`, null, 400)
    bytesReceived += bytes.length
    if (bytesReceived > 1_400_000) fail('IMPORT_SIZE', 'Jobber client exports may total up to 1.4 MB in one move-in.', null, 400)
    if (userList) { staff.push({ name, text: file.text }); continue }
    let records: string[][]
    try { records = parseCsv(file.text) } catch (error) { return fail('IMPORT_PARSE', `${name}: ${(error as Error).message}`, null, 400) }
    const [headers, ...rows] = records, columns = headers?.map(headerKey) ?? []
    const report = compositeIds && !columns.includes('j_id') ? jobberReportKind(name, headers ?? []) : undefined
    if (report) { reports.push({ name, text: file.text, report, parsed: records }); continue }
    if (new Set(columns).size !== columns.length || !columns.includes('j_id') || !nameColumns.some(column => columns.includes(column))) {
      fail('IMPORT_PARSE', `${name} needs a supported Jobber report or Export Clients header with J_ID, a client name and no repeated columns.`, null, 400)
    }
    bundle.artifacts.push({ name, sha256: artifactHash, size: bytes.length, original: { status: 'available', base64: bytes.toString('base64') } })
    const unused = headers.filter((_, index) => !knownColumns.has(columns[index]))
    if (unused.length) bundle.diagnostics.push({ severity: 'warning', code: 'UNMAPPED_COLUMNS', message: `${name}: retained source columns without a Glove field: ${unused.join(', ')}.` })

    for (const [index, cells] of rows.entries()) {
      if (cells.every(cell => !cell.trim())) continue
      inputRows++
      const row = index + 2, originalId = cells.length === columns.length ? cells[columns.indexOf('j_id')].trim() : ''
      const identity = compositeIds ? /^(\d+)_(\d+)$/.exec(originalId) : null
      const clientId = identity?.[1] ?? originalId
      const rowId = key([name, artifactHash, String(row)])
      const payload = { clientId, cells }
      const reject = (reason: string) => add('row', rowId, payload, row, artifactHash, name, { effects: [], rejection: reason })
      if (cells.length !== columns.length) { reject(`Expected ${columns.length} cells, received ${cells.length}.`); continue }
      if (!clientId || originalId.length > 100) { reject('J_ID must contain the original Jobber client identifier (at most 100 characters).'); continue }
      try {
        const { customer, site, sourceOnlyNames, location, sourceNames } = clientRow(Object.fromEntries(columns.map((column, i) => [column, cells[i]])))
        const unmapped = sourceOnlyNames.map(field => ({ field, reason: 'Retained in the source file as an alternate name.' }))
        if (compositeIds) for (const [i, column] of columns.entries()) {
          if (!knownColumns.has(column) && cells[i]?.trim()) unmapped.push({ field: headers[i], reason: 'Retained in the original export; no Glove field or authorization is inferred.' })
        }
        const details = canonicalJson(customer), previous = clients.get(clientId)
        if (previous && previous !== details) { reject('Client details differ from the first row with this J_ID.'); continue }
        const id = customerId(clientId)
        if (!previous) {
          clients.set(clientId, details)
          const value = { ...customer, id, version: 1, source: { system: JOBBER_CLIENTS_SYSTEM, kind: 'client', id: clientId } }
          customers.push({ ...value, sourceNames })
          add('client', clientId, customer, row, artifactHash, name, { effects: [{ targetKind: 'customers', targetId: id, value }], unmapped })
        }
        if (!site) {
          add('row', rowId, payload, row, artifactHash, name, { effects: [], unmapped: [...unmapped, { reason: previous ? 'The client is already represented by another row; this row has no property.' : 'Client mapped; this row has no property.' }] })
          continue
        }
        const propertyIdentity = identity ? [clientId, identity[2]] : [clientId, addressKey(site.address)]
        const siteId = `jobber-csv-site-${key(propertyIdentity)}`
        if (properties.has(siteId)) { reject('This J_ID and property address already appear in the export.'); continue }
        properties.add(siteId)
        const value = { ...site, id: siteId, version: 1, customerId: id, source: { system: JOBBER_CLIENTS_SYSTEM, kind: 'property', id: clientId, ...(identity ? { childId: identity[2] } : {}) } }
        sites.push({ ...value, ...location })
        add('property', siteId, identity ? { clientId, site, cells } : payload, row, artifactHash, name, { effects: [{ targetKind: 'sites', targetId: siteId, value }], unmapped })
      } catch (error) {
        if (!(error instanceof Problem)) throw error
        reject(error.message)
      }
    }
  }
  if (!inputRows && !reports.length && !staff.length) fail('IMPORT_PARSE', 'The Jobber export contains column headings but no clients.', null, 400)
  if (reports.length) addJobberReports(reports, bundle, customers, sites, balanceAsOf, currency, add)
  if (staff.length) addJobberStaff(staff, bundle, JOBBER_CLIENTS_SYSTEM, add)
  return { bundle, mapping: { version: JOBBER_CLIENTS_VERSION, map: (record: SourceRecord) => mappings.get(`${record.kind}:${record.sourceId}`)! } }
}
