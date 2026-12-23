import { fail } from '../model'
import { isSmsAddress } from '../sms-shared'

// COMM-009: which numbers Glove may ring, and how it reads the number of
// whoever calls. Only the owner's saved numbers are ever rung.

// Numbers with a + and country code can never spell 911, 999, 000 or 112. What
// is left to refuse are service codes written as if they were area codes, and
// the premium-rate ranges of the countries Glove is most used in.
const northAmerica = /^\+1([2-9]\d{2})([2-9]\d{2})\d{4}$/, serviceCode = /^[2-9]11$/
const premium = /^\+(?:1900|1976|449|44871|44872|44873|61190|64900|3531[56]\d{2})/

/** One phone the owner lets Glove ring. Spaces, dashes, dots and brackets are how people write numbers. */
export function ringable(value: unknown, name = 'phone'): string {
  const number = typeof value === 'string' ? value.replace(/[\s().-]/g, '') : ''
  if (!isSmsAddress(number)) return fail('INPUT', `${name} is a full number with + and its country code, such as +1 312 555 0201. Glove never dials emergency or short numbers.`, { field: name }, 400)
  const local = northAmerica.exec(number)
  if (number.startsWith('+1') && (!local || serviceCode.test(local[1]) || serviceCode.test(local[2]))) return fail('INPUT', `${name} is not a phone number that can be rung. Glove never dials emergency or service numbers.`, { field: name }, 400)
  if (premium.test(number)) return fail('INPUT', `${name} is a premium-rate number. Choose an ordinary phone.`, { field: name }, 400)
  return number
}

/** Whether a number as somebody typed it, such as (312) 555-0123 or 02 9876 5432, is this caller's. */
export function sameNumber(caller: string | null, typed: unknown) {
  const national = String(typed ?? '').replace(/\D/g, '').replace(/^0+/, '')
  return !!caller && national.length >= 8 && caller.slice(1).endsWith(national)
}

/** The caller's number, or null when it was withheld. The provider writes a withheld number as a word, or as that word's keypad digits. */
const withheld = new Set(['266696687', '7378742833', '2562533', '8566696', '86282452253', '464'])
export function callerOf(from: string | null): string | null {
  return isSmsAddress(from) && !withheld.has(from.slice(1)) ? from : null
}
