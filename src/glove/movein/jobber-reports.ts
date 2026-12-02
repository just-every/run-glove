import { Buffer } from 'node:buffer'
import { canonicalJson, sha256, type MappingResult, type SourceBundle } from '../../modules/import-kit/src/d1/index'
import { fail, Problem, type Row } from '../model'
import { cents, dollars } from '../money'
import { calendarDate } from '../receivables'
import { amount, jobFields, quoteFields } from './export-mapping'
import { JOB_TARGET } from './servicem8'

const reportColumns = {
  'one-off-jobs': ['Job #', 'Client name', 'Title', 'Closed date'],
  'recurring-jobs': ['Job #', 'Client name', 'Job title', 'Closed date'],
  quotes: ['Quote #', 'Client name', 'Title', 'Status', 'Total ($)'],
  visits: ['Job #', 'Date', 'Visit title', 'Visit completed'],
  invoices: ['Invoice #', 'Client name', 'Job #s', 'Status', 'Total ($)', 'Balance ($)', 'Tax amount ($)', 'Issued date', 'Due date'],
  requests: ['Requested on date', 'Client name', 'Request title', 'Status'],
  'products-services': ['Name', 'Description', 'Unit Price', 'Taxable', 'Category', 'Active'],
} as const
type Report = keyof typeof reportColumns
const contactColumns = ['client name', 'client email', 'client email address', 'client phone', 'client phone number',
  'service street', 'service city', 'service state/province', 'service zip/postal code']
const jobColumns = [...contactColumns, 'created date', 'schedule start date']
const mappedOptional: Record<Report, string[]> = {
  'one-off-jobs': jobColumns, 'recurring-jobs': [...jobColumns, 'visit frequency'],
  quotes: [...contactColumns, 'drafted date', 'subtotal ($)', 'currency', 'currency code'],
  invoices: [...contactColumns, 'subject', 'currency', 'currency code'],
  visits: [...contactColumns, 'scheduled duration', 'assigned to'],
  requests: [], 'products-services': ['unit cost', 'currency', 'currency code'],
}
export type JobberReportFile = { name: string; text: string; report: Report; parsed: string[][] }
export type AddJobberRecord = (kind: string, sourceId: string, payload: Record<string, any>, row: number, hash: string, file: string, result: MappingResult) => void

export function jobberReportKind(name: string, headers: string[]): Report | undefined {
  const basename = name.toLowerCase().replace(/(?:-\d+)?\.csv$/, '')
  if (Object.hasOwn(reportColumns, basename)) return basename as Report
  const columns = new Set(headers.map(h => h.trim().toLowerCase()))
  const matches = (Object.keys(reportColumns) as Report[]).filter(report => reportColumns[report].every(h => columns.has(h.toLowerCase())))
  return matches.length === 1 ? matches[0] : undefined
}

function readReport(file: JobberReportFile, bundle: SourceBundle) {
  const bytes = Buffer.from(file.text, 'utf8'), hash = sha256(bytes)
  const { report, parsed } = file
  const [headers, ...rows] = parsed
  const columns = headers?.map(h => h.trim().toLowerCase()) ?? []
  if (new Set(columns).size !== columns.length || reportColumns[report].some(h => !columns.includes(h.toLowerCase()))) {
    fail('IMPORT_PARSE', `${file.name} is missing required Jobber report columns. See IMPORT.md.`, null, 400)
  }
  bundle.artifacts.push({ name: file.name, sha256: hash, size: bytes.length, original: { status: 'available', base64: bytes.toString('base64') } })
  return rows.flatMap((cells, index) => cells.some(cell => cell.trim()) ? [{
    report, file: file.name, hash, row: index + 2, valid: cells.length === columns.length,
    values: Object.fromEntries(columns.map((column, i) => [column, cells[i] ?? ''])),
  }] : [])
}

const id = (kind: string, source: string) => `jobber-csv-${kind}-${sha256(source).slice(0, 24)}`
const normal = (value: string) => value.trim().normalize('NFC').toLowerCase()
export const jobberStreetKey = (value: string) => normal(value).replace(/[^\p{Letter}\p{Mark}\p{Number}]+/gu, ' ').trim()
const text = (value: string | undefined) => value?.trim() ?? ''
const reportDate = (value: string, field: string) => {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
  try { return calendarDate(match ? `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}` : value) }
  catch (error) {
    if (!(error instanceof Problem)) throw error
    return fail('IMPORT_DATE', `${field} must be a real ISO or US calendar date.`, null, 400)
  }
}
const money = (value: string | undefined) => {
  const raw = text(value)
  return amount(/^\$?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(raw) ? raw.replace(/[$,]/g, '') : raw.replace(/^\$/, ''))
}
const yesNo = (value: string | undefined, label: string) => {
  const flag = normal(value ?? '')
  if (flag === 'yes' || flag === 'true') return true
  if (flag === 'no' || flag === 'false') return false
  return fail('IMPORT_FIELD', `${label} must be Yes or No.`, null, 400)
}
type ReportRow = ReturnType<typeof readReport>[number]

