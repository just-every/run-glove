import type { Bindings } from '../../auth.server'
import { ToolRefusal, type ClassAndFacts, type JsonSchemaObject, type ToolContext, type ToolDefinition } from '../../modules/agent-door/index.ts'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index'
import { allow, authority } from '../access'
import { branchState, inBranch } from '../branch-access'
import { invoices } from '../commands/invoices'
import { business, find, Problem, type Actor, type Context, type Row, type State } from '../model'
import { cents } from '../money'
import { refuseUndoing } from '../movein/kit'
import { commit, load, prepareCommit, saved } from '../storage'
import { nativeActor } from './native'

type Command = 'invoice.prepare' | 'invoice.approve'
type Snapshot = { before: State; actor: Actor; row: Row }

function refusal(cause: unknown): never {
  if (cause instanceof Problem) throw new ToolRefusal(cause.code === 'STALE' || cause.code === 'REVISION' ? 'revision_conflict' : cause.code.toLowerCase())
  throw cause
}

async function snapshot(env: Bindings, command: Command, args: Record<string, unknown>, ctx: ToolContext): Promise<Snapshot> {
  const actor = await nativeActor(env, ctx)
  try {
    allow(actor, command)
    const before = await load(env.DB), scoped = branchState(before, actor)
    const row = command === 'invoice.prepare' ? find(scoped, 'jobs', args.jobId) : find(scoped, 'invoices', args.invoiceId)
    find(scoped, 'customers', row.customerId)
    return { before, actor, row }
  } catch (cause) { return refusal(cause) }
}

// Keep customer names, invoice lines and payment evidence in the native desk.
function invoiceFacts(s: State, invoice: Row) {
  const rev = invoice.revisions.at(-1)
  return { revision: rev.n as number, total: rev.totals.total as string, currency: (rev.totals.currency ?? business(s).currency ?? 'AUD') as string, customerId: invoice.customerId as string }
}

function invoiceResult(s: State, invoice: Row) {
  return { id: invoice.id, number: invoice.number, version: invoice.version, status: invoice.status, ...invoiceFacts(s, invoice) }
}

async function saveInvoice(env: Bindings, command: Command, args: Record<string, unknown>, ctx: ToolContext, { before, row, actor: admitted }: Snapshot) {
  const actor = await nativeActor(env, ctx)
  try {
    allow(actor, command)
    if (JSON.stringify(authority(actor)) !== JSON.stringify(authority(admitted))) throw new ToolRefusal('revision_conflict')
    const commandId = `door-${sha256(canonicalJson({ agent: ctx.agent.id, key: ctx.idempotencyKey }))}`
    const digest = sha256(canonicalJson({ type: command, payload: args }))
    const previous = await saved(env.DB, commandId, digest, actor)
    if (previous) return invoiceResult(before, previous.result as Row)

    const c: Context = { s: structuredClone(before), actor, commandId, now: new Date(ctx.now()).toISOString(), events: [], files: [], sql: [], origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true' }
    const payload = command === 'invoice.prepare' ? args : { ...args, version: row.version }
    const result = await inBranch(c, () => invoices(c, command, payload, env.DB)) as Row
    await refuseUndoing(env.DB, before, c)
    const eventCount = c.events.length
    prepareCommit(c, before)
    if (c.events.length !== eventCount || c.sql.length) throw new ToolRefusal('native_housekeeping_required')
    try { await commit(env.DB, c, before, command, digest, result) }
    catch {
      const replay = await saved(env.DB, commandId, digest, actor)
      if (replay) return invoiceResult(before, replay.result as Row)
      throw new ToolRefusal('revision_conflict')
    }
    return invoiceResult(before, result)
  } catch (cause) { return refusal(cause) }
}

export function invoiceTools(env: Bindings): ToolDefinition[] {
  const specifications = [
    { command: 'invoice.prepare' as const, title: 'Prepare an invoice draft', description: 'Draft an invoice at native prices for a completed job in your scope.', scope: 'invoice:prepare', kind: 'job', classes: ['standard'] as const, required: ['jobId'] },
    { command: 'invoice.approve' as const, title: 'Approve an invoice revision', description: 'Request approval of the exact draft revision under company policy. Supply the invoice version as expected_revision.', scope: 'invoice:approve', kind: 'invoice', classes: ['commitment'] as const, required: ['invoiceId', 'revision'] },
  ]
  const id = { type: 'string', minLength: 1, maxLength: 100 }
  return specifications.map((spec): ToolDefinition => {
    const preparing = spec.command === 'invoice.prepare'
    const properties: JsonSchemaObject['properties'] = preparing ? { jobId: id } : { invoiceId: id, revision: { type: 'integer', minimum: 1 } }
    // This cache belongs to one HTTP request. Approval execution loads and
    // classifies the record again before using the same atomic native commit.
    const admitted = new Map<string, Snapshot>()
    const checked = (ctx: ToolContext) => {
      const value = admitted.get(ctx.operationId)
      if (!value) throw new ToolRefusal('revision_conflict')
      return value
    }
    const resolve = (args: Record<string, unknown>, ctx: ToolContext) => snapshot(env, spec.command, args, ctx)
    return {
      name: `glove.${spec.command}`, title: spec.title, description: spec.description, scope: spec.scope, readOnly: false,
      inputSchema: { type: 'object', properties, required: spec.required, additionalProperties: false },
      outputSchema: { type: 'object' }, classes: [...spec.classes],
      clauses: ['SURFACE-003', 'GLOVE-10', 'BASE-AGENT-006', 'BASE-AGENT-007', 'BASE-AGENT-008'],
      async target(args, ctx) { return { kind: spec.kind, id: (await resolve(args, ctx)).row.id } },
      ...(!preparing ? { async revision(args: Record<string, unknown>, ctx: ToolContext) {
        const value = await resolve(args, ctx)
        admitted.set(ctx.operationId, value)
        return value.row.version
      } } : {}),
      async classify(args, ctx, completed): Promise<ClassAndFacts[]> {
        const value = await resolve(args, ctx)
        if (completed) return [...completed]
        const checkedVersion = admitted.get(ctx.operationId)?.row.version
        if (checkedVersion !== undefined && value.row.version !== checkedVersion) throw new ToolRefusal('revision_conflict')
        admitted.set(ctx.operationId, value)
        if (preparing) return [{ class: 'standard', facts: { measure: 1 } }]
        const { row, before } = value, { revision, total, currency } = invoiceFacts(before, row)
        if (revision !== args.revision) throw new ToolRefusal('revision_conflict')
        if (row.status !== 'draft' || row.openingBalance) throw new ToolRefusal('invoice_state')
        return [{ class: 'commitment', facts: { measure: cents(total, 'total'), currency, counterparty: 'known' } }]
      },
      summary(_args, ctx) {
        const { row, before } = checked(ctx)
        const target = { id: row.id, name: row.number }
        const customer = `Customer ID ${row.customerId}`
        if (preparing) return { target, items: [customer] }
        const { revision, total, currency } = invoiceFacts(before, row)
        return { target, amount: { value: Number(total), currency }, items: [`Invoice revision ${revision}`, `Currency ${currency}`, customer] }
      },
      async run(args, ctx) { return { result: await saveInvoice(env, spec.command, args, ctx, checked(ctx)) } },
    }
  })
}
