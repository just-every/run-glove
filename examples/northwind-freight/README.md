# Northwind Freight

Northwind Freight is a fictional 60-truck regional carrier based in Columbus,
Ohio. This example covers its dispatch desk's customer requests, freight
quotes and invoices. It uses Glove's existing customer and job records and
leaves fleet compliance and load optimization to the carrier's other systems.

## Configure a fresh Glove installation

1. Finish owner setup, then open **Team**. In **Set up your business**, save
   **Northwind Freight**, USD, `America/New_York`, and **30** under **Invoice
   payment terms (days)**. Northwind invoices on net 30 to match its shippers'
   accounts-payable cycles. New approvals use the saved terms.
2. In **Business identity**, upload [logo.png](logo.png), which carries
   Northwind's navy (`#15365a`), and save. In **Document templates**, set the
   quote heading to **Freight quote**, the terms to **Rates assume pickup
   during the confirmed dock appointment. Tell dispatch about any access
   restrictions before booking.**, and the footer to **Northwind Freight ·
   Regional freight from Columbus, Ohio**. Set the invoice heading to **Freight
   invoice** and use the same footer. Document snapshots already issued
   retain their own wording and identity.
3. In **Customers → Custom fields**, add a **Choice** field on **Customers**
   named **Dock appointment** with the choices **Required** and
   **First come first served**. Add a business customer called **Scioto
   Components** and a site at **123 Example Way, Columbus, OH 43215**.
   Set **Dock appointment** to **Required** in **Customer fields** and
   choose **Save customer fields**.
4. Under **Customers → Segments**, save **Appointment docks** with the
   **Dock appointment** field and **Required** as its value. **Show members**
   lists matching customers. **CSV** includes the custom field column and
   values. Leave the field value blank to find all customers with that field
   set. Use the saved segment for field searches and its CSV for handoff.

All three changes use installation data. Check the logo, heading and terms
by drafting a quote for Scioto Components, approving it and choosing
**Create customer link**. Open that link in a separate browser profile. On an
invoice for completed work, check that first approval sets the due date 30
calendar days after the issue date.

## Try the dispatch clerk role

In **Team → Custom roles**, add **Dispatch clerk** with just
`enquiry.contact`. Under **People and roles**, invite fictional clerk
**Morgan Reed** at `morgan@northwind-freight.example` with that role. Create a
request for Scioto Components before testing. In a separate local sign-in
session, select Morgan using the [local team procedure](../../docs/team.md).
Morgan can find the customer in **Customers → Segments** and mark the
request **Contacted** under **Quotes**. The business export and business
settings are Owner work for this example. A direct request to
`GET /api/glove/export` as Morgan should receive HTTP 403.

## Rehearse a restore and upgrade

Use [the backup guide](../../docs/backup-and-restore.md) to export the records
as JSON and take a native archive. Restore the archive in a fresh checkout of
the same adapted source. Compare the customer, appointment segment and CSV,
business terms, quote template and logo. Sign in again as Morgan and repeat
the role check on a fresh request. Use the [upgrade runbook](../../UPGRADING.md)
to rehearse the next release on that restored data.
