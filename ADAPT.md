# Adapt Glove for a business

Run the generic seed first using [Run it locally](RUN-LOCALLY.md). Use a fresh
checkout or worktree for the adapted installation. Setup writes
`src/branding.json` and applies a custom accent to `public/rer-theme.css`
in that checkout. It also saves the local owner and settings.
Keep the business's setup answers, logo and fixture data together. The
[Atlas Robotics example](examples/atlas-robotics/README.md) has a complete set
of sample choices. For a CSV move-in, staff invitation and a request rule in one
installation, use the [Juniper Legal runbook](examples/juniper-legal/RUNBOOK.md).

| Change | Where to make it | What it affects |
| --- | --- | --- |
| Installation name and accent | `APP_NAME` and `PRIMARY_COLOR` in a local answers file passed to `rer setup` | The installed Lobby and sign-in frames; new customer document identities also capture the installation accent |
| Business name and customer logo | **Team → Business** | The name on customer surfaces and the logo on customer documents |
| Customer document wording | **Team → Document templates** | Plain-text heading, terms and footer by document kind. Invoice terms and footer also go in the invoice email; put how to pay in the terms. An AUD business with an ABN heads a bill that charges GST “Tax invoice” unless the owner chooses another heading. Quote links and completed reports freeze the wording and identity when created |
| Customer fields | **Customers → Custom fields** | The owner defines fields. Active customer fields appear on **New customer**, on the customer list, and in customer search. Use **Customer fields** to edit values later |
| Reporting on custom fields | **Customers → Segments** | Filter by a field and value, or leave filters blank for all live customers. An owner or office user can download the segment CSV, with one column per active customer field |
| Intake workflow | **Rules → New rule** | For example, when a request is created, leave an in-app notice for its reviewer. Check the run log after creating a request |
| Staff permissions | **Team → Custom roles**, then **People and roles** | Create the role before inviting someone. A custom role can read desk records. Give a clerk both `customer.save` and `record.custom` to classify a customer at creation. Test an allowed write and a refused export with the clerk’s own sign-in |
| Dispatch rules | **Team → Business → When booking a technician who…** | Set skills, availability and service area independently to warn or refuse. Set a technician's ZIP codes under **Availability** and book a test visit to check the result |

The **Export CSV** button in the customer list produces the customer, contact
and site move-in format. Segment CSVs are for reporting. Before a CSV move-in, save the business and define any customer fields.
Under **Move in → Import customers from a CSV**, select the file and explicitly
match the source column beside **Custom field: <label>**. Check unused columns,
rejected rows and matched differences before committing. An edited definition
may require a fresh preview. Keep stable source IDs when splitting files. Use `rer export` for an installation archive that retains tags,
field definitions and values.

For API-driven setup, read [API.md](API.md). Send commands with the signed-in
owner's authority, read the current record version before an update, and use
the ID that `field.save` returns as the key in `customer.save.custom`.
Customer lists and individual values come from `GET /api/glove/state` for
the signed-in role. Use `segment.save` and `GET /api/glove/segments/<id>.csv`
for a filtered data export.

Scheduling uses IANA booking time zones. Check the installation's billing
currency separately before committing to an adoption. A fresh Glove
installation offers USD with US sales tax, AUD with 10% GST, or NZD with 15% GST.
Choose NZD under **Manage → Team → Business → Billing currency** when setting up a New Zealand company. Glove keeps that currency on later business edits.

From the seed checkout, run `rer check --profile first-party` and
`pnpm typecheck` for quick checks. Run `rer verify` for the complete build,
API, portability, and browser suites. The Atlas journey can run on its own
with `node tests/browser/run.mjs tests/browser/atlas-robotics.spec.ts`.
