**Invoices** is where the office prepares invoices and exports them to the business's own accounting system. When Glove is [hosted online](https://run-glove.com/docs/hosting) and an email provider is connected, a person can also email an approved invoice from Glove. Glove records what was paid, credited and refunded; it takes no real card or bank payments, only Stripe test ones.

Glove bills in US, Australian or New Zealand dollars, with US sales tax or GST. It can't bill in euros, pounds or any other currency, and has no VAT.

## Prepare an invoice

Completed jobs wait under **Completed jobs to invoice**. **Prepare invoice** starts a draft from the job's accepted lines plus the materials recorded on site, priced from your price book. When a recorded material is also one of the accepted lines, both stand on the draft and Glove says so: take one off with **Revise lines** if it was used once. If the technician recorded a material that is not in the price book, Glove asks you to price it first (**Prepare invoice with these lines**).

When the work is finished but nobody recorded it on a phone, open the job and press **Job done: prepare invoice**. It closes the job and the visits that took place, drafts the invoice and opens it. If a required checklist item was not recorded, you say why the job is done without it. A visit still to come has to be cancelled first. The record says who marked it done and that there was no sign-off; the customer gets no report or message from this. The technician can still record their own visit that day.

You can revise a draft's lines with a reason before it is approved.

## Approve and export

You approve one exact revision. It keeps its number, gets its issue and due dates and is frozen: a later change is a new revision with its own approval. Approving emails nobody; sending the invoice is a separate step.

If the invoice does not say how to pay, Glove tells you before you approve it. As the owner you can add a bank account or a payment link right there, and every invoice then shows it. You can also approve without one.

Your own agent, let in with a key, may approve an invoice only where you allow it: by a rule for prices in Glove's policy, or under the policy you signed in the Business, which then decides alone. Otherwise it asks you first. See [Agents and company policy](/docs/agents). A sign-in with the older Agent role can prepare or revise a draft but not approve it.

**Export N approved** writes each approved revision once. AUD and NZD exports use Xero sales-invoice columns and account 200. NZD rows carry “15% GST on Income” or “No GST”, and AUD rows carry “GST on Income” or “GST Free Income”. USD exports include the approved sales-tax breakdown. Invoice numbers run `INV-0001`, `INV-0002`…, and payment is due after your payment terms (14 days unless you change it). **Download CSV** keeps every export available. Check the file against your own accounting settings before importing it.

## Correct an exported invoice

An exported invoice is never changed. **Record a correction** makes a new revision that names the revision and export it corrects. Once approved it exports as its own row with a new number, for example `INV-0001-R2`, and the original number is never exported again. The correction trail on the invoice shows every revision.

Money above what is due is taken too: before you record it, Glove says how much becomes the customer's credit.

## Tax after a credit or refund

The sales tax report counts the tax on approved invoices by issue date, and takes off the tax in each credit on the day the credit was made. A credit in December for a November invoice lowers December. When a refund also comes off the bill, Glove keeps a credit beside it and counts the two once. Giving back an overpayment, a tip or a deposit does not change the tax on this basis.

A credit covers the whole bill, so its tax is that share of the invoice's tax: a $50.00 credit on a $200.00 invoice takes off a quarter of it.

Once Stripe test payments are connected, the report counts the tax in the money collected instead, up to what each invoice still charges. The report's first line and the last line of its CSV say which one you are reading.
