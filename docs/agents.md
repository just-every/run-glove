Glove's contract targets a **service coordinator** that takes requests through quotes, booking, field evidence, collection and recurring maintenance. Its tool table, resources, events and specialist journey are in the repository's [Agent surface](https://github.com/just-every/run-glove/blob/main/CONTRACT.md#agent-surface).

## Company policy in the target

The server computes each call's risk classes from the actual operation and current records. The company's policy decides what runs, enters review, waits for approval or is off. A draft is standard; customer contact adds external, a charge carries money and a binding decision carries commitment. Changes to authority and protective settings carry access and security. The surface also defines accounts, gated, destructive, sensitive and live when their factual tests apply.

People control policy and Pause. An agent acts for its named sponsor within that person's authority and never widens its own authority. Records distinguish the agent's work from a person's own decision.

## Invoice drafting in MCP

The [company agent door](https://github.com/just-every/run-glove/blob/main/docs/agent-door.md#invoice-drafting-and-approval)
lets the service coordinator draft an invoice from a completed job. The
company can require approval before the agent's commitment takes effect. The
approval page identifies the invoice revision, total, currency and customer ID.
The invoice records the agent that prepared it and the person who approved it.

## The current command door

The delivered Agent role signs in through its own invited account and uses Glove's command door. It prepares requests, quote drafts and revisions, dispatch proposals and invoice drafts within its existing role. The current implementation uses fixed role refusals and explicit owner grants for selected booking and same-day move actions. Those controls do not implement the target company-policy evaluator.

A dispatcher or owner decides current dispatch proposals; the existing desk roles decide quote prices and invoice revisions. The owner can grant the supported booking or move action with service, amount, daily-use and quiet-hour limits, revoke that grant and Pause agents. These are the current implementation's controls, not a shipped answer for any future risk class.

## The record

Under **More → Activity**, **Approvals** lists decisions with what was prepared, by whom, who decided and when. The job timeline records the actual actor and role. The contract’s Status table records where proof of the target policy behavior remains incomplete.

## Connecting to the current door

Invite the agent under **More → Team → People and roles** with the Agent role. Its sign-in reads `GET /api/glove/state` and sends commands to `POST /api/glove/commands`. The repository's [API reference](https://github.com/just-every/run-glove/blob/main/API.md) lists the currently supported commands and role permissions.
