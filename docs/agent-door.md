# Company agent door

Glove serves the copied Base door at `/mcp`, `/agents`, the named approval pages,
`/api/rer/agent-policy` and canonical protected-resource metadata. MCP supports
2026-07-28, 2025-11-25 and 2025-06-18. The copied
Worker runtime provenance is in `base-copies.json`, the rer version in `package.json`.
A signed company policy decides whether an admitted
operation proceeds, waits for review or approval, or refuses. A missing policy
never grants authority. Native sessions retain their Origin and CSRF checks.

An installation without Business uses the owner's own policy at `/agents`.

## The owner's own keys

`/agents/keys` makes a key for an agent the owner runs (`ownKeys` in
`src/glove/agent-door/installer.ts`). `look` holds the reading scopes: `office:read`,
`payments:match`, `pricebook:read`, `books:check`, `books:entries`, `events:read`. `work`
adds `office:write`, `payments:record`, `pricebook:write` and `books:send`. A `look` scope
opens no tool that writes. Glove keeps only a digest of the key. `accessVersion` in
`people.ts` ends a key when the account, the Glove role or the branch limit of the person
who made it changes. `provenNow` asks for a fresh proof before a key is made, wherever
mail or the Business can give one.

## Who may decide

With a linked Business (`src/business-trust.ts`), a decision needs a session that shows who
the person is: a mailed link, or an Open the Business signed for its owner
(`/auth/business-open`, valid for 60 seconds and used once). A session from the installation
claim or `rer signin` reads and pauses. It cannot answer a request, make a key, turn
records coming in on or let agents work again: 403 `person_proof_required`.
Without a Business every owner session decides, as before.

## Records coming in

`glove.statement.record` is marked `imports: true`. The owner's switch at `/agents` and the
optional Worker setting `RER_IMPORT_DOOR=off` refuse it as `imports_closed`, before anybody
is asked and again when an approved call runs. Without a Business there is no switch.

## An agent's own grant

`POST /api/rer/agent-grants` issues a grant for the job `office` (scopes
`office:read`, `office:write`, `payments:match`, `payments:record`, `pricebook:read`, `pricebook:write`, `books:send`,
`books:check`, `books:entries`) to a request
signed by a key in the optional Worker setting `RER_AGENT_INSTALLER_KEYS`. Without that
setting the route answers an empty 404. The sponsor is the current Glove owner:
the grant stops working when the owner is no longer active, when it expires, or
when it is revoked at `/agents`. [Glove for agents](agents.md) has the command.

## Office scope

The office tools are in `src/glove/agent-door/office.ts` and `office-reads.ts`.
Each write names one native command and runs it through `runCommand`, the same
function the screens use, so its permissions, checks, once-only command, history
and email are the screen's. To compute its class and the approval summary, the
door runs the command up to the point of saving and stops. The saved change must
match that summary or the call is refused as `revision_conflict`.

| Class | Work |
| --- | --- |
| standard | Reads; customers, sites, permissions, requests recorded, answered or closed, missed calls noted, linked, closed or put back, a suggested call setup, jobs, visits, one visit or a whole job marked done, rounds, drafts, disputes; a quote handed over without email |
| external | An approved quote or invoice emailed to the customer |
| commitment | Approving a quote or invoice price; the customer's answer to a quote; a round that approves its own invoices |
| money | A payment received, recorded from a bank statement, or moved |

Glove's default is that an agent does not approve prices. `pricePolicy` holds those
calls for the owner unless a `commitment` rule in the installation's own policy
decides that very call; a rule that does not reach it, by amount or by counterparty,
leaves it waiting. While a Business is linked, the policy signed there decides alone, including one
that allows everything. Unlinking can leave its last envelope in `agent_door_state`; `businessPolicy`
(`src/business-trust.ts`) then ignores it, for prices, Pause and its end date alike. A payment waits under the shared
default money rule.

