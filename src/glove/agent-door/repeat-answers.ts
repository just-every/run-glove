import { REPLAY_WINDOW_MS, type AgentDoor, type ToolContext, type ToolDefinition } from '../../modules/agent-door/index.ts'
import type { Row } from '../model'

// The shared door answers a repeated idempotency_key with the saved first answer,
// unmarked. It does ask the tool to classify that completed call again, so Glove
// notes the repeat there and says it in the answer that leaves this request.

/** The saved answer with `repeat` first: when it was carried out, that nothing happened now, and what to do instead. */
export type Say = (answer: Row) => Row
export type Repeats = { note(ctx: ToolContext, say: Say): void; watch(tool: ToolDefinition): ToolDefinition; answer(door: AgentDoor): AgentDoor }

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
      if (!response || !notes.size) return response
      const body = await response.clone().json() as { result?: Row }, result = body.result
      const say = notes.get(result?._meta?.['com.runeditrun/decision']?.id)
      // A refusal, a pending approval or an erased subject carries no saved answer.
      if (!say || !result || result.isError || !result.structuredContent) return response
      const answer = say(result.structuredContent), headers = new Headers(response.headers)
      headers.delete('content-length')
      return new Response(JSON.stringify({ ...body, result: { ...result, structuredContent: answer, content: [{ type: 'text', text: JSON.stringify(answer) }, ...result.content.slice(1)] } }), { status: response.status, headers })
    } }),
  }
}
