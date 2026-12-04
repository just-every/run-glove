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
| `glove.events.list` | `events:read` | Read retained agent-door events. |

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
