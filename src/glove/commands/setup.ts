import { defaultTaxCode, currencies, dollarSymbol } from '../currency'
import { calendarDate } from './equipment'
import { relocate } from '../maps'
import { normalizeTaxSettings } from '../sales-tax'
import { discountLimits } from '../discounts'
import { taxNumberLabel, taxNumberProblem } from '../tax-number'
import { roles, fail, text, oneOf, find, expectVersion, put, bump, event, newId, type Context, type Collection, type Row } from '../model'
import { chosenBranch, siteBranch } from '../branches'
import { payee } from '../subcontract'
import { taxCodes, cents, dollars } from '../money'
import { validZone } from '../time'
import { allow, callTakerSql, grantable } from '../access'
import { availability, rules, siteZip, skills } from '../eligibility'
import { duplicatesOf } from '../duplicates'
import { itemFields, reprice } from '../pricebook'
import { image } from './field'
import { customValues } from './segments'
import { watchSettings } from '../margins'
import type { Handler } from './types'

// The business, its people's roles, price book, technicians, customers and sites.

/** Create a record, or update it at the version the person saw. */
function save(c: Context, kind: Collection, p: any, fields: Record<string, unknown>): Row {
  if (p.id === undefined) return put(c.s, kind, { id: newId(), version: 1, createdAt: c.now, createdBy: c.actor.id, ...fields })
  const row = find(c.s, kind, p.id)
  expectVersion(row, p.version)
  return bump(c.s, kind, row, { ...fields, updatedAt: c.now, updatedBy: c.actor.id })
}

/**
 * MONEY-002: the business's legal name, DBA, contractor licenses (trade, state,
 * number), insurance and logo, each kept when a save leaves it out. The EIN is
 * the business's tax ID field (abn, kept from the first release).
 */
async function identity(c: Context, p: any, existing: Row | undefined) {
  const keep = <T,>(key: string, parse: () => T) => p[key] !== undefined ? parse() : existing?.[key]
  const licenses = keep('licenses', () => {
    if (!Array.isArray(p.licenses) || p.licenses.length > 20) return fail('INPUT', 'licenses lists at most 20 licenses.', { field: 'licenses' }, 400)
    return p.licenses.map((l: any, i: number) => ({ trade: text(l?.trade, `licenses[${i}].trade`, { max: 60 }), state: /^[A-Z]{2}$/.test(l?.state ?? '') ? l.state : fail('INPUT', `licenses[${i}].state is a two-letter state such as TX.`, { field: `licenses[${i}].state` }, 400), number: text(l?.number, `licenses[${i}].number`, { max: 60 }) }))
  }) ?? []
  const insurance = keep('insurance', () => p.insurance ? { carrier: text(p.insurance.carrier, 'insurance.carrier', { max: 200 }), policy: text(p.insurance.policy, 'insurance.policy', { max: 100 }), expires: /^\d{4}-\d{2}-\d{2}$/.test(p.insurance.expires ?? '') ? p.insurance.expires : fail('INPUT', 'insurance.expires is a date (YYYY-MM-DD).', { field: 'insurance.expires' }, 400) } : null) ?? null
  const logo = p.logo !== undefined ? (p.logo === null ? null : await image(c, p.logo, 'business', 'logo')) : existing?.logo ?? null
  return { legalName: text(p.legalName ?? existing?.legalName, 'legalName', { optional: true, max: 200 }), dba: text(p.dba ?? existing?.dba, 'dba', { optional: true, max: 200 }), licenses, insurance, logo }
}

const checklist = (value: unknown) => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 30) return fail('INPUT', 'A checklist has at most 30 items.', null, 400)
  return value.map((item, i) => ({ label: text(item?.label, `checklist[${i}].label`, { max: 200 }), required: item?.required === true }))
}

