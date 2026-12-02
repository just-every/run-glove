import { fail, text } from './model'

type ServiceProfile = { enabled: boolean; about: string; services: string[]; hours: string; website: string }

export type PublicServiceProfile = Omit<ServiceProfile, 'enabled'> & {
  name: string
  email: string
  phone: string
  timezone: string
}

function publicWebsite(value: string): string {
  if (!/^https?:\/\/[^\s]+$/i.test(value) || !URL.canParse(value)) return ''
  const url = new URL(value)
  return url.username || url.password ? '' : value
}

export function serviceProfile(value: Partial<ServiceProfile>): ServiceProfile {
  if (typeof value?.enabled !== 'boolean' || !Array.isArray(value.services) || value.services.length > 50) {
    return fail('INPUT', 'The customer service page accepts up to 50 service names.', null, 400)
  }
  const website = text(value.website, 'website', { optional: true, max: 300 })
  if (website && !publicWebsite(website)) fail('INPUT', 'Enter a public http or https website URL without login details.', null, 400)
  return {
    enabled: value.enabled,
    about: text(value.about, 'about', { optional: true, max: 500 }),
    services: [...new Set(value.services.map(name => text(name, 'service name', { max: 200 })))],
    hours: text(value.hours, 'office hours', { optional: true, max: 2500 }),
    website,
  }
}

export async function readServiceProfile(db: D1Database): Promise<PublicServiceProfile | null> {
  const stored = await db.prepare(`SELECT json_extract(data,'$.name') AS name,
    json_extract(data,'$.email') AS email, json_extract(data,'$.phone') AS phone,
    json_extract(data,'$.timezone') AS timezone, json_extract(data,'$.serviceProfile') AS profile
    FROM glove_records WHERE kind='business' AND id='business' AND json_extract(data,'$.serviceProfile.enabled')=1`)
    .first<{ name: string; email: string; phone: string; timezone: string; profile: string }>()
  if (!stored) return null
  const { about, services, hours, website } = JSON.parse(stored.profile) as ServiceProfile
  return { name: stored.name, email: stored.email, phone: stored.phone, timezone: stored.timezone, about, services, hours, website: publicWebsite(website) }
}
