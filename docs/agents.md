Connect the service coordinator to `/mcp` with a Business access token for
this installation and a named sponsor. Without valid credentials, the door
returns **401** and points the client to the protected-resource metadata at
`/.well-known/oauth-protected-resource/mcp`. Use `tools/list` with the token
to discover what its scopes and the sponsor's current role allow.

| Tool | Scope | Work |
| --- | --- | --- |
| `glove.pricebook.read` | `pricebook:read` | Read the service catalogue and current revisions. |
| `glove.pricebook.update` | `pricebook:write` | Update an existing service. |
| `glove.pricebook.category` | `pricebook:write` | Set a price category and its markup. |
| `glove.pricebook.adjust` | `pricebook:write` | Adjust prices in a category. |
| `glove.statement.match` | `payments:match` | See which invoice each line of a bank export pays, and why. |
| `glove.statement.record` | `payments:record` | Record the clear lines and return the rest as questions. |
| `glove.payment.move` | `payments:record` | Move a payment from the wrong invoice to the right one. |
| `glove.events.list` | `events:read` | Read retained agent-door events. |

To put a month of transfers on the right invoices, pass the bank's CSV or OFX
file unchanged to `glove.statement.record`. Show a person the returned
questions with their candidates, then send the same file with their `answers`.
Overlapping days are safe. The sponsor needs the Owner or Office role, or a
custom role that holds `statement.record` and `payment.move`, without a branch
limit. A policy can review or hold each recording by its total amount.

Price-book writes require an unscoped native Owner sponsor and the company's
signed policy. Use the current record revision and an idempotency key for each
new write. The policy can hold work for review or approval. A signed-in person
manages policy, Pause, reviews and audit at `/agents`. Native Activity names the
agent and the sponsoring person.

Glove's separately invited Agent role prepares requests, quotes, dispatch
proposals and invoice drafts through the native command door. Owners manage
that role and its bounded booking and move grants under **More → Team**.

See the [machine-readable agent surface](https://github.com/just-every/run-glove/blob/main/agent-surface.json),
the [agent door guide](https://github.com/just-every/run-glove/blob/main/docs/agent-door.md)
and the [native command API](https://github.com/just-every/run-glove/blob/main/API.md).
