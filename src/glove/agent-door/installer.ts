import type { Bindings } from '../../auth.server'
import type { InstallerGrantOptions, OwnKeyOptions } from '../../modules/agent-door/index.ts'
import { glovePeople } from './people'

/** What the owner's own agent may do with a key from /agents/keys. "Look only" opens the reads; "Look and work" adds the office work. */
export const ownAgentScopes: OwnKeyOptions = {
  look: ['office:read', 'payments:match', 'pricebook:read', 'books:check', 'books:entries', 'events:read'],
  work: ['office:write', 'payments:record', 'pricebook:write', 'books:send'],
}

/** Whoever installs Glove may issue the company's agent its own grant for these jobs; without their public keys nothing can be issued. */
export function officeInstaller(env: Bindings): InstallerGrantOptions {
  return {
    keys: env.RER_AGENT_INSTALLER_KEYS ? JSON.parse(env.RER_AGENT_INSTALLER_KEYS) : null,
    sponsor: () => glovePeople(env).owner(),
    jobs: [{ id: 'office', title: 'Run the office', scopes: ['office:read', 'office:write', 'payments:match', 'payments:record', 'pricebook:read', 'pricebook:write', 'books:send', 'books:check', 'books:entries'] }],
  }
}
