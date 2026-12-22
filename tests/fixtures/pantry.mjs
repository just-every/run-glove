/** A small Pantry at the network edge. It keeps the public sales ledger contract: it records each
 * entry once, in order, and refuses what real books could not take. No Glove decision is faked. */
export function pantryEdge({ origin = 'https://pantry.example.test', token = null, currency = 'NZD', booksStart = '2026-11-01',
  incomeAccounts = [{ id: 'inc-1', code: '200', name: 'Sales' }], bankAccounts = [{ id: 'bank-1', code: '090', name: 'Bank' }],
  taxCodes = [['GST', 'standard', '15'], ['GST', 'zero', '0']].map(([name, treatment, rate], i) => ({ id: `tax-${i}`, country: 'NZ', name, treatment, rate })) } = {}) {
  const books = new Map(), bills = new Map(), money = new Map()
  const refuse = (code, message = code) => ({ status: 'refused', code, message, next: 'Follow the message.' })
  const facts = e => JSON.stringify([e.kind, e.date, e.currency, e.customer.id, e.number, e.kind === 'refund' ? null : e.invoice, e.of, e.total ?? e.amount, e.reference, e.lines?.map(l => [l.net, l.tax]), e.applied])
  const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0)
  const whole = n => Number.isSafeInteger(n) && n > 0

  function put(source, applied) {
    if (new Set(applied.map(a => a.invoice)).size !== applied.length) return refuse('invalid_entry', 'Name each invoice once')
    for (const a of applied) {
      if (!bills.has(a.invoice)) return refuse('waits_for', a.invoice)
      if (!whole(a.amount) || a.amount > bills.get(a.invoice).open) return refuse('invalid_entry', 'More than the invoice still owes')
    }
    if (sum(applied, 'amount') > source.left) return refuse('invalid_entry', 'More than is on account')
    for (const a of applied) { bills.get(a.invoice).open -= a.amount; source.left -= a.amount; source.used += a.amount }
  }
  const kinds = {
    invoice(e) { bills.set(e.id, { open: e.total, credited: 0, total: e.total }) },
    credit(e) {
      const bill = bills.get(e.invoice)
      if (!bill) return refuse('waits_for', e.invoice)
      if (bill.credited + e.total > bill.total) return refuse('invalid_entry', 'More than the invoice was for')
      const used = Math.min(bill.open, e.total)
      bill.credited += e.total; bill.open -= used
      money.set(e.id, { left: e.total - used, used: 0, bill: null })
    },
    payment(e) {
      if (!whole(e.amount) || !e.reference || e.reference.length > 80) return refuse('invalid_entry', 'Amount and reference')
      const source = { left: e.amount, used: 0 }, problem = put(source, e.applied)
      if (!problem) money.set(e.id, source)
      return problem
    },
    application(e) { return !money.has(e.of) ? refuse('waits_for', e.of) : !e.applied.length ? refuse('invalid_entry') : put(money.get(e.of), e.applied) },
    refund(e) {
      const source = money.get(e.of)
      if (!source) return refuse('waits_for', e.of)
      if (!whole(e.amount) || e.amount > source.left + source.used) return refuse('invalid_entry', 'More than was received')
      const back = Math.max(0, e.amount - source.left)
      if (back && !bills.has(e.invoice)) return refuse('invalid_entry', 'Name the invoice that is owed again')
      source.left -= e.amount - back; source.used -= back
      if (back) bills.get(e.invoice).open += back
    },
  }
  function record(e, accounts, lateOn) {
    if (books.has(e.id)) return books.get(e.id).facts === facts(e) ? { status: 'already' } : refuse('changed')
    if (!kinds[e.kind]) return refuse('not_supported')
    if (e.currency !== currency) return refuse('other_currency')
    if (e.date < booksStart) return refuse('before_books')
    const closed = edge.closedMonths.includes(e.date.slice(0, 7))
    if (closed && !lateOn) return refuse('month_closed')
    if (e.lines) {
      if (!accounts.income && incomeAccounts.length !== 1) return refuse('choose_account')
      if (!e.lines.every(l => whole(l.net)) || e.total !== e.lines.reduce((n, l) => n + l.net + (l.tax?.amount ?? 0), 0) || !e.number || e.number.length > 40) return refuse('invalid_entry', 'Lines do not add up')
      for (const { net, tax } of e.lines) if (tax) {
        if (!taxCodes.some(c => ['country', 'name', 'treatment', 'rate'].every(k => c[k] === tax[k]))) return refuse('tax_code_missing')
        if (Math.abs(tax.amount - net * Number(tax.rate) / 100) > 5) return refuse('tax_differs')
      }
    }
    const problem = kinds[e.kind](e)
    if (problem) return problem
    books.set(e.id, { facts: facts(e), entry: e, late: closed })
    return { status: 'recorded', ...(closed ? { recordedOn: lateOn } : {}) }
  }
  const effect = e => e.kind === 'invoice' ? e.total : e.kind === 'credit' ? -e.total : e.kind === 'payment' ? -e.amount : e.kind === 'application' ? 0 : e.amount
  function standing(e) { const kept = books.get(e.id); return !kept ? 'missing' : kept.facts !== facts(e) ? 'changed' : kept.late ? 'late' : 'recorded' }
  function compare(body) {
    const kept = [...books.values()].map(b => b.entry).filter(e => e.date <= body.to), inPeriod = list => list.filter(e => e.date >= body.from)
    const sales = (list, key) => inPeriod(list).filter(e => e.lines).reduce((n, e) => n + (e.kind === 'credit' ? -1 : 1) * e.lines.reduce((m, l) => m + (key === 'net' ? l.net : l.tax?.amount ?? 0), 0), 0)
    const cash = list => inPeriod(list).reduce((n, e) => n + (e.kind === 'payment' ? e.amount : e.kind === 'refund' ? -e.amount : 0), 0)
    const figure = (tool, pantry) => ({ tool, pantry, elsewhere: 0, difference: tool - pantry })
    const owed = figure(body.figures.customersOwe, kept.reduce((n, e) => n + effect(e), 0))
    owed.difference -= body.figures.customersOweBefore
    const figures = { customersOwe: owed, taxOnSales: figure(sales(body.entries, 'tax'), sales(kept, 'tax')), sales: figure(sales(body.entries, 'net'), sales(kept, 'net')), money: figure(cash(body.entries), cash(kept)) }
    const differences = body.entries.map(e => [e, e.kind === 'other' ? 'not_sent' : standing(e)]).filter(([, problem]) => problem !== 'recorded')
      .map(([e, problem]) => ({ problem, id: e.id, kind: e.kind, date: e.date, number: e.number ?? null, customer: e.customer.name, amount: e.total ?? e.amount ?? 0, message: problem }))
    if (body.entries.reduce((n, e) => n + effect(e), 0) !== body.figures.customersOwe - body.figures.customersOweBefore) differences.push({ problem: 'figures_differ', id: null, kind: null, date: null, number: null, customer: null, amount: 0, message: 'The tool’s own figure is not what its entries add up to.' })
    return { agrees: !differences.length && Object.values(figures).every(f => !f.difference), figures, differences, elsewhere: [], elsewhereCount: 0 }
  }
  const edge = {
    books, openOn: id => bills.get(id)?.open, calls: [], closedMonths: [], loseAnswer: false, beforeRecord: null, older: false,
    async answer(request) {
      const url = new URL(request.url)
      if (url.origin !== origin) return null
      const path = url.pathname.replace('/api/pantry/integration/v1/', ''), body = request.method === 'POST' ? await request.json() : null
      this.calls.push({ method: request.method, path, body, authorization: request.headers.get('authorization') })
      if (token && request.headers.get('authorization') !== `Bearer ${token}`) return Response.json({ error: 'Unauthorized' }, { status: 401 })
      if (this.older) return new Response('404 Not Found', { status: 404 }) // a Pantry from before the sales ledger
      if (!body) return Response.json({ currency, booksStart, closedMonths: this.closedMonths, incomeAccounts, bankAccounts, badDebtAccounts: [], taxCodes })
      if (body.shape !== 'sales-ledger/1' || body.source !== 'glove') return Response.json({ error: 'Shape or source' }, { status: 400 })
      if (path === 'sales-ledger/check') return Response.json(body.to ? compare(body) : { results: body.entries.map(e => ({ id: e.id, status: standing(e) })) })
      if (body.entries.length > 20 || body.startedBy !== 'agent') return Response.json({ error: 'At most 20 entries' }, { status: 400 })
      await this.beforeRecord?.()
      const results = body.entries.map(e => ({ id: e.id, ...record(e, body.accounts, body.recordLateOn) }))
      if (this.loseAnswer) { this.loseAnswer = false; return new Response(null, { status: 502 }) }
      return Response.json({ results })
    },
  }
  return edge
}
