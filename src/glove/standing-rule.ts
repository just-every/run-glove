import type { Row } from './model'

// Three different decisions about a price (PLAN-012, GLOVE-09): a person's own, one an agent made in its call, and a
// round's billing rule that approves its fixed invoices with nobody looking at each. The last one names the rule and who set it.

/** Who set a billing rule. An agent is named as one, with whoever said yes to its call if somebody did. */
export const ruleSetter = (by: Row): string => `${by.name}${by.role === 'agent' ? ' (agent)' : ''}${by.yes?.length ? ` with a yes from ${by.yes.map((person: Row) => person.name).join(' and ')}` : ''}`

/** The standing rule behind an approval, in words; nothing for a decision of its own. Earlier approvals kept the rule beside an owner's name. */
export const standingRule = (approval: Row | null | undefined): string | undefined => approval?.autoRule && `billing rule ${approval.autoRule.revision}, set by ${ruleSetter(approval.autoRule.grantedBy)}`

/** Who or what approved a revision. */
export const approvedBy = (approval: Row): string => { const rule = standingRule(approval); return rule ? `approved automatically under ${rule}` : `approved by ${approval.name}` }
