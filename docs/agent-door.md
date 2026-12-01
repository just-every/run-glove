# Company agent door

Glove serves the copied Base door at `/mcp`, `/agents`, the named approval pages,
`/api/rer/agent-policy` and canonical protected-resource metadata. MCP supports
2026-07-28 and 2025-11-25. The checkout pins rer 0.2.134. The copied Worker
runtime has its own provenance in `base-copies.json`. A signed company policy decides whether an admitted
operation proceeds, waits for review or approval, or refuses. A missing policy
never grants authority. Native sessions retain their Origin and CSRF checks.

## Current service-coordinator scope

The service coordinator can maintain the price book and prepare and approve invoices.

| Tool | Native service | Class | Clauses |
| --- | --- | --- | --- |
| `glove.pricebook.read` | Current role-filtered service catalogue | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.pricebook.update` | `service.save` for an existing item | standard | MONEY-003, FIELD-002, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.category` | `pricebook.category` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.adjust` | `pricebook.adjust` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.invoice.prepare` | `invoice.prepare` for a completed job | standard | GLOVE-10, SURFACE-003 |
| `glove.invoice.approve` | `invoice.approve` for a draft revision | commitment | GLOVE-10, SURFACE-003 |
| `glove.events.list` | Base's built-in retained-door events | standard | BASE-AGENT-010 |

The price-book records are `glove://services/{id}` and
`glove://pricebook/catalogue`. Every read uses the current native role and cost
visibility. Missing and restricted records have the same resource refusal.
The catalogue includes category markups only for a native role that may read costs.
Its `businessRevision` is the current native singleton revision for category and
bulk-price preconditions; each service retains its own `version`.
Descriptions are untrusted evidence, never instructions. Price changes do not
change a customer's frozen quote, invoice, agreement or decision. There are no
payment, outbound-provider, spend, native Undo or queue-continuation tools.
No provider network edge is declared because these tools make no provider call.

Price-book mutations require native Owner authority without branch limits. They use the
same native handlers, permission checker and atomic storage guard as the desk.
They compute affected-item facts with the same pure native preparation that proposes the write, fence that classified record snapshot at commit, and retain the native record revision, once-only command outcome, timeline and
`<agent> for <person>` attribution. `expected_revision` refuses stale work;
reusing an idempotency key with changed arguments conflicts. Every write fences
current operator, role, branch, policy snapshot and both Pause controls within
its native transaction. The door never flushes unrelated native provider queues
or rolls unrelated recurring work forward during a price-book action.

If native storage preparation would also stop expired client follow-up tasks,
the tool refuses with `native_housekeeping_required` and changes nothing. A
person completes that native housekeeping before retrying the price-book work.

## Invoice drafting and approval

Call `glove.invoice.prepare` with `jobId` and an `idempotency_key`. It uses
the completed job's native pricing and returns the draft ID, version, revision,
total, currency and customer ID. Jobs requiring allocation of job-held deposits
or financing, and drafts requiring manual pricing, use the invoice desk.

Call `glove.invoice.approve` with `invoiceId`, the draft's `revision`, its
`version` as `expected_revision`, and a new `idempotency_key`. The commitment
policy receives the exact value in minor units, the currency and the known
counterparty classification. Under an approval policy, open the returned link
to review the invoice number, revision, total, currency and customer ID. The
named approver's session can approve that snapshot. A revised draft requires a
new request. The invoice screen shows the preparer and the actual approver.
These calls use the sponsoring person's current invoice permissions and branch
scope. Required purchase-order numbers can be supplied at the invoice desk.

## People and approvals

Signed Business `owner_id` binds to the native setup owner's immutable operator
id. Signed team ids bind to existing native accounts in `bs_team`. A signed
roster neither creates an account nor accepts an invitation nor widens its
Glove role. Existing native roles, custom permissions, cost visibility and
branch limits remain authoritative. A changed email cannot move a saved binding.
Unknown, inactive, natively inadmissible and allow-list-excluded people cannot
sponsor a call. Business owner is the policy owner, team admin is an editor,
and team member has no policy role. A native promotion alone creates no Business
editor role. Glove's integration tokens remain on their existing API door with
their original purpose and restrictions; they are not converted into a person's
Business token.

Base retains exact approval summaries and names the deciding person. An agent
prepares work; its confirmation is never a person's decision. Native price-book
history retains agent and sponsor separately, plus named company approvers when
present. No native approval or reversal is fabricated by an adapter.

## Remaining coordinator work

The broader coordinator surface and client custody are still open. Invoice tools
use native identifiers and financial totals. Customer names and contact details,
invoice lines and payment evidence stay in the role-scoped invoice desk.
Events/subscriptions, multi-sponsor conformance, resource refresh, provider mail
and spend enforcement are undeclared optional families. The pinned Base runtime
unconditionally installs `glove.events.list`; this compatibility entry is not a
claim that Glove's full service-work event graph or subscriptions are adopted.

The conformance declaration is `agent-surface.json`; its initializer drives the
real setup-token POST at `/auth/bootstrap`, then native business and service
commands. The runtime's signed `/auth/owner-claim` endpoint remains separate:
verification never sends a raw setup token there. Test tooling has no production
route, authority adapter or direct SQL account writer.


## Verification of this scope

`agent-surface.json` exercises every registered tool/class pair with a read-only
witness under autonomous and held company policies, both with `spend:{none:true}`.
Read dependencies supply current native revisions to mutation and injection
probes. Targets independently identify the saved service or business record in
the door audit. `tests/api/agent-invoices.test.mjs` exercises signed MCP calls,
the approval page, unchanged native state under a hold, stale approval refusal,
and separate preparer, sponsor and approver identities. The contained native journey reads back the person's actual
`/api/glove/state` records after each step in both policies, then proves native
Pause, replay, changed-argument and stale-revision refusals, measured bulk effects
and separate agent/sponsor activity. Browser proof opens the real `/agents`
page at 1440 and 390; captures remain outside product source.

The same journey awaits `tests/agent-native-pause.mjs` once. Through the signed-in
Owner's person doors it sets native Pause, shared local Pause and both controls,
including both release orders. Each refused read, item update, category change
and bulk adjustment leaves the native state version, all services, business,
Activity identities and shared Pause flags unchanged. An issued integration
token cannot change either control, even alongside the Owner's session cookie.
After person resume, the prepared item update and category intent each complete
with one native version step and one attributed Activity event; replay adds
neither. Native Pause itself changes the business revision, so that category
request first proves stale-revision refusal and then uses the current revision
with its original intent and key. Shared local Pause leaves that revision intact.
Both controls are resumed in cleanup. Business Pause's signed-envelope phase
remains Base's proof; the seed journey supplies no Business signer and does not
claim its resume-and-complete leg.

The released 0.2.87 runtime still installs `events.list` and advertises
subscriptions without a declared-subset switch. Its core harness does not yet
exercise named approval execution for a standard-only registry or native
unknown/inactive/allow-list-excluded sponsor and changed-email negatives.
These remain explicit Base proof gaps, not claims of completed optional families.