/** A customer's other contacts (CUST-001): name with an optional role, phone and email. */
const contacts = (value: unknown) => {
  if (!Array.isArray(value) || value.length > 20) return fail('INPUT', 'contacts is a list of at most 20 people.', { field: 'contacts' }, 400)
  return value.map((x, i) => ({ name: text(x?.name, `contacts[${i}].name`, { max: 200 }), role: text(x?.role, `contacts[${i}].role`, { optional: true, max: 100 }), phone: text(x?.phone, `contacts[${i}].phone`, { optional: true, max: 50 }), email: text(x?.email, `contacts[${i}].email`, { optional: true, max: 200 }) }))
}

/** A customer's own fields as customer.save and the CSV import (CUST-003) accept them. */
export const customerFields = (p: any) => ({
  name: text(p.name, 'name', { max: 200 }), kind: oneOf(p.kind ?? 'residential', ['residential', 'business'] as const, 'kind'), abn: text(p.abn, 'abn', { optional: true, max: 20 }), email: text(p.email, 'email', { optional: true, max: 200 }), phone: text(p.phone, 'phone', { optional: true, max: 50 }), contact: text(p.contact, 'contact', { optional: true, max: 200 }), billingAddress: text(p.billingAddress, 'billingAddress', { optional: true, max: 500 }),
  billingContact: text(p.billingContact, 'billingContact', { optional: true, max: 200 }), apEmail: text(p.apEmail, 'apEmail', { optional: true, max: 200 }), requirePo: p.requirePo === true,
  ...(p.contacts !== undefined ? { contacts: contacts(p.contacts) } : {}),
})

/** A site's fields as site.save and the CSV import accept them. */
export const siteFields = (p: any, currency?: string) => ({ address: text(p.address, 'address', { max: 500 }), zip: siteZip(p.zip, String(p.address ?? ''), currency), accessNotes: text(p.accessNotes, 'accessNotes', { optional: true, max: 1000 }), contact: text(p.contact, 'contact', { optional: true, max: 200 }), contactPhone: text(p.contactPhone, 'contactPhone', { optional: true, max: 50 }), contactEmail: text(p.contactEmail, 'contactEmail', { optional: true, max: 200 }) })

