// Decides which bill each bank line pays, and says why. Pure: it reads nothing
// and writes nothing. A line is clear only when its own words name the bill or
// the customer and the amount fits one way. An amount alone is never enough.
import type { StatementLine } from './bank-statement'

export interface Bill {
  id: string; number: string; customer: string; customerName: string
  issued: string; due: string; balance: number
  /** Why no payment can be recorded on it now, such as an online payment under way. */
  held?: string
}
export interface Payer { id: string; name: string; also: string[] }
/** Money already in the books. `line` is set once a bank line is tied to it, and `on` is that line's day where the payment carries another; `typed` when a person wrote its text. */
export interface Received { id: string; customer: string; date: string; amount: number; text: string; line: string | null; on?: string; bills: string[]; typed?: boolean; cash?: boolean; refunded?: boolean }
export interface Pay { bill: string; number: string; customer: string; customerName: string; amount: number; stillOwed: number }
export type Status = 'clear' | 'question' | 'recorded' | 'money_back' | 'not_customer_money'
export interface Candidate { pays: Pay[]; left: number; for: string[] }
export interface Match extends StatementLine {
  status: Status; why: string; pays: Pay[]
  /** Money the customer paid beyond the bills in `pays`. It stays to their credit. */
  left: number; customer?: { id: string; name: string }; candidates: Candidate[]; payment?: string
}
export interface Answer { line: string; bills?: { number: string; amount?: number }[]; customer?: string; notCustomerMoney?: boolean }
export interface Books {
  bills: Bill[]; payers: Payer[]; received: Received[]
  /** Bank lines already dealt with: the payment recorded for each, or null for a line a person said is no customer's money. */
  known: Map<string, string | null>
  money: (minor: number) => string
  /** The company's name and what its bills are for. Payers write "windows" or "physio" beside their own name. */
  work?: string[]
}

const NOISE = new Set(('payment pay paid pmt from to by for the of and a on in at ref reference inv invoice invoices bill bills acct account no number transfer trf tfr xfer online internet mobile banking bank app direct credit deposit dep fast faster fps bacs chaps bgc bbp eft ach npp osko payid ap automatic auto bp pc cr dr dc ddr standing order so fpi fpo tfi tfo trsf ibt ibp dbt crd bac dpc chq cheque eb received rcvd thanks thank you thx via web net branch part balance bal final first second last deposit full settlement w o n z ' +
  'jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december week month monthly mr mrs ms miss dr').split(' '))
const SUFFIX = new Set('ltd limited pty llc llp plc inc incorporated corp corporation co company gmbh bv sa sarl the and group holdings trust trustee trustees trading as ta nz uk au usa mr mrs ms miss dr'.split(' '))
const OTHER_MONEY: [RegExp, string][] = [
  [/\b(interest|int paid|credit int)\b/, 'bank interest'],
  [/\b(hmrc|ato|ird|inland revenue|irs|cra|tax refund|gst refund|vat refund|bas refund)\b/, 'a tax office'],
  [/\b(savings|own account|between accounts|internal transfer|sweep|drawings|capital introduced|director loan|loan|overdraft)\b/, 'the company’s own money'],
  [/\b(stripe|square|squareup|paypal|sumup|zettle|izettle|tyro|gocardless|worldpay|eftpos settlement|merchant settlement|shopify|windcave|stripe payments)\b/, 'a card processor’s payout, whose payments are recorded one by one'],
  [/\b(cashback|reversal|chargeback|bank fee refund|reward)\b/, 'a bank adjustment'],
]
const clean = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const words = (value: string) => clean(value).replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean)
const splitNames = new Map<string, string[]>()
const nameWords = (value: string) => {
  const known = splitNames.get(value)
  if (known) return known
  const all = words(value), kept = all.filter(word => !SUFFIX.has(word)), parts = kept.length ? kept : all
  splitNames.set(value, parts)
  return parts
}
const DAY = 86_400_000
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY
/** The payer's own words, without numbers, dates and banking words. */
const payerWords = (text: string) => words(text).filter(word => !NOISE.has(word) && !/\d/.test(word))

