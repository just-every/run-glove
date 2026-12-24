import { groupBy, type Row, type State } from './model'

/** Marked done at the office: who said so, then what they wrote about it, if anything. */
const officeWords = ({ office, summary }: Row) => {
  const said = office && `Marked done at the office by ${office.name}`
  return !office || summary === said ? summary : `${said}: ${summary}`
}

/** What the crew wrote on the finished visits each invoice bills, by invoice, for whoever checks and
 * sends it, until the customer has been emailed that invoice. It is read from the visits for the
 * desk's and the agent's state only and never stored on the invoice, so it cannot reach the
 * customer's document, email or hub, or the accounting export. */
export function crewNotes(s: State) {
  const emailed = new Set(s.messages.filter(m => m.kind === 'invoice').map(m => m.subjectId))
  const visits = groupBy(s.visits.filter(v => v.status === 'completed' && !v.erasedAt && v.completion), v => v.jobId)
  const captures = groupBy(s.captures, x => x.visitId)
  const notesOf = (visit: Row): string[] => {
    const mine = captures.get(visit.id) ?? []
    return [
      ...mine.filter(x => x.kind === 'checklist' && x.result === 'not applicable').map(x => `Not done: ${x.label}${x.note ? ` (${x.note})` : ''}`),
      ...(visit.completion.unrecorded ? [`Checklist not recorded: ${visit.completion.unrecorded.join(', ')} (${visit.completion.reason})`] : []),
      officeWords(visit.completion), visit.completion.findings, ...mine.filter(x => x.kind === 'note').map(x => x.text),
    ].filter(Boolean)
  }
  return Object.fromEntries(s.invoices.filter(i => !i.erasedAt && !i.openingBalance && !emailed.has(i.id)).flatMap(invoice => {
    const { visitId, periodStart, periodEnd } = invoice.recurring ?? {}
    const rows = (visits.get(invoice.jobId) ?? [])
      .filter(v => (!visitId || v.id === visitId) && (!periodEnd || v.local.date >= periodStart && v.local.date <= periodEnd))
      .map(v => ({ visitId: v.id as string, date: v.local.date as string, notes: notesOf(v) })).filter(x => x.notes.length)
    return rows.length ? [[invoice.id as string, rows] as const] : []
  }))
}
