// Glove's first-run hook: the company an installing agent described to `rer setup`
// (src/first-run.json "content", written from the answers file's "company") becomes
// the business's first real content: its business details, its price-book service
// catalogue published for online booking at /book, and its technicians with their
// weekly hours. @runeditrun/rer/modules/first-run runs it once per content before
// the Worker serves, never in a demo. Every write is the installer's and leaves
// anything the owner already set: business details only while none exist, services
// and technicians only while the business has none the owner added.
import type { Bindings } from '../auth.server'
import { currencies, defaultTaxCode, type Currency } from './currency'
import { defaultRules, days } from './eligibility'
import { watchSettings } from './margins'
import { dollars } from './money'

type Ranges = string | string[] | null
type Hours = Partial<Record<(typeof days)[number], Ranges>>
interface Content {
  name?: string; timeZone?: string; currency?: string; email?: string; phone?: string; address?: string; hours?: Hours
  offers?: { name: string; minutes?: number; price?: number; description?: string }[]
  people?: { name: string; phone?: string; role?: string; hours?: Hours }[]
}

async function sha256(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function zoneOf(value?: string) {
  if (!value) return 'UTC'
  try { return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone } catch { return 'UTC' }
}

function workHours(hours: Hours | undefined) {
  return Object.entries(hours ?? {}).flatMap(([day, ranges]) => {
    if (!(days as readonly string[]).includes(day) || ranges === null || ranges === 'closed') return []
    return (Array.isArray(ranges) ? ranges : [ranges]).flatMap(range => {
      const [start, rawEnd] = String(range).split('-')
      const end = rawEnd === '24:00' ? '23:59' : rawEnd
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(start ?? '') && /^([01]\d|2[0-3]):[0-5]\d$/.test(end ?? '') && end > start
        ? [{ day, start, end }] : []
    })
  }).slice(0, 14)
}

const ownSql = (kind: string) => `NOT EXISTS(SELECT 1 FROM glove_records WHERE kind='${kind}' AND id NOT LIKE 'first-run-%')`

export async function applyFirstRun(env: Bindings, given: Record<string, unknown>) {
  const content = given as Content, db = env.DB, at = new Date().toISOString()
  const currency: Currency = currencies.find(code => code === content.currency) ?? 'USD', timezone = zoneOf(content.timeZone)
  const business = {
    id: 'business', version: 1, createdAt: at, counters: {},
    name: (content.name?.trim() || 'Our business').slice(0, 200), abn: '', timezone,
    email: (content.email ?? '').slice(0, 200), phone: (content.phone ?? '').slice(0, 50),
    address: (content.address ?? '').slice(0, 500), paymentTermsDays: 14, currency,
    eligibility: { ...defaultRules }, marginWatch: watchSettings(undefined),
    legalName: '', dba: '', licenses: [], insurance: null, logo: null,
  }
  const offers = (content.offers ?? []).filter(offer => typeof offer?.name === 'string' && offer.name.trim())
  const people = (content.people ?? []).filter(person => typeof person?.name === 'string' && person.name.trim())
  const services = await Promise.all(offers.map(async offer => {
    const hash = await sha256('service:' + offer.name.trim().toLowerCase())
    const minutes = offer.minutes !== undefined && Number.isFinite(offer.minutes) ? Math.max(15, Math.min(480, Math.round(offer.minutes))) : 60
    const priceCents = offer.price !== undefined && Number.isFinite(offer.price) && offer.price >= 0 ? Math.round(offer.price * 100) : 0
    return {
      id: 'first-run-' + hash.slice(0, 24), version: 1, createdAt: at, createdBy: 'installer',
      code: 'SVC-' + hash.slice(0, 6).toUpperCase(), name: offer.name.trim().slice(0, 200), unit: 'each',
      kind: 'service', pricing: 'fixed', category: '', unitCost: '0.00', unitPrice: dollars(priceCents),
      description: (offer.description ?? '').slice(0, 2000), parts: [], components: [],
      tax: defaultTaxCode(currency), checklist: [], requiredSkills: [], archived: false, images: [],
      onlineBookingBy: 'installer', onlineBookingDuration: minutes,
    }
  }))
  const technicians = await Promise.all(people.map(async person => {
    const hash = await sha256('technician:' + person.name.trim().toLowerCase())
    return {
      id: 'first-run-' + hash.slice(0, 24), version: 1, createdAt: at, createdBy: 'installer',
      branchId: null, name: person.name.trim().slice(0, 200), operatorId: null,
      phone: (person.phone ?? '').slice(0, 50), epa608: '', active: true,
      skills: [], hours: workHours(person.hours ?? content.hours), timeOff: [], zips: [], subcontractor: null,
    }
  }))
  const eventId = 'first-run-' + (await sha256(JSON.stringify(content))).slice(0, 24)
  const summary = `First-run company details applied by installer: ${[content.name && 'business', content.timeZone && 'time zone', `${services.length} services`, `${technicians.length} technicians`, content.hours && 'weekly hours'].filter(Boolean).join(', ')}`
  const statements: D1PreparedStatement[] = [
    db.prepare("INSERT INTO glove_records(kind,id,version,data) SELECT 'business','business',1,? WHERE NOT EXISTS(SELECT 1 FROM glove_records WHERE kind='business') ON CONFLICT(kind,id) DO NOTHING").bind(JSON.stringify(business)),
    ...services.map(service => db.prepare(`INSERT INTO glove_records(kind,id,version,data) SELECT 'services',?,1,? WHERE ${ownSql('services')} ON CONFLICT(kind,id) DO NOTHING`).bind(service.id, JSON.stringify(service))),
    ...technicians.map(tech => db.prepare(`INSERT INTO glove_records(kind,id,version,data) SELECT 'technicians',?,1,? WHERE ${ownSql('technicians')} ON CONFLICT(kind,id) DO NOTHING`).bind(tech.id, JSON.stringify(tech))),
    db.prepare("INSERT INTO glove_events(id,sequence,at,actor_id,actor_name,actor_role,command_id,job_id,subject_kind,subject_id,kind,summary,data) VALUES(?,(SELECT COALESCE(MAX(sequence),0)+1 FROM glove_events),?,'installer','Installer','system',?,NULL,'business','business','first_run.applied',?,?) ON CONFLICT(id) DO NOTHING")
      .bind(eventId, at, eventId, summary, JSON.stringify({ services: services.length, technicians: technicians.length })),
    db.prepare('UPDATE glove_meta SET version=version+1 WHERE id=1'),
  ]
  await db.batch(statements)
}
