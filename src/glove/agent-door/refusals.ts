import { answerFor, ToolRefusal } from '../../modules/agent-door/index.ts'
import type { Problem } from '../model'

const own: Record<string, { message: string; next: string }> = {
  revision_conflict: { message: 'The records changed while this was being checked. Nothing was saved.', next: 'Read them again, then make the call again if it is still wanted.' },
  agents_paused: { message: 'A person paused agents in Glove. No agent works here while that holds.', next: 'Tell the person you work for. They let agents work again in Glove under Manage → Team, or at /agents. Carry on with other work.' },
  evidence_unavailable: { message: 'Glove could not work out again what this call would send. Nothing was sent.', next: 'Make the call again with a new idempotency_key.' },
  native_housekeeping_required: { message: 'Other office records need tidying before this change can be saved. Nothing was changed.', next: 'Ask an office person to open Glove once, then make the call again.' },
}

/** A refusal in Glove's words for its code, or the shared door's. */
export const refusal = (code: string) => {
  const { message, next } = own[code] ?? answerFor(code)!
  return new ToolRefusal(code, message, own[code] ? { next } : {})
}

/** What the screen would have said, with the details that show what to correct. */
export const native = ({ code, message, details }: Problem) =>
  new ToolRefusal(code.toLowerCase(), message, details && typeof details === 'object' && !Array.isArray(details) ? details as Record<string, unknown> : {})
