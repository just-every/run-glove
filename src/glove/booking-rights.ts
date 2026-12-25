import type { Row } from './model'

/** GLOVE-05: the Office role books only the visits a customer's agreement includes; a dispatcher or the owner books every other job. */
export const mayBookJob = (role: string, agreements: Row[], job: Row) => role !== 'office'
  || agreements.some(a => a.id === job.agreementId && a.customerId === job.customerId && (a.siteId === job.siteId || (a.siteIds ?? []).includes(job.siteId)))
