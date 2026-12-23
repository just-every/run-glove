import { fail, type Row } from '../model'
import { isSmsAddress } from '../sms-shared'
import { lineOf } from './policy'
import { callingCode, fullNumber, mainNumber, plainNumber } from './written'

// COMM-009: which numbers Glove may ring, and whose number a caller's is.
// Only the owner's saved numbers are ever rung.

// Numbers with a + and country code can never spell 911, 999, 000 or 112. What
// is left to refuse are service codes written as if they were area codes, and
// the premium-rate ranges known here, by country.
const northAmerica = /^\+1([2-9]\d{2})([2-9]\d{2})\d{4}$/, serviceCode = /^[2-9]11$/
const premium = new RegExp(`^\\+(?:${[
  '1900', '1\\d{3}976', '979', '4470', '449', '4487[123]', '61190', '64900', '35315\\d{8}$',
  '3389', '49900', '49137', '3190[069]', '3290', '4190[016]', '439[03]', '3480[367]', '34905', '3989', '46900', '46939', '46944', '4782', '4590', '35870', '35860', '35176', '4870',
].join('|')})`)

/** One phone the owner lets Glove ring. Spaces, dashes, dots and brackets are how people write numbers. */
export function ringable(value: unknown, name = 'phone'): string {
  const number = typeof value === 'string' ? plainNumber(value) : ''
  if (!isSmsAddress(number)) return fail('INPUT', `${name} is a full number with + and its country code, such as +1 312 555 0201. Glove never dials emergency or short numbers.`, { field: name }, 400)
  const local = northAmerica.exec(number)
  if (number.startsWith('+1') && (!local || serviceCode.test(local[1]) || serviceCode.test(local[2]))) return fail('INPUT', `${name} is not a phone number that can be rung. Glove never dials emergency or service numbers.`, { field: name }, 400)
  if (premium.test(number)) return fail('INPUT', `${name} is a premium-rate number. Choose an ordinary phone.`, { field: name }, 400)
  return number
}

/** Whether this is certainly the caller's number: the same number in full, however it was typed. One without a country code is one of the firm's own country. */
export const isCallers = (b: Row | null | undefined, caller: string | null, typed: unknown) => !!caller && fullNumber(typed, callingCode(lineOf(b)?.number ?? caller)) === caller
/** The same question about many typed numbers, read once and then asked for every caller. */
export function anyCallers(b: Row | null | undefined, typed: unknown[]) {
  const full = new Map<string, Set<string | null>>()
  return (caller: string | null) => {
    if (!caller) return false
    const home = callingCode(lineOf(b)?.number ?? caller)
    if (!full.has(home)) full.set(home, new Set(typed.map(number => fullNumber(number, home))))
    return full.get(home)!.has(caller)
  }
}
/** Whether it may be the caller's: the same last digits, such as a number saved without its area code. Only ever offered to a person. */
export function mayBeCallers(caller: string | null, typed: unknown) {
  const digits = mainNumber(typed).replace(/\D/g, '').replace(/^0+/, '')
  return !!caller && (digits.length >= 8 && caller.slice(1).endsWith(digits) || fullNumber(typed, callingCode(caller)) === caller)
}

/** The caller's number, or null when it was withheld. The provider writes a withheld number as a word, or as that word's keypad digits. */
const withheld = new Set(['266696687', '7378742833', '2562533', '8566696', '86282452253', '464'])
export function callerOf(from: string | null): string | null {
  return isSmsAddress(from) && !withheld.has(from.slice(1)) ? from : null
}
