# Moving in from ServiceM8

Glove's first move-in kit reads what ServiceM8's REST API returns for its object lists. It runs on Base's import kit (`src/modules/import-kit`, D1 port): a dry-run preview, a durable journal with the exact received files, and undo.

## What to bring

Save each list from your own ServiceM8 API access as a JSON file named for the object, exactly as the API returned it (a JSON array):

| File | ServiceM8 object | Becomes in Glove |
| --- | --- | --- |
| `company.json` | Company (client) | Customer; `active: 0` clients are kept as archived |
| `companycontact.json` | CompanyContact | Merged into its customer (primary contact first; the rest listed) |
| `staff.json` | Staff | Technician (not yet linked to a sign-in) |
| `job.json` | Job | `Work Order` → open job; `Completed` → completed job (or invoiced, if `invoice_sent` is 1); `Quote` → quote draft needing price approval; `Unsuccessful` → declined quote. Its `job_address` becomes a site of that customer (one site per customer and address). |
| `jobmaterial.json` | JobMaterial | Price lines of its job or quote (`price` is ex tax; GST 10% applied) |
| `jobpayment.json` | JobPayment | Historical payment source objects used to reconcile the opening balance; no new receipt or charge |
| `jobactivity.json` | JobActivity | Visits of its job, at the activity's local time in your business timezone; done if the job is completed or the activity was recorded. No arrival or sign-off is claimed. |
| `attachment.json` | Attachment | Listed on its job; the file itself is kept only if you add it |
| `attachments/<uuid>` | the attachment's downloaded file | Kept byte for byte in the move-in journal |

Any file you leave out simply contributes nothing; a record whose parent is missing (a job whose client is not in `company.json`) is rejected and reported, not guessed. Together the files may be up to 1.4 MB per move-in; split larger histories into batches (customers and staff first, then jobs by year).

### ServiceM8 invoice balances and payment custody

