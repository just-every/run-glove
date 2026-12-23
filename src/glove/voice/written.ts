// COMM-009: phone numbers as people write them, read the same way by the server
// and by the page. The zero that is dialled inside a country goes, as in
// "+44 (0)7700 900123" or "+61 0412 345 678".

const innerZero = /^(\+(?:27|31|32|33|353|41|43|44|46|49|61|64|81|82|91))0(?=\d{6})/
const twoDigits = /^(?:2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/

/** A typed number without spaces, dashes, dots, brackets and that zero. */
export const plainNumber = (typed: string) => typed.replace(/^(\s*\+\s*\d{1,3}[\s.-]*)\(0\)/, '$1').replace(/[\s().-]/g, '').replace(innerZero, '$1')

/** The country calling code a full number begins with: 1, 44, 353. */
export function callingCode(number: string) {
  const digits = number.slice(1)
  return /^[17]/.test(digits) ? digits[0] : digits.slice(0, twoDigits.test(digits) ? 2 : 3)
}

/** "(312) 555-0123 ext 4" without its extension. */
export const mainNumber = (typed: unknown) => String(typed ?? '').replace(/\s*(?:ext(?:ension|n)?\.?|x|#)\s*\d+\s*$/i, '')

/** The full number somebody meant, or null when it cannot be known. A number without a country code is one of `home`, the firm's own country. */
export function fullNumber(typed: unknown, home: string): string | null {
  const written = plainNumber(mainNumber(typed))
  const abroad = written.replace(home === '1' ? /^011/ : /^00/, '+')
  if (/^\+[1-9]\d{7,14}$/.test(abroad)) return plainNumber(abroad)
  if (!/^\d{6,14}$/.test(written)) return null
  if (home === '1') return /^1?[2-9]\d{9}$/.test(written) ? `+1${written.slice(-10)}` : null
  return `+${home}${home === '39' ? written : written.replace(/^0/, '')}`
}
