/** What becomes of money above what is still due: Glove keeps it as the customer's credit, and says so beside the payment. */
export function overpayment(dueCents: number, amountCents: number, money: (value: string) => string): string | null {
  const due = Math.max(0, dueCents), extra = amountCents - due
  if (!(extra > 0)) return null
  const shown = (value: number) => money((value / 100).toFixed(2))
  return due ? `${shown(amountCents)} is more than the ${shown(due)} still due. The extra ${shown(extra)} becomes the customer’s credit.` : `This invoice is already paid. The whole ${shown(extra)} becomes the customer’s credit.`
}
