import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import { rules } from './eligibility'
import { watchSettings } from './margins'
import { fail, newId, text } from './model'
import { itemFields } from './pricebook'
import { serviceProfile } from './service-profile'
import { validZone } from './time'

const weekdays = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
const actor = 'system:installer'

export async function applyFirstRun({ DB: db }: { DB: D1Database }, content: FirstRunContent) {
  if (!content.name || await db.prepare("SELECT 1 FROM glove_records WHERE kind='business'").first()) return
  const currency = content.currency
  if (currency !== 'USD' && currency !== 'AUD') fail('CURRENCY', 'Glove supports USD or AUD. Set company.currency to the currency this business bills in.', null, 400)
  const offers = (content.offers ?? []) as { name: string; price?: number }[]
  const hours = content.hours as Record<string, string[]> | undefined
  const at = new Date().toISOString()
  const company = {
    id: 'business', version: 1, createdAt: at, counters: {},
    name: text(content.name, 'name', { max: 200 }), timezone: validZone(content.timeZone), currency,
    email: text(content.email, 'email', { optional: true, max: 200 }),
    phone: text(content.phone, 'phone', { optional: true, max: 50 }),
    address: text(content.address, 'address', { optional: true, max: 500 }),
    abn: '', paymentTermsDays: 14, eligibility: rules(undefined), marginWatch: watchSettings(undefined),
    serviceProfile: serviceProfile({
      enabled: true,
      about: text(content.about, 'about', { optional: true, max: 500 }),
      services: offers.map(offer => offer.name),
      hours: Object.entries(weekdays).flatMap(([key, day]) => {
        const ranges = hours?.[key]
        return ranges ? [day + ' ' + (ranges.length ? ranges.join(', ') : 'Closed')] : []
      }).join('\n'),
      website: text(content.website, 'website', { optional: true, max: 300 }),
    }),
  }
  const services = offers.flatMap(({ name, price }, index) => price === undefined ? [] : [{
    id: newId(), version: 1, createdAt: at, createdBy: actor, code: `SERVICE-${index + 1}`, name, unit: 'each',
    ...itemFields({ business: [company], services: [] }, { unitPrice: String(price) }, null),
    tax: currency === 'AUD' ? 'GST' : 'TAXABLE', checklist: [], requiredSkills: [], archived: false, images: [],
  }])
  const eventId = newId()
  const businessChange = { kind: 'business', id: company.id, fromVersion: null, toVersion: 1, fields: Object.keys(company) }
  const serviceChanges = services.map(service => ({ kind: 'services', id: service.id, fromVersion: null, toVersion: 1, fields: Object.keys(service) }))
  const audit = (recordChanges: unknown[]) => JSON.stringify({ recordChanges })
  // The audit row claims this attempt only while the business row is absent.
  // D1 runs the batch atomically, including the installation version advance.
  const claimed = 'EXISTS (SELECT 1 FROM glove_events WHERE id=?)'
  const [attempt] = await db.batch([
    db.prepare(`INSERT INTO glove_events(id,sequence,at,actor_id,actor_name,actor_role,command_id,job_id,subject_kind,subject_id,kind,summary,data)
      SELECT ?,(SELECT COALESCE(MAX(sequence),0)+1 FROM glove_events),?,?,'Installer','system',?,NULL,'business','business','business.firstRun','Company details applied at setup',
        CASE WHEN EXISTS (SELECT 1 FROM glove_records WHERE kind='services') THEN ? ELSE ? END
      WHERE NOT EXISTS (SELECT 1 FROM glove_records WHERE kind='business')
        AND (?='USD' OR NOT EXISTS (SELECT 1 FROM glove_records WHERE kind='services'))`)
      .bind(eventId, at, actor, eventId, audit([businessChange]), audit([businessChange, ...serviceChanges]), currency),
    db.prepare(`INSERT INTO glove_records(kind,id,version,data) SELECT 'business','business',1,? WHERE ${claimed}`)
      .bind(JSON.stringify(company), eventId),
    db.prepare(`INSERT INTO glove_records(kind,id,version,data)
      SELECT 'services',json_extract(value,'$.id'),1,value FROM json_each(?)
      WHERE ${claimed} AND NOT EXISTS (SELECT 1 FROM glove_records WHERE kind='services')`)
      .bind(JSON.stringify(services), eventId),
    db.prepare(`UPDATE glove_meta SET version=version+1 WHERE id=1 AND ${claimed}`).bind(eventId),
  ])
  if (!attempt.meta.changes && currency === 'AUD' && !await db.prepare("SELECT 1 FROM glove_records WHERE kind='business'").first()) {
    fail('CURRENCY', 'The existing price book uses USD. Review its prices and set the billing currency in Business settings before applying company answers.', null, 409)
  }
}