function reference(row: ReportRow) {
  const v = row.values
  switch (row.report) {
    case 'quotes': return text(v['quote #'])
    case 'invoices': return text(v['invoice #'])
    case 'one-off-jobs': case 'recurring-jobs': return text(v['job #'])
    case 'products-services': return text(v.name)
    // Neither report identifies a source record. File and row distinguish
    // identical legitimate visits or requests in an unchanged snapshot.
    default: return ''
  }
}

export function addJobberReports(files: JobberReportFile[], bundle: SourceBundle, customers: Row[], sites: Row[], balanceAsOf: string, currency: string, add: AddJobberRecord) {
  const rows = files.flatMap(file => readReport(file, bundle))
  const jobs = new Map<string, Row>()
  const customersById = new Map(customers.map(c => [c.id, c]))
  const sitesById = new Map(sites.map(site => [site.id, site]))
  const customersByName = new Map<string, Row[]>(), sitesByStreet = new Map<string, Row[]>()
  for (const customer of customers) for (const name of new Set<string>([customer.name, ...customer.sourceNames].map(normal))) {
    (customersByName.get(name) ?? customersByName.set(name, []).get(name)!).push(customer)
  }
  for (const site of sites) (sitesByStreet.get(site.sourceStreetKey) ?? sitesByStreet.set(site.sourceStreetKey, []).get(site.sourceStreetKey)!).push(site)
  const occurrences = new Map<string, number>()
  const numbered = new Set<string>(), definitions = new Map<string, Set<string>>()
  for (const item of rows) {
    const ref = reference(item)
    if (!ref || !item.valid) continue
    const kind = item.report.endsWith('-jobs') ? 'job-report' : item.report
    const key = canonicalJson([kind, ref]), variants = definitions.get(key) ?? new Set<string>()
    variants.add(canonicalJson(item.values))
    definitions.set(key, variants)
  }
  const jobReports = ['one-off-jobs', 'recurring-jobs']
  const reportKind = (report: Report) => jobReports.includes(report) ? 'job-report' : report
  function contactMatches(customer: Row, v: ReportRow['values']) {
    const email = normal(text(v['client email'] || v['client email address']))
    const phone = text(v['client phone'] || v['client phone number'])
    return (!email || [customer, ...customer.contacts].some(c => normal(c.email ?? '') === email)) &&
      (!phone || [customer, ...customer.contacts].some(c => /\d/.test(phone) && text(c.phone).replace(/\D/g, '') === phone.replace(/\D/g, '')))
  }
  function siteMatches(site: Row, v: ReportRow['values']) {
    return (!text(v['service street']) || site.sourceStreetKey === jobberStreetKey(v['service street'])) &&
      (!text(v['service city']) || site.sourceCity === normal(v['service city'])) &&
      (!text(v['service state/province']) || site.sourceRegion === normal(v['service state/province'])) &&
      (!text(v['service zip/postal code']) || site.sourcePostal === normal(v['service zip/postal code']))
  }
  function findCustomer(v: ReportRow['values']) {
    const name = normal(text(v['client name']))
    const street = jobberStreetKey(text(v['service street']))
    const matches = (sitesByStreet.get(street) ?? []).filter(s => siteMatches(s, v))
    const people = (customersByName.get(name) ?? []).filter(c => contactMatches(c, v) && (!street || matches.some(s => s.customerId === c.id)))
    return { people, siteMatches: matches, street }
  }
  function parent(row: ReportRow, needsSite: boolean) {
    const { people, siteMatches, street } = findCustomer(row.values)
    const customer = people.length === 1 ? people[0] : null
    if (!customer) return fail('IMPORT_PARENT', people.length ? 'The report client matches more than one exported client.' : 'No exported client matches the report contact and property.', null, 400)
    const matches = siteMatches.filter(site => site.customerId === customer.id)
    if (needsSite && (!street || matches.length !== 1)) fail('IMPORT_PARENT', 'The report needs one verifiable service property from Export Clients.', null, 400)
    return { customer, site: street && matches.length === 1 ? matches[0] : null }
  }
  // Resolve jobs first regardless of upload order, then attach their dependent rows.
  rows.sort((a, b) => Number(jobReports.includes(b.report)) - Number(jobReports.includes(a.report)))
  for (const item of rows) {
    const { report, file, hash, row, values: v } = item
    const ref = reference(item), kind = reportKind(report)
    const signature = canonicalJson(v), key = canonicalJson([kind, ref || signature])
    const seen = occurrences.get(key) ?? 0
    occurrences.set(key, seen + 1)
    const sourceId = ref && !seen ? ref : id(kind, canonicalJson([key, seen]))
    const payload: Record<string, any> = { values: v }
    // Identical anonymous rows in distinct reports may represent separate work.
    // Reuse a prior claim only for the same original location and snapshot.
    if (report === 'visits' || report === 'requests') payload.origin = { file, row, hash }
    const result: MappingResult = { effects: [], unmapped: [] }
    const reason = (message: string) => result.unmapped!.push({ field: '', reason: message })
    const map = (targetKind: string, value: Record<string, any>) => {
      const targetId = id(targetKind, report === 'visits' ? canonicalJson([file, row]) : sourceId)
      const record: Row = { ...value, id: targetId, version: 1, source: { system: 'Jobber client CSV', kind, id: sourceId } }
      result.effects.push({ targetKind, targetId, value: record })
      return record
    }
    const revision = (subtotal: string | null, tax: string | null, total: string) => [{
      n: 1, lines: [], totals: { subtotal, gst: tax, total, currency: 'USD' }, notes: '', preparedAt: null,
      preparedBy: { id: 'import', name: 'Jobber CSV move-in', role: 'import' }, approval: null, export: null,
    }]
    try {
      if (!item.valid) fail('IMPORT_PARSE', 'The row has a different number of cells than the report header.', null, 400)
      if (!ref && !['visits', 'requests'].includes(report)) fail('IMPORT_FIELD', 'The source number or item name is missing.', null, 400)
      if (ref && (definitions.get(key)?.size ?? 0) > 1) fail('IMPORT_DUPLICATE', 'This source number or item name has conflicting report rows.', null, 400)
      if (ref && numbered.has(key)) fail('IMPORT_DUPLICATE', 'This source number or item name also appears in another report row.', null, 400)
      if (ref) numbered.add(key)
      if (['invoices', 'quotes', 'products-services'].includes(report) &&
          (currency !== 'USD' || [v.currency, v['currency code']].some(value => text(value) && normal(value) !== 'usd'))) {
        fail('IMPORT_CURRENCY', 'Jobber dollar amounts require a USD export and a USD Glove business.', null, 400)
      }
      switch (report) {
        case 'one-off-jobs': case 'recurring-jobs': {
          const { customer, site } = parent(item, true)
          payload.clientId = customer.source.id
          const dateField = (name: string) => text(v[name]) ? reportDate(text(v[name]), name) : null
          const closed = dateField('closed date')
          const job = map(JOB_TARGET, { ...jobFields(`JB-${ref}`, text(v.title ?? v['job title']), closed ? 'archived' : 'open'), customerId: customer.id, siteId: site!.id,
            importedStatus: closed ? 'Closed' : 'Open', sourceClosedOn: closed,
            sourceCreatedOn: dateField('created date'), sourceFirstVisitOn: dateField('schedule start date'),
            ...(report === 'recurring-jobs' ? { importedRecurrence: { active: false, source: { friendly: text(v['visit frequency']) }, unmapped: 'The Jobber report does not supply an exact recurrence rule or billing authority.' } } : {}),
          })
          jobs.set(ref, job)
          reason('The job report omits instructions and completion evidence. Report columns outside the job mapping remain in the original CSV.')
          if (report === 'recurring-jobs') reason('Visit frequency is retained for review. Future scheduling and automatic invoicing were not enabled.')
          break
        }
        case 'quotes': {
          const { customer, site } = parent(item, true)
          payload.clientId = customer.source.id
          const total = money(v['total ($)']), status = text(v.status)
          if (!status) fail('IMPORT_FIELD', 'The source quote status is missing.', null, 400)
          const { lines: _lines, totals: _totals, ...quote } = quoteFields(`JB-Q-${ref}`, text(v.title))
          map('quotes', { ...quote, customerId: customer.id, siteId: site!.id, status: 'imported', importedReadOnly: true, importedStatus: status,
            revisions: revision(v['subtotal ($)'] ? money(v['subtotal ($)']) : null, null, total), sourceLinesUnavailable: true,
            sourceCreatedAt: v['drafted date']?.trim() ? reportDate(text(v['drafted date']), 'Drafted date') : null })
          reason('The Quotes report omits item-level pricing, tax, terms, approvals and signatures. Additional report columns remain in the original CSV.')
          break
        }
        case 'invoices': {
          const { customer } = parent(item, false)
          const refs = v['job #s'].split(/[,;\n]/).map(text).filter(Boolean)
          const linked = refs.map(n => jobs.get(n))
          if (!linked.length || new Set(refs).size !== refs.length || linked.some(j => !j || j.customerId !== customer.id)) fail('IMPORT_PARENT', 'Every distinct invoice job must be carried and belong to the same exported client.', null, 400)
          payload.clientId = customer.source.id
          const total = money(v['total ($)']), balance = money(v['balance ($)']), tax = money(v['tax amount ($)'])
          const subtotal = cents(total, 'total') - cents(tax, 'tax')
          if (subtotal < 0 || cents(balance, 'balance') > cents(total, 'total')) fail('IMPORT_BALANCE', 'Tax or balance exceeds the invoice total.', null, 400)
          const status = normal(text(v.status))
          if (!['awaiting payment', 'past due', 'paid', 'bad debt'].includes(status) ||
              (['paid', 'bad debt'].includes(status) && balance !== '0.00')) {
            fail('IMPORT_BALANCE', 'The source invoice status and balance do not establish a collectible opening balance. Review the original invoice.', null, 400)
          }
          const issuedOn = reportDate(text(v['issued date']), 'Issued date'), dueOn = reportDate(text(v['due date']), 'Due date')
          const termsDays = (Date.parse(dueOn) - Date.parse(issuedOn)) / 86400000
          map('invoices', { number: `JB-I-${ref}`, importedInvoiceNumber: ref, importedStatus: text(v.status), importedSubject: text(v.subject), status: 'imported', customerId: customer.id,
            jobId: linked[0]!.id, importedJobIds: linked.map(j => j!.id), sourceLinesUnavailable: true, revisions: revision(dollars(subtotal), tax, total),
            openingBalance: { amount: balance, asOf: balanceAsOf, sourceTotal: total, notForPosting: true }, dates: { issuedOn, dueOn, termsDays, basis: 'opening balance from Jobber; no new sale' } })
          reason('The Invoices report provides a summarized line-items cell without complete line pricing or payment history. Additional report columns remain in the original CSV.')
          break
        }
        case 'visits': {
          const job = jobs.get(text(v['job #'])) ?? fail('IMPORT_PARENT', 'The visit job could not be carried.', null, 400)
          const customer = customersById.get(job.customerId)!
          const name = normal(text(v['client name']))
          if ((name && !customersByName.get(name)?.includes(customer)) || !contactMatches(customer, v) || !siteMatches(sitesById.get(job.siteId)!, v)) {
            fail('IMPORT_PARENT', 'The visit contact or property conflicts with the carried job.', null, 400)
          }
          const when = text(v.date), sourceDate = when ? reportDate(when, 'Visit date') : ''
          payload.clientId = customer.source.id
          map('captures', { kind: 'source-visit', importedVisitId: sourceId, title: text(v['visit title']), jobId: job.id, visitId: null, technicianId: null,
            sourceComplete: yesNo(v['visit completed'], 'Visit completed'), sourceDate, sourceDuration: text(v['scheduled duration']), sourceAssigneeNames: text(v['assigned to']), deviceTime: null, receivedAt: null, late: false })
          reason('Visit kept on its job as history. This report does not identify the time of day, zone or assignees by ID, so it cannot make an equivalent dispatch booking.')
          break
        }
        case 'requests': {
          const { people } = findCustomer(v)
          if (people.length === 1) payload.clientId = people[0].source.id
          // Request reports omit a durable request identity and may summarize
          // custom answers. Keep each row reviewable without reopening old work.
          fail('IMPORT_SOURCE_ONLY', 'The Requests report does not provide a stable request ID or full request body. Use the saved Jobber API response for native requests.', null, 400)
        }
        case 'products-services': {
          const category = normal(text(v.category))
          if (!['service', 'product'].includes(category)) fail('IMPORT_FIELD', 'Jobber Category must be Service or Product.', null, 400)
          map('services', { code: `JB-${sha256(ref).slice(0, 12)}`, name: ref, description: v.description, kind: category === 'service' ? 'service' : 'material',
            unit: 'each', unitPrice: money(v['unit price']), ...(v['unit cost'] ? { unitCost: money(v['unit cost']) } : {}), tax: yesNo(v.taxable, 'Taxable') ? 'TAXABLE' : 'FREE',
            category: 'Imported from Jobber', checklist: [], components: [], parts: [], images: [], archived: !yesNo(v.active, 'Active') })
          break
        }
      }
      const used = new Set([...reportColumns[report].map(h => h.toLowerCase()), ...mappedOptional[report]])
      for (const [field, value] of Object.entries(v)) {
        if (text(value) && !used.has(field)) result.unmapped!.push({ field, reason: 'Retained in the original CSV.' })
      }
    } catch (error) {
      if (!(error instanceof Problem)) throw error
      result.rejection = error.message
    }
    add(kind, sourceId, payload, row, hash, file, result)
  }
}
