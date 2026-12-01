import type { Bindings } from '../../auth.server'
import { ToolRefusal, type JsonSchemaObject, type ToolContext, type ToolDefinition } from '../../modules/agent-door/index.ts'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index'
import { allow, authority } from '../access'
import { branchState, inBranch } from '../branch-access'
import { quotes } from '../commands/quotes'
import { collections, fail, find, Problem, type Context, type Row } from '../model'
import { refuseUndoing } from '../movein/kit'
import { commit, load, prepareCommit, saved } from '../storage'
import { nativeActor } from './native'

export const quoteToolName = 'glove.quotes.prepare'
const command = 'quote.draft'
const string = { type: 'string', minLength: 1 }
const text = (maxLength: number) => ({ ...string, maxLength })
const optionalText = (maxLength: number) => ({ type: 'string', maxLength })
const object = (properties: JsonSchemaObject['properties'], required: string[]): JsonSchemaObject => ({ type: 'object', properties, required, additionalProperties: false })
const list = (items: JsonSchemaObject, maxItems: number) => ({ type: 'array', items, minItems: 1, maxItems })
const line = object({ description: text(500), quantity: text(11), unitPrice: text(17), serviceId: string, tax: { type: 'string', enum: ['TAXABLE', 'FREE', 'GST'] } }, ['description', 'quantity', 'unitPrice'])
const discount = { anyOf: [object({ kind: { type: 'string', enum: ['percent', 'amount'] }, value: text(16), reason: text(100) }, ['kind', 'value', 'reason']), { type: 'null' }] }
const input = object({
  enquiryId: string, siteId: string, title: text(200), lines: list(line, 100), discount,
  options: list(object({ name: optionalText(100), lines: list(line, 100), discount }, ['lines']), 5),
  addOns: { type: 'array', items: object({ name: text(100), lines: list(line, 100) }, ['name', 'lines']), maxItems: 10 },
  templateId: string, notes: optionalText(4000), terms: optionalText(4000), validUntil: text(10),
}, ['enquiryId', 'title'])

const pricedOption = object({ id: string, lineTotals: { type: 'array', items: string }, subtotal: string, tax: string, total: string }, ['id', 'lineTotals', 'subtotal', 'tax', 'total'])
const output = object({ quoteId: string, revision: { type: 'integer' }, status: { type: 'string', enum: ['draft'] }, currency: { type: 'string', enum: ['USD', 'AUD'] },
  options: list(pricedOption, 5), addOns: { type: 'array', items: pricedOption },
}, ['quoteId', 'revision', 'status', 'currency', 'options', 'addOns'])

function pricedDraft(quote: Row) {
  const revision = quote.revisions[0]
  const price = (option: Row) => ({ id: option.id, lineTotals: option.lines.map((line: { total: string }) => line.total),
    subtotal: option.totals.subtotal, tax: option.totals.gst, total: option.totals.total })
  return { quoteId: quote.id, revision: revision.n, status: 'draft', currency: revision.totals.currency ?? 'AUD', options: revision.options.map(price), addOns: revision.addOns.map(price) }
}

function refuseNative(cause: unknown): never {
  if (cause instanceof Problem) throw new ToolRefusal(cause.code.toLowerCase())
  throw cause
}

async function requestSnapshot(env: Bindings, args: Record<string, unknown>, ctx: ToolContext) {
  try {
    const actor = await nativeActor(env, ctx)
    allow(actor, command)
    const before = await load(env.DB), scoped = branchState(before, actor)
    const request = find(scoped, 'enquiries', args.enquiryId)
    const customer = find(scoped, 'customers', request.customerId)
    return { actor, before, scoped, request, customer }
  } catch (cause) { refuseNative(cause) }
}

function requestSite(args: Record<string, unknown>, { scoped, request }: Awaited<ReturnType<typeof requestSnapshot>>) {
  try {
    const site = find(scoped, 'sites', args.siteId ?? request.siteId)
    if (site.customerId !== request.customerId) fail('SITE', 'That site belongs to another customer.')
    return site
  } catch (cause) { refuseNative(cause) }
}

