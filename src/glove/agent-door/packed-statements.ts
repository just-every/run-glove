// One erasure commits in a single batch of at most 1,000 statements. The agent
// door writes several for each row it redacts, so a customer an agent looked
// after for a year would not fit. Statements with the same SQL become one that
// takes its values from a JSON list.

type Statement = { sql: string; params: unknown[] }
/** D1 takes at most 2 MB in one bound value. */
const BYTES = 1_500_000

const list = '(SELECT value AS packed FROM json_each(?))'
/** The same statement over a list of values, or null for a shape this does not know. */
function overList(sql: string): string | null {
  let n = 0
  const values = sql.replace(/\?/g, () => `json_extract(packed,'$[${n++}]')`)
  if (/^SELECT CASE WHEN EXISTS\(.*\) THEN 1 ELSE .* END$/.test(sql)) return `${values} FROM ${list}`
  const update = /^(UPDATE "\w+" SET .*)( WHERE rowid=json_extract\(packed,'\$\[\d+\]'\))$/.exec(values)
  if (update) return `${update[1]} FROM ${list}${update[2]}`
  const insert = /^(INSERT INTO [\w(),]+) VALUES\((.*)\)( ON CONFLICT\([\w,]+\) DO NOTHING)$/.exec(values)
  if (insert) return `${insert[1]} SELECT ${insert[2]} FROM ${list} WHERE true${insert[3]}`
  const remove = /^DELETE FROM (\w+) WHERE rowid=\? AND expires_at<=\?$/.exec(sql)
  if (remove) return `DELETE FROM ${remove[1]} WHERE rowid IN (SELECT json_extract(packed,'$[0]') FROM ${list} WHERE expires_at<=json_extract(packed,'$[1]'))`
  return null
}

/** Each group keeps the place of its first statement; the door's rows do not depend on each other. */
export function packed(statements: Statement[]): Statement[] {
  const groups = new Map<string, Statement[]>()
  for (const statement of statements) { const group = groups.get(statement.sql); if (group) group.push(statement); else groups.set(statement.sql, [statement]) }
  return [...groups.values()].flatMap(group => {
    const sql = group.length > 1 ? overList(group[0].sql) : null
    if (!sql) return group
    const parts: string[][] = [[]]
    let size = 0
    for (const { params } of group) {
      const row = JSON.stringify(params), bytes = new TextEncoder().encode(row).length + 1
      if (size + bytes > BYTES && parts.at(-1)!.length) { parts.push([]); size = 0 }
      parts.at(-1)!.push(row); size += bytes
    }
    return parts.map(part => ({ sql, params: [`[${part.join(',')}]`] }))
  })
}