/** Does this text state the whole bill number, whatever its spacing or punctuation? */
/** A bank account or branch written on a line is no bill number. */
const withoutAccounts = (text: string) => text.replace(/(?<![a-z0-9-])\d{2}-\d{4}(-\d{7}-\d{2,3})?(?![\d-])/gi, ' ')
export function namesBill(line: string, number: string) {
  const text = withoutAccounts(line), parts = clean(number).match(/[a-z]+|\d+/g)
  if (!parts || !/\d/.test(number) || !words(text).join('').includes(parts.join(''))) return false
  const body = parts.join('[^a-z0-9]*'), lettered = /^[a-z]/.test(parts[0])
  // A bare number must stand alone; a lettered one may be run together with a name.
  return new RegExp(`${lettered && number.replace(/\D/g, '').length > 2 ? '' : '(?<![a-z0-9])'}${body}(?![0-9]|[^a-z0-9]?\\d{5})`).test(clean(text))
}
/** The last digits people type when they leave out the prefix: "inv 42" for INV-2026-0042.
    Digits standing alone, which can be a street number, count only when `alone` is true. */
function shortNumber(line: string, number: string, alone = true) {
  const text = withoutAccounts(line), tail = /(\d+)\D*$/.exec(number)?.[1].replace(/^0+/, '')
  if (!tail || !text.includes(tail)) return false
  const body = clean(text)
  if (new RegExp(`\\b(?:inv|invoice|bill|no|number|ref|#)[^a-z0-9]*0*${tail}(?!\\d)`).test(body)) return true
  return alone && tail.length > 2 && new RegExp(`(?<![a-z0-9])0*${tail}(?![a-z0-9])`).test(body)
}

type Named = { payer: Payer; strength: 'full' | 'part'; said: string }
function namedPayers(text: string, payers: Payer[], frequency: Map<string, Set<string>>, history: Map<string, Set<string>>, habitWords: (text: string) => string[]): Named[] {
  const said = words(text), joined = said.join(''), core = habitWords(text), habit = history.get(core.join(' '))
  const found = payers.flatMap((payer): Named[] => {
    let best: Named | null = null
    for (const name of [payer.name, ...payer.also]) {
      const parts = nameWords(name)
      if (!parts.length) continue
      const solid = parts.join('')
      // Banks cut long names short, so a cut last word still counts.
      const hit = (part: string) => said.find(word => word === part || word.length > 3 && part.startsWith(word) || part.length > 5 && word.startsWith(part) && !NOISE.has(word))
      const hits = parts.map(hit), long = parts.flatMap((part, i) => hits[i] && part.length > 1 ? [part] : [])
      if (solid.length > 5 && joined.includes(solid) || long.length && hits.every(Boolean)) { best = { payer, strength: 'full', said: name }; break }
      const surname = parts.at(-1)!
      // "J SMITH" or "SMITH J" for a person called Jane Smith.
      if (parts.length > 1 && surname.length > 2 && said.includes(surname) && parts.slice(0, -1).every(part => said.some(word => word === part || word === part[0]))) { best = { payer, strength: 'full', said: name }; break }
      const own = long.filter(part => part.length > 3 && frequency.get(part)?.size === 1)
      if (own.length) best ??= { payer, strength: 'part', said: own[0].toUpperCase() }
    }
    if (best?.strength !== 'full' && core.length && habit?.size === 1 && habit.has(payer.id)) return [{ payer, strength: 'full', said: core.join(' ').toUpperCase() }]
    return best ? [best] : []
  })
  const full = found.filter(match => match.strength === 'full')
  // "Smith Kitchens" named in full beats "Smith" who is only part of it.
  if (full.length > 1) {
    const longest = Math.max(...full.map(match => nameWords(match.said).join('').length)), top = full.filter(match => nameWords(match.said).join('').length === longest)
    if (top.length === 1 && full.every(match => match === top[0] || nameWords(top[0].said).join(' ').includes(nameWords(match.said).join(' ')))) return top
  }
  return full.length ? full : found
}

