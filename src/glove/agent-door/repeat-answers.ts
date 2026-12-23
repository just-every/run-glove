import { REPLAY_WINDOW_MS, type AgentDoor, type ToolContext, type ToolDefinition } from '../../modules/agent-door/index.ts'
import type { Row } from '../model'

// The shared door answers a repeated idempotency_key with the saved first answer,
// unmarked. It does ask the tool to classify that completed call again, so Glove
// notes the repeat there and says it in the answer that leaves this request.

/** The saved answer with `repeat` first: when it was carried out, that nothing happened now, and what to do instead. */
export type Say = (answer: Row) => Row
export type Repeats = { note(ctx: ToolContext, say: Say): void; watch(tool: ToolDefinition): ToolDefinition; answer(door: AgentDoor): AgentDoor }

// The door refuses these with a bare code. Nothing ran, and sending a corrected document again can meet both.
const unsaid: Record<string, { message: string; next: string }> = {
  idempotency_conflict: { message: 'This idempotency_key was already used for a call with other arguments. Nothing was sent or recorded now.', next: 'For new work, such as sending a revised document, call with a new idempotency_key.' },
  approval_evidence_changed: { message: 'What the owner was asked to approve changed before it could be carried out. Nothing was sent or recorded.', next: 'Read the record again, then call with a new idempotency_key. It may need approval again.' },
}

export function repeatAnswers(db: D1Database): Repeats {
  const notes = new Map<string, Say>()
  /** The door keeps an answer for a fixed time from the moment it was given, also when a person approved it later. */
  const carriedOut = async (ctx: ToolContext) => {
    const call = await db.prepare('SELECT expires_at AS expires FROM agent_door_calls WHERE agent=? AND key=?').bind(ctx.agent.id, ctx.idempotencyKey).first<{ expires: number | null }>()
    return call?.expires ? new Date(call.expires - REPLAY_WINDOW_MS).toISOString() : null
  }
  return {
    note(ctx, say) { notes.set(ctx.operationId, say) },
    watch: tool => tool.readOnly ? tool : { ...tool, async classify(args, ctx, completed) {
      const classes = await tool.classify(args, ctx, completed)
      if (completed && !notes.has(ctx.operationId)) {
        const at = await carriedOut(ctx)
        notes.set(ctx.operationId, answer => ({ repeat: { ...(at ? { at } : {}), message: `This is the saved answer to an earlier call with this idempotency_key${at ? `, carried out at ${at}` : ''}. Nothing was recorded or sent now.`, next: 'For new work, call with a new idempotency_key.' }, ...answer }))
      }
      return classes
    } },
    answer: door => ({ ...door, async handle(request) {
      const response = await door.handle(request)
      if (!response?.headers.get('content-type')?.includes('application/json')) return response
      const body = await response.clone().json() as { result?: Row }, result = body?.result
      const failure: Row | undefined = result?._meta?.['com.runeditrun/error'], words = failure && unsaid[failure.code]
      // A refusal, a pending approval or an erased subject carries no saved answer.
      const say = result?.isError || !result?.structuredContent ? undefined : notes.get(result._meta?.['com.runeditrun/decision']?.id)
      if (!result || !(words || say)) return response
      const answer: Row = words ? { ...failure, ...words } : say!(result.structuredContent), headers = new Headers(response.headers)
      headers.delete('content-length')
      const carried = words ? { _meta: { ...result._meta, 'com.runeditrun/error': answer } } : { structuredContent: answer }
      return new Response(JSON.stringify({ ...body, result: { ...result, ...carried, content: [{ type: 'text', text: JSON.stringify(answer) }, ...result.content.slice(1)] } }), { status: response.status, headers })
    } }),
  }
}
