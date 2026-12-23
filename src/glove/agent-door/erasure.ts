import type { Bindings } from '../../auth.server'
import { agentErasureStatements, type AgentArtifactMap } from '../../modules/agent-door/index.ts'
import { collections } from '../model'
import { packed } from './packed-statements'

/** One erased customer as the native erasure selects it: every record id it owns, and its test for their personal values. */
export type ErasedSubject = { ids: string[]; matches: (value: unknown) => boolean; receiptId: string; at: string }

// The text of each table that can hold a customer's work: arguments, results, summaries, targets and event addresses.
// The audit's evidence is left out: it holds the policy and the day's sums, and is cleared with its row.
// An open row can still be given its answer while an erasure is being prepared.
const custody = {
  agent_door_audit: { columns: ['sequence', 'id', 'at', 'agent', 'classes', 'row', 'evidence'], text: 'row', id: 'id', open: `instr(row,'"outcome":"running"')>0`, page: 1000 },
  agent_door_calls: { columns: ['agent', 'key', 'digest', 'decision_id', 'created_at', 'state', 'outcome', 'expires_at'], text: "key||coalesce(outcome,'')", id: 'decision_id', open: "state<>'done'", page: 100 },
  agent_door_approvals: { columns: ['id', 'state', 'saved', 'approvals', 'result', 'version'], text: "saved||coalesce(result,'')", id: 'id', open: 'result IS NULL', page: 100 },
  agent_door_reviews: { columns: ['id', 'state', 'saved', 'marked_by', 'marked_at', 'version'], text: 'saved', id: 'id', open: '0', page: 500 },
  agent_door_events: { columns: ['sequence', 'id', 'uri', 'event'], text: 'uri||event', id: 'id', open: '0', page: 1000 },
}
type Table = keyof typeof custody
const tables = Object.keys(custody) as Table[]

/** Every installed agent table: what follows a customer out, and why the rest does not. */
export const agentArtifacts: AgentArtifactMap = { artifacts: [
  ...tables.map(table => {
    const names = `EXISTS(SELECT 1 FROM json_each(?) AS subject WHERE instr(${custody[table].text},subject.value)>0)`
    return { table, columns: custody[table].columns,
      // The rows chosen when the erasure was prepared, and any written or answered since that name one of its records.
      // Each part starts from row ids, so checking again as it commits never reads the whole table.
      match: { sql: `(rowid IN (SELECT value FROM json_each(?)) OR (rowid>? AND ${names}) OR (rowid IN (SELECT value FROM json_each(?)) AND ${names}))`, params: [table, `${table}:after`, 'ids', `${table}:open`, 'ids'] } }
  }),
  // Counted facts are amounts and kinds, so these rows are found by the decisions they belong to.
  { table: 'agent_door_usage', columns: ['decision_id', 'at', 'seed', 'specialist', 'agent', 'classes'], match: { sql: 'decision_id IN (SELECT value FROM json_each(?))', params: ['decisions'] } },
  { table: 'agent_door_state', columns: ['id', 'envelope', 'local_document', 'local_revision', 'local_paused', 'decision_lock', 'decision_until'], unrelated: 'Company policy and Pause name staff roles, never customers.' },
  { table: 'agent_door_agents', columns: ['id', 'name', 'specialist', 'sponsor', 'sponsor_name', 'revoked', 'window', 'requests', 'tombstone'], unrelated: 'Agents and the staff who sponsor them.' },
  { table: 'agent_door_replay_aliases', columns: ['agent', 'alias', 'call_id', 'tombstone'], unrelated: 'Keyed digests written by erasure itself.' },
  { table: 'agent_door_relay', columns: ['sequence', 'decision_id', 'business'], unrelated: 'Decision identities only; the relayed row is read from the redacted audit.' },
  { table: 'agent_door_retired_refs', columns: ['digest', 'marker'], unrelated: 'Value-free digests of retired staff references.' },
  { table: 'agent_door_installer_grants', columns: ['id', 'token_hash', 'request_jti', 'kid', 'agent', 'agent_name', 'job', 'scopes', 'sponsor', 'issued_at', 'expires_at', 'revoked_at', 'revoked_by', 'revoked_person'], unrelated: 'Installation authority; no customer record.' },
  { table: 'agent_door_access_revocations', columns: ['issuer', 'origin', 'business', 'installation_id', 'token_id', 'token_exp'], unrelated: 'Withdrawn access tokens.' },
  { table: 'agent_door_standing_approvals', columns: ['id', 'business', 'installation', 'owner', 'native_owner', 'surface', 'rule', 'classes', 'granted_at', 'granted_by_approval', 'revoked_at', 'revoked_by'], unrelated: 'The owner’s lasting choices, such as imports turned off; no customer record.' },
] }

