// The last digit of a New Zealand GST (IRD) number is worked out from the
// others, so a mistyped one shows itself. This says only that the digits fit,
// not whose number it is.

/** Inland Revenue's modulus 11 check, with its second weights when the first give no digit. */
function gstNumberFits(value: string) {
  const all = [...value.padStart(9, '0')].map(Number), number = Number(value)
  if (number < 10_000_000 || number > 200_000_000) return false
  for (const weights of [[3, 2, 7, 6, 5, 4, 3, 2], [7, 4, 3, 2, 5, 2, 7, 6]]) {
    const left = weights.reduce((sum, weight, i) => sum + weight * all[i], 0) % 11, check = left ? 11 - left : 0
    if (check !== 10) return check === all[8]
  }
  return false
}

export const taxNumberLabel = (currency?: string) => currency === 'NZD' ? 'GST number' : 'Tax ID (EIN)'

/** What is wrong with a New Zealand business's GST number, or null when it fits or is empty. Other tax numbers are kept as entered. */
export function taxNumberProblem(currency: string | undefined, value: string): string | null {
  if (!value.trim() || currency !== 'NZD') return null
  const digits = value.replace(/^\s*(gst|ird)\b/i, '').replace(/[\s.-]/g, '')
  if (!/^\d{8,9}$/.test(digits)) return 'A New Zealand GST number has 8 or 9 digits.'
  return gstNumberFits(digits) ? null : 'This GST number’s check digit does not match, so a digit is probably wrong.'
}