async function propose(env: Bindings, args: Record<string, unknown>, ctx: ToolContext, snapshot: Awaited<ReturnType<typeof requestSnapshot>>) {
  try {
    const { before, actor } = snapshot
    const commandId = `door-${sha256(canonicalJson({ agent: ctx.agent.id, key: ctx.idempotencyKey }))}`
    const digest = sha256(canonicalJson({ type: command, payload: args }))
    const c: Context = { s: structuredClone(before), actor, commandId, now: new Date(ctx.now()).toISOString(), events: [], files: [], sql: [], origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true' }
    const quote = await inBranch(c, async () => (await quotes(c, command, args, env.DB)) as Row)
    await refuseUndoing(env.DB, before, c)
    prepareCommit(c, before, quote.id)
    // A quote draft can update its request and allocate a number. Keep native
    // housekeeping for other customer records outside this scoped tool call.
    for (const kind of collections) {
      if (['business', 'branches'].includes(kind)) continue
      const previous = new Map(before[kind].map(row => [row.id, JSON.stringify(row)]))
      const ownId = kind === 'quotes' ? quote.id : kind === 'enquiries' ? snapshot.request.id : undefined
      previous.delete(ownId ?? '')
      const peers = c.s[kind].filter(row => row.id !== ownId)
      if (previous.size !== peers.length || peers.some(row => previous.get(row.id) !== JSON.stringify(row))) throw new ToolRefusal('native_housekeeping_required')
    }
    return { before, c, quote, digest }
  } catch (cause) { refuseNative(cause) }
}

export function prepareQuoteTool(env: Bindings): ToolDefinition {
  const snapshots = new WeakMap<ToolContext, ReturnType<typeof requestSnapshot>>()
  const proposals = new Map<string, Awaited<ReturnType<typeof propose>> & { request: Row; customer: Row; site: Row }>()
  const snapshot = (args: Record<string, unknown>, ctx: ToolContext) => {
    const current = snapshots.get(ctx) ?? requestSnapshot(env, args, ctx)
    snapshots.set(ctx, current)
    return current
  }
  return {
    name: quoteToolName, title: 'Prepare a quote from a request', description: 'Price an internal draft for an existing service request. The draft goes to the desk for price approval.',
    scope: 'quotes:write', readOnly: false, inputSchema: input, outputSchema: output, untrusted: true,
    classes: ['standard'], clauses: ['GLOVE-03', 'QUOTE-001', 'SURFACE-001', 'BASE-AGENT-002', 'BASE-AGENT-006', 'BASE-AGENT-012'],
    async target(args, ctx) { return { kind: 'enquiry', id: (await snapshot(args, ctx)).request.id } },
    async revision(args, ctx) { return (await snapshot(args, ctx)).request.version },
    async classify(args, ctx, completed) {
      const current = await snapshot(args, ctx)
      const site = requestSite(args, current)
      if (completed) return [...completed]
      proposals.set(ctx.operationId, { ...await propose(env, args, ctx, current), request: current.request, customer: current.customer, site })
      return [{ class: 'standard', facts: { measure: 1 } }]
    },
    async summary(_args, ctx) {
      const proposal = proposals.get(ctx.operationId)
      if (!proposal) throw new ToolRefusal('revision_conflict')
      const revision = proposal.quote.revisions[0], currency = revision.totals.currency ?? 'AUD'
      const options = [...revision.options, ...revision.addOns] as Row[]
      return { target: { id: proposal.site.id, name: proposal.customer.name }, items: [proposal.quote.title,
        `Request revision ${proposal.request.version} · ${proposal.site.address} (site revision ${proposal.site.version})`,
        `Valid through ${revision.validUntil} (${revision.validityZone})`,
        ...(revision.notes ? [`Notes: ${revision.notes}`] : []),
        ...(revision.terms ? [`Terms: ${revision.terms}`] : []),
        ...options.flatMap(option => [
          `${option.name || 'Quote'} (${currency} ${option.totals.total}, tax ${option.totals.gst})`,
          ...option.lines.map((line: Row) => `${line.description} · ${line.quantity} × ${line.unitPrice} = ${line.total}`),
          ...(option.discount ? [`Discount: ${option.discount.value} ${option.discount.kind} · ${option.discount.reason}`] : []),
        ])] }
    },
    async run(_args, ctx) {
      const proposal = proposals.get(ctx.operationId)
      if (!proposal) throw new ToolRefusal('revision_conflict')
      const actor = await nativeActor(env, ctx)
      const { c, before, quote, digest } = proposal
      if (JSON.stringify(authority(actor)) !== JSON.stringify(authority(c.actor))) throw new ToolRefusal('revision_conflict')
      try {
        const previous = await saved(env.DB, c.commandId, digest, actor)
        if (previous) {
          if (!previous.ok) throw new ToolRefusal('subject_erased')
          return { result: pricedDraft(previous.result) }
        }
        try { await commit(env.DB, c, before, command, digest, quote) }
        catch {
          const replay = await saved(env.DB, c.commandId, digest, actor)
          if (replay?.ok) return { result: pricedDraft(replay.result) }
          throw new ToolRefusal('revision_conflict')
        }
        return { result: pricedDraft(quote) }
      } catch (cause) { refuseNative(cause) }
    },
  }
}