const identities = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
/** A short string of its own: one cut from a row's text would keep that whole text in memory. */
const own = (value: string) => ` ${value}`.slice(1)
type Found = { table: Table; row: number; decisions: string[] }

/** Read one table a page at a time. Only identities stay in memory, never the texts. */
async function scan(db: D1Database, table: Table, matches: ErasedSubject['matches'], mentions: Map<string, Found[]>) {
  const { id, text, open, page } = custody[table], chosen: Found[] = [], unfinished: number[] = []
  const read = db.prepare(`SELECT rowid AS row_id,${id} AS id,${text} AS body,${open} AS open FROM ${table} WHERE rowid>? ORDER BY rowid LIMIT ${page}`)
  let after = 0
  for (let more = true; more;) {
    const rows = (await read.bind(after).all<{ row_id: number; id: string; body: string; open: number }>()).results
    for (const row of rows) {
      const linked = table === 'agent_door_audit' || table === 'agent_door_approvals' ? ['decision_id', 'operation_id'].flatMap(key => new RegExp(`"${key}":"([^"]+)"`).exec(row.body)?.[1] ?? []) : []
      const found = { table, row: row.row_id, decisions: [...new Set([row.id, ...linked])].map(own) }
      for (const value of new Set([row.id, ...row.body.match(identities) ?? []])) {
        const known = mentions.get(value)
        if (known) known.push(found)
        else mentions.set(own(value), [found])
      }
      if (matches(row.body)) chosen.push(found)
      if (row.open) unfinished.push(row.row_id)
    }
    after = rows.at(-1)?.row_id ?? after
    more = rows.length === page
  }
  return { table, chosen, unfinished, after }
}

/** Statements for the native erasure's own batch: every call, approval, review, audit row and event about the customer. */
export async function eraseAgentWork(env: Pick<Bindings, 'DB' | 'SESSION_SECRET'>, { ids, matches, receiptId, at }: ErasedSubject) {
  const mentions = new Map<string, Found[]>(), scans = await Promise.all(tables.map(table => scan(env.DB, table, matches, mentions)))
  // An approval, its execution, its answer and its usage share decision identities, not always the customer's own.
  const chosen = new Set(scans.flatMap(scanned => scanned.chosen)), decisions = new Set<string>()
  for (const found of chosen) for (const decision of found.decisions) if (!decisions.has(decision)) {
    decisions.add(decision)
    for (const linked of mentions.get(decision) ?? []) chosen.add(linked)
  }
  const rows = (table: Table) => [...chosen].filter(found => found.table === table).map(found => found.row)
  const subject = { ids: JSON.stringify(ids), decisions: JSON.stringify([...decisions]), ...Object.fromEntries(scans.flatMap(({ table, unfinished, after }) => [[table, JSON.stringify(rows(table))], [`${table}:after`, after], [`${table}:open`, JSON.stringify(unfinished)]])) }
  const statements = await agentErasureStatements({ db: env.DB, map: agentArtifacts, subject, secret: env.SESSION_SECRET, tombstone: { erasure_id: receiptId, at },
    // privacy.erase already ends its batch with the portability redaction checkpoint.
    checkpoint: async () => [] })
  return packed(statements.map((statement: any) => ({ sql: statement.statement as string, params: statement.params as unknown[] })))
}

/** A call that names an erased record waits for nothing: it is refused before its arguments are kept. */
export async function namesErased(db: D1Database, args: Record<string, unknown>) {
  const named = Object.entries(args).flatMap(([key, value]) => /(^i|I)d$/.test(key) && typeof value === 'string' ? [value] : [])
  if (!named.length) return false
  return !!await db.prepare(`SELECT 1 FROM glove_records WHERE kind IN (SELECT value FROM json_each(?)) AND id IN (SELECT value FROM json_each(?)) AND json_extract(data,'$.erasedAt') IS NOT NULL`).bind(JSON.stringify(collections), JSON.stringify(named)).first()
}
