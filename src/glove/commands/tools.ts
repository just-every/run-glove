import { allow } from '../access'
import { business, event, fail, newId, oneOf } from '../model'
import { newSecret } from '../tool-links'
import { websitePath } from '../website-link'
import type { Handler } from './types'

// BOOK-018: the owner connects the company's website. The signing secret is
// made here, shown once in this response and stored sealed; connecting again
// makes a new one and the earlier one stops working at once.

export const tools: Handler = async (c, type, p) => {
  if (type !== 'tool.connect') return undefined
  allow(c.actor, type)
  const tool = oneOf(p.tool, ['website'] as const, 'tool'), b = business(c.s)
  if (p.disconnect === true) {
    c.sql.push({ sql: 'DELETE FROM glove_tool_links WHERE tool=?', params: [tool] })
    event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'tool.disconnected', summary: `${c.actor.name} disconnected the website; its requests are no longer accepted`, data: { tool } })
    return { tool, connected: false }
  }
  const secret = newSecret(), sealed = await (c.seal ?? fail('TOOL', 'Connect a tool from this installation.'))(secret)
  c.sql.push({ sql: 'INSERT INTO glove_tool_links(tool,connection,address,secret,since,connected_at,set_by) VALUES(?,?,?,?,?,?,?) ON CONFLICT(tool) DO UPDATE SET connection=excluded.connection,secret=excluded.secret,since=excluded.since,connected_at=excluded.connected_at,set_by=excluded.set_by', params: [tool, newId(), null, sealed, c.now, c.now, c.actor.name] })
  event(c, { jobId: null, subjectKind: 'business', subjectId: b.id, kind: 'tool.connected', summary: `${c.actor.name} connected the website; its signed requests land as customers and requests`, data: { tool } })
  c.reveal = { secret }
  return { tool, connected: true, address: `${c.origin}${websitePath}` }
}
