# Adapt Glove for a business

Run the generic seed first using [Run it locally](RUN-LOCALLY.md). Use a fresh
checkout or worktree for the adapted installation. Setup writes
`src/branding.json` and applies a custom accent to `public/rer-theme.css`
in that checkout. It also saves the local owner and settings.
Keep the business's setup answers, logo and fixture data together. The
[Atlas Robotics example](examples/atlas-robotics/README.md) has a complete set
of sample choices.

An agent can include a `company` object beside `OWNER_EMAIL` in the setup
answers. Give the company name, booking time zone, billing currency (USD or
AUD), public email or phone, website, description, offers and office hours
when known. On a fresh database, the installer saves the business details and
opens the customer service page at `/` (served at `/request`). Staff sign in
to `/app`. Enter an offer's price before tax, as a number with at most two
decimal places in the billing currency, to add it to an empty price book.
If you entered prices before setting up the business, review them and their
currency in Business settings before applying company answers for AUD. The
owner can change the page and contact details under **More → Team → Business**.
Office hours describe when customers can contact the business. Website form submissions require the owner to enable
Website requests with Turnstile. Staff invitations and available booking
capacity are set by the owner.

| Change | Where to make it | What it affects |
| --- | --- | --- |
| Installation name and accent | `APP_NAME` and `PRIMARY_COLOR` in a local answers file passed to `rer setup` | The installed Lobby and sign-in frames |
| Business name and customer logo | **More → Team → Business** | The name on customer surfaces and the logo on customer documents |
| Customer document wording | **More → Team → Document templates** | Plain-text heading, terms and footer by document kind. Quote links and completed reports freeze the wording and identity when created |
| Customer fields | **Customers → Custom fields** | The owner defines fields. Active customer fields appear on **New customer**, on the customer list, and in customer search. Use **Customer fields** to edit values later |
| Reporting on custom fields | **Customers → Segments** | Filter by a field and value, or leave filters blank for all live customers. An owner or office user can download the segment CSV, with one column per active customer field |
| Dispatch rules | **More → Team → Business → When booking a technician who…** | Set skills, availability and service area independently to warn or refuse. Set a technician's ZIP codes under **Availability** and book a test visit to check the result |

The **Export CSV** button in the customer list produces the customer, contact
and site move-in format. Segment CSVs are for reporting. The customer CSV
import maps only its documented move-in fields and lists unused columns in
the preview. Use `rer export` for an installation archive that retains tags,
field definitions and values.

For API-driven setup, read [API.md](API.md). Send commands with the signed-in
owner's authority, read the current record version before an update, and use
the ID that `field.save` returns as the key in `customer.save.custom`.
Customer lists and individual values come from `GET /api/glove/state` for
the signed-in role. Use `segment.save` and `GET /api/glove/segments/<id>.csv`
for a filtered data export.

Scheduling uses IANA booking time zones. Check the installation's billing
currency separately before committing to an adoption. A fresh Glove
installation offers USD or AUD.

From the seed checkout, run `rer check --profile first-party` and
`pnpm typecheck` for quick checks. Run `rer verify` for the complete build,
API, portability, and browser suites. The Atlas journey can run on its own
with `node tests/browser/run.mjs tests/browser/atlas-robotics.spec.ts`.
