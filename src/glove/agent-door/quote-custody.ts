import { agentErasureStatements, type AgentArtifactMap, type Tombstone } from '../../modules/agent-door/index.ts'

// Every quote preparation is attributed to its native request before the
// shared door can retain a call, approval, review or receipt.
const matchingAudit = `SELECT id FROM agent_door_audit WHERE json_extract(row,'$.tool')='glove.quotes.prepare'
  AND json_extract(row,'$.resource.kind')='enquiry' AND json_extract(row,'$.resource.id') IN (SELECT value FROM json_each(?))`
const match = (sql: string) => ({ sql, params: ['enquiries'] })
const map: AgentArtifactMap = { artifacts: [
  { table: 'agent_door_state', columns: ['id', 'envelope', 'local_document', 'local_revision', 'local_paused', 'decision_lock', 'decision_until'], unrelated: 'Company rules and admission locks carry no quote payload.' },
  { table: 'agent_door_agents', columns: ['id', 'name', 'specialist', 'sponsor', 'sponsor_name', 'revoked', 'window', 'requests', 'tombstone'], unrelated: 'Agent and staff identities are independent of the quoted customer.' },
  { table: 'agent_door_audit', columns: ['sequence', 'id', 'at', 'agent', 'classes', 'row', 'evidence'], match: match(`id IN (${matchingAudit})`) },
  { table: 'agent_door_calls', columns: ['agent', 'key', 'digest', 'decision_id', 'created_at', 'state', 'outcome', 'expires_at'], match: match(`decision_id IN (${matchingAudit})`) },
  { table: 'agent_door_approvals', columns: ['id', 'state', 'saved', 'approvals', 'result', 'version'], match: match(`json_extract(saved,'$.decision_id') IN (${matchingAudit})`) },
  { table: 'agent_door_reviews', columns: ['id', 'state', 'saved', 'marked_by', 'marked_at'], match: match(`json_extract(saved,'$.decision_id') IN (${matchingAudit})`) },
  { table: 'agent_door_events', columns: ['sequence', 'id', 'uri', 'event'], match: match(`json_extract(event,'$.decision_id') IN (${matchingAudit})`) },
  { table: 'agent_door_usage', columns: ['decision_id', 'at', 'seed', 'specialist', 'agent', 'classes'], unrelated: 'Quote facts contain only the number of drafts.' },
  { table: 'agent_door_relay', columns: ['sequence', 'decision_id', 'business'], unrelated: 'Only independent decision and Business IDs.' },
  { table: 'agent_door_replay_aliases', columns: ['agent', 'alias', 'call_id', 'tombstone'], unrelated: 'Installation-private digests route erased replays to their tombstones.' },
  { table: 'agent_door_retired_refs', columns: ['digest', 'marker'], unrelated: 'Only retired operator policy references.' },
] }

export function quoteErasureStatements(db: D1Database, enquiries: string[], secret: string, tombstone: Tombstone) {
  if (!enquiries.length) return []
  // Native privacy.erase already includes the portability checkpoint once.
  return agentErasureStatements({ db, map, subject: { enquiries: JSON.stringify(enquiries) }, secret, tombstone, async checkpoint() { return [] } })
}

export async function quoteErasureFence(db: D1Database, name: string, args: Record<string, unknown>) {
  if (name !== 'glove.quotes.prepare' || typeof args.enquiryId !== 'string') return false
  return !!await db.prepare(`SELECT 1 FROM glove_records request JOIN glove_records customer
    ON customer.kind='customers' AND customer.id=json_extract(request.data,'$.customerId')
    WHERE request.kind='enquiries' AND request.id=? AND json_extract(customer.data,'$.erasedAt') IS NOT NULL`).bind(args.enquiryId).first()
}
