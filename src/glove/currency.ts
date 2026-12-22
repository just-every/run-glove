export const currencies = ['USD', 'AUD', 'NZD'] as const
export type Currency = typeof currencies[number]

export function gstRate(currency?: string) {
  if (currency === 'NZD') return 15
  if (currency === 'AUD') return 10
  return undefined
}

/** What a customer reads after a total. A price that charges no tax never says it includes any. */
export const taxNote = (tax: string | undefined, currency?: string) => Number(tax) > 0 ? ` including ${gstRate(currency) ? 'GST' : 'tax'}` : ''

export const defaultTaxCode = (currency?: string) => gstRate(currency) ? 'GST' : 'TAXABLE'

/** The postal code of a service address where the business works: a US ZIP code, or four digits in Australia
 * and New Zealand, where the five-digit codes already saved or sent by lead sources stay accepted. */
export const postcode = (currency?: string) => gstRate(currency)
  ? { name: 'post code', digits: 4, words: 'four', pattern: /^\d{4,5}$/, last: /(?:^|[\s,])(\d{4,5})(?:[\s,]+(?:Australia|AU|New Zealand|NZ))?\s*$/i }
  : { name: 'ZIP code', digits: 5, words: 'five', pattern: /^\d{5}$/, last: /(?:^|[\s,])(\d{5})(?:-\d{4})?$/ }

export const dollarSymbol = (currency?: string) => currency === 'NZD' ? 'NZ$' : '$'

const locales = { USD: 'en-US', AUD: 'en-AU', NZD: 'en-NZ' } as const
export const currencyLocale = (currency: Currency = 'USD') => locales[currency]

export function formatMoney(value: string | undefined, currency: Currency = 'USD') {
  if (value === undefined) return ''
  const formatted = Number(value).toLocaleString(currencyLocale(currency), { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
  // The local en-NZ symbol is just "$". Documents explicitly identify NZ dollars.
  return formatted.replace('$', dollarSymbol(currency))
}
