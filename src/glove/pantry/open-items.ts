import type { Part, Parts } from './tax-parts'

// What the entries sent so far leave open: bills still owed, and payments and
// credits with money left on account. Amounts are always cut to what is open,
// so the books can accept each entry in the order it happened.

export type Applied = { invoice: string; amount: number }
/** `left` can still be credited, by tax; `open` is still owed. */
export type Bill = { id: string; date: string; open: number; left: Parts }
export type Money = { id: string; onAccount: number; used: { bill: Bill; amount: number }[] }
/** One Glove invoice: its first bill, any later increases, and the money held against it. */
export type InvoiceAccount = { bills: Bill[]; money: Money[]; approved: Parts }

export const invoiceAccount = (): InvoiceAccount => ({ bills: [], money: [], approved: new Map() })

/** Put money on account against the oldest open bills. */
export function apply(money: Money, bills: Bill[], limit = money.onAccount): Applied[] {
  const applied: Applied[] = []
  for (const bill of bills) {
    const amount = Math.min(limit, money.onAccount, bill.open)
    if (amount <= 0) continue
    bill.open -= amount; money.onAccount -= amount; limit -= amount
    money.used.push({ bill, amount })
    applied.push({ invoice: bill.id, amount })
  }
  return applied
}

/** Money sent back: first what is on account, in the order given, then what bills were paid with, which are owed again. */
export function giveBack(onAccount: Money[], paid: Money[], amount: number) {
  const steps: { of: string; amount: number; invoice?: string }[] = []
  for (const money of onAccount) {
    const free = Math.min(amount, money.onAccount)
    if (free > 0) { money.onAccount -= free; amount -= free; steps.push({ of: money.id, amount: free }) }
  }
  for (const money of paid) for (const use of [...money.used].reverse()) {
    const back = Math.min(amount, use.amount)
    if (back <= 0) continue
    use.amount -= back; use.bill.open += back; amount -= back
    steps.push({ of: money.id, amount: back, invoice: use.bill.id })
  }
  return { steps, unexplained: amount }
}

/** Take a credit off the newest bills first, never more than each was for. */
export function credit(account: InvoiceAccount, wanted: Parts) {
  const steps: { bill: Bill; parts: Parts; total: number }[] = []
  const rest = new Map([...wanted].map(([key, part]) => [key, { ...part }]))
  for (const bill of [...account.bills].reverse()) {
    const parts = new Map<string, Part>()
    let total = 0
    for (const [key, part] of rest) {
      const left = bill.left.get(key)
      if (!left) continue
      const net = Math.max(0, Math.min(part.net, left.net)), tax = Math.max(0, Math.min(part.tax, left.tax))
      if (!net && !tax) continue
      part.net -= net; part.tax -= tax; left.net -= net; left.tax -= tax; total += net + tax
      parts.set(key, { code: part.code, net, tax })
    }
    if (total) steps.push({ bill, parts, total })
  }
  return { steps, unexplained: [...rest.values()].reduce((sum, part) => sum + part.net + part.tax, 0) }
}

/** What can still be credited on an invoice, by tax. */
export function creditable(account: InvoiceAccount): Parts {
  const parts: Parts = new Map()
  for (const bill of account.bills) for (const [key, part] of bill.left) if (part.net > 0) {
    const sum = parts.get(key) ?? { net: 0, tax: 0, code: part.code }
    parts.set(key, { ...sum, net: sum.net + part.net, tax: sum.tax + part.tax })
  }
  return parts
}