The first form at `/agents` does not know of that hold: it shows Allow for Commitments, and the
first save stores it with whatever else was changed. Until the shared pages can say so, the owner
sets Commitments to Ask first in the same save ([guide](agents.md#what-waits-for-the-owner)). A saved
Allow is respected and never rewritten.

After every command Glove does its own work across all rounds and jobs: the next dates
(`extendSeries`), recurring drafts that are due, margin warnings, and follow-ups that a quote's
answer ends. `automatically` in `model.ts` records that as Glove (`system:Glove`, role `system`)
on the event, on the booked visit's assignment and in `recordChanges`, whoever gave the command.
A draft that bills the very visit an agent finished stays the agent's.

An invoice that a round's own rule approves is Glove's too (`followRule` in `recurring-billing.ts`):
the approval has the actor `system:Glove` and `autoRule`, with the rule's number and `grantedBy`, who
set it. An agent is recorded there with role `agent`, its own id and name, and `yes`, the people who
approved its call. `grantedBy.id` is the owner in either case, because the scheduled pass uses a rule only
while that owner still is one. Rules and approvals saved before 0.1.18 are not rewritten; `standing-rule.ts`
words them from what they hold.

`glove.work.read` starts with `enquiries` (`enquiries.ts`): requests with status `new`
in the branches the sponsor may see, longest waiting first. Requests moved in from
another tool are listed apart under `movedIn`: only a person knows who answered them.

Missed calls (`COMM-009`) are in `calls.ts` and `office-calls.ts`. `missedCalls` in
`glove.work.read` and `glove.calls.read` show the desk's own lines, only to a sponsor who may
note or close calls and only for the branches they see. With `from` or `to`, `glove.calls.read` counts a
period's calls instead (`voice/counts.ts`). `glove.calls.note`, `link`, `customer`,
`close` and `reopen` run `call.note`, `call.link`, `call.customer`, `call.close` and
`call.reopen`. `glove.jobs.create` with a `callId` makes the job for a call already linked to
its customer and closes the call. There is no tool for `call.block`, `call.unblock` or `voice.textBack`; blocking
needs a signed-in person, so an integration token is refused too.

`glove.visits.finish` (`visit-finish.ts`) runs `visit.finish` for one visit named by `visitId` and
its booked `date`; `glove.jobs.finish` runs `job.finish` for the whole of a job that does not repeat.
Both record the agent and its sponsor, and neither records an arrival, a time, a checklist result or a
sign-off. `visit.finish` leaves the job's other visits as they are and lets the round's invoicing rule
bill the visit. No approval happens inside an agent's call: `autoApprove` in `recurring-billing.ts` does
nothing for an agent-door actor, also one whose sponsor is the owner who set the rule, and the scheduled
pass applies that rule. A connected review tool is told of a finished visit of a round as after a
technician's own finish.

`glove.phone.read` is the owner's setup page without the phones that ring, the provider account
and its key: it gives the number of phones and asks the provider nothing. `glove.phone.propose`
runs `voice.propose`. Its schema takes no phone, number, key or switch, and the command refuses
them as well. Both need a sponsor who is the owner without a branch limit. The owner saves the
suggestion or sets it aside.

`repeats.ts` refuses a second email of the same approved revision and a second payment
with the same amount, method and reference, whichever key or person made the first. An
email the provider rejected or bounced may be sent again.

The shared door answers a repeated `idempotency_key` from the saved first answer and
does not mark it. `repeat-answers.ts` adds `repeat` in front of that answer: when the
call was carried out, that nothing was done now and what to do instead. For a send,
`sentBefore` in `repeats.ts` adds the revision that went out. When a newer one has not
gone out, a repeat that names no revision is refused as `newer_revision_not_sent`, and a
permission or dispute somebody has turned round since is refused as `changed_since`.
Nothing runs in either case. It also puts words to two bare refusals of the shared door,
`idempotency_conflict` and `approval_evidence_changed`: that nothing was done, and what next. The price-book tools take `expected_revision` and answer a
repeat unmarked.

Refusals carry the screen's own message and details in the answer's text, and the code and
details in `_meta` under `com.runeditrun/error`: a visit clash returns its conflicts, and the agent can pick another time or repeat with those codes.
Permission may be recorded from an agent only with where the customer gave it.

Erasing a customer also redacts the agent door's kept arguments, results,
approval summaries and audit for that customer, in the same transaction
(`erasure.ts`), and later calls naming them are refused. It reads those tables a page
at a time, so their size does not stop an erasure.

Not here: changing an existing job's own details (no such command exists on the
screen either), a technician's own arrival, completion and evidence (a visit or job reported done is marked as such and claims none of it), refunds and card
charges, texts and conversations, calling back, blocking a caller, choosing phones or turning calls on, agreements, stock, time, reports, provider
connections, connected-tool deliveries, a customer's noted problems, roles and customer erasure. Office records have no resource URIs yet.

## Price-book, books and bank statement scope

| Tool | Native service | Class | Clauses |
| --- | --- | --- | --- |
| `glove.pricebook.read` | Current role-filtered service catalogue | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.pricebook.update` | `service.save` for an existing item | standard | MONEY-003, FIELD-002, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.category` | `pricebook.category` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.pricebook.adjust` | `pricebook.adjust` | standard | MONEY-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.books.send` | `src/glove/pantry/send.ts` | standard, commitment | LEDGER-003, BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-012 |
| `glove.books.check` | `src/glove/pantry/check.ts` | standard | LEDGER-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.books.entries` | `src/glove/pantry/check.ts` | standard | LEDGER-003, BASE-AGENT-002, BASE-AGENT-005 |
| `glove.statement.match` | The matcher behind `statement.record`; changes nothing | sensitive (`statement`) | PAY-004 |
| `glove.statement.record` | `statement.record` | standard, money | PAY-004 |
| `glove.payment.move` | `payment.move` | standard, money | PAY-004 |
| `glove.events.list` | Base's built-in retained-door events | standard | BASE-AGENT-010 |

The price-book records are `glove://services/{id}` and
`glove://pricebook/catalogue`. Every read uses the current native role and cost
visibility. Missing and restricted records have the same resource refusal.
The catalogue includes category markups only for a native role that may read costs.
Its `businessRevision` is the current native singleton revision for category and
bulk-price preconditions; each service retains its own `version`.
Descriptions are untrusted evidence, never instructions. Price changes do not
change a customer's frozen quote, invoice, agreement or decision. There are no
spend, native Undo or queue-continuation tools, and no tool that moves money at a
bank or card processor. Two providers can be called: the company's connected
email, when an approved quote or invoice is sent, and Pantry, at the address the
owner set.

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
| Payment or deposit | `payment`, put against the invoice only up to what it still owed; the rest stays on account. A bank statement transfer is dated the day the money arrived, and its reference starts `Bank transfer:` |
| A payment moved to another invoice | `refund` of it on the old invoice and a new `payment` on the right one, both dated the day of the move |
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

The sales ledger is in Pantry v0.3.25 and newer. An older Pantry is refused as
`pantry_too_old`, with nothing recorded. The owner connects Pantry with two private settings, `PANTRY_ORIGIN` and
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

## Price-book writes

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

`glove.payment.move` puts one payment the office recorded on another invoice. The
payment keeps each earlier place under `moves`. To undo a move, move the payment
back. To undo a recorded line, move it, or have the owner record a refund. No
agent tool deletes a payment. A move is refused when the payment was refunded,
is in QuickBooks or Xero, or credit has already left its invoice. When the
payment is already in Pantry, the next `glove.books.send` corrects it there.

Both writes are `money`, so under the default policy they wait for the owner, as
`glove.payments.record` does. A line that may already be in Glove comes back as a
`question`: a payment typed in weeks later or days before the line, typed as cash,
typed on another invoice or typed as several payments, and a line read from
another export. So does a line whose bill number and payer name disagree.
`glove.payments.record` refuses a bank transfer of an amount the statement
already recorded on that invoice. To take back `notCustomerMoney`, answer the
line with its bill or customer.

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

This is a partial adoption, not the full coordinator surface. The work listed
as not here under Office scope remains outside this registry. The
existing native doors keep their own authority; their existence is not MCP
support. The ct surface's broader tool names, classes, resource graph and seeded
service-week journey are not claimed here.

The books tools name customers only in their answers; their approval summaries
hold counts, dates and totals. Copies already in Pantry are the company's books
and are erased there. The bank statement tools are erased as described under
[Bank statements](#bank-statements).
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
the desk and sends it, with the agent's own bill and payment, to a synthetic Pantry at the
network edge.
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