Include the complete `jobpayment.json` array from the [JobPayment resource](https://developer.servicem8.com/reference/job-payments), even when empty, alongside the [Job resource](https://developer.servicem8.com/reference/jobs). A completed, sent invoice with `total_invoice_amount` and `invoice_date` becomes a dated opening balance after reconciling its priced lines and active payment amounts. Inactive payment history remains in source custody without reducing the balance. The full-payment flag must agree with the payment sum. Missing payment lists, malformed amounts, overpayments and mismatched totals are rejected for review. Importing creates no new payment, accounting post or charge.

Select **Balances as of** for this source snapshot. The original due-date encoding is not yet mapped: aging starts at the snapshot and explicitly names that basis; it does not infer earlier delinquency. Older source jobs without an invoice total remain job history, with no inferred invoice balance. The source schema exposes an exported-to-accounting flag, which is not a QuickBooks record ID and grants no posting authority.

The customer privacy export includes complete retained payment objects and their retained original files through their source job and customer relationships, including payments of a rejected invoice job. Shared files contain only that customer's objects. Erasure follows those same source relationships; unrelated customers' records remain isolated. Saved payment methods, authorizations, agreement migration and equipment remain separate unproved obligations.

## Preview, commit, undo

1. **Preview** (`import.stage {label?, files:[{name, text}|{name: "attachments/<uuid>", base64}]}`): nothing but the preview is written. It lists every source kind, ID and file location with its Glove destination kind and ID, merge targets, rejection reason, unused-record reason and missing attachments. Per-list counts distinguish mapped, merged, unused and rejected records (with file and item number); which attachment files are missing; the ServiceM8 fields Glove does not use; and how many were already moved in by an earlier batch. Its fingerprint names exactly this plan.
2. **Commit** (`import.commit {batchId, version, fingerprint}`): applies exactly the reviewed preview. If Glove's records changed so the plan would differ, it refuses (`IMPORT_STALE`) and you preview again. Batches of 50 records commit atomically with their source identities, provenance and journal; a lost answer is recovered by sending the same commit again. Every Glove record keeps its ServiceM8 UUID (`source.id`); merged contacts and price lines keep `sourceId` and moved-in IDs start with `sm8-`.
   The current unscoped Owner can download each retained original from **Original files and checksums**, through `GET /api/glove/imports/<batchId>/files/<sha256>`. This returns the verified journal bytes, never a remote attachment URL. Erased or withdrawn originals are unavailable.
3. **Undo** (`import.undo {batchId, version, reason}`): removes exactly what this move-in wrote. It refuses while Glove work refers to a moved-in record (`IMPORT_DEPENDENTS`, listing them), and stops at any moved-in record edited in Glove since (`NATIVE_EDIT_CONFLICT`), keeping the edit. A reference anywhere in a record counts, including a visit's assignment history. A large move-in is undone in passes: the first answers `IMPORT_INCOMPLETE` and marks the move-in `undoing`; until the same undo is sent again and finishes, its remaining records cannot be edited or used in new work (`IMPORT_UNDOING`).

Moving in the same unchanged records again writes nothing (the kit reuses the earlier result). A record that changed in ServiceM8 since it was moved in is refused rather than overwritten.

## Proof and limits

The move-in suite uses an authored ServiceM8 fixture based on the documented API fields. It checks that the preview names unmapped fields, including the company’s individual flag, the original work-order date and the activity scheduling flag. The original exports retain those fields for review. See `tests/api/movein.test.mjs` and `tests/fixtures/servicem8-small-hvac`. A real owner export has not yet been reconciled; until it is, treat the mapping as untested against your account's data, and compare the preview's counts with ServiceM8 before committing.

## Customers from a CSV (CUST-003)

The owner imports customers, their other contacts and their properties from one CSV file (up to 2 MB and 5,000 rows) through the same kit journal: preview, commit, undo (`import.stage {format: "csv", label?, files:[{name, text}], mapping?}`, then `import.commit` and `import.undo` as above).

- **Columns.** `mapping` names the file's column for each Glove field (`customerId`, `name`, `kind`, `abn`, `email`, `phone`, `contact`, `billingAddress`, `billingContact`, `apEmail`, `requirePo`, `contactName`, `contactRole`, `contactPhone`, `contactEmail`, `siteAddress`, `siteZip`, `siteAccessNotes`, `siteContact`, `siteContactPhone`, `siteContactEmail`), in any column order. Without one, Glove uses the mapping of the last committed CSV when every column it names is in the file, else columns headed like Glove's own export (`Customer ID`, `Name`, ...). A name column is required (`IMPORT_MAPPING`). Committing a CSV remembers its mapping.
- **Rows.** Rows sharing a Customer ID, or without one carrying identical customer details, are one customer; each row may add one site and one other contact. `Kind` is residential or business (blank: residential); `Requires PO` is yes/no/true/false/1/0 (blank: no). A cell an earlier spreadsheet guarded with a leading `'` (before `= + - @`) loses exactly that `'`.
- **Preview.** Every data row is counted once as new, matched or rejected (`preview.rows`), with each rejected row's spreadsheet row number and reason (a field refused as `customer.save` or `site.save` would refuse it, more cells than the header, a row repeating an earlier row exactly, details differing from the first row with the same Customer ID). `new` lists the customers to be created; `possibleDuplicates` flags those sharing a phone, email or address with a Glove customer or another new one (CUST-005), for merge review after commit. `unusedColumns` names columns the import leaves out. If a mapped header appears twice, the first column supplies the value and the later column appears in that list.
- **Matched.** A row is matched when its Customer ID is a Glove customer's ID, or it repeats a customer an earlier CSV import created. Glove keeps a matched customer's details and contacts as they are and lists which file values differ (`matched[].differs`); only site addresses the customer lacks are added. A Customer ID of a customer merged into another is rejected.
- **Export.** `GET /api/glove/customers.csv` (owner, office, or a role with `export.read`) writes every live customer: one row per site or other contact (at least one), the customer's details and ID on each. A cell starting with `= + - @` (or a `'` before one) gets a leading `'` so a spreadsheet does not run it. Re-importing this export matches every row and writes nothing.

Proof: `tests/api/csv.test.mjs` (500 rows with bad rows and duplicates, commit, undo, export round trip).

## FieldPulse, Workiz and ServiceTitan saved exports

Choose the source under **Move-in source**. These adapters read files saved by the owner; they never sign in to the old system or fetch an attachment URL. Use detailed API responses, with all pages saved as `jobs.json`, `jobs-2.json`, and so on. Arrays and the provider's response envelope are accepted. Each source object's original ID, exact file bytes and SHA-256 are journaled with its native records. Unknown fields and rejected rows are named in the preview. A missing or rejected parent also rejects its dependent records. Staff never receive a Glove sign-in or the old system's role.

- **Workiz v2:** `clients.json`, `users.json`, `items.json`, `leads.json`, detailed `jobs.json`, `estimates.json` and `invoices.json`, using the [Workiz CRM v2 response fields](https://developer.workiz.com/v2/). Jobs include their service addresses, team, line items, notes and attachment descriptors. `amountDue` is the invoice's remaining balance, independently of its original total. Download attachment bytes yourself and name them `attachment-ID.ext` in the screen, or `attachments/ID` in the command. A missing file is reported as missing, never as retained.
- **FieldPulse:** `customers.json`, `locations.json`, `users.json`, `items.json`, `jobs.json`, `estimates.json`, `invoices.json` and `comments.json`, using the [FieldPulse Open API fields](https://help.fieldpulse.com/api-reference/overview). Jobs preserve their exported visits and `recurring_parent_id`; invoice/estimate line components keep their prices and quantities. Attachment IDs in line components use downloaded `attachment-ID.ext` files. Also export the [invoice raw-data report](https://help.fieldpulse.com/reporting/raw-data/invoice-reports) as `invoice-balances.csv`, with `#ID,Invoice Total,Amount Due,Invoiced Date,Due Date,Tax,Pre-Tax Subtotal`. The report's `#ID` must equal the detailed invoice's ID; a missing match is rejected, never guessed from a name or status. Dates are YYYY-MM-DD and amounts are plain USD decimals.
- **ServiceTitan v2:** `customers.json`, `contacts.json`, `locations.json`, `technicians.json`, `services.json`, `materials.json`, `leads.json`, `jobs.json`, `appointments.json`, `appointment-assignments.json`, `estimates.json`, `invoices.json`, `equipment.json`, `membership-types.json`, `invoice-templates.json`, `memberships.json`, `recurring-services.json` and `recurring-service-events.json`. These are the saved [ServiceTitan V2 resource responses](https://developer.servicetitan.io/api-details/). Save each job's notes as `job-notes-JOBID.json` and attachment descriptors as `job-attachments-JOBID.json`; notes without IDs use the parent and content hash for identity. Attachment descriptors name `fileName`; add that downloaded file with the same filename. Locations and equipment retain their source references and warranties. A membership stays one agreement, including an ongoing term and multiple locations; each exported recurring-service event keeps its due date, location and completed/closed state. Billing template totals and billing frequency are labelled as source terms, never as a new sale or charge authority. The included service SKU comes from the source recurring-service invoice template. Missing required templates, unknown statuses and unsupported amounts are explicit rejections.

### Balances, recurring work and undo

Set **Balances as of** to the source balance snapshot date (default: today's business-local date). Imported invoices are labelled **Imported** with their opening balance; they are not new sales, approved Glove invoices, charge permissions or accounting postings. Aging includes the remaining amount from that date onward and never substitutes the original invoice total for a partially paid balance. Approval, revision and export cannot turn this history into a new posting. When re-importing unchanged files, keep the same snapshot date. Payment allocation and processor migration remain the PAY and MOVE-006 clauses' work.

The import keeps existing exported visits and recurring-job references. ServiceTitan recurrence definitions are retained for review on the job; the import does not silently start a new rolling schedule or charge. Use the existing **Make this job repeat** action after reviewing the source schedule and current dispatch conflicts. Workiz's public v2 response does not provide a recurrence definition; only its already generated jobs/visits are available in those saved responses. Do not assume future occurrences have been migrated.

The same reviewed-fingerprint commit, source identity reuse, resumable journal and guarded undo apply to every source. An unchanged repeat writes no duplicate. Later native work prevents a destructive undo; an edited record is preserved. The installation archive retains all mapped records, source custody and original bytes, and undo still works after restore. The customer privacy door scopes source identities by provider and kind, so two providers' numeric customer ID `1` never becomes the same person.

The fixtures in `tests/fixtures/fieldpulse-movein`, `workiz-movein` and `servicetitan-movein` are synthetic documented-shape data, not real account exports or provider receipts. ServiceTitan field spellings were also checked against a public OpenAPI-generated client; no live ServiceTitan account has been reconciled. Check the preview against the source before committing a real move-in.

ServiceTitan recurring services preserve the original rule and each exported event, including its site, included service/material SKUs and quantities, completion and source-closed states. Exactly representable monthly/weekly rules have an inactive mapped proposal on the job; **Use imported schedule** fills its first future occurrence after all exported events and retains the source end date. Choose the technician and times and explicitly confirm to begin generating visits. Other recurrence shapes are named in preview and retained for review. FieldPulse and Workiz existing occurrences import unchanged. FieldPulse recurring definitions additionally use the CSV report below. Workiz future definitions remain a gap; neither adapter infers a rule from repeated dates.


### FieldPulse recurring definitions

Export **Reporting → Jobs → Recurring Jobs → Export CSV** as `recurring-jobs.csv`,
including these [documented report columns](https://help.fieldpulse.com/reporting/raw-data/job-reports#report-on-recurring-jobs):
`Recurring Job ID,Title,Recurring Time - Frequency,No End Date,End Date,First Occurrence Date,Last Occurrence Date`.
Choose ISO dates (`YYYY-MM-DD`) and an explicit Yes/No for **No End Date**.
Keep the detailed jobs whose `recurring_parent_id` equals **Recurring Job ID**;
those IDs identify the customer and location without matching names. A missing
or conflicting parent is rejected in preview.

One source recurring definition becomes one inactive job proposal. Its frequency,
first date and end condition stay visible under **Imported recurring schedule**.
**Last Occurrence Date** means the last occurrence already generated by FieldPulse,
not the recurrence end. Activation must start after both that watermark and every
exported occurrence, including exceptions beyond it. **Every week on Tuesday**
(and the corresponding weekday wording) maps exactly when the first date agrees;
other frequency strings remain explicit unmapped definitions for review, with no
inferred cadence. In particular, FieldPulse can skip an absent monthly date,
whereas Glove's native day-of-month rule clamps to the last day; the importer never
silently substitutes that rule. The source's [recurring-job semantics](https://help.fieldpulse.com/jobs/jobs-tasks/recurring-jobs)
remain the reference. Review the technician and times and confirm **Make it repeat**
to activate a mapped rule. Importing itself generates no future booking.

Workiz v2's documented jobs expose existing scheduled occurrences, but no future
frequency or termination definition. Its [recurrence UI documentation](https://help.workiz.com/hc/en-us/articles/18055854452369-How-to-create-recurring-jobs)
does not specify a recurrence export encoding. Workiz future rules remain an
explicit MOVE-004, MOVE-010 gap pending that source schema; no account, inferred pattern or
invented export shape is claimed by this implementation.

## Jobber client CSV

In Jobber, open **Clients → More Actions → Export Clients**, select **CSV** and save the files Jobber emails you. In Glove, open **More → Move in**, choose **Jobber client CSV**, select the files with their original headers, and click **Preview**. Commit after checking the customer and property counts and any rejected rows. The API equivalent is `import.stage {format: "jobber-clients", files: [{name, text}]}`, followed by the reviewed commit. [Jobber's export instructions](https://help.getjobber.com/en/articles/export-client-information/)

Jobber exports one row per property. Glove uses the first part of `J_ID` for the
client and the second for the property. It brings over name, contact channels,
billing and service addresses, and archive status. Review duplicate rows and
conflicting identities in the preview. Additional nonempty fields, including
tags, notes, custom fields and communication preferences, are identified by
row and retained in the private originals. Import sends no notifications and
grants no customer access.

For a dashboard-only move-in, include the work reports with the original client
files in the same preview. In Jobber, use **Insights → Reports → Export → All
Columns** for the date ranges and statuses you want to move. Glove recognizes the
report headers. The filenames below also identify the reports. Numbered chunks
such as `visits-2.csv` are accepted. Keep the downloaded columns and records.

| Filename | Required report columns |
| --- | --- |
| `one-off-jobs.csv` | Job #, Client name, Title, Closed date |
| `recurring-jobs.csv` | Job #, Client name, Job title, Closed date |
| `quotes.csv` | Quote #, Client name, Title, Status, Total ($) |
| `visits.csv` | Job #, Date, Visit title, Visit completed |
| `invoices.csv` | Invoice #, Client name, Job #s, Status, Total ($), Balance ($), Tax amount ($), Issued date, Due date |
| `requests.csv` | Requested on date, Client name, Request title, Status |
| `products-services.csv` | Name, Description, Unit Price, Taxable, Category, Active |

Use one US account export with USD amounts and ISO or US month/day/year
dates. Monetary rows require a USD Glove business. The preview reports
drafts, unrecognized invoice states and positive balances on paid or bad-debt
invoices for review. Only collectible opening balances enter aging. Job and quote reports also need Service street and enough matching
property columns to resolve exactly one client and site. Include Client email,
Service city, Service state/province and Service ZIP/postal code when
available. Glove refuses ambiguous or unmatched rows and invoice jobs from a
different client. It keeps closed jobs archived, quotes as read-only history,
and invoiced balances as dated opening history. Set **Balances as of** to the
snapshot date. CSV line summaries stay in the originals. They do not supply
the separate prices, terms or evidence for a complete document.

Keep each visit and request file under its original name. Jobber supplies no
durable row ID in these reports. Use disjoint source ranges for separate
batches. Review or undo the earlier batch before replacing a snapshot. An
identical anonymous row in two different batches can be distinct work, so a
conflicting reuse is refused. Include both chunks in one reviewed snapshot
to carry both occurrences.

Visits in the report carry their source date, completion flag, duration and
assignee names on the job. The report does not provide exact dispatch times,
time zones or stable visit and staff IDs. Visits therefore reserve no capacity.
Recurrence and automatic invoicing stay inactive. The Requests report does not
supply a stable request ID or full body. Each supplied request row is reported
and retained for review. Use the saved API path for native requests, exact
dispatch times, document detail, notes or attachments.

If you also have a saved Jobber `users.json` response, add it to the same
preview for staff profiles. Supply consecutive roster pages from page 1.
Conflicting states on the same user ID require review. Use the documented User fields `id`, `name`,
`email { raw }`, `phone { raw }` and `status`. An active staff profile stays active in Team.
Glove sign-in, roles and Jobber client-hub links require separately authorized
access. Preview and commit create no invitations, confirmations or outbound
messages. Jobber's reports list assignee names but do not supply a staff
roster, emails or membership status.

Preview, commit and undo currently require an unscoped Owner session.
Integration tokens and the sponsored agent door have no import permission.
Staff profiles retain their membership state. Moving a profile does not
create a sign-in or transfer access to the customer hub.

The original files and preview stay private. Add up to 200 UTF-8 files totaling
1.4 MB per move-in. For larger sources, stage complete groups with the parent
client/property/job rows required by each report. If an earlier move-in used
the whole composite J_ID as a customer ID, Glove refuses overlapping clients
and names the conflict before writes. Use one Jobber path per set of clients
because saved API ID and CSV ID namespaces differ.

See the [Jobber export instructions](https://help.getjobber.com/en/articles/export-your-data-from-jobber/).
The fixture in `tests/fixtures/jobber-report-export` is authored from those
documented formats. A real owner export has yet to be reconciled.

## Jobber saved responses and product CSV

Choose **Jobber (saved API responses)** under **Move-in source**. Using your own Jobber access, save
GraphQL responses for `clients`, `properties`, `users`, `requests`, `jobs`,
`visits`, `quotes` and `invoices` as correspondingly named JSON files. Each can be an
array, or the matching `data` root containing `nodes` or `edges` with `node`.
Save all root pages separately (for example `clients-2.json`). Nested
assigned users and invoice jobs must be complete connections; a nested
`hasNextPage: true` is refused. GraphQL error responses are refused. Object
fields follow [Jobber's public reference](https://developer.getjobber.com/docs/).

Add `products-services.csv` from Jobber **Settings → Products & Services →
Export to CSV**. Keep its documented columns `Name,Description,Unit Price,Taxable,Category,Active`
and optional `Unit cost`; values for Taxable and Active are TRUE or FALSE,
Category is Service or Product, and amounts are plain USD decimals. Extra
columns are named in the preview. CSV products have no exported provider ID:
the exact Name is their source identity, and the journal refuses a changed
repeat rather than overwriting it. See the
[provider column reference](https://help.getjobber.com/en/articles/products-services-list/).

For invoices, also add `invoice-balances.csv` from the
[Invoices Report](https://help.getjobber.com/en/articles/invoices-report/), with
`Invoice #,Total ($),Balance ($),Tax amount ($),Issued date,Due date`.
Export dates as YYYY-MM-DD. The number must match exactly one detailed invoice,
with the same issue and due dates, and every referenced job must be exported and belong to the invoice client. A multi-job invoice retains every job link and counts its balance once. Missing or ambiguous matches are rejected. Remaining balances
are dated opening history, never new sales or charge authority. Include the complete invoice `lineItems` connection with each item's `id`, `name`, `description`, `quantity`, `unitPrice`, `totalPrice` and `taxable`. Include `amounts` with `subtotal`, `discountAmount`, `taxAmount`, `total` and `invoiceBalance`. Line multiplication, source line totals, document discount and the report must reconcile to the cent; inconsistent amounts and unfinished connections are rejected. Older files without line details retain an explicit unavailable marker rather than inventing lines.

Clients, properties, requests, staff without sign-ins, products, jobs and already
exported visits retain their source relationships. Recurring jobs remain inert:
only exported visits arrive, and the preview names the missing future rule.
Client `emails` and `phones` retain each channel's source ID, description, value and contact reference; separate contact-person records remain unmapped. Archived jobs retain their source status without becoming completed Glove work to invoice.

Save `quotes.json` with the source number and status, client and property, title, message, contract disclaimer, complete priced `lineItems` and `amounts` (subtotal, discountAmount, taxAmount and total). These quotes are read-only source history: a source approval never creates a Glove approval, customer signature, send or job. Start a new quote for new decisions. Text-only source quote rows retain their source order and description without invented money. Optional priced rows are still refused for review until their selected-state encoding is documented.

Include complete `notes` and `noteAttachments` connections on clients, requests, quotes, jobs and invoices. Select `__typename`, `id`, `message` and `createdAt` on typed note records. Source timestamps require an offset and are labelled as source time; no Glove capture time or author is invented. Each note stays on its explicitly exported original owner; inherited copies are deduplicated and never become technician evidence. Inconsistent content, an absent owner or a different client refuses the import. For job `noteAttachments`, select each descriptor's `id`, `note { id }`, `fileName`, `fileSize`, `contentType` and `url`. Download bytes yourself; Glove never follows the URL. Name each downloaded file `attachment-DIGEST.ext`, where DIGEST is the first 24 lowercase hexadecimal characters of SHA-256 of the exact attachment ID. The command uses `attachments/<DIGEST>`. The preview lists absent bytes, and supplied bytes must match the source file size; the journal retains their exact checksum and bytes. Note and attachment IDs stay linked to the source job. A source visit with null start and end stays visible on its job as unscheduled source work, preserving its ID, instructions, completion flag and source assignments. It reserves no invented date or capacity. A dispatcher books new Glove work explicitly. A one-sided or malformed timestamp is rejected. Exported job `visitSchedule` fields and the recurrence `calendarRule` and `friendly` label stay visible for review; their encoding is not interpreted or turned into a rolling schedule. Client, request, quote and invoice notes and attachment descriptors remain read-only source history on those records. Only supplied bytes are retained; missing bytes are disclosed. Separate contact-person records remain unmapped.
Unknown top-level fields are named and every supplied file is retained exactly.
Nothing sends, charges or starts a future schedule during import. Existing owner
scope, fingerprint review, retry and guarded undo apply. The synthetic fixture
in `tests/fixtures/jobber-movein` is documented-shape data, not a live account
receipt. Compare the preview with the source before committing real records.

## Housecall Pro saved responses

Choose **Housecall Pro** under **Move-in source**. Save the public API customer,
employee and job responses as `customers.json`, `employees.json` and `jobs.json`.
Include all pages as separately numbered files. Arrays and matching named list
envelopes are accepted. Include every job address in its customer's `addresses`
list and every assigned employee in `employees.json`; missing parents are rejected.
Keep the expanded job notes, attachments and schedule. Add downloaded attachments
as `attachment-ID.ext`; Glove never fetches their source URLs.

Save price-book services and materials as `services.json` and `materials.json`.
Their source identity is `uuid`; `price` and `cost` are non-negative integer cents,
with an explicit `taxable` flag. Named `data` lists are accepted, including the
services response wrapper. Source roles never grant a Glove sign-in or permission.

For each job, save its invoices response as `job-invoices-JOBID.json` using the
exact source job ID. The route supplies the parent relationship absent from the
invoice model. `amount`, `subtotal`, `due_amount`, item `unit_price` and tax `amount`
are integer cents; `qty_in_hundredths` is an integer quantity in hundredths.
Lines and taxes must reconcile exactly. Discounts requiring an additional mapping,
invalid money, missing dates and missing parents are named rejections. Remaining
balances are dated history, never a new sale, approval or payment authorization.

Source recurring occurrences arrive exactly as exported. The original
`recurrence_rule` stays visible but inactive; future-rule activation is not mapped.
Service plans, estimates, requests and separate contacts remain unbuilt mappings.
Nothing infers a service plan from repeated jobs. The public schema reference is
https://docs.housecallpro.com/ ; fixture field provenance is recorded in
`tests/fixtures/housecallpro-movein/README.md`. No live account is claimed.
The same reviewed fingerprint, retry journal and guarded Undo apply.


## Service Fusion Customer List

In Service Fusion, open **Reports → Reports Dashboard → Customer List → Custom**.
Clear the creation-date range for all customers, check **Include Inactive Customers**
if you need them, select all columns, choose
**Excel**, and click **Generate Report**. In Glove, open **More → Move in**,
choose **Service Fusion Customer List**, and upload the downloaded `.xlsx`
(up to 1.4 MB). Use smaller creation-date ranges if the workbook or its
preview exceeds the limit. Review the destinations and rejected rows, then commit. The
batch retains the original workbook and can be undone from the same screen.
[Service Fusion export instructions](https://servicefusion.zendesk.com/hc/en-us/articles/360024040191-Creating-a-Customer-List-Report)
[Service Fusion report columns (Lists tab)](https://servicefusion.zendesk.com/hc/en-us/articles/360026613012-Comprehensive-Reports-Dashboard-Guide)

Glove maps `Customer Name`, `Is Active`, the primary contact's first and last
names, `Phone 1` and `Email 1`, and the primary service location's two address
lines, city, state or province, and postal code. It uses the account number
and customer name together as the source identity, or the name alone if the
account number is blank. Matching unchanged rows reuse prior records. Changed
source rows and rows whose Glove records were edited are flagged by worksheet
row and leave the current records intact. A changed customer name or account
number may be reviewed as a new customer.

The preview lists populated columns Glove leaves in the original workbook,
including report-only fields such as creation dates, tags and custom fields.
Billing details, secondary contacts and locations, jobs, balances, agreements,
equipment and payment methods are outside this move-in. The workbook is
synthetic fixture-tested. Reconciliation with a live export is pending.
The same import can be staged with `import.stage {format: "servicefusion",
files: [{name, base64}]}` using the original workbook bytes.

## Original invoice numbers and accounting links

Workiz `serialId`, ServiceTitan `referenceNumber` and Housecall Pro
`invoice_number` are retained as the original document number, separately from
Glove's prefixed display number. Jobber already retains `invoiceNumber` this
way. The QuickBooks review can match the original number, reviewed customer and
original total even when only part of the balance remains unpaid. Explicitly
review and confirm the existing links before posting later work. Imported
opening invoices remain history and cannot be approved or posted as new sales.

These document numbers are not QuickBooks record IDs. The saved response shapes
currently supported do not establish the source QuickBooks customer, item and
invoice IDs. Do not add guessed accounting fields or treat a ServiceTitan
catalog `externalId` as an accounting identity. FieldPulse's report `#ID` is its
source invoice identity; it is not assumed to be an accounting document number.
Carried accounting IDs and ordered source-ID matching remain outstanding.

## Cutover checklist

The owner’s Move in screen has a cutover guide for every source. Request the
old processor’s secure export directly to Stripe; Stripe’s PAN import can take
about 10 business days. Never put card or bank numbers in a Glove upload.
Agree and record the freeze window between the processor export and completed
Stripe import. Card updates in the old system during this window are not
transferred and must be collected again securely.

At the agreed cutover time, stop the old system’s recurring charges, reminders
and accounting sync. Keep its history, save a final dated export, and reconcile
balances, agreements, entitlements and equipment against the preview. Review
rejected records before committing. Confirm QuickBooks links before posting;
opening balances must never become new sales. Reconcile processor mappings and
original authorization before enabling renewals, and hold agreements without a
verified method. Saved-method mapping and automatic cutover tracking remain
unavailable; this guide performs no processor transfer or automatic switch.
