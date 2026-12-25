import type { Trust } from './modules/agent-door/index.ts'

interface PairingBindings { AUTH_ORIGIN: string; RER_OWNER_CLAIM_ISSUER?: string; RER_OWNER_CLAIM_INSTALLATION_ID?: string; RER_OWNER_CLAIM_PUBLIC_KEYS?: string }

/** The Business this installation is linked to, or null without one. The agent door and the owner's sign-in trust the same keys. */
export function businessTrust(env: PairingBindings): Trust | null {
  const issuer = env.RER_OWNER_CLAIM_ISSUER, installationId = env.RER_OWNER_CLAIM_INSTALLATION_ID, keys = env.RER_OWNER_CLAIM_PUBLIC_KEYS
  if (!issuer && !installationId && !keys) return null
  if (!issuer || !installationId || !keys) throw new Error('Incomplete owner-claim trust')
  return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: JSON.parse(keys) }
}

/**
 * The policy the linked Business signed last, from its stored envelope. Unlinking can leave that envelope in the
 * database. It decides nothing then: not a price, a pause or an end date.
 */
export const businessPolicy = (env: PairingBindings, envelope: string | null | undefined) => envelope && businessTrust(env) ? JSON.parse(envelope) : null
