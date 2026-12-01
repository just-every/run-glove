import type { Bindings } from '../../auth.server'
import type { ResourceDefinition } from '../../modules/agent-door/index.ts'
import { allow, authority } from '../access'
import { unbilledJobUri } from './completion-event'
import { nativeActor } from './native'

export function unbilledJobResource(env: Bindings): ResourceDefinition {
  return {
    uriTemplate: unbilledJobUri + '{id}',
    name: 'Completed job ready for invoicing',
    description: 'The exact job and its current revision for invoice preparation.',
    scope: 'unbilled-jobs:read',
    classes: ['standard'],
    classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    async read(uri, ctx) {
      const actor = await nativeActor(env, ctx)
      allow(actor, 'invoice.prepare')
      const guard = authority(actor)
      // As in native invoice preparation, older jobs inherit their site's branch.
      // Check eligibility and the captured sponsor authority in the same read.
      const branch = actor.branch ? `AND CASE WHEN json_type(job.data,'$.branchId') IS NOT NULL
        THEN json_extract(job.data,'$.branchId') ELSE json_extract(site.data,'$.branchId') END IS ?
        AND (json_type(job.data,'$.branchId') IS NOT NULL OR site.id IS NOT NULL)` : ''
      const job = await env.DB.prepare(`SELECT job.id AS jobId, job.version
        FROM glove_records job
        LEFT JOIN glove_records site ON site.kind='sites' AND site.id=json_extract(job.data,'$.siteId')
        WHERE job.kind='jobs' AND job.id=? AND json_extract(job.data,'$.status')='completed'
        AND json_extract(job.data,'$.erasedAt') IS NULL AND json_extract(job.data,'$.series.billing') IS NULL
        AND EXISTS(SELECT 1 FROM agent_door_events WHERE uri=?)
        AND NOT EXISTS(SELECT 1 FROM glove_records invoice WHERE invoice.kind='invoices' AND json_extract(invoice.data,'$.jobId')=job.id)
        ${branch} AND (${guard.sql})`)
        .bind(uri.slice(unbilledJobUri.length), uri, ...(actor.branch ? [actor.branch.id] : []), ...guard.params)
        .first<{ jobId: string; version: number }>()
      return job ? { json: job } : null
    },
  }
}
