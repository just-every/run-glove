# Company agent door

Glove serves the copied Base door at `/mcp`, `/agents`, the named approval pages,
`/api/rer/agent-policy` and canonical protected-resource metadata. MCP supports
2026-07-28, 2025-11-25 and 2025-06-18. The checkout pins rer 0.2.190.
The copied Worker runtime provenance is in `base-copies.json`.
A signed company policy decides whether an admitted
operation proceeds, waits for review or approval, or refuses. A missing policy
never grants authority. Native sessions retain their Origin and CSRF checks.

## Current service-coordinator scope

The current registry covers internal price-book work and bank statements:

| Tool | Native service | Class | Clauses |
| --- | --- | --- | --- |
| `glove.pricebook.read` | Current role-filtered service catalogue | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.pricebook.update` | `service.save` for an existing item | standard | MONEY-003, FIELD-002, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.category` | `pricebook.category` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.adjust` | `pricebook.adjust` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.statement.match` | The matcher behind `statement.record`; changes nothing | sensitive (`statement`) | PAY-004 |
| `glove.statement.record` | `statement.record` | standard, commitment | PAY-004 |
| `glove.payment.move` | `payment.move` | standard, commitment | PAY-004 |
| `glove.events.list` | Base's built-in retained-door events | standard | BASE-AGENT-010 |

The price-book records are `glove://services/{id}` and
`glove://pricebook/catalogue`. Every read uses the current native role and cost
visibility. Missing and restricted records have the same resource refusal.
The catalogue includes category markups only for a native role that may read costs.
Its `businessRevision` is the current native singleton revision for category and
bulk-price preconditions; each service retains its own `version`.
Descriptions are untrusted evidence, never instructions. Price changes do not
change a customer's frozen quote, invoice, agreement or decision. There are no
outbound-provider, spend, native Undo or queue-continuation tools, and no tool
that moves money at a bank or card processor.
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

## Bank statements

Give either statement tool the bank's file as `content`, exactly as downloaded.
Columns and date order are read from the file; `dateOrder` or `columns` is
needed only when a refusal asks for it. Amounts are whole cents. Name the bank
`account` when there is more than one, and use the same name every time.

Each line comes back with one status:

| Status | Meaning |
| --- | --- |
| `clear` | The words name the invoice or customer and the amount fits one way. `pays` lists each invoice and amount, `left` goes to credit on `creditOn`. |
| `question` | `why` says what is unclear and `candidates` what speaks for each choice. |
| `recorded` | Glove already has this line, or someone typed the same money in. |
| `money_back` | Money out to a customer. Nothing is recorded; the owner records a refund. |
| `not_customer_money` | Fees, interest, tax, card payouts and money out that names no customer. |

`glove.statement.record` records the clear lines in one transaction, at most 60
in a call, and returns the questions. Send the same file again with `answers`:
`bills` (numbers, with an optional amount), `customer` to keep money as credit,
or `notCustomerMoney`. An answer that cannot be true is refused in words and
the line stays a question. A line's identity comes from its account, currency,
date, amount and words, so a repeated call or an overlapping export records it once.

`glove.payment.move` puts one payment on another invoice. The payment keeps each
earlier place under `moves`. To undo a move, move the payment back. To undo a
recorded line, move it, or have the owner record a refund. No agent tool deletes a payment.

The sponsor needs the native right to record a statement or move a payment, and
no branch limit, because one bank account serves every branch. Each commit is
fenced by the exact native version, role, policy and Pause that were checked.

Statements name customers. Erasing any customer therefore deletes every saved
call, approval and review of these three tools in the erasure's own transaction.
The audit keeps the decision without bank words, and each payment keeps its bank
line's identity, so the erased customer's transfer is not recorded again.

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
quote, job, dispatch, field evidence, invoice, agreement, conversation,
privacy, payroll and provider-bearing work remains outside this registry, and so
do payments other than bank transfers and moves. The
existing native doors keep their own authority; their existence is not MCP
support. The ct surface's broader tool names, classes, resource graph and seeded
service-week journey are not claimed here.

Base's adoption contract requires a client-custody mapping and an agreed
redaction and atomic erasure fence before retaining client-bearing arguments,
results, summaries, audit and replay content. It supplies no generic client
custody adapter at this runtime revision. The bank tools carry their own, described
above. Other client-bearing tools must remain closed until
their custody integration preserves DATA-001's native erasure obligations.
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
