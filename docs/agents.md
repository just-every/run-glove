An agent works in Glove through its own access, never through a person's
sign-in. There are three ways in:

- **Your own agent, with a key you make.** For an agent you run yourself, such as
  Claude Code or Codex. You need no Business account.
- **A grant from your installer.** Whoever installs Glove for you issues it.
  Both work at the agent door, `/mcp`, and the company's policy decides what the
  agent does alone and what waits for a person.
- **An integration token.** The owner issues one for a program that only needs the
  [command API](https://github.com/just-every/run-glove/blob/main/API.md).
  With the Agent role it prepares requests, quotes, dispatch proposals and
  invoice drafts, and cannot approve, send or record money. The owner's booking
  and move grants under **Manage → Team** apply to this role. Whatever its role, a
  token never approves a quote or invoice it prepared itself.

While Glove runs on your own computer, only an agent on that same computer can reach
it, and no email leaves. An agent elsewhere, and sending quotes or invoices by email,
need Glove [hosted online](https://run-glove.com/docs/hosting). No agent here answers
your phone or your customers' texts.

## Let your own agent in

1. Sign in as the owner and open **Manage → Team → Your own agent → Let your own
   agent in**. The page is `/agents/keys`.
2. Give the agent a name, choose what it may do and how long the key works.
   - **Look only** reads the office, the price book and the books, and matches a
     bank statement without recording it. It opens no tool that changes anything.
   - **Look and work** also does the office work in the table below. Your policy
     decides which of it waits for your yes. A key never gives that yes.
3. Connect your agent. **The key is shown once.** Keep it out of chats and shared files.
   - **Claude Code.** Run the whole block in an interactive Bash or zsh terminal. Wait
     for **Paste key (hidden)**, then copy **Key** from the page, paste it there and
     press Enter. Nothing shows as you paste. Never paste the key at a shell prompt. If
     `claude mcp add-json --help` does not offer `-` for standard input, update Claude Code.
   - **Codex.** Add the lines to `~/.codex/config.toml`. They hold the key.
   - **Any other MCP client** takes the address and sends the key as a bearer token.

Both clients keep the key in plain text in your user settings, so protect those and
their backups.

Making a key needs a fresh sign-in by mail. In a Glove linked to a Business, open
Glove from the Business instead. A Glove that sends no mail and has no Business asks
for nothing more than the owner's session. The key works until its end date, until
you press **Stop** beside it, or until your account or role changes. A stopped or
unknown key gets **401**. **Pause** holds every agent, also this one. Each new key is a
new agent with its own connection name. **Stop** does not remove the old connection from
your client: check its address and name, then use `claude mcp remove --scope user NAME`,
or delete its lines from the Codex file. Connections made before 0.1.23 are called `glove`.

The page also lists what your policy lets an agent do without asking you. Without a
Business, approving a price is not among it until your own policy allows that: see
[What waits for the owner](#what-waits-for-the-owner).

## The first yes, in a Glove linked to a Business

Whoever set Glove up, or signed in with `rer signin`, can read what an agent asks and
pause agents. To say yes or no, make a key or let agents work again, the owner opens
Glove from the Business. That shows who they are, and no mail is needed. Until then the
page says so and links to the Business; the API answers 403 `person_proof_required`.
A person who signed in through a mailed link can decide as before.

## Records coming in

In a Glove linked to a Business, an agent may record a bank statement straight away.
That is the only agent tool that brings records in from a file. The owner can turn it
off at `/agents` under **Records coming in**, and on again. While it is off the call is
refused as `imports_closed`, `glove.statement.match` still reads a statement, and all
other work goes on. The move-in kit is not affected: only the owner uses it, on
its own screen.

## Give an agent its grant

Whoever installs Glove for the owner puts a public key in the Worker setting
`RER_AGENT_INSTALLER_KEYS` (JSON, public JWKs by key id) and keeps the private
key. They then issue the grant:

```sh
rer agent-grant issue --origin https://glove.example --key installer.json \
  --job office --scope "office:read office:write payments:match payments:record pricebook:read pricebook:write books:send books:check books:entries" \
  --agent-id office --agent-name "Office agent" --out grant.json
```

The agent sends the grant's token as its bearer token to `/mcp`. The grant acts
for the current Glove owner and can be narrower than the job. The owner sees the
agent, pauses it or revokes it at `/agents`. A company connected to Business can
use a Business access token instead. Without valid credentials the door returns
**401** and names its metadata at `/.well-known/oauth-protected-resource/mcp`.

## One call, start to finish

An MCP client such as Claude Code or Codex writes these messages for you. To call the door
yourself, send each message as one `POST` to `/mcp` with your key. No session has to be opened first.

```sh
curl https://glove.example/mcp \
  -H "Authorization: Bearer $GLOVE_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-11-25" \
  -d '{ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": { "name": "glove.work.read", "arguments": {} } }'
```

`tools/list` in place of `tools/call`, with `"params": {}`, names every tool your key opens and the
arguments each one takes. The examples further down show only `params`. This is a whole message
for a change, with its `idempotency_key` among the `arguments`:

```json
{ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
  "params": { "name": "glove.visits.finish", "arguments": {
    "visitId": "…", "date": "2026-12-23",
    "note": "Tom rang at 4 pm: lawns mown",
    "idempotency_key": "lawns-2026-12-23" } } }
```

The answers below are shortened: a real one holds more fields. A client that knows only the ones
named here can do the work.

**Done.** The answer is in `result.structuredContent`. `result.content` holds the same as JSON text.

```json
{ "jsonrpc": "2.0", "id": 2, "result": {
  "isError": false,
  "structuredContent": {
    "record": { "id": "…", "status": "completed", "date": "2026-12-23" },
    "invoice": { "number": "INV-0001", "status": "draft" },
    "waiting": ["…"], "alsoHappened": ["…"] },
  "content": [{ "type": "text", "text": "…" }],
  "_meta": { "com.runeditrun/decision": { "disposition": "autonomous" } } } }
```

**Waiting for a person.** `isError` is true, but nothing failed: a person was asked, and nothing has
been done yet. Give that person the `url`. They can answer until `expires_at`. This is the answer to
`glove.invoices.approve` with the `invoiceId`, the `revision` you read and an `idempotency_key`:

```json
{ "jsonrpc": "2.0", "id": 3, "result": {
  "isError": true, "requestState": "…",
  "content": [{ "type": "text", "text": "{\"code\":\"approval_required\",\"message\":\"…\",\"next\":\"…\",\"status\":\"pending\"}" }],
  "_meta": { "com.runeditrun/error": { "code": "approval_required",
    "approval": { "id": "…", "url": "https://glove.example/agents/approvals/…", "expires_at": "…" } } } } }
```

Their yes carries out a change at once. To get its answer, send the same change again with the same
`arguments` and the same `idempotency_key`:

- Not decided yet: the same waiting answer. Ask again later, every minute or so at most. Start nothing
  that depends on it, and do not try another way to the same result. Unrelated work can go on.
- Yes: the answer, starting with `repeat`, because the work was done when they said yes. `approvedBy`
  names you, who carried it out; the person who said yes is on the page of the `url`.
- No, or too late: refused, as `approval_rejected` or `approval_expired`.

A read has no key: send it again with the same `arguments` and add the `requestState` beside them,
`"params": { "name": …, "arguments": …, "requestState": "…" }`. Without it, the read asks the
person again. A change does not need it: its `idempotency_key` is enough.

**Refused.** `isError` is true and there is no `approval`. Nothing was changed. The reason is in
`_meta` under `com.runeditrun/error` as `code`. The text in `content` is JSON with the same `code`,
a `message` and what to do `next`.

```json
{ "jsonrpc": "2.0", "id": 4, "result": {
  "isError": true,
  "content": [{ "type": "text", "text": "{\"code\":\"visit_finished\",\"message\":\"…\",\"next\":\"…\"}" }],
  "_meta": { "com.runeditrun/error": { "code": "visit_finished", "next": "…" } } } }
```

All three come with HTTP **200**. A key that does not work (**401**), a tool it does not open (**403**)
and a message the door cannot read (**400**) come with `error` in place of `result`:
`error.data` holds `code`, `message` and `next`.

## What it can do

| Tools | Scope | Work |
| --- | --- | --- |
| `glove.work.read` | `office:read` | Start here: new customer requests nobody has answered, visits whose day passed without being finished, then what to approve, send, book, bill or chase today. |
| `glove.customers.read`, `glove.jobs.read`, `glove.visits.read`, `glove.quotes.read`, `glove.invoices.read` | `office:read` | Find records, balances, email delivery and what is overdue. A visit's `recorded` holds the technician's work done, findings and parts; `reported` holds what the office was told about a visit marked done for them. `movedInFrom` shows what an old system said: its notes, its status, and a price or repeat that did not move in. |
| `glove.customers.update`, `glove.sites.update`, `glove.customers.permission` | `office:write` | Customers, addresses, and a permission with where the customer gave it. |
| `glove.requests.record`, `glove.requests.contacted`, `glove.requests.close` | `office:write` | A customer's request: asked for by phone, answered by somebody, or come to nothing. |
| `glove.calls.read` | `office:read` | Calls to your business number that nobody took: who rang, how often, and how long they have waited. With `from` and `to`, how the calls of those days went. |
| `glove.calls.note`, `glove.calls.link`, `glove.calls.customer`, `glove.calls.close`, `glove.calls.reopen` | `office:write` | Write down what was said, say who rang, and close a call or put it back. |
| `glove.phone.read`, `glove.phone.propose` | `office:read`, `office:write` | Only for the owner's agent: read how your phones ring, and suggest another way. |
| `glove.jobs.create`, `glove.visits.book`, `glove.visits.change`, `glove.visits.cancel` | `office:write` | Jobs and visits. |
| `glove.visits.finish` | `office:write` | Mark one visit done, as reported to the office: one date of a round, or one of several visits on a job. The other visits stay. |
| `glove.jobs.finish` | `office:write` | Mark the whole of a job that does not repeat done and draft its invoice, in one call. |
| `glove.rounds.create`, `glove.rounds.change`, `glove.rounds.end`, `glove.rounds.billing` | `office:write` | Repeating jobs, how they end and how they are invoiced. |
| `glove.quotes.prepare`, `glove.quotes.revise`, `glove.quotes.approve`, `glove.quotes.send`, `glove.quotes.answer` | `office:write` | Quotes, and the customer's yes or no. |
| `glove.invoices.prepare`, `glove.invoices.revise`, `glove.invoices.approve`, `glove.invoices.send`, `glove.invoices.dispute` | `office:write` | Bills, and pausing reminders on a disputed one. `notices` on a draft says what to look at before it is approved, such as a part it carries as an agreed line and again as recorded on site. |
| `glove.payments.record` | `office:write` | A payment already received. |
| `glove.statement.match` | `payments:match` | See which invoice each line of a bank export pays, and why. |
| `glove.statement.record` | `payments:record` | Record the clear lines and return the rest as questions. |
| `glove.payment.move` | `payments:record` | Move a payment from the wrong invoice to the right one. |
| `glove.pricebook.read`, `glove.pricebook.update`, `glove.pricebook.category`, `glove.pricebook.adjust` | `pricebook:read`, `pricebook:write` | The price book. |
| `glove.books.send` | `books:send` | Record every new bill, credit, payment and refund in Pantry, once. |
| `glove.books.check` | `books:check` | Ask whether Pantry and Glove agree for a period. |
| `glove.books.entries` | `books:entries` | Read the same entries for any other ledger. |
| `glove.events.list` | `events:read` | Agent-door events, with your own key or a Business token. |

Each write runs the same command, checks and history as the office screen, needs
an `idempotency_key`, and is recorded as the agent acting for its sponsor. What Glove then does
by itself, after anybody's change, is recorded as Glove's own work: the next dates of every
round, a draft that a round's rule had due, a warning about a job's margin. That can
concern other customers. Their history names Glove, never the agent, and the agent's answer
does not mention them.

**Work reported done.** When the company tells you that work is done and nobody recorded it on a
phone, choose by what was reported:

| What is done | Call |
| --- | --- |
| One date of a round (a job that repeats), or several dates: one call for each | `glove.visits.finish` |
| One visit of a job that has more visits to come | `glove.visits.finish` |
| The whole of a job that does not repeat | `glove.jobs.finish` |
| A visit the technician already finished, listed under `unbilled` | `glove.invoices.prepare` with `jobId` and `visitId` |

Use your own key for this. Never sign in as a person or use a person's session: the history
would then name somebody who did not do it.

**One visit.** Find it in `pastVisitsNotFinished` or `nextVisits` of `glove.work.read`, or with
`glove.visits.read`. Then make one call for each visit that was reported, with a new
`idempotency_key` each. This is the `params` of
[the whole message](#one-call-start-to-finish):

```json
{ "name": "glove.visits.finish", "arguments": {
  "visitId": "…", "date": "2026-11-12",
  "note": "Tom rang at 4 pm: lawns mown and edged, clippings taken away",
  "idempotency_key": "…" } }
```

- `date` is the day the visit is booked for. It has to match, so that a wrong or moved visit is
  refused and not finished by mistake.
- `note` is what was reported and by whom. The history shows it with your name, your sponsor and
  the visit. Glove adds that no arrival, time or sign-off was recorded. Do not put in what nobody
  told you.
- `record` in the answer is the visit. Its `completedAt` is when Glove was told, not when the work
  ended.
- `job` says how many visits are left (`visitsLeft`), which comes next (`nextVisit`), and which
  earlier dates nobody finished (`earlierNotFinished`, counted among those left). Ask about those. Do not finish them because
  a later one was reported.
- `invoice` is the draft, `waiting` what still needs a person, and `alsoHappened` what else the
  finish did or did not set going, such as the round's next dates that Glove booked. The history names Glove for
  those, not you.
- If two of the customer's jobs could be meant, or the report names no day, ask before you call.

`billing.state` says how this visit is billed, and `billing.by` whether the invoicing rule or this call
drafted it. The round's own invoicing rule comes first:

| `billing.state` | What it means |
| --- | --- |
| `drafted` | `invoice` is this visit's draft: from the round's rule, or from this call where no rule was ever set. |
| `later` | A fixed monthly invoice, or the one invoice when the job closes, covers it. Draft nothing. |
| `left` | The rule is paused or as needed, or you gave `invoice` false. Ask the office, then use `glove.invoices.prepare`. |
| `needs price` | The rule had no price for it. Ask, then use `glove.invoices.prepare` with `lines`. |
| `billed` | An invoice already covers it. |
| `with the job` | The job does not repeat. It is billed once, when you finish the whole job. |

Leave out `lines`, `discount` and `invoice` on a round that has a rule: they are refused as
`billing_rule`. `glove.jobs.read` shows the rule as `round.billing`; null means that none was
ever set. Then the call drafts this visit's invoice from the job's own price, `lines` replaces that
price and `invoice` false drafts nothing. If you are not sure that the visit is billed by itself,
use `invoice` false and ask. `glove.rounds.billing` sets a rule for later visits.

Every refusal leaves the records as they were and says in `next` what to do:

| Refusal | Why |
| --- | --- |
| `visit_finished` | Somebody finished it already. The answer names who and the invoice. |
| `visit_date`, `visit_ahead`, `visit_state` | It is on another day, still ahead, or cancelled. |
| `timer_running` | The technician's timer still runs on it, so the work may not be over. |
| `checklist` | Required items are not recorded on this visit. Ask, and say why in `checklistReason`. The items stay named as not recorded. |
| `last_visit` | It is the only visit left on a job that does not repeat: finish the whole job. |
| `no_lines`, `unpriced_materials` | There is nothing to price it with. Give `lines`, or `invoice` false. |

This call never approves, collects or sends. The draft waits for `glove.invoices.approve`, which
the company's policy rules as before. If the owner let a round approve its own fixed invoices,
Glove's scheduled check does that as the owner within about 15 minutes, not your call. Finishing
the last visit of a round that has ended also completes its job.

Glove tells the customer nothing about it. **A review tool the owner connected is told of every
finished visit of a round**, by you or by a technician, and may then write to the customer by its
own settings; `alsoHappened` says so when one is connected. The technician may still record the
visit on their phone. That replaces your report on the visit, and it is not billed again.

You need `office:write`, and your sponsor's role has to allow it: Owner, Dispatcher and Office do.
In a custom role the owner ticks *Mark one visit done as reported to the office*. Drafting where
no rule was set also needs the right to prepare invoices.

**A finished job.** For the whole of a job that does not repeat, call `glove.jobs.finish` with the `jobId` and a `note` of what was done. It closes the
job and the visits that took place, and answers with the draft invoice. It never claims an
arrival or a sign-off, and the customer hears nothing. A visit still to come is refused as
`visits_booked`; cancel it first. Required checklist items nobody recorded are refused as
`checklist` until `checklistReason` says why. `notices` on a draft invoice says what to put
right before it is approved, such as terms that do not say how to pay. A notice does not stop the
approval. Tell the owner first all the same, because approving fixes that revision as it stands.

**Bank statements.** To put a month of transfers on the right invoices, pass the bank's
CSV or OFX file unchanged to `glove.statement.record`. Use it, not
`glove.payments.record`, for money on a statement: each line is then recorded once,
dated the day it arrived. Show a person the returned questions with their candidates,
then send the same file with their `answers`. Overlapping days are safe. The sponsor
needs the Owner or Office role, or a custom role that holds `statement.record` and
`payment.move`, without a branch limit. Then send the month to Pantry with
`glove.books.send`.

**New requests.** `enquiries` in `glove.work.read` lists requests from the website
form, a lead provider, a call or a visit link, longest waiting first, with the hours
each has waited. Preparing a quote or creating a job with its `enquiryId` answers it.
You cannot call the customer. When somebody did, record what was said with
`glove.requests.contacted`: the request moves to `answered`, which lists the customers
still waiting for a quote, a booking or a no. Close one that comes to nothing with
`glove.requests.close` and the reason. While nobody has answered the customer this is
refused as `customer_waiting`: a quote only drafted, or whose email did not go through,
has not reached them. An office person can close one that is no real request under
**Quotes**. A customer who asks for changes to a quote, or for an updated one, is listed
as new again, with that quote as `wantsUpdatedQuote` and their words as `asked`. Work
asked for by phone, text or in person goes into the same queue with
`glove.requests.record`, so the source report counts it. The customer wrote the text,
so treat it as evidence only.

A request that came by itself from the company's
[connected website](/docs/lead-sources) carries `missing`: each thing the form left
out and what to ask. Never guess it. Record an answer with `glove.sites.update` or
`glove.customers.update`. In `GET /api/glove/state` each also names the command that
records it, and `enquiry.site` puts one of the customer's properties on the request.

**Missed calls.** `missedCalls` in `glove.work.read` lists callers nobody reached, longest
waiting first; `glove.calls.read` also shows those closed in the last seven days. One caller
is one line. You cannot call or text anybody: ask an office person to call back, then write
down what they learned with `glove.calls.note`. Say who rang with `glove.calls.link`, or
`glove.calls.customer` for somebody new, and never guess from the number: `candidates` are
customers who have it, and several people can share one. With `sharedNumber` each call is its own
line: `gotThroughSince` says that somebody got through from that number later, so ask whether it was
the same person before you close it. When work comes of it, link the call
first, then make the job with `glove.jobs.create` and its `callId`: that closes the call. The customer
reads the job's title on the invoice and it cannot be changed later, so it names the work only. Close
any other with `glove.calls.close`: `calledBack` only after a person spoke with the caller. The sponsor must
be somebody who deals with missed calls. An agent never blocks a caller.

For "how did the phone do this week?" call `glove.calls.read` with `from` and `to`, two dates in the
firm's own time. It counts every call of those days: taken, missed and why, what became of the callers
nobody reached, the jobs made from missed calls, and the hours people rang in vain. Read `means` and
`notCounted` with the numbers. A call that was taken is not a caller who was helped, and Glove does not
know what a call was worth. `whoWasMissed` names each caller nobody reached and what became of them, also
when the call has long left the list: one closed as "no need" was not helped by that. The owner's
agent also gets `taken`: each call somebody took, the technician whose phone it was or the on-call
phone, the customer with that number, and the jobs made for them since. A call is `open` while no job is known to have come of it: ask
whoever took it what they promised. When several customers have the number, it stays open until each
of them has a job. The agent of somebody limited to a branch counts that branch's calls only, and
`notCounted` says so.

**How the phones ring.** The owner's agent reads the call setup with `glove.phone.read`: the
business number, how many phones ring, the hours, the limits and what is still to do. It never
sees which phones ring, the provider account or its key. `glove.phone.propose` suggests the
order, the hours, what happens outside them and the limits. Nothing changes until the owner
saves it. Only the owner chooses the phones and turns calls on. **Pause** stops these tools too; it does
not stop your phones from ringing.

**When an answer is lost,** repeat the call with the same `idempotency_key`. With a new
key, an email already sent for that revision is refused as `already_sent`, and the same
payment (amount, method and reference) as `already_recorded`. Send `again: true` only
when the customer asked for another copy or their address was corrected. If the owner has set
that work to *Ask first* since, the repeat is refused as `approval_required` without an `approval`:
nothing was done now, and the earlier call may have been. Read the record to see.

**Did it really leave?** An answer with `repeat` belongs to an earlier call with that key:
`repeat.at` says when and `repeat.revision` which revision went out then. Nothing was sent
or recorded now. The records in it are as they were then: an invoice shown as a draft may be
approved since, so read it again before you act on it. A send the owner approved while you waited is answered this way too, and
one approved after the document was revised is refused.

Give each send the `revision` you read, and a new `idempotency_key` for each revision; if
the document has moved on, the call is refused as `revision` and nothing leaves.
Without `revision`, an old key for a document revised since is refused as
`newer_revision_not_sent`, and `next` says how to send the newer one. A key used again with
other arguments is refused as `idempotency_conflict`, and `next` says to use a new one.
Tell a customer it is on its way only after an answer that names the revision they expect.
`emails` on `glove.quotes.read` and `glove.invoices.read` shows how each one went.

The books tools need Pantry v0.3.25 or newer, which has the sales ledger. An older
Pantry is refused as `pantry_too_old` and nothing is recorded there. To keep Pantry up to date, call `glove.books.send` with no arguments and follow
`next` when it is refused. Then call `glove.books.check` with the first and last
day of the month. The sponsor must be an owner or office person who sees every branch.

## What waits for the owner

Until the owner changes the policy at `/agents`, approving a price, recording a
payment, recording a bank statement and moving a payment wait for them. The agent gets an approval to share, and repeats the
same call once it is decided. Everything else runs at once.

**Saving the policy for the first time.** The form at `/agents` shows *Allow* for **Commitments**,
although Glove holds prices until a policy is saved. Whatever you came to change, the first save
stores every answer the form shows. To keep prices with you, set **Commitments** to *Ask first* in
that same save. This is about a Glove on its own; a Glove linked to a Business follows the policy
kept there, [until it is unlinked](#after-a-business-is-unlinked).

Two answers reach further than their names say:

- **Commitments** covers approving the price of a quote, an invoice or a round that approves its
  own invoices. It also covers recording a customer's answer to a quote and sending entries to
  Pantry. Before a policy is saved only prices wait; once it is saved with *Ask first*, all of
  these do. *Allow* lets agents approve prices without a person.
- **Everyday work** covers reading as well as changing. With *Ask first* an agent waits for a yes
  before it reads the day's work, a job or an invoice, and before it books or finishes a visit.
  Each read is asked for on its own.

The owner can let the agent do more, up to an amount, by adding rules above the others under
**Edit policy document**:

```json
{ "id": "prices", "class": "commitment", "max": { "amount": 50000, "currency": "USD" }, "do": "autonomous" },
{ "id": "larger-prices", "class": "commitment", "do": "approval", "approver": ["role:owner"], "wait": "P7D" },
{ "id": "received", "class": "money", "max": { "amount": 50000, "currency": "USD" }, "do": "autonomous" }
```

Amounts are in the smallest unit of the currency. Without the second rule, a larger
price still waits for the owner. While Glove is linked to a Business, the policy signed there decides
alone: if it lets agents do everything, an agent may approve its own prices. To keep prices with a person,
add a rule for `commitment` there. A signed-in person manages policy,
Pause, approvals and audit at `/agents`. Only a technician records their own arrival,
checklist and sign-off.

### If a policy was already saved

A saved *Allow* for **Commitments** may be the owner's choice, or it may have come along with another
answer. The saved policy cannot tell which, so Glove neither guesses nor changes it. The owner checks
three things once:

1. **The policy.** Open `/agents` and read **Commitments** under **Agent policy**. If a form with
   **Save policy** is there instead, nothing was ever saved in Glove, and prices wait, also after a
   Business was unlinked. *Ask first* or *Block*: agents approve no price alone. *Allow*: they do. If that
   is what you want, leave it. If not, open **Edit policy document**, replace the rule with
   `"class": "commitment"` with this one, and save:

   ```json
   { "id": "commitment", "class": "commitment", "do": "approval", "approver": ["role:owner"], "wait": "P30D" }
   ```

   To hold only prices above an amount, use the rules shown above instead.
2. **Prices already approved.** In **Activity**, the list **Approvals** names who decided each one. Look
   at those an agent decided since the policy was saved. A changed policy takes nothing back.
3. **Every repeating job.** While Commitments was *Allow*, an agent could also let a round approve its own
   fixed invoices. That goes on after you change the policy: see the next section.

In a Glove linked to a Business, the policy is kept in Business. Check the first point there; the other
two are checked here in the same way.

### After a Business is unlinked

The policy signed in the Business ends with the link, and so does a Pause set there. From then on:

- Glove follows its own policy again: the one saved at `/agents`, also if it was saved before linking. If none
  was ever saved, prices wait for the owner and other work goes on.
- Agents with a key made in Glove keep working. Agents of the Business are no longer let in. An agent the
  installer let in works on only while the installer's key is still in Glove's settings.
- A request that was waiting stays open, and your yes still runs it.
- A round that approves its own invoices goes on doing so: see the next section.

A saved *Allow* for **Commitments** therefore counts again at once. To be sure of what your agents may do, pause
them in Glove before you unlink, set **Commitments** to *Ask first* afterwards, and only then let them work again.

**If you unlinked before Glove 0.1.18**, your own agents could approve prices for up to 15 minutes, unless
a plain *Ask first* was saved in Glove. After that every call was refused as `policy_unavailable`. With 0.1.18
they work again by themselves. Check the prices they approved in those minutes, under **Approvals** in
**Activity**, and every repeating job. If `/agents` still says *Managed in Business*, Glove is still linked.

### Rounds that approve their own invoices

A repeating job billed at a fixed price can approve each of its invoices by itself. This is a standing
permission. Nobody looks at the single invoice, and Glove acts on it about every 15 minutes. Three
decisions are therefore named apart:

| Who decided | What the invoice and **Approvals** say |
| --- | --- |
| A person | Their name |
| An agent, in its own call | The agent and whom it works for, such as *Office agent for Olivia Owner* |
| A standing permission | Approved automatically under billing rule 1, and who set that rule |

A rule an agent set is marked *(agent)*, with the name of whoever said yes to that call, if somebody did.
A rule saved before Glove 0.1.18 has no such mark, but its name shows it: *Office agent for Olivia Owner*
is an agent, *Olivia Owner* alone is a person.

**To review them**, open each repeating job and read **Recurring billing**. *Fixed invoices are approved
automatically* means the permission is on. If you do not want it, untick **Authorize automatic approval of
these fixed invoices**, leave **Billing from** at today, give a reason and save. Later invoices then
wait for you. Three things to know:

- Setting Commitments to *Ask first* stops an agent from turning on another one. It does not turn off one
  that is on. Neither does pausing your agents or ending a key.
- A visit booked for a day before the change still follows the old rule, also when it is finished later.
- The box shows what the last rule said. If you change only the price, the permission stays on, now set by you.

An agent sees the same in `round.billing` of `glove.jobs.read` (`autoApprove`, `setBy`) and in `approvedBy`
of `glove.invoices.read`, where `automaticUnder` names the rule.

Finished jobs, and each finished visit of a round, reach a connected review tool by
themselves; do not enter them there by hand. A bill disputed with
`glove.invoices.dispute` tells it too that something is open. With an integration
token, `GET /api/glove/tools` says for each one whether it was delivered, and if not
why and what to do; `tool.send` sends a failed one again; and `customer.problem`
notes a complaint, a redo or a dispute, which a person at the desk settles. The
agent door has no tool for these three yet: ask an office person.

See the [machine-readable agent surface](https://github.com/just-every/run-glove/blob/main/agent-surface.json),
the [agent door guide](https://github.com/just-every/run-glove/blob/main/docs/agent-door.md)
and the [native command API](https://github.com/just-every/run-glove/blob/main/API.md).
