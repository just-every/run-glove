/** DATA-002, DATA-009, DATA-010: provider facts survive even when the originating command loses
 * authority before its final commit. Never put credentials or payloads here. */
export function providerEvent(db: D1Database, e: { id: string; at: string; commandId: string; provider: string; jobId?: string | null; subjectKind: string; subjectId: string; kind: string; summary: string; data: unknown; recipientGuard?: string; system?: true }) {
  const role = e.system ? 'system' : 'provider'
  return db.prepare("INSERT INTO glove_events(id,sequence,at,actor_id,actor_name,actor_role,command_id,job_id,subject_kind,subject_id,kind,summary,data) SELECT ?,(SELECT COALESCE(MAX(sequence),0)+1 FROM glove_events),?,?,?,?,?,?,?,?,?,?,? WHERE ?=0 OR EXISTS(SELECT 1 FROM glove_records WHERE kind='messages' AND id=? AND json_extract(data,'$.to')=?) ON CONFLICT(id) DO NOTHING")
    .bind(e.id, e.at, `${role}:${e.provider}`, e.provider, role, e.commandId, e.jobId ?? null, e.subjectKind, e.subjectId, e.kind, e.summary, JSON.stringify(e.data), e.recipientGuard === undefined ? 0 : 1, e.subjectId, e.recipientGuard ?? '')
}

import { collections, itself, type Collection, type Context, type State, type TimelineEvent } from './model'

export type RecordChange = { kind: Collection; id: string; fromVersion: number | null; toVersion: number | null; fields: string[] }

/** Field names and record versions explain a change without copying private values. */
export function recordChanges(before: State, after: State) {
  return collections.flatMap(kind => {
    const old = new Map(before[kind].map(r => [r.id, r])), next = new Map(after[kind].map(r => [r.id, r]))
    return [...new Set([...old.keys(), ...next.keys()])].flatMap(id => {
      const a = old.get(id), b = next.get(id)
      const fields = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter(k => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]))
      return fields.length ? [{ kind, id, fromVersion: a?.version ?? null, toVersion: b?.version ?? null, fields }] : []
    })
  })
}

/**
 * Which event tells of each changed record. The first event of whoever sent the command tells of what the command
 * changed. What Glove changed by itself is told by Glove's own events, a round's or a quote's by the one about it, so
 * that nobody's event lists the records of a customer they did not work for.
 */
export function changesByEvent(c: Context, before: State): Map<TimelineEvent, RecordChange[]> {
  const told = new Map<TimelineEvent, RecordChange[]>(), own = c.events.filter(e => e.actor.id === itself.id)
  const first = c.events.find(e => e.actor.id !== itself.id) ?? c.events[0], from = c.automaticFrom ?? new Map()
  const tell = (e: TimelineEvent, changes: RecordChange[]) => { told.set(e, [...told.get(e) ?? [], ...changes]) }
  tell(first, [])
  for (const change of recordChanges(before, c.s)) {
    const key = `${change.kind}:${change.id}`
    if (!own.length || !from.has(key)) { tell(first, [change]); continue }
    const only = (rows: State[Collection]) => ({ ...Object.fromEntries(collections.map(kind => [kind, []])), [change.kind]: rows }) as unknown as State
    const old = before[change.kind].filter(r => r.id === change.id), between = from.get(key), now = c.s[change.kind].filter(r => r.id === change.id)
    const about = own.find(e => e.subjectId === change.id) ?? own.find(e => e.jobId && e.jobId === (change.kind === 'jobs' ? change.id : now[0]?.jobId)) ?? own[0]
    tell(first, recordChanges(only(old), only(between ? [between] : [])))
    tell(about, recordChanges(only(between ? [between] : []), only(now)))
  }
  return told
}

/** Two changes to one record in a command read as one: the first starting version, the last ending version, every field either touched. */
export function mergeChanges(first: RecordChange[], second: RecordChange[]): RecordChange[] {
  const merged = new Map<string, RecordChange>()
  for (const change of [...first, ...second]) {
    const key = `${change.kind}:${change.id}`, seen = merged.get(key)
    merged.set(key, seen ? { ...seen, toVersion: change.toVersion, fields: [...new Set([...seen.fields, ...change.fields])] } : change)
  }
  return [...merged.values()]
}
