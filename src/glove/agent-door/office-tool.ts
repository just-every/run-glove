import { ToolRefusal, type ApprovalSummary, type ClassAndFacts, type ClassId, type JsonSchemaObject } from '../../modules/agent-door/index.ts'
import type { Bindings } from '../../auth.server'
import type { Proposed } from '../api'
import type { Collection, Row, State } from '../model'
import type { Delivery, First, Repeat, Standing } from './repeats'

// What one office tool says about itself, and the words its schema and its
// checks are written in. office.ts runs them all the same way.

export type Args = Record<string, any>
export type Effect = { classes: ClassAndFacts[]; summary: ApprovalSummary }
export type Office = {
  name: string; title: string; description: string; clauses: string[]; classes: ClassId[]; schema: JsonSchemaObject
  /** The record a call changes, or null when it makes a new one. */
  record: (args: Args) => [Collection, string] | null
  command: (args: Args, s: State) => { type: string; payload: Args }
  /** The command also looks at how emails went. */
  deliveries?: true
  effect: (args: Args, proposed: Proposed) => Effect
  /** Advice shown under the effect to whoever approves it. It decides nothing. */
  notes?: (args: Args, s: State) => string[]
  /** The same payment or email already in the records, made under another key. */
  repeated?: (args: Args, s: State, delivery: Delivery) => Repeat | undefined
  /** Where the work of an earlier call under this same key stands now. */
  standing?: (args: Args, s: State, first: First, delivery: Delivery) => Standing | undefined
  /** The record the answer shows, when it is not the command's own result. */
  answer?: (args: Args, result: Row) => [Collection, string]
  /** What the answer says beside the record, from the saved records. */
  more?: (result: Row, saved: State, env: Bindings) => Promise<Row>
  /** What an agent does about a refusal of the command, by its code. */
  next?: Record<string, string>
}

export const string = (max = 200) => ({ type: 'string', minLength: 1, maxLength: max }), free = (max = 200) => ({ type: 'string', maxLength: max })
export const flag = { type: 'boolean' }, clock = { type: 'string', pattern: '^\\d{2}:\\d{2}$' }
export const oneOf = (...values: string[]) => ({ type: 'string', enum: values })
export const many = (items: unknown, maxItems = 100) => ({ type: 'array', maxItems, items })
export const object = (properties: Record<string, unknown>, required: string[] = []): JsonSchemaObject => ({ type: 'object', properties: properties as JsonSchemaObject['properties'], required, additionalProperties: false })

export const standard = (): ClassAndFacts => ({ class: 'standard', facts: { measure: 1 } })
export const row = (s: State, kind: Collection, id: string) => s[kind].find(item => item.id === id)
export const known = (s: State, kind: Collection, id: string) => row(s, kind, id) ?? missing()
const missing = (): never => { throw new ToolRefusal('not_found', 'No such record for you.', { next: 'Read it again for its current id.' }) }
export const version = (s: State, kind: Collection, id: string) => known(s, kind, id).version
export const customer = (s: State, id: string | undefined) => { const item = s.customers.find(entry => entry.id === id); return item ? { id: item.id, name: item.name } : {} }
export const facts = (...lines: (string | null | undefined | false)[]) => lines.filter((entry): entry is string => !!entry)
