import type { Row } from '../model'
import { isCallers, mayBeCallers } from './numbers'
import { mainNumber } from './written'

// COMM-009: whose number a caller's may be. A customer is reached on their own
// phone and on their other contacts' phones. Only a person decides who it was.

export type Reached = { id: string; name: string; contact?: string }

/** The current customers with a caller's number. Read once, then asked for every caller. */
export function phoneBook(b: Row | undefined, customers: Row[]) {
  const ending = new Map<string, { customer: Row; phone: string; contact?: string }[]>(), last = (value: unknown) => mainNumber(value).replace(/\D/g, '').slice(-8)
  for (const customer of customers) if (!customer.erasedAt && !customer.mergedInto) {
    for (const { phone, contact } of [{ phone: customer.phone }, ...(customer.contacts ?? []).map((c: Row) => ({ phone: c.phone, contact: c.name }))]) {
      if (last(phone).length === 8) ending.set(last(phone), [...ending.get(last(phone)) ?? [], { customer, phone, contact }])
    }
  }
  const entries = (caller: string | null) => ending.get(last(caller)) ?? []
  return {
    /** Each customer the number may belong to, once, with the contact it is written against. */
    reached(caller: string | null): Reached[] {
      const found = new Map<string, Reached>()
      for (const { customer, phone, contact } of entries(caller)) if (!found.has(customer.id) && mayBeCallers(caller, phone)) found.set(customer.id, { id: customer.id, name: customer.name, ...(contact ? { contact } : {}) })
      return [...found.values()]
    },
    /** Whether several customers have this number in full, so that a call from it says nothing about who rang. */
    shared: (caller: string | null) => new Set(entries(caller).filter(({ phone }) => isCallers(b, caller, phone)).map(({ customer }) => customer.id)).size > 1,
  }
}
export type PhoneBook = ReturnType<typeof phoneBook>
