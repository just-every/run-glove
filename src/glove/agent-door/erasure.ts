import type { Bindings } from '../../auth.server'
import { agentErasureStatements, type AgentArtifactMap } from '../../modules/agent-door/index.ts'
import { collections } from '../model'

/** One erased customer as the native erasure selects it: every record id it owns, and its test for their personal values. */
export type ErasedSubject = { ids: string[]; matches: (value: unknown) => boolean; receiptId: string; at: string }

// The text of each table that can hold a customer's work: arguments, results, summaries, targets, facts and event addresses.
const custody = {
  agent_door_audit: { columns: ['sequence', 'id', 'at', 'agent', 'classes', 'row', 'evidence'], text: "row||coalesce(evidence,'')", id: 'id' },
  agent_door_calls: { columns: ['agent', 'key', 'digest', 'decision_id', 'created_at', 'state', 'outcome', 'expires_at'], text: "key||coalesce(outcome,'')", id: 'decision_id' },
  agent_door_approvals: { columns: ['id', 'state', 'saved', 'approvals', 'result', 'version'], text: "saved||coalesce(result,'')", id: 'id' },
  agent_door_reviews: { columns: ['id', 'state', 'saved', 'marked_by', 'marked_at'], text: 'saved', id: 'id' },
  agent_door_events: { columns: ['sequence', 'id', 'uri', 'event'], text: 'uri||event', id: 'id' },
  agent_door_usage: { columns: ['decision_id', 'at', 'seed', 'specialist', 'agent', 'classes'], text: 'classes', id: 'decision_id' },
}
const tables = Object.keys(custody) as (keyof typeof custody)[]

/** Every installed agent table: what follows a customer out, and why the rest does not. */
export const agentArtifacts: AgentArtifactMap = { artifacts: [
  ...tables.map(table => ({ table, columns: custody[table].columns,
    // The rows chosen when the erasure was prepared, and any that name one of its records by the time it commits.
    match: { sql: `(rowid IN (SELECT value FROM json_each(?)) OR EXISTS(SELECT 1 FROM json_each(?) AS subject WHERE instr(${custody[table].text},subject.value)>0))`, params: [table, 'ids'] } })),
  { table: 'agent_door_state', columns: ['id', 'envelope', 'local_document', 'local_revision', 'local_paused', 'decision_lock', 'decision_until'], unrelated: 'Company policy and Pause name staff roles, never customers.' },
  { table: 'agent_door_agents', columns: ['id', 'name', 'specialist', 'sponsor', 'sponsor_name', 'revoked', 'window', 'requests', 'tombstone'], unrelated: 'Agents and the staff who sponsor them.' },
  { table: 'agent_door_replay_aliases', columns: ['agent', 'alias', 'call_id', 'tombstone'], unrelated: 'Keyed digests written by erasure itself.' },
  { table: 'agent_door_relay', columns: ['sequence', 'decision_id', 'business'], unrelated: 'Decision identities only; the relayed row is read from the redacted audit.' },
  { table: 'agent_door_retired_refs', columns: ['digest', 'marker'], unrelated: 'Value-free digests of retired staff references.' },
  { table: 'agent_door_installer_grants', columns: ['id', 'token_hash', 'request_jti', 'kid', 'agent', 'agent_name', 'job', 'scopes', 'sponsor', 'issued_at', 'expires_at', 'revoked_at', 'revoked_by', 'revoked_person'], unrelated: 'Installation authority; no customer record.' },
  { table: 'agent_door_access_revocations', columns: ['issuer', 'origin', 'business', 'installation_id', 'token_id', 'token_exp'], unrelated: 'Withdrawn access tokens.' },
] }

const identities = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

/** Statements for the native erasure's own batch: every call, approval, review, audit row and event about the customer. */
export async function eraseAgentWork(env: Pick<Bindings, 'DB' | 'SESSION_SECRET'>, { ids, matches, receiptId, at }: ErasedSubject) {
  const kept = (await Promise.all(tables.map(async table => (await env.DB.prepare(`SELECT rowid AS row_id,${custody[table].id} AS id,${custody[table].text} AS body FROM ${table}`).all<{ row_id: number; id: string; body: string }>()).results.map(row => ({ ...row, table }))))).flat()
  // An approval, its execution, its answer and its usage share decision identities, not always the customer's own.
  const chosen = new Set(kept.filter(row => matches(row.body))), decisions = new Set<string>()
  for (let size = -1; size !== chosen.size;) {
    size = chosen.size
    for (const row of chosen) {
      decisions.add(row.id)
      if (row.table === 'agent_door_audit' || row.table === 'agent_door_approvals') for (const key of ['decision_id', 'operation_id']) {
        const value = new RegExp(`"${key}":"([^"]+)"`).exec(row.body)?.[1]
        if (value) decisions.add(value)
      }
    }
    for (const row of kept) if (decisions.has(row.id) || row.body.match(identities)?.some(id => decisions.has(id))) chosen.add(row)
  }
  const subject = { ids: JSON.stringify(ids), ...Object.fromEntries(tables.map(table => [table, JSON.stringify([...chosen].filter(row => row.table === table).map(row => row.row_id))])) }
  const statements = await agentErasureStatements({ db: env.DB, map: agentArtifacts, subject, secret: env.SESSION_SECRET, tombstone: { erasure_id: receiptId, at },
    // privacy.erase already ends its batch with the portability redaction checkpoint.
    checkpoint: async () => [] })
  return statements.map((statement: any) => ({ sql: statement.statement as string, params: statement.params as unknown[] }))
}

/** A call that names an erased record waits for nothing: it is refused before its arguments are kept. */
export async function namesErased(db: D1Database, args: Record<string, unknown>) {
  const named = Object.entries(args).flatMap(([key, value]) => /(^i|I)d$/.test(key) && typeof value === 'string' ? [value] : [])
  if (!named.length) return false
  return !!await db.prepare(`SELECT 1 FROM glove_records WHERE kind IN (SELECT value FROM json_each(?)) AND id IN (SELECT value FROM json_each(?)) AND json_extract(data,'$.erasedAt') IS NOT NULL`).bind(JSON.stringify(collections), JSON.stringify(named)).first()
}
