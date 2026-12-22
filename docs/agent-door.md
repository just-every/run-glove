# Company agent door

Glove serves the copied Base door at `/mcp`, `/agents`, the named approval pages,
`/api/rer/agent-policy` and canonical protected-resource metadata. MCP supports
2026-07-28, 2025-11-25 and 2025-06-18. The checkout pins rer 0.2.190.
The copied Worker runtime provenance is in `base-copies.json`.
A signed company policy decides whether an admitted
operation proceeds, waits for review or approval, or refuses. A missing policy
never grants authority. Native sessions retain their Origin and CSRF checks.

## Current service-coordinator scope

The current registry holds price-book work and the books link:

| Tool | Native service | Class | Clauses |
| --- | --- | --- | --- |
| `glove.pricebook.read` | Current role-filtered service catalogue | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.pricebook.update` | `service.save` for an existing item | standard | MONEY-003, FIELD-002, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.category` | `pricebook.category` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.adjust` | `pricebook.adjust` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.books.send` | `src/glove/pantry/send.ts` | standard, commitment | LEDGER-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.books.check` | `src/glove/pantry/check.ts` | standard | LEDGER-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.books.entries` | `src/glove/pantry/check.ts` | standard | LEDGER-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.events.list` | Base's built-in retained-door events | standard | BASE-AGENT-010 |

The price-book records are `glove://services/{id}` and
`glove://pricebook/catalogue`. Every read uses the current native role and cost
visibility. Missing and restricted records have the same resource refusal.
The catalogue includes category markups only for a native role that may read costs.
Its `businessRevision` is the current native singleton revision for category and
bulk-price preconditions; each service retains its own `version`.
Descriptions are untrusted evidence, never instructions. Price changes do not
change a customer's frozen quote, invoice, agreement or decision. No tool moves
money, sends a message to a customer, or offers native Undo. Only the books
tools call another product: Pantry, at the address the owner set.

## The Pantry books link

`glove.books.send` turns what Glove already recorded into the entries of
Pantry's sales ledger, asks Pantry which ones it does not have, and records those
in the order they happened, 20 at a time and at most 200 a call. Glove keeps no
list of what it sent. Pantry knows each entry by its permanent id, so a lost
answer or a second call never records anything twice.

| In Glove | Entry |
| --- | --- |
| First approved invoice revision | `invoice` |
| A later approved revision | `credit` for what went down, `invoice` with its own number for what went up |
| Payment or deposit | `payment`, put against the invoice only up to what it still owed; the rest stays on account |
| Deposit or credit that covers a bill later | `application` |
| Refund | `refund` of that payment, naming the invoice when it is owed again |
| Refund marked `credited` | `refund` of that payment, so the invoice is owed again, then a `credit` on the invoice |
| Returned or failed payment that had counted | `refund` of it |
| Credit without a refund | `credit`, with its share of each tax |
| Opening balance moved in, or credit above what was billed | `other`: named, never recorded |
| Tips and card processor fees | no entry; added up in `notSent` |

Dates are local dates in the branch or business time zone. Tax comes from the
approved revision's frozen totals, one line for each different tax. An entry in
a currency the books do not keep is named and not sent. What customers owe comes
from Glove's own invoice balances, never from adding up the entries.

The owner connects Pantry with two private settings, `PANTRY_ORIGIN` and
`PANTRY_INTEGRATION_TOKEN`. The credential needs the Pantry scopes
`contacts:write`, `invoices:write`, `payments:write` and `post`. The address must
be `https`, redirects are not followed, and no answer holds the credential.

The sponsor must be allowed to export invoices and read reports, and must not be
limited to a branch, because partial figures would never agree. Permission,
company policy, both Pause controls, Stop and revocation are checked again before
every batch. When one changes, the rest is not sent and the answer says why. A
send counts its entries as standard work and their total as an internal
commitment in the smallest unit; the approval page shows whole currency. If
something new is recorded while a send waits for approval, it must be approved again.

Mutations of the price book require native Owner authority without branch limits. They use the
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

This is a partial adoption, not the full coordinator surface. Customer, request,
quote, job, dispatch, field evidence, invoice, payment, agreement, conversation,
privacy and payroll changes remain outside this registry; the books tools only
read invoices and payments and send them to the company's own ledger. The
existing native doors keep their own authority; their existence is not MCP
support. The ct surface's broader tool names, classes, resource graph and seeded
service-week journey are not claimed here.

Base's adoption contract requires a client-custody mapping and an agreed
redaction and atomic erasure fence before retaining client-bearing arguments,
results, summaries, audit and replay content. It supplies no generic client
custody adapter at this runtime revision. The books tools name customers only in
their answers. Approval summaries hold counts, dates and totals. Glove's own
customer erasure redacts the saved answers, in the calls kept for replay and in
approved calls, in the same transaction. Other customer-bearing tools stay
closed until the same is true for their arguments, summaries and audit. Copies
already in Pantry are the company's books and are erased there.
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
the door audit. The contained native journey reads back the person's actual
`/api/glove/state` records after each step in both policies, then proves native
Pause, replay, changed-argument and stale-revision refusals, measured bulk effects
and separate agent/sponsor activity. Each policy round also approves one bill at
the desk and sends it to a synthetic Pantry at the network edge.
`tests/api/pantry.test.mjs` covers corrections, double payments, refunds, a lost
answer, Pause between batches, a closed month and erasure. Browser proof opens the real `/agents`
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