/** Every way to reach the exact amount with two to six whole bills, up to a second way. */
function exactSets<T extends { balance: number }>(bills: T[], amount: number): T[][] {
  const found: T[][] = [], sorted = bills.slice(0, 18)
  const walk = (from: number, left: number, chosen: T[]) => {
    if (found.length > 1) return
    if (!left && chosen.length > 1) { found.push(chosen); return }
    if (chosen.length > 5) return
    for (let i = from; i < sorted.length; i++) if (sorted[i].balance <= left) walk(i + 1, left - sorted[i].balance, [...chosen, sorted[i]])
  }
  walk(0, amount, [])
  return found
}

export function matchLines(lines: StatementLine[], books: Books, answers: Answer[] = []): Match[] {
  splitNames.clear()
  const { money } = books, bills = books.bills.map(bill => ({ ...bill })), open = () => bills.filter(bill => bill.balance > 0)
  const name = new Map(books.payers.map(payer => [payer.id, payer.name]))
  const frequency = new Map<string, Set<string>>(), history = new Map<string, Set<string>>()
  for (const payer of books.payers) for (const part of [payer.name, ...payer.also].flatMap(nameWords)) frequency.set(part, (frequency.get(part) ?? new Set()).add(payer.id))
  // "Windows" alone says what was paid for, not who paid, so the company's own words build no habit.
  const work = (books.work ?? []).flatMap(nameWords), habitWords = (text: string) => payerWords(text).filter(word => !work.some(part => part === word || `${part}s` === word || `${word}s` === part))
  for (const row of books.received) if (row.line && !row.typed) { const core = habitWords(row.text).join(' '); if (core) history.set(core, (history.get(core) ?? new Set()).add(row.customer)) }
  // A payment somebody typed in can explain one bank line, not two.
  const typed = new Set(books.received.filter(row => !row.line).map(row => row.id)), payments = new Map(books.received.map(row => [row.id, row]))
  const said = new Map(answers.map(answer => [answer.line, answer])), present = new Set(lines.map(line => line.id))

  const pay = (bill: Bill, amount: number): Pay => ({ bill: bill.id, number: bill.number, customer: bill.customer, customerName: bill.customerName, amount, stillOwed: bill.balance - amount })
  const settle = (chosen: Bill[], amount: number) => { let left = amount; const pays = chosen.map(bill => { const part = Math.min(left, bill.balance); left -= part; return pay(bill, part) }).filter(row => row.amount > 0); return { pays, left } }

  function decide(line: StatementLine): Match {
    const result = (status: Status, why: string, rest: Partial<Match> = {}): Match => ({ ...line, status, why, pays: [], left: 0, candidates: [], ...rest })
    const { amount } = line, answer = said.get(line.id)
    if (books.known.has(line.id)) {
      const payment = books.known.get(line.id)
      if (payment) return result('recorded', 'This bank line was recorded before.', { payment })
      // A person who names the bill or customer takes back "not a customer's money".
      if (!answer?.bills?.length && !answer?.customer) return result('not_customer_money', 'A person already said this is not a customer’s money.')
    }
    const people = namedPayers(line.text, books.payers, frequency, history, habitWords)
    if (answer) return answered(line, answer, result)
    if (amount < 0) return outgoing(line, people, result)

    const numbered = bills.filter(bill => namesBill(line.text, bill.number)), short = numbered.length ? [] : bills.filter(bill => shortNumber(line.text, bill.number))
    const near = (customer: string, billIds: string[]) => {
      const rows = books.received.filter(row => typed.has(row.id) && row.customer === customer && row.amount === amount && daysApart(row.date, line.date) <= 5)
      // Of two alike, the one on a named bill explains the line.
      return rows.find(row => row.bills.some(id => billIds.includes(id))) ?? rows[0]
    }
    const already = (customer: string, billIds: string[]) => {
      const row = near(customer, billIds)
      if (!row) return null
      if (billIds.length && row.bills.length && !row.bills.some(id => billIds.includes(id))) return null
      // Cash never crosses the bank by itself, and money typed in days before this line may be other money.
      if (row.cash || row.refunded || Date.parse(line.date) - Date.parse(row.date) > 2 * DAY) return doubt(row, `Someone entered ${money(amount)}${row.cash ? ' cash' : ''} from ${name.get(customer)} on ${row.date}${row.refunded ? ', and it was refunded since' : ''}. If that is this money, leave it; if this is a second payment, answer with its bill or customer.`)
      typed.delete(row.id)
      return result('recorded', `Someone already entered ${money(amount)} from ${name.get(customer)} on ${row.date}.`, { payment: row.id })
    }
    const fits = (test: (bill: Bill) => boolean, why: string[]): Candidate[] => open().filter(bill => !bill.held && test(bill)).slice(0, 5).map(bill => ({ ...settle([bill], amount), for: [...why, ...(bill.balance === amount ? ['the amount is exactly what is owed'] : []), `due ${bill.due}`] }))

    // Money that may be in the books already is a person's call, never a second payment.
    const claimed = [...numbered.map(bill => bill.customer), ...people.map(match => match.payer.id)]
    const doubt = (row: Received, why: string) => result('question', why, { customer: { id: row.customer, name: name.get(row.customer) ?? '' }, payment: row.id, candidates: fits(bill => bill.customer === row.customer, []) })
    // Another export of the same day can word a line differently or give the account another name.
    const twin = books.received.find(row => row.line && !present.has(row.line) && (row.on ?? row.date) === line.date && row.amount === amount && (claimed.includes(row.customer) || words(row.text).join(' ') === words(line.text).join(' ')))
    if (twin) return doubt(twin, `${money(amount)} from ${name.get(twin.customer)} on ${line.date} was already recorded from another export of the bank. If this is that money, leave it; if a second transfer arrived, answer with its bill or customer.`)
    // A payment typed in carries the day it was typed, which can be weeks after the money arrived, unless
    // its bills came well after the money or another line of this file explains it better.
    const billNamed = (row: Received) => lines.some(other => other !== line && bills.some(bill => row.bills.includes(bill.id) && namesBill(other.text, bill.number)))
    const theirLine = (row: Received) => lines.some(other => other !== line && other.amount === row.amount && daysApart(row.date, other.date) <= 5
      && namedPayers(other.text, books.payers, frequency, history, habitWords).some(match => match.payer.id === row.customer))
    const later = (row: Received) => row.date > line.date && daysApart(row.date, line.date) > 5 && daysApart(row.date, line.date) <= 45 && !billNamed(row) && !theirLine(row)
      && row.bills.some(id => Date.parse(bills.find(bill => bill.id === id)?.issued ?? line.date) - Date.parse(line.date) <= 14 * DAY)
    const onNamed = (row: Received) => row.bills.some(id => numbered.some(bill => bill.id === id))
    const late = books.received.find(row => typed.has(row.id) && claimed.includes(row.customer) && row.amount === amount && later(row) && (!numbered.length || onNamed(row)))
    if (late) return doubt(late, `Someone entered ${money(amount)} from ${name.get(late.customer)} on ${late.date}. If that was this transfer, leave it; if a second payment arrived, answer with its bill or customer.`)
    // One transfer may be typed in as a payment on each of several invoices, or on another one than it names.
    const elsewhere = books.received.filter(row => typed.has(row.id) && claimed.includes(row.customer) && (daysApart(row.date, line.date) <= 5 && !billNamed(row) || later(row)))
    const same = elsewhere.filter(row => row.amount === amount)
    const moved = numbered.length && !same.some(onNamed) ? same[0] : undefined
    if (moved) return doubt(moved, `Someone entered ${money(amount)} from ${name.get(moved.customer)} on another invoice on ${moved.date}. If that is this money, leave it or move it with glove.payment.move; if this is a second payment, answer with its bill.`)
    const split = [...new Set(claimed)].flatMap(customer => exactSets(elsewhere.filter(row => row.customer === customer).map(row => ({ ...row, balance: row.amount })), amount))[0]
    if (split) return doubt(split[0], `Someone entered ${split.map(row => money(row.amount)).join(' and ')} from ${name.get(split[0].customer)}, together ${money(amount)}. If that is this money, leave it; if this is a second payment, answer with its bills.`)
    // A bill number one digit out names somebody else's bill, while the payer's own name is there to read.
    const strangers = people.filter(match => match.strength === 'full')
    if (numbered.length && strangers.length && !people.some(match => numbered.some(bill => bill.customer === match.payer.id))) {
      const theirs = strangers.map(match => match.payer.id)
      return result('question', `It names ${numbered.map(bill => bill.number).join(' and ')}, which belongs to ${numbered[0].customerName}, but the payer reads like ${strangers[0].payer.name}.`, { candidates: fits(bill => numbered.some(row => row.id === bill.id) || theirs.includes(bill.customer) && bill.balance === amount, []) })
    }

    if (numbered.length) {
      const label = numbered.map(bill => bill.number).join(' and '), owing = numbered.filter(bill => bill.balance > 0), customers = [...new Set(numbered.map(bill => bill.customer))]
      if (customers.length === 1) { const found = already(customers[0], numbered.map(bill => bill.id)); if (found) return found }
      const held = owing.find(bill => bill.held)
      if (held) return result('question', `It names ${held.number}, but ${held.held}.`)
      const customer = customers.length === 1 ? { id: customers[0], name: numbered[0].customerName } : undefined
      const due = owing.reduce((sum, bill) => sum + bill.balance, 0)
      if (!owing.length) return result('question', `It names ${label}, which is already paid. The customer may have paid twice.`, { customer, candidates: customer ? [{ pays: [], left: amount, for: [`keep ${money(amount)} to ${customer.name}’s credit until a person decides`] }, ...fits(bill => bill.customer === customer.id, [`${customer.name} also owes this bill`])] : [] })
      if (amount === due) return result('clear', `It names ${owing.map(bill => bill.number).join(' and ')} and ${owing.length > 1 ? 'pays them' : 'pays it'} exactly.`, { ...settle(owing, amount), customer })
      if (owing.length === 1 && amount < due) return result('clear', `It names ${owing[0].number}. This is a part payment; ${money(due - amount)} is still owed.`, { ...settle(owing, amount), customer })
      if (customer && amount > due) {
        const more = exactSets(open().filter(bill => bill.customer === customer.id && !bill.held), amount).filter(set => owing.every(bill => set.some(row => row.id === bill.id)))
        if (more.length === 1) return result('clear', `It names ${label}, and with ${more[0].filter(bill => !owing.some(row => row.id === bill.id)).map(bill => bill.number).join(' and ')} the amount is exact.`, { ...settle(more[0], amount), customer })
        if (more.length > 1) return result('question', `It names ${label} but pays ${money(amount - due)} more, which fits the customer’s other bills in more than one way.`, { customer, candidates: more.map(set => ({ ...settle(set, amount), for: ['together these are the exact amount'] })) })
        return result('clear', `It names ${label} and pays ${money(amount - due)} too much. The extra stays to the customer’s credit.`, { ...settle(owing, amount), customer })
      }
      return result('question', `It names ${label}, which come to ${money(due)}, not ${money(amount)}.`, { customer, candidates: [{ ...settle([...owing].sort((a, b) => a.due.localeCompare(b.due)), amount), for: ['oldest bill first'] }] })
    }

    const full = people.filter(match => match.strength === 'full')
    if (full.length === 1 || !full.length && people.length === 1) {
      const { payer, strength, said: heard } = (full[0] ?? people[0]), theirs = open().filter(bill => bill.customer === payer.id && !bill.held && bill.issued <= line.date)
      const customer = { id: payer.id, name: payer.name }, found = already(payer.id, [])
      if (found) return found
      const exact = theirs.filter(bill => bill.balance === amount), hinted = exact.filter(bill => short.some(row => row.id === bill.id)), pick = hinted.length === 1 ? hinted : exact
      const because = strength === 'full' ? `The payer is ${payer.name}` : `Only ${payer.name} has ${heard} in its name`
      const others = open().some(bill => bill.customer !== payer.id && bill.balance === amount)
      // Part of a name can be somebody else's, so other words or another bill for the same amount leave it open.
      const stray = strength === 'part' && payerWords(line.text).some(word => ![payer.name, ...payer.also, ...books.work ?? []].some(known => nameWords(known).some(part => part.startsWith(word) || word.startsWith(part))))
      const unsure = strength === 'part' && (others || stray)
      if (pick.length === 1 && !unsure) return result('clear', `${because}, and ${money(amount)} is exactly what ${pick[0].number} owes.`, { ...settle(pick, amount), customer })
      if (pick.length > 1) return result('question', `${because}, and ${pick.length} of its bills are for ${money(amount)}.`, { customer, candidates: pick.slice(0, 5).map(bill => ({ ...settle([bill], amount), for: ['the amount is exactly what is owed', `issued ${bill.issued}, due ${bill.due}`] })) })
      const sets = pick.length ? [] : exactSets(theirs, amount)
      if (sets.length === 1 && !unsure) return result('clear', `${because}, and ${sets[0].map(bill => bill.number).join(' and ')} together are exactly ${money(amount)}.`, { ...settle(sets[0], amount), customer })
      if (strength === 'full' && theirs.length === 1 && amount < theirs[0].balance) return result('clear', `${because}, whose only open bill is ${theirs[0].number}. This is a part payment; ${money(theirs[0].balance - amount)} is still owed.`, { ...settle(theirs, amount), customer })
      const candidates = pick.length ? pick.map(bill => ({ ...settle([bill], amount), for: [because, 'the amount is exactly what is owed'] })) : sets.length ? sets.map(set => ({ ...settle(set, amount), for: ['together these are the exact amount'] })) : fits(bill => bill.customer === payer.id, [because])
      return result('question', unsure ? `${because}, but ${others ? 'another customer owes the same amount' : 'the other words do not match that customer'}.` : !theirs.length ? `${because}, which owes nothing on that date.` : sets.length > 1 ? `${because}, and its bills reach ${money(amount)} in more than one way.` : `${because}, but ${money(amount)} fits none of its ${theirs.length} open bill${theirs.length === 1 ? '' : 's'}.`, { customer, candidates: candidates.length ? candidates : [{ pays: [], left: amount, for: [`keep ${money(amount)} to ${payer.name}’s credit`] }] })
    }
    if (people.length > 1) {
      const ids = new Set(people.map(match => match.payer.id))
      return result('question', `The words fit ${people.length} customers: ${people.slice(0, 4).map(match => match.payer.name).join(', ')}.`, { candidates: fits(bill => ids.has(bill.customer) && bill.balance === amount, ['the name fits']) })
    }
    const exact = open().filter(bill => bill.balance === amount && bill.issued <= line.date), numberedShort = exact.filter(bill => short.some(row => row.id === bill.id))
    if (numberedShort.length === 1 && !numberedShort[0].held && shortNumber(line.text, numberedShort[0].number, false) && short.filter(bill => bill.balance > 0).length === 1) return result('clear', `It gives the end of ${numberedShort[0].number} and pays it exactly.`, { ...settle(numberedShort, amount), customer: { id: numberedShort[0].customer, name: numberedShort[0].customerName } })
    const other = OTHER_MONEY.find(([pattern]) => pattern.test(clean(line.text)))
    if (other && !short.length) return result('not_customer_money', `The words say this is ${other[1]}.`)
    if (short.length) return result('question', 'It may give the end of a bill number, but the name and amount do not settle it.', { candidates: fits(bill => short.some(row => row.id === bill.id), ['the number ends the same']) })
    return exact.length ? result('question', 'Only the amount matches. The words name no customer or bill.', { candidates: fits(bill => exact.includes(bill), []) })
      : result('question', 'No bill, customer or amount matches this money.')
  }

  function outgoing(line: StatementLine, people: Named[], result: (status: Status, why: string, rest?: Partial<Match>) => Match): Match {
    const amount = -line.amount, numbered = bills.find(bill => namesBill(line.text, bill.number))
    const refund = /\b(refund|refunded|reimburse\w*|returned|overpa\w+)\b/.test(clean(line.text)), whole = people.filter(match => match.strength === 'full')
    const customer = numbered ? { id: numbered.customer, name: numbered.customerName } : whole.length === 1 ? { id: whole[0].payer.id, name: whole[0].payer.name } : people.length === 1 && refund ? { id: people[0].payer.id, name: people[0].payer.name } : undefined
    if (!customer) return result('not_customer_money', 'Money out that names no customer or bill.')
    const source = books.received.filter(row => row.customer === customer.id && row.date <= line.date && row.amount >= amount).sort((a, b) => Number(b.amount === amount) - Number(a.amount === amount) || b.date.localeCompare(a.date))[0]
    if (!refund && !numbered && source?.amount !== amount) return result('question', `Money went out to ${customer.name}, and the words do not say it is a refund.`, { customer })
    return result('money_back', `Money back to ${customer.name}${source ? `, who paid ${money(source.amount)} on ${source.date}` : ''}. Nothing is recorded; a person records money back.`, { customer, ...(source ? { payment: source.id } : {}) })
  }

  function answered(line: StatementLine, answer: Answer, result: (status: Status, why: string, rest?: Partial<Match>) => Match): Match {
    const refuse = (why: string) => result('question', `The answer was not used: ${why}`)
    if (answer.notCustomerMoney) return answer.bills?.length || answer.customer ? refuse('it names a customer and also says this is not a customer’s money.') : result('not_customer_money', 'A person said this is not a customer’s money.')
    if (line.amount < 0) return refuse('money out is never recorded as a payment.')
    const chosen: { bill: Bill; amount?: number }[] = []
    for (const row of answer.bills ?? []) {
      const bill = bills.find(bill => bill.number === row.number || bill.id === row.number)
      if (!bill) return refuse(`there is no issued bill ${row.number} in this currency.`)
      if (bill.held) return refuse(`${bill.number}: ${bill.held}.`)
      if (chosen.some(other => other.bill === bill)) return refuse(`${bill.number} is given twice.`)
      if (!bill.balance) return refuse(`${bill.number} is already paid.`)
      if (row.amount !== undefined && (row.amount <= 0 || row.amount > bill.balance)) return refuse(`${bill.number} owes ${money(bill.balance)}.`)
      chosen.push({ bill, amount: row.amount })
    }
    let left = line.amount
    const pays: Pay[] = []
    for (const row of chosen) {
      const amount = row.amount ?? Math.min(left, row.bill.balance)
      if (amount > left || !amount) return refuse(`the bills come to more than ${money(line.amount)}.`)
      left -= amount; pays.push(pay(row.bill, amount))
    }
    const owners = [...new Set(chosen.map(row => row.bill.customer))], id = answer.customer ?? owners[0]
    if (!id || !name.has(id)) return refuse('name a bill, a customer from this tool, or notCustomerMoney.')
    if (answer.customer && owners.some(owner => owner !== answer.customer)) return refuse('a bill belongs to another customer.')
    if (left && owners.length > 1) return refuse(`${money(left)} is left over between ${owners.length} customers. Give each bill its amount.`)
    return result('clear', 'A person chose this.', { pays, left, customer: owners.length > 1 ? undefined : { id, name: name.get(id)! } })
  }

  // Oldest first, so several transfers for one bill each see what is still owed.
  const order = lines.map((line, i) => ({ line, i })).sort((a, b) => a.line.date.localeCompare(b.line.date) || a.i - b.i), out: Match[] = []
  // A person's choice is settled before the rules look at the same bills.
  for (const first of [true, false]) for (const { line, i } of order) if (said.has(line.id) === first) {
    const match = out[i] = decide(line)
    if (match.status === 'clear') for (const row of match.pays) bills.find(bill => bill.id === row.bill)!.balance -= row.amount
  }
  return out.map(match => match.status === 'recorded' && match.payment && !match.customer && payments.has(match.payment) ? { ...match, customer: { id: payments.get(match.payment)!.customer, name: name.get(payments.get(match.payment)!.customer) ?? '' } } : match)
}

/** The plain shape both the read and the record tool return. */
export function matchView(match: Match) {
  const { id: line, row, date, amount, text, status, why, pays, left, customer, candidates, payment } = match
  return { line, row, date, amount, text, status, why, ...(customer ? { customer } : {}), ...(pays.length ? { pays } : {}), ...(left ? { left } : {}), ...(candidates.length ? { candidates } : {}), ...(payment ? { payment } : {}) }
}
