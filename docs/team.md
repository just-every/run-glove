**More → Team** holds your business details, price book, technicians and the people who use Glove. Only the owner changes these.

## Business

Business name, tax ID (EIN), the time zone visits are booked in, email, phone and invoice payment terms in days.

## Price book

Each service has a code, a name, a unit, a price before tax and whether the 10% tax applies. Its checklist is one item per line; start a line with `*` to make it required before a job can be completed. Quotes and invoices take their lines from here; materials can be services too (for example refrigerant per kg).

## Technicians

A technician is the name shown on the dispatch board. Link each one to the person they sign in as, so their phone shows their visits. A technician moved in from ServiceM8 starts unlinked.

## People and roles

Invite someone with their name, email and role. Each person holds exactly one role, and nobody can change their own. The installation's owner is always Owner.

| Role | Can |
| --- | --- |
| Owner | Everything at the desk: business settings, price book, technicians, roles, move-in, approvals and invoices |
| Dispatcher | Customers and sites, requests, quotes (draft, approve the price, record sent and the answer), jobs, booking and changing visits, reviewing conflicts and late evidence, deciding agent proposals |
| Office | Customers and sites, requests, recording a quote as sent, preparing, approving, exporting and correcting invoices |
| Technician | Their own visits: arrival, checklist, notes, photos, materials and completion; never prices |
| Agent | Reads the desk's records and prepares requests, quote drafts, dispatch proposals and invoice drafts |
| Viewer | Reads the desk's records |

A role change applies to that person's very next action.

## Signed webhooks

Open **More → Team → Signed webhooks** to send booked-visit and paid-invoice events to another system. Add a name and a public HTTPS endpoint, choose the events and branch scope, and copy the signing secret into the receiving system. Glove shows the secret once.

The delivery log shows whether each event is queued, accepted, waiting for another attempt, or refused. Use the event ID to match a delivery to the receiver's records. Disable a subscription to stop future attempts. To replace its endpoint or secret, add a new subscription.
