import type { Bindings } from '../../auth.server'
import { ToolRefusal, type ClassAndFacts, type JsonSchemaObject, type ToolContext, type ToolDefinition } from '../../modules/agent-door/index.ts'
import { allow, authority, mayRead } from '../access'
import { Problem } from '../model'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index'
import { check, entriesPage } from '../pantry/check'
import { planSend, send, type SendChoice, type SendPlan } from '../pantry/send'
import { load } from '../storage'
import { nativeActor } from './native'

const text = (description: string) => ({ type: 'string', minLength: 1, maxLength: 200, description })
const day = (description: string) => ({ type: 'string', format: 'date', description })
const object = (properties: Record<string, unknown>, required: string[] = []): JsonSchemaObject => ({ type: 'object', properties: properties as JsonSchemaObject['properties'], required, additionalProperties: false })
const period = { from: day('First day, YYYY-MM-DD.'), to: day('Last day, YYYY-MM-DD.') }

async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (cause) {
    if (cause instanceof Problem) throw new ToolRefusal(cause.code.toLowerCase(), cause.message, { message: cause.message, ...(cause.details as object | null ?? {}) })
    throw cause
  }
}

/** The books need every invoice and payment, so the sponsor must be allowed to see and export all of them. */
async function bookkeeper(env: Bindings, ctx: ToolContext) {
  const actor = await nativeActor(env, ctx)
  if (actor.branch) throw new ToolRefusal('branch_limited', 'The sponsor sees only one branch.', { message: 'The sponsor sees only one branch, so the figures would be partial.', next: 'Ask an owner or office person who sees every branch to sponsor this agent.' })
  try { allow(actor, 'invoice.export') } catch { throw forbidden() }
  if (!mayRead(actor, 'export') || !mayRead(actor, 'reports')) throw forbidden()
  const live = authority(actor)
  if (!(await env.DB.prepare(`SELECT (${live.sql}) AS ok`).bind(...live.params).first<{ ok: number }>())?.ok) throw new ToolRefusal('unauthenticated')
  const door = actor.agentDoor!
  // A renewed policy keeps its revision. A changed one needs a new decision.
  return JSON.stringify([actor.id, actor.role, actor.custom?.version ?? 0, door.localRevision, door.envelope && JSON.parse(door.envelope).revision])
}
const forbidden = () => new ToolRefusal('forbidden', 'The sponsor may not export invoices and payments.', { message: 'The sponsor may not export invoices and payments.', next: 'Ask an owner or office person to sponsor this agent.' })

const several = (counts: Record<string, number>) => Object.entries(counts).map(([kind, count]) => `${count} ${kind}${count === 1 ? '' : 's'}`).join(', ')

