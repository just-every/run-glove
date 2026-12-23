import { collections, noName, type State, type Row } from './model'
import { anyCallers } from './voice/numbers'
import { lineOf } from './voice/policy'

/** COMM-028: whether a caller's number is this group's alone: on their record, or only ever linked to them, and neither
 * another customer's nor the firm's own. A number somebody else can be reached on is kept for that other person. */
function callersOf(s: State, customers: Set<string>) {
  const b = s.business[0], live = s.customers.filter(c => !c.erasedAt)
  const phones = (rows: Row[]) => anyCallers(b, rows.flatMap(c => [c.phone, ...(c.contacts ?? []).map((x: Row) => x.phone)]))
  const linked = (group: boolean) => new Set(s.conversations.filter(call => call.caller && call.customerId && customers.has(call.customerId) === group).map(call => call.caller))
  const onRecord = phones(live.filter(c => customers.has(c.id))), anothers = phones(live.filter(c => !customers.has(c.id))), firms = anyCallers(b, [b?.phone, lineOf(b)?.number, b?.voice?.phones, b?.voice?.forward, b?.voice?.onCall].flat())
  const rangAs = linked(true), rangForAnother = linked(false)
  return (caller: string | null) => !!caller && !anothers(caller) && !firms(caller) && (onRecord(caller) || rangAs.has(caller) && !rangForAnother.has(caller))
}

/** Follow ownership, never a free-text mention, into the erased group. */
export function privacyScope(s: State, customerId: string, references: string[] = []) {
  const customers = new Set([customerId])
  for (let changed = true; changed;) {
    changed = false
    for (const c of s.customers) if (c.mergedInto && (customers.has(c.id) || customers.has(c.mergedInto))) for (const id of [c.id, c.mergedInto]) if (!customers.has(id)) { customers.add(id); changed = true }
    for (const m of s.merges) if ([m.survivorId, ...m.mergedIds].some(id => customers.has(id))) for (const id of [m.survivorId, ...m.mergedIds]) if (!customers.has(id)) { customers.add(id); changed = true }
  }
  const ids = new Set(customers), selected = new Set<string>()
  // COMM-028: calls from this person's number that nobody linked to a customer are theirs too.
  const theirs = callersOf(s, customers)
  for (const call of s.conversations) if (!call.customerId && theirs(call.caller)) { selected.add(`conversations:${call.id}`); ids.add(call.id) }
  const shared = new Set(['business', 'branches', 'branchAccess', 'services', 'technicians', 'roles', 'grants', 'forms', 'stock', 'rules', 'customFields', 'segments', 'manuals', 'crews', 'plans'])
  const links = ['customerId', 'siteId', 'jobId', 'visitId', 'quoteId', 'enquiryId', 'equipmentId', 'captureId', 'reportId', 'agreementId', 'subjectId', 'survivorId']
  for (let changed = true; changed;) {
    changed = false
    for (const kind of collections) if (!shared.has(kind)) for (const row of s[kind]) if (ids.has(row.id) || links.some(k => ids.has(row[k])) || row.invoices?.some((i: Row) => ids.has(i.invoiceId))) {
      selected.add(`${kind}:${row.id}`)
      if (!ids.has(row.id)) { ids.add(row.id); changed = true }
    }
  }
  const records = Object.fromEntries(collections.map(kind => [kind, s[kind].filter(r => selected.has(`${kind}:${r.id}`))])) as Record<string, Row[]>
  const personal = new Set<string>()
  const add = (value: unknown) => { if (typeof value === 'string' && value.trim()) personal.add(value) }
  // A Jobber email or phone row carries a label such as Main or Office in its name: words every customer shares, also
  // on a customer whose contacts were edited in Glove since.
  const labels = new Set(s.customers.flatMap(c => (c.contacts ?? []).filter((contact: Row) => 'sourceContactId' in contact).map((contact: Row) => contact.name)))
  for (const c of records.customers) {
    for (const key of ['name', 'contact', 'email', 'apEmail', 'phone', 'billingAddress', 'billingContact', 'abn']) add(c[key])
    for (const contact of c.contacts ?? []) for (const key of 'sourceContactId' in contact || labels.has(contact.name) ? ['phone', 'email'] : ['name', 'phone', 'email']) add(contact[key])
    add(c.taxExemption?.certificateNumber)
  }
  for (const site of records.sites) for (const key of ['address', 'contact', 'contactPhone', 'contactEmail']) add(site[key])
  for (const enquiry of records.enquiries) for (const key of ['name', 'phone', 'email']) { add(enquiry.intake?.contact?.[key]); add(enquiry.website?.contact?.[key]) }
  for (const enquiry of records.enquiries) add(enquiry.website?.address)
  // A phone provider writes the number in full, however the customer's record spells it.
  for (const call of records.conversations) if (theirs(call.caller)) add(call.caller)
  // The placeholder of a customer whose form gave no name is shared text, not anyone's name.
  personal.delete(noName)
  // Record IDs and provider references are unique machine strings: match them wherever they appear.
  // A typed identifier is redacted only where it occurs as that value, never inside a longer word
  // (Ann in Annual, Lee in Leeds). JSON escapes such as \n before a value do not count as word text.
  const edge = /[\p{L}\p{N}]/u, escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const whole = (v: string) => `${edge.test(v[0]) ? '(?:(?<![\\p{L}\\p{N}])|(?<=\\\\[nrtbf])|(?<=\\\\u[0-9a-fA-F]{4}))' : ''}${escape(v)}${edge.test(v.at(-1)!) ? '(?![\\p{L}\\p{N}])' : ''}`
  const machine = [...ids, ...references].filter(Boolean), typed = [...personal].filter(v => !machine.includes(v))
  const compile = (items: [string, string][]) => new RegExp(items.sort((x, y) => y[0].length - x[0].length).map(x => x[1]).join('|') || '(?!)', 'gu')
  const pattern = compile([...machine.map(v => [v, escape(v)] as [string, string]), ...typed.map(v => [v, whole(v)] as [string, string])])
  const personalPattern = compile(typed.map(v => [v, whole(v)] as [string, string]))
  const matches = (value: unknown): boolean => typeof value === 'string' ? (pattern.lastIndex = 0, pattern.test(value)) : Array.isArray(value) ? value.some(matches) : !!value && typeof value === 'object' && Object.values(value).some(matches)
  const redact = (value: any): any => typeof value === 'string' ? value.replace(pattern, '[erased]') : Array.isArray(value) ? value.map(redact) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v)])) : value
  /** Whether an identifier carries a typed personal value (a client-chosen command or event identity). */
  const mentionsPersonal = (value: string) => (personalPattern.lastIndex = 0, personalPattern.test(value))
  return { customers, ids, selected, records, personal, matches, redact, mentionsPersonal }
}
