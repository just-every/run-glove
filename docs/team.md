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

## Try a narrower role locally

1. Sign in as Owner and open **Team → Custom roles**. Give the new role the
   actions it needs. The role editor lists permissions by command name
   (see `API.md` in the checkout). A custom role has desk reads. Control exports
   and reports with `export.read` and `reports.read`, and restrict a person's
   operational records under **Branch access** when using branches.
2. In **People and roles**, invite someone with that role. Glove local
   development suppresses email. Once the invitation appears in Team,
   open the private local entry link in a separate browser profile you
   control. Use **Sign out** in that profile and select the invited person
   on the local sign-in page. Your original Owner session stays open in its
   own profile. This procedure rehearses staff access on the owner’s computer.
   The built-in CLI personas such as `member` are separate test accounts.
   Assign a Glove role in Team if you use one for a role check.
3. As the new person, complete one permitted action and check one refusal.
   For a clerk with only `enquiry.contact`, open **Quotes → Request pipeline**,
   mark an open request **Contacted**, and confirm the export door
   `GET /api/glove/export` returns HTTP 403. A role edit takes effect on the
   next request, including when the person still has an open session.

On a restored copy, review each person's assigned role and status in
**Team → People and roles**. When a staff member you want to admit is marked
**Inactive**, choose **Restore access** for that person. This preserves their
existing Glove role and branch assignment. Ask them to sign in again with
the restored installation. A canceled invitation needs a new invitation.