export function booksTools(env: Bindings): ToolDefinition[] {
  // Kept for one request. A held call is planned again when it is approved, and
  // the door compares the new summary with the one the person approved.
  const plans = new WeakMap<object, { plan: SendPlan; state: Awaited<ReturnType<typeof load>>; standing: string }>()
  const planned = (args: object) => plans.get(args) ?? (() => { throw new ToolRefusal('evidence_unavailable') })()
  return [{
    name: 'glove.books.send', title: 'Send what is new to Pantry', scope: 'books:send', readOnly: false, untrusted: true,
    description: 'Record everything new from Glove in the Pantry books: approved invoices and their corrections, credits, payments and refunds, each once with its own date, tax and customer. Glove works out what Pantry does not have yet, so start with no arguments. One call sends at most 200 entries; when more is above 0, call again with after. If Pantry has several income or bank accounts the call is refused with choose_account and lists them. Sending again never records twice. Then use glove.books.check for the month.',
    inputSchema: object({
      incomeAccountId: text('Pantry account for sales. Needed only when Pantry has more than one.'), bankAccountId: text('Pantry account the money went into. Needed only when Pantry has more than one.'),
      badDebtAccountId: text('Pantry account for bad debts. Glove has no bad debts today, so leave it out.'), salesTaxCodeId: text('Pantry tax code for US sales tax. Needed only for US sales tax.'),
      recordLateOn: day('A date in an open month. Entries dated in a closed month are recorded on it, with their own date in the memo. Ask the accountant for the date.'),
      after: text('The after value of the last answer, to go on past entries Pantry refused.'),
    }), outputSchema: object({ repeat: { type: 'object' }, message: { type: 'string' }, currency: { type: 'string' }, booksStart: { type: 'string' }, counts: { type: 'object' }, refused: { type: 'array' }, waiting: { type: 'array' }, recordedLate: { type: 'array' }, changed: { type: 'object' }, other: { type: 'object' }, otherCurrency: { type: 'object' }, notSent: { type: 'array' }, more: { type: 'integer' }, after: { type: 'string' }, stopped: { type: 'object' } }, ['message', 'counts', 'refused', 'more']),
    classes: ['standard', 'commitment'], clauses: ['LEDGER-003', 'BASE-AGENT-002', 'BASE-AGENT-006', 'BASE-AGENT-012'],
    async classify(args, ctx, completed) {
      const standing = await bookkeeper(env, ctx)
      if (completed) return [...completed]
      return refusing(async () => {
        const state = await load(env.DB), plan = await planSend(env, state, args as SendChoice)
        plans.set(args, { plan, state, standing })
        const facts: ClassAndFacts[] = [{ class: 'standard', facts: { measure: plan.sending.length } }]
        if (plan.total > 0) facts.push({ class: 'commitment', facts: { measure: plan.total, currency: plan.books.currency, counterparty: 'internal' } })
        return facts
      })
    },
    summary(args) {
      const { plan } = planned(args), kinds: Record<string, number> = {}
      for (const entry of plan.sending) kinds[entry.kind] = (kinds[entry.kind] ?? 0) + 1
      // Money entered late keeps its own date, so the first and last entry are not always the earliest and latest.
      const dates = plan.sending.map(entry => entry.date).sort()
      const items = plan.sending.length ? [`Record in Pantry: ${several(kinds)}`, `Dated ${dates[0]} to ${dates.at(-1)}`] : ['Nothing new to record in Pantry']
      return {
        // The policy counts in the smallest unit. A person reads whole currency.
        items: [...items, ...(plan.more ? [`${plan.more} more are left for later calls`] : []), `Evidence ${sha256(canonicalJson({ sending: plan.sending, accounts: plan.accounts, recordLateOn: plan.recordLateOn }))}`],
        ...(plan.total > 0 ? { amount: { value: plan.total / 100, currency: plan.books.currency } } : {}),
      }
    },
    async run(args, ctx) {
      const { plan, state, standing } = planned(args)
      plans.delete(args)
      const admit = async () => {
        let now: string
        try { now = await bookkeeper(env, ctx) } catch (cause) {
          if (cause instanceof ToolRefusal) throw new Problem(cause.code, 'Glove no longer allows this agent to send.', { next: 'Ask the owner to allow it again, then call again. Pantry records each entry only once.', ...cause.details })
          throw cause
        }
        if (now !== standing) throw new Problem('policy_changed', 'The company’s policy or the sponsor’s role changed.', { next: 'Call again so the new policy can decide. Pantry records each entry only once.' })
      }
      return refusing(async () => ({ result: await send(state, plan, admit) }))
    },
  }, {
    name: 'glove.books.check', title: 'Check Glove against Pantry', scope: 'books:check', readOnly: true, untrusted: true,
    description: 'Ask whether Pantry and Glove agree for a period, usually one month. The answer compares what customers owe, tax on sales, sales and money received, and names every entry that differs with its problem. It changes nothing. Amounts are in the smallest unit, such as cents.',
    inputSchema: object(period, ['from', 'to']), outputSchema: object({ message: { type: 'string' }, agrees: { type: 'boolean' }, from: { type: 'string' }, to: { type: 'string' }, currency: { type: 'string' }, booksStart: { type: 'string' }, figures: { type: 'object' }, differences: { type: 'object' }, elsewhere: { type: 'object' }, notSent: { type: 'array' } }, ['message', 'agrees', 'figures', 'differences']),
    classes: ['standard'], clauses: ['LEDGER-003', 'BASE-AGENT-002', 'BASE-AGENT-005'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    async run(args, ctx) {
      await bookkeeper(env, ctx)
      return refusing(async () => ({ result: await check(env, await load(env.DB), args.from as string, args.to as string) }))
    },
  }, {
    name: 'glove.books.entries', title: 'Read the entries for any ledger', scope: 'books:entries', readOnly: true, untrusted: true,
    description: 'Read the invoices, credits, payments and refunds of a period as plain ledger entries, 100 at a time, with what customers owe before and at the end. Use this for a ledger other than Pantry; for Pantry use glove.books.send. When cursor is not null, call again with it. An entry of kind other changes what a customer owes but has no ledger record of its own; its reason says why. Amounts are in the smallest unit, such as cents.',
    inputSchema: object({ ...period, cursor: text('The cursor of the last answer.') }, ['from', 'to']), outputSchema: object({ from: { type: 'string' }, to: { type: 'string' }, count: { type: 'integer' }, entries: { type: 'array' }, cursor: { type: ['string', 'null'] }, customersOwe: { type: 'array' }, notSent: { type: 'array' } }, ['count', 'entries', 'cursor', 'customersOwe', 'notSent']),
    classes: ['standard'], clauses: ['LEDGER-003', 'BASE-AGENT-002', 'BASE-AGENT-005'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    async run(args, ctx) {
      await bookkeeper(env, ctx)
      return refusing(async () => ({ result: entriesPage(await load(env.DB), args.from as string, args.to as string, args.cursor as string | undefined) }))
    },
  }]
}
