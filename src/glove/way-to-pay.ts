import type { Row } from './model'

// How a customer pays stands in the words the owner puts on every invoice: the
// invoice template's terms and footer. Before a person or an agent approves a
// bill, Glove says when nothing there tells the customer how. It is a notice,
// never a refusal, and it reads only words, so it can miss an unusual one.

/** The words the invoice page puts before what the owner types, so they always count as a way to pay. */
export const howToPay = 'How to pay:'

const named = [
  /how to pay:\s*\S/i,
  /\b(?:paypal|venmo|zelle|cash ?app|payid|bpay|eftpos)\b/i,
  /\bpayable to\s+\S/i,
  /\bpa(?:y|yment|id)\b[^\n]{0,60}\b(?:by|in|with|via)\b[^\n]{0,30}\b(?:cash|cards?|che(?:que|ck)s?)\b/i,
  // New Zealand's bank account pattern stands on its own.
  /\b\d{2}[- ]\d{4}[- ]\d{7}[- ]\d{2,3}\b/,
]
const link = /\b(?:https?:\/\/|www\.)\S+/i, account = /\b(?:account|acct|a\/c|bsb|routing|iban|bank)\b.*?(?:\d[ -]?){6}/i
/** A line that gives a phone number to ask about an account is no bank account. */
const contact = /\b(?:call|phone|ring|tel|text|questions?|quer(?:y|ies))\b/i

export function saysHowToPay(template: { terms?: string; footer?: string } | null | undefined) {
  const words = [template?.terms, template?.footer].filter(Boolean).join('\n')
  return named.some(way => way.test(words)) || words.split('\n').some(line => (link.test(line) && /pay|stripe|square/i.test(line)) || (account.test(line) && !contact.test(line)))
}

/** Whether the invoices of this business tell their customer how to pay. */
export const invoiceSaysHowToPay = (business: Row | undefined) => saysHowToPay(business?.documentTemplates?.invoice)

export const noWayToPay = 'This invoice does not say how to pay: its terms hold no bank account or payment link.'
/** For whoever is not at the owner's own screen. */
export const addWayToPay = 'The owner can add bank details or a payment link on the invoice’s page in Glove, or under Manage → Team → Document templates → Invoice, and every invoice then shows them. It can be approved without.'
