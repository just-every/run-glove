Glove covers one trade business's quotes, dispatch, field capture, invoices and the record of what was paid. This page says where it stops, so you know what to keep using another tool for.

The customer hub is read-only. In **Customers**, an Owner can create and privately share a seven-day link to that customer's quotes, upcoming visits, invoices and receipts. Replacing or revoking the link ends access. Customers contact the business to act on anything they see there. They can open the link only when Glove is hosted online.

## What works only when Glove is hosted online

The README's steps run Glove on your own computer, and only that computer can open it. These need Glove [hosted online](https://run-glove.com/docs/hosting):

- **Technicians' phones**, including recording a visit without a signal.
- **Anything a customer opens**: quote links, the customer hub, online booking and the website request form. Online booking sends the customer no confirmation, and the request form also needs your own Cloudflare Turnstile keys.
- **Email and texts.** A Glove on your own computer sends none, even with a provider connected.
- **Calls.** A call to your business number can only reach a Glove that is online.

## What works only after you connect a provider

- **Email to customers.** On a hosted Glove, once the owner connects SendGrid, Resend, Postmark or Amazon SES, a signed-in person at the desk can email a quote, an invoice or a purchase order from Glove. Automatic emails, such as visit and payment reminders, stay off until the owner turns them on and the customer's permission is recorded. No screen records permission for visit emails yet; an agent or the command API does. Delivery is what the provider reports. Until a provider is connected, Glove only records how a person sent a quote.
- **Texts to customers.** On a hosted Glove, texts go through the owner's own Twilio account and a US number that is already registered there, only to customers whose consent is recorded, and are off until the owner turns them on. Glove does not register numbers.
- **Calls.** On a hosted Glove with the owner's own Twilio number, every call rings the phones the owner chose, new customers included, and a call nobody takes waits on **Today** until somebody calls back. It is off until the owner turns it on, and Twilio bills the owner for the number and the minutes. It has never been tried with a real provider or a real call. Glove does not order or move numbers. See [Calls on your business number](/docs/calls).
- **Maps and routes.** The map board, drive times and suggested visit order need the owner's Google Maps key. Without one there is no map.

[Data that leaves Glove](/docs/data-flows) lists what each provider receives.

## What Glove does not do

- **Answering calls or texts.** No assistant answers your phone or writes back to customers. Glove can ring your phones; a person answers, and a person types in the request. There is no voicemail, no recording, no menu of extensions and no automatic text to a caller. A company has one number for calls, and your phones show that number, not the caller's. A customer's text gets no automatic reply from Glove.
- **Taking real money.** The desk records cash, checks, bank transfers and cards taken elsewhere, and the owner records credits and refunds; that is bookkeeping, and Glove moves no money for it. Card and bank payments, saved cards, deposits and card refunds work in Stripe's test mode only, in US dollars. There are no live card payments and no tap to pay.
- **Other currencies and VAT.** Glove bills in US, Australian or New Zealand dollars, with US sales tax or GST. It can't bill in euros, pounds or any other currency, and has no VAT.
- **Keeping your books or filing tax.** Glove exports invoices as a CSV; the Xero import columns have not been tried in a live Xero organization. The owner can connect a QuickBooks sandbox (test) company and send one reviewed record at a time; a live QuickBooks company cannot be connected. Glove can read a Xero organization through its command API, but changes nothing there as installed. Nothing posts by itself, and neither replaces your ledger. The tax report says what it counts; filing the return stays with you.
- **Running payroll.** Glove keeps weekly timesheets and writes payroll files, but pays no one and files nothing. Payroll runs in [Envelope](https://github.com/just-every/run-envelope), Run Edit Run's payroll product, or in Gusto, ADP RUN or QuickBooks Payroll.
- **Charging for agreements by itself.** Agreements keep their included visits and the member discount. Glove can prepare recurring invoices, which a person approves unless the owner has turned on automatic approval for a fixed price, and can start a new term when the customer's agreement to renew is on record. It never charges a customer on its own.
- **Tracking vans.** Glove supplies no GPS hardware. A technician can choose to share their phone's position while Glove is open on it, they are clocked in and a visit timer is running, and the owner can connect a Samsara vehicle they already have through the command API; there is no screen for it.
- **Marketing campaigns.** Glove sends none. It can hand a list of customers to your own Mango or Mailchimp account.
- **Proven hosting.** Glove is proven on your own computer. No hosted installation has been accepted yet.

## Moving in

**Move in** reads saved exports from ServiceM8, Housecall Pro, Jobber, FieldPulse, Workiz and ServiceTitan, Service Fusion's customer list, and a customer CSV. Each was proven on files built from that system's documented fields, not on a real account's export, and each leaves some records behind. See [Move in](/docs/move-in).
