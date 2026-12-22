import type { Bindings } from '../../auth.server'
import type { InstallerGrantOptions } from '../../modules/agent-door/index.ts'
import { glovePeople } from './people'

/** Whoever installs Glove may issue the company's agent its own grant for these jobs; without their public keys nothing can be issued. */
export function officeInstaller(env: Bindings): InstallerGrantOptions {
  return {
    keys: env.RER_AGENT_INSTALLER_KEYS ? JSON.parse(env.RER_AGENT_INSTALLER_KEYS) : null,
    sponsor: () => glovePeople(env).owner(),
    jobs: [{ id: 'office', title: 'Run the office', scopes: ['office:read', 'office:write', 'payments:match', 'payments:record', 'pricebook:read', 'pricebook:write', 'books:send', 'books:check', 'books:entries'] }],
  }
}
