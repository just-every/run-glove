An agent works in Glove through its own access, never through a person's
sign-in. There are two ways in:

- **The agent door, `/mcp`.** The agent runs the office here with its own grant.
  The company's policy decides what it does alone and what waits for a person.
- **An integration token.** The owner issues one for a program that only needs the
  [command API](https://github.com/just-every/run-glove/blob/main/API.md).
  With the Agent role it prepares requests, quotes, dispatch proposals and
  invoice drafts, and cannot approve, send or record money. The owner's booking
  and move grants under **More → Team** apply to this role.

## Give an agent its grant

Whoever installs Glove for the owner puts a public key in the Worker setting
`RER_AGENT_INSTALLER_KEYS` (JSON, public JWKs by key id) and keeps the private
key. They then issue the grant:

```sh
rer agent-grant issue --origin https://glove.example --key installer.json \
  --job office --scope "office:read office:write pricebook:read pricebook:write" \
  --agent-id office --agent-name "Office agent" --out grant.json
```

The agent sends the grant's token as its bearer token to `/mcp`. The grant acts
for the current Glove owner and can be narrower than the job. The owner sees the
agent, pauses it or revokes it at `/agents`. A company connected to Business can
use a Business access token instead. Without valid credentials the door returns
**401** and names its metadata at `/.well-known/oauth-protected-resource/mcp`.

## What it can do

| Tools | Scope | Work |
| --- | --- | --- |
| `glove.work.read` | `office:read` | Start here: what to approve, send, book, bill or chase today. |
| `glove.customers.read`, `glove.jobs.read`, `glove.visits.read`, `glove.quotes.read`, `glove.invoices.read` | `office:read` | Find records, balances, email delivery and what is overdue. |
| `glove.customers.update`, `glove.sites.update`, `glove.customers.permission` | `office:write` | Customers, addresses, and a permission with where the customer gave it. |
| `glove.jobs.create`, `glove.visits.book`, `glove.visits.change`, `glove.visits.cancel` | `office:write` | Jobs and visits. |
| `glove.rounds.create`, `glove.rounds.change`, `glove.rounds.billing` | `office:write` | Repeating jobs and how they are invoiced. |
| `glove.quotes.prepare`, `glove.quotes.revise`, `glove.quotes.approve`, `glove.quotes.send`, `glove.quotes.answer` | `office:write` | Quotes, and the customer's yes or no. |
| `glove.invoices.prepare`, `glove.invoices.revise`, `glove.invoices.approve`, `glove.invoices.send`, `glove.invoices.dispute` | `office:write` | Bills, and pausing reminders on a disputed one. |
| `glove.payments.record` | `office:write` | A payment already received. |
| `glove.pricebook.read`, `glove.pricebook.update`, `glove.pricebook.category`, `glove.pricebook.adjust` | `pricebook:read`, `pricebook:write` | The price book. |
| `glove.books.send` | `books:send` | Record every new bill, credit, payment and refund in Pantry, once. |
| `glove.books.check` | `books:check` | Ask whether Pantry and Glove agree for a period. |
| `glove.books.entries` | `books:entries` | Read the same entries for any other ledger. |
| `glove.events.list` | `events:read` | Agent-door events, with a Business token. |

Each write runs the same command, checks and history as the office screen, needs
an `idempotency_key`, and is recorded as the agent acting for its sponsor.

To keep Pantry up to date, call `glove.books.send` with no arguments and follow
`next` when it is refused. Then call `glove.books.check` with the first and last
day of the month. The sponsor must be an owner or office person who sees every branch.

## What waits for the owner

Until the owner changes the policy at `/agents`, approving a price and recording
a payment wait for them. The agent gets an approval to share, and repeats the
same call once it is decided. Everything else runs at once. The owner can let
the agent do more, up to an amount, by adding rules above the others:

```json
{ "id": "prices", "class": "commitment", "max": { "amount": 50000, "currency": "USD" }, "do": "autonomous" },
{ "id": "larger-prices", "class": "commitment", "do": "approval", "approver": ["role:owner"], "wait": "P7D" },
{ "id": "received", "class": "money", "max": { "amount": 50000, "currency": "USD" }, "do": "autonomous" }
```

Amounts are in the smallest unit of the currency. A policy signed in Business
decides alone, so set these rules there. A signed-in person manages policy,
Pause, approvals and audit at `/agents`. The technician still marks their own
visits arrived and finished.

See the [machine-readable agent surface](https://github.com/just-every/run-glove/blob/main/agent-surface.json),
the [agent door guide](https://github.com/just-every/run-glove/blob/main/docs/agent-door.md)
and the [native command API](https://github.com/just-every/run-glove/blob/main/API.md).
