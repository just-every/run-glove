import type { TimelineEvent } from '../model'

export const unbilledJobUri = 'glove://unbilled-jobs/'

export type JobCompletionHandoff = {
  id: string
  type: 'job.completed'
  uri: string
  jobId: string
  at: string
  actor: { kind: 'business' }
}

/** Publish the native completion and its MCP handoff in the same D1 batch. */
export function completionHandoff(db: D1Database, event: TimelineEvent, at: string) {
  if (event.kind !== 'job.completed' || !event.jobId) return null
  const handoff: JobCompletionHandoff = {
    id: event.id, type: 'job.completed', uri: unbilledJobUri + event.jobId, jobId: event.jobId, at, actor: { kind: 'business' },
  }
  return db.prepare('INSERT INTO agent_door_events(id,uri,event) VALUES(?,?,?)').bind(handoff.id, handoff.uri, JSON.stringify(handoff))
}
