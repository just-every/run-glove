**Team** holds your business details, price book, technicians and the people who use Glove. Only the owner changes these.

## Business

Business name, tax ID (EIN), the time zone visits are booked in, email, phone and invoice payment terms in days. A New Zealand business enters its GST number instead of an EIN. If its check digit does not match, Glove says so at once; correct it, or tick **Keep this number as entered**.

## Price book

Each service has a code, a name, a unit, a price before tax and whether tax applies. The tax rate comes from your own settings: a US business enters its sales tax rates under **Business** and starts with none, while Australian GST is 10% and New Zealand GST is 15%. Its checklist is one item per line; start a line with `*` to make it required before a job can be completed. Quotes and invoices take their lines from here; materials can be services too (for example refrigerant per kg).

## Technicians

A technician is the name shown on the dispatch board. Link each one to the person they sign in as, so their phone shows their visits once Glove is [hosted online](https://run-glove.com/docs/hosting). A technician who came with a move-in starts unlinked.

Under **Field pricing**, the owner can allow the technician's linked sign-in to draft quotes and change orders online. Set the minimum and maximum unit prices as whole percentages of the price-book price. Uncheck **Allow online field pricing** and save to withdraw access.

## People and roles

Invite someone with their name, email and role. Each person holds exactly one role, and nobody can change their own. The installation's owner is always Owner.

| Role | Can |
| --- | --- |
| Owner | Everything at the desk: business settings, price book, technicians, roles, move-in, approvals and invoices. An owner who does the work and is linked to a technician also records and completes that technician's visits, and no others |
| Dispatcher | Customers and sites, requests, quotes (draft, approve the price, record sent and the answer), jobs, booking and changing visits, reviewing conflicts and late evidence, deciding agent proposals, missed calls |
| Office | Customers and sites, requests, recording a quote as sent, preparing, approving, exporting and correcting invoices, missed calls |
| Technician | Their own visits, including arrival, checklist, notes, photos, materials and completion. With an owner grant, they can draft field quotes online for desk approval. |
| Agent | Reads the desk's records and prepares requests, quote drafts, dispatch proposals and invoice drafts |
| Viewer | Reads the desk's records |

A role change applies to that person's very next action.

When somebody leaves, the owner presses **End (name)'s sign-in**. That signs them out everywhere at once and they cannot sign in again; their records stay, and you can let them in again later. If your team is kept in a Business, remove them there, or its next update lets them in again. Then:

- Take their phone off **Manage → Calls**, or it keeps ringing for your callers. If they were the one who saved the phones there, no phone rings any more: save them again straight away.
- Mark them off under **Availability** and move their open visits to somebody else.

## Your own agent

Under **Your own agent**, the owner makes a key for an agent they run, such as Claude
Code or Codex, and finds the agent rules, waiting requests and Pause. The key is shown
once. See [Glove for agents](/docs/agents).

For an intake clerk who creates classified customers and logs requests, build a
custom role with `customer.save`, `record.custom` and `enquiry.create`. Custom
roles can read desk records. The export and report permissions are separate.
[Missed calls](/docs/calls) show only to a role that may add notes to them or close them.
Choose the saved role when inviting the person under **People and roles**.

On the owner's local computer, open the private development entry in a separate
browser profile, sign out there, and choose **Sign in as** the invited person.
Keep the original owner's profile open. Creating a request and checking that
the business export returns HTTP 403 exercises both sides of the role.
