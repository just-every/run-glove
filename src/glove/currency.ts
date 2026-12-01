export const currencies = ['USD', 'AUD', 'NZD'] as const
export type Currency = typeof currencies[number]

export function gstRate(currency?: string) {
  if (currency === 'NZD') return 15
  if (currency === 'AUD') return 10
  return undefined
}

export const defaultTaxCode = (currency?: string) => gstRate(currency) ? 'GST' : 'TAXABLE'

export const dollarSymbol = (currency?: string) => currency === 'NZD' ? 'NZ$' : '$'

const locales = { USD: 'en-US', AUD: 'en-AU', NZD: 'en-NZ' } as const
export const currencyLocale = (currency: Currency = 'USD') => locales[currency]

export function formatMoney(value: string | undefined, currency: Currency = 'USD') {
  if (value === undefined) return ''
  const formatted = Number(value).toLocaleString(currencyLocale(currency), { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
  // The local en-NZ symbol is just "$". Documents explicitly identify NZ dollars.
  return formatted.replace('$', dollarSymbol(currency))
}
