Glove covers one trade business's quotes, dispatch, field capture, invoices and the record of what was paid. This page says where it stops, so you know what to keep using another tool for.

The customer hub is read-only. In **Customers**, an Owner can create and privately share a seven-day link to that customer's quotes, upcoming visits, invoices and receipts. Replacing or revoking the link ends access. Customers contact the business to act on anything they see there.

## What works only after you connect a provider

- **Email to customers.** Once the owner connects SendGrid, Resend, Postmark or Amazon SES, a signed-in person at the desk can email a quote, an invoice or a purchase order from Glove. Automatic emails, such as visit and payment reminders, stay off until the owner turns them on. Delivery is what the provider reports. Until a provider is connected, Glove only records how a person sent a quote.
- **Texts to customers.** Texts go through the owner's own Twilio account and a US number that is already registered there, only to customers whose consent is recorded, and are off until the owner turns them on. Glove does not register numbers.
- **Maps and routes.** The map board, drive times and suggested visit order need the owner's Google Maps key. Without one there is no map.

[Data that leaves Glove](/docs/data-flows) lists what each provider receives.

## What Glove does not do

- **Taking real money.** The desk records cash, checks, bank transfers and cards taken elsewhere, and the owner records credits and refunds; that is bookkeeping, and Glove moves no money for it. Card and bank payments, saved cards, deposits and card refunds work in Stripe's test mode only, in US dollars. Live charges are closed.
- **Keeping your books or filing tax.** Glove exports invoices as a CSV; the Xero import columns have not been tried in a live Xero organization. The owner can connect a QuickBooks sandbox company, or a Xero organization, and send one reviewed record at a time. Nothing posts by itself, and neither replaces your ledger. The tax report says what it counts; filing the return stays with you.
- **Running payroll.** Glove keeps weekly timesheets and writes payroll files, but pays no one and files nothing. Payroll runs in [Envelope](https://github.com/just-every/run-envelope), Run Edit Run's payroll product, or in Gusto, ADP RUN or QuickBooks Payroll.
- **Charging for agreements by itself.** Agreements keep their included visits and the member discount. Glove can prepare recurring invoices for a person to approve, and can start a new term when the customer's agreement to renew is on record. It never charges a customer on its own.
- **Proven hosting.** Glove is proven on your own computer. No hosted installation has been accepted yet.

## Moving in

**Move in** reads saved exports from ServiceM8, Housecall Pro, Jobber, FieldPulse, Workiz and ServiceTitan, Service Fusion's customer list, and a customer CSV. Each was proven on files built from that system's documented fields, not on a real account's export, and each leaves some records behind. See [Move in](/docs/move-in).
