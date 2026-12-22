import { allow } from '../access'
import { bump, event, expectVersion, fail, find, newId, oneOf, text } from '../model'
import type { Handler } from './types'

// COMM-029: a complaint, a redo or a dispute a customer raised stays on their
// record until a person at the desk settles it. An agent may note one, never
// settle it. The connected review tool learns only that something is open.

export const problemKinds = ['complaint', 'redo', 'dispute'] as const

export const problems: Handler = async (c, type, p) => {
  if (type !== 'customer.problem' && type !== 'customer.problemClose') return undefined
  allow(c.actor, type)
  const customer = find(c.s, 'customers', p.customerId)
  if (customer.erasedAt || customer.mergedInto) fail('CUSTOMER', 'Choose a current customer.')
  expectVersion(customer, p.version)
  const by = { id: c.actor.id, name: c.actor.name, role: c.actor.role }, list = customer.problems ?? []
  if (type === 'customer.problem') {
    const kind = oneOf(p.kind, problemKinds, 'kind'), job = p.jobId === undefined || p.jobId === null || p.jobId === '' ? null : find(c.s, 'jobs', p.jobId)
    if (job && job.customerId !== customer.id) fail('JOB', 'That job belongs to another customer.')
    const problem = { id: newId(), kind, jobId: job?.id ?? null, note: text(p.note, 'note', { max: 1000 }), openedAt: c.now, openedBy: by }
    event(c, { jobId: job?.id ?? null, subjectKind: 'customer', subjectId: customer.id, kind: 'customer.problemOpened', summary: `${c.actor.name} noted a ${kind}${job ? ` about ${job.number}` : ''}`, data: { problemId: problem.id, kind } })
    return bump(c.s, 'customers', customer, { problems: [...list, problem] })
  }
  const open = list.find((x: { id: string }) => x.id === p.problemId) ?? fail('NOT_FOUND', 'No such problem on this customer.', null, 404)
  if (open.closedAt) fail('PROBLEM_STATE', 'This problem is already settled.')
  const outcome = text(p.outcome, 'outcome', { max: 1000 })
  event(c, { jobId: open.jobId, subjectKind: 'customer', subjectId: customer.id, kind: 'customer.problemClosed', summary: `${c.actor.name} settled the ${open.kind}`, data: { problemId: open.id, kind: open.kind } })
  return bump(c.s, 'customers', customer, { problems: list.map((x: { id: string }) => x.id === open.id ? { ...x, outcome, closedAt: c.now, closedBy: by } : x) })
}