export const setup: Handler = async (c, type, p, db) => {
  switch (type) {
    case 'business.save': {
      const fields = { name: text(p.name, 'name', { max: 200 }), abn: p.abn === undefined ? c.s.business[0]?.abn ?? '' : text(p.abn, 'abn', { optional: true, max: 20 }), timezone: validZone(p.timezone), email: text(p.email, 'email', { optional: true, max: 200 }), phone: text(p.phone, 'phone', { optional: true, max: 50 }), address: text(p.address, 'address', { optional: true, max: 500 }), paymentTermsDays: Number.isInteger(p.paymentTermsDays) && p.paymentTermsDays >= 0 && p.paymentTermsDays <= 120 ? p.paymentTermsDays : 14, currency: c.s.business[0]?.currency ?? oneOf(p.currency ?? 'USD', currencies, 'currency'), ...(p.taxSettings !== undefined ? { taxSettings: normalizeTaxSettings(p.taxSettings) } : {}), eligibility: rules(p.eligibility ?? c.s.business[0]?.eligibility), marginWatch: watchSettings(p.marginWatch ?? c.s.business[0]?.marginWatch) }
      const existing = c.s.business[0]
      // Said once, when the number is entered or changed. The owner may keep it: the check is about the digits, not about whose number it is.
      const doubt = fields.abn === (existing?.abn ?? '') ? null : taxNumberProblem(fields.currency, fields.abn)
      if (doubt && p.keepTaxNumber !== true) fail('TAX_NUMBER', `${doubt} Correct it, or choose to keep it as entered.`, { field: 'abn', keep: 'keepTaxNumber' })
      Object.assign(fields, await identity(c, p, existing))
      // QUOTE-007, QUOTE-019: each role's maximum discount; the owner is unlimited.
      if (p.discountLimits !== undefined) Object.assign(fields, { discountLimits: discountLimits(c.s, p.discountLimits) })
      const row = existing ? (expectVersion(existing, p.version), bump(c.s, 'business', existing, { ...fields, updatedAt: c.now })) : put(c.s, 'business', { id: 'business', version: 1, createdAt: c.now, counters: {}, ...fields })
      event(c, { jobId: null, subjectKind: 'business', subjectId: row.id, kind: 'business.saved', summary: `Business details saved (${row.timezone})${doubt ? `; ${taxNumberLabel(row.currency)} ${row.abn} kept as entered. ${doubt}` : ''}`, data: fields })
      return row
    }
    case 'role.save': {
      const permissions = Array.isArray(p.permissions) ? [...new Set(p.permissions)] : fail('INPUT', 'permissions is a list of named permissions.', { field: 'permissions' }, 400)
      const previous = p.id === undefined ? undefined : find(c.s, 'roles', p.id)
      for (const permission of permissions) {
        // Old role editors may send this retired permission back on an unrelated edit.
        if (permission === 'template.save' && previous?.permissions.includes(permission)) continue
        oneOf(permission, grantable, 'each permission')
      }
      const name = text(p.name, 'name', { max: 60 })
      if ([...roles, 'custom'].includes(name.toLowerCase()) || c.s.roles.some(r => r.name.toLowerCase() === name.toLowerCase() && r.id !== p.id)) fail('DUPLICATE', `A role called ${name} already exists.`)
      const row = save(c, 'roles', p, { name, permissions: grantable.filter(g => permissions.includes(g)) })
      // COMM-009: whoever this edit stops from dealing with missed calls loses that alert now, in the same commit, so giving the permission back does not turn it on again.
      if (previous) c.sql.push({ sql: `DELETE FROM glove_push_subscriptions AS p WHERE topic='calls' AND operator_id IN (SELECT operator_id FROM glove_roles WHERE role=?) AND NOT ${callTakerSql('p.operator_id')}`, params: [`custom:${row.id}`] })
      event(c, { jobId: null, subjectKind: 'role', subjectId: row.id, kind: 'role.saved', summary: `Role ${row.name}: ${row.permissions.length ? row.permissions.join(', ') : 'read only'}`, data: { permissions: row.permissions } })
      return row
    }
    case 'role.set': {
      const custom = typeof p.role === 'string' && p.role.startsWith('custom:') ? find(c.s, 'roles', p.role.slice(7), 'roles') : null
      const role = custom ? `custom:${custom.id}` : oneOf(p.role, roles, 'role')
      const operator = await db.prepare('SELECT id,role,display_name AS name,status FROM oa_operators WHERE id=?').bind(text(p.operatorId, 'operatorId', { max: 100 })).first<any>()
      if (!operator) fail('OPERATOR', 'Invite this person first, then assign their role.', null, 404)
      if (operator.id === c.actor.id) fail('OWN_ROLE', 'You cannot change your own role.')
      if (operator.role === 'owner' && role !== 'owner') fail('OWNER_ROLE', 'The installation owner keeps owner authority.')
      c.sql.push({ sql: 'INSERT INTO glove_roles(operator_id,role,assigned_by,assigned_at) VALUES(?,?,?,?) ON CONFLICT(operator_id) DO UPDATE SET role=excluded.role,assigned_by=excluded.assigned_by,assigned_at=excluded.assigned_at', params: [operator.id, role, c.actor.id, c.now] })
      if (role !== 'owner') c.sql.push({ sql: 'DELETE FROM glove_customer_hub_secrets WHERE issuer_id=?', params: [operator.id] })
      // FIELD-004, FIELD-009, FIELD-010: a person who is no longer a Technician loses their phones' push subscriptions.
      if (role !== 'technician') c.sql.push({ sql: 'DELETE FROM glove_push_subscriptions WHERE operator_id=?', params: [operator.id] })
      event(c, { jobId: null, subjectKind: 'operator', subjectId: operator.id, kind: 'role.set', summary: `${operator.name} is now ${custom?.name ?? role}`, data: { role } })
      return { operatorId: operator.id, role }
    }
    case 'service.save': {
      const code = text(p.code, 'code', { max: 40 })
      if (c.s.services.some(s => s.code === code && s.id !== p.id)) fail('DUPLICATE', `Service code ${code} is already used.`)
      // MONEY-003, MONEY-006: kind, cost, category and markup or fixed price, supplier part numbers, the customer's description, a task's contents and images.
      const existing = p.id === undefined ? null : find(c.s, 'services', p.id)
      let row = save(c, 'services', p, { code, name: text(p.name, 'name', { max: 200 }), unit: text(p.unit, 'unit', { optional: true, max: 20 }) || 'each', ...itemFields(c.s, p, existing), tax: oneOf(p.tax ?? defaultTaxCode(c.s.business[0]?.currency), taxCodes, 'tax'), checklist: checklist(p.checklist), requiredSkills: p.requiredSkills === undefined ? [] : skills(p.requiredSkills, 'requiredSkills'), archived: p.archived === true, images: existing?.images ?? [] })
      if (p.image) row = put(c.s, 'services', { ...row, images: [...row.images, await image(c, p.image, row.id, 'image')] })
      reprice(c.s, c.now)
      row = find(c.s, 'services', row.id)
      event(c, { jobId: null, subjectKind: 'service', subjectId: row.id, kind: 'service.saved', summary: `Price book: ${row.code} ${row.name} at ${dollarSymbol(c.s.business[0]?.currency)}${row.unitPrice} before tax${row.unitPriceWithTax ? `, ${row.unitPriceWithTax} with GST` : ''} (cost ${dollarSymbol(c.s.business[0]?.currency)}${row.unitCost})`, data: null })
      return row
    }
    case 'service.onlineBooking': {
      allow(c.actor, type)
      if (!c.actor.sessionId || c.actor.role !== 'owner' || c.actor.token || c.actor.branch) fail('FORBIDDEN', 'Only the signed-in unscoped owner publishes services for online booking.', null, 403)
      const service = find(c.s, 'services', p.id)
      expectVersion(service, p.version)
      if (typeof p.enabled !== 'boolean') fail('INPUT', 'Choose whether to publish this service.', null, 400)
      if (p.enabled && (service.archived || (service.kind ?? 'service') !== 'service' || service.deposit)) fail('SERVICE', 'Publish an active service with no deposit.')
      const duration = p.durationMinutes === undefined ? service.onlineBookingDuration ?? null : p.durationMinutes
      if (p.enabled && p.durationMinutes !== undefined && (!Number.isInteger(duration) || duration < 15 || duration > 480)) fail('INPUT', 'Visit length is a whole number of minutes from 15 to 480.', null, 400)
      const row = bump(c.s, 'services', service, { onlineBookingBy: p.enabled ? c.actor.id : null, onlineBookingDuration: p.enabled ? duration : null })
      event(c, { jobId: null, subjectKind: 'service', subjectId: row.id, kind: 'service.onlineBooking', summary: `${p.enabled ? 'Published' : 'Unpublished'} ${row.name} for online booking`, data: null })
      return row
    }
    case 'technician.save': {
      const operatorId = p.operatorId ? text(p.operatorId, 'operatorId', { max: 100 }) : null
      if (operatorId && c.s.technicians.some(t => t.operatorId === operatorId && t.id !== p.id)) fail('DUPLICATE', 'That person is already linked to another technician.')
      const existing = p.id ? find(c.s, 'technicians', p.id) : null
      const branchId = p.branchId === undefined && existing ? existing.branchId ?? null : chosenBranch(c.s, p.branchId)
      if (existing && branchId !== (existing.branchId ?? null) && c.s.visits.some(v => v.technicianId === existing.id && ['booked', 'arrived'].includes(v.status))) fail('BRANCH', 'Move or finish this technician’s open visits before changing their branch.')
      if (existing && c.s.crews.some(crew => crew.memberIds.includes(existing.id) && crew.memberIds.some((id: string) => id !== existing.id && (find(c.s, 'technicians', id).branchId ?? null) !== branchId))) fail('BRANCH', 'Remove this technician from their crew before moving branches.')
      const row = save(c, 'technicians', p, { branchId, name: text(p.name, 'name', { max: 200 }), operatorId, phone: text(p.phone, 'phone', { optional: true, max: 50 }), epa608: text(p.epa608, 'epa608', { optional: true, max: 40 }), ...(p.payrollId !== undefined ? { payrollId: text(p.payrollId, 'payrollId', { optional: true, max: 40 }) } : {}), ...(p.costRate !== undefined && p.costRate !== '' ? { costRate: dollars(cents(p.costRate, 'costRate')) } : {}), ...(existing?.fieldPricing && existing.operatorId !== operatorId ? { fieldPricing: null } : {}), active: p.active !== false, ...availability(p, existing, c.s.business[0]?.currency), ...payee(p, existing) })
      event(c, { jobId: null, subjectKind: 'technician', subjectId: row.id, kind: 'technician.saved', summary: `Technician ${row.name}${row.operatorId ? ' (signs in)' : ''}`, data: null })
      return row
    }
    case 'customer.save': {
      // A business customer's billing contact and accounts-payable email stay apart from its site contacts (on each site).
      const existing = p.id ? find(c.s, 'customers', p.id) : undefined
      const exemption = p.taxExemption === undefined ? existing?.taxExemption : p.taxExemption === null ? null : {
        certificateNumber: text(p.taxExemption.certificateNumber, 'taxExemption.certificateNumber', { max: 100 }),
        expires: typeof p.taxExemption.expires === 'string' && Number.isFinite(Date.parse(`${p.taxExemption.expires}T00:00:00Z`)) ? calendarDate(p.taxExemption.expires, 'taxExemption.expires') : fail('INPUT', 'The exemption expiry is a calendar date.', null, 400),
        // Certificate metadata is written only by the private upload command.
        certificate: existing?.taxExemption?.certificate ?? null,
      }
      let custom
      if (p.custom !== undefined) {
        if (p.id !== undefined) fail('INPUT', 'Use record.custom to change an existing customer’s custom fields.', { field: 'custom' }, 400)
        custom = customValues(c, 'customers', p.custom, 'custom')
      }
      const row = save(c, 'customers', p, { ...customerFields(p), ...(custom ? { custom } : {}), ...(exemption !== undefined ? { taxExemption: exemption } : {}) })
      // CUST-005: entry flags customers that share a phone, email or address.
      const duplicates = duplicatesOf(c.s, row)
      event(c, { jobId: null, subjectKind: 'customer', subjectId: row.id, kind: 'customer.saved', summary: `Customer ${row.name}${duplicates.length ? ` (possible duplicate of ${duplicates.map(d => d.name).join(', ')})` : ''}`, data: custom ? { fieldIds: Object.keys(custom) } : null })
      return { ...row, duplicates }
    }
    case 'site.save': {
      const customer = find(c.s, 'customers', p.customerId)
      const assigned = siteBranch(c.s, p, p.id ? find(c.s, 'sites', p.id) : undefined)
      const sites = c.s.sites.filter(x => x.customerId === customer.id)
      if (sites.some(x => (x.branchId ?? null) !== assigned.branchId) || (customer.branchId !== undefined && customer.branchId !== assigned.branchId)) fail('BRANCH', 'A customer and all of their sites belong to one branch.')
      if (customer.branchId === undefined && assigned.branchId !== null) bump(c.s, 'customers', customer, assigned)
      const before = p.id === undefined ? undefined : find(c.s, 'sites', p.id)
      const row = save(c, 'sites', p, { customerId: customer.id, ...siteFields(p, c.s.business[0]?.currency), ...assigned, ...(p.taxJurisdictionId !== undefined ? { taxJurisdictionId: text(p.taxJurisdictionId, 'taxJurisdictionId', { optional: true, max: 80 }) || null } : {}) })
      event(c, { jobId: null, subjectKind: 'site', subjectId: row.id, kind: 'site.saved', summary: `Site ${row.address} for ${customer.name}`, data: null })
      // DISP-002, DISP-010: a new or changed address is placed on the map while Google Maps is connected.
      await relocate(c, db, before, row)
      return c.s.sites.find(x => x.id === row.id)
    }
  }
}
