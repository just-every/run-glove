<!-- Generated from CONTRACT.md by contract-docs. Edit CONTRACT.md, then regenerate. -->

# Glove homepage claims

A claim is done when every clause behind it is done, missing when every one is missing, and partial otherwise.

| # | Claim | Clauses | Status |
| --- | --- | --- | --- |
| 1 | First call to final invoice. | `GLOVE-03` done; `GLOVE-05` partial; `GLOVE-09` done | partial |
| 2 | Glove runs a small trade company's day: requests and quotes, the day board, the technician's phone, sign-offs, invoices and who still owes you | `GLOVE-03` done; `GLOVE-05` partial; `DISP-001` partial; `FIELD-001` partial; `GLOVE-08` partial; `GLOVE-09` done; `REPORT-003` partial | partial |
| 3 | 100% free, open source alternative to Jobber, Housecall Pro and ServiceTitan | `DATA-004` partial | partial |
| 4 | Hero cards: New service call · Booked 11:00 am; Luis · Van 3 · Arrived 10:52 am; Quote $1,850 · Accepted; Part on order · Moved to Thu, Oct 22 · Why: part is late; Check recorded · Repair $412.00 · $0 due; Maintenance plan · 1 visit left · next Apr 22 | `BOOK-005` partial; `GLOVE-05` partial; `GLOVE-06` partial; `GLOVE-04` done; `STOCK-002` done; `GLOVE-07` partial; `PAY-004` partial; `PLAN-002` done | partial |
| 5 | 7:42 am · Front office: you answer the phone and type what the customer says; the call becomes job J-1041 and you book the technician | `COMM-007` partial; `BOOK-005` partial; `GLOVE-05` partial | partial |
| 6 | Once Glove is online, customers can also book a free time themselves, for the services you publish; Glove sends them no message, so you confirm it. Online, with your own Twilio number, Glove also rings the phones you choose for every caller, new customers included. If nobody picks up, the call waits on your desk until someone calls back. No assistant answers. Twilio bills you for the calls. Tested only with a stand-in for Twilio, never with a real provider or a real call | `BOOK-002` partial; `BOOK-011` partial; `BOOK-012` partial; `BOOK-013` partial; `COMM-009` partial | partial |
| 7 | 8:05 am · Dispatch: the day board with 6 technicians, their booked hours and the jobs waiting to book | `DISP-001` partial | partial |
| 8 | Keep your van stock in Glove: technicians see on their phone whether today's parts are on board, and the day before, you see which visits are short on parts or not confirmed | `STOCK-001` partial; `AGENT-002` partial | partial |
| 9 | Ready for Tomorrow: 27 of 29 visits ready · 1 short on parts · 1 not confirmed | `AGENT-002` partial | partial |
| 10 | 10:52 am · On site: with no signal, the arrival, photos, checklist, parts and customer signature stay on the phone and send when it reconnects | `FIELD-001` partial; `FIELD-002` partial; `GLOVE-06` partial; `GLOVE-08` partial | partial |
| 11 | The customer picks good, better or best on a quote link and signs it; it needs a signal, and you write what customers agree to when they sign | `QUOTE-001` partial; `QUOTE-002` done; `GLOVE-04` done | partial |
| 12 | 12:40 pm · A late part: the dispatcher orders it and moves the visit with a reason, and who moved it, when and why stay on the job | `STOCK-002` done; `GLOVE-07` partial; `COMM-007` partial | partial |
| 13 | Interlude: Van 3 · All remaining parts on board | `STOCK-001` partial | partial |
| 14 | Thursday 10:05 am · Invoices: starts from the accepted quote and the work done; approve it, print it or save it as a PDF, and email it once Glove is online and your email service is connected; a US invoice shows no tax until you enter your sales tax rates | `GLOVE-09` done; `QUOTE-005` partial; `COMM-001` partial | partial |
| 15 | Record the check, cash or transfer, and see who still owes you | `PAY-004` partial; `REPORT-003` partial | partial |
| 16 | Estimate and actual for J-1042, down to the actual margin | `COST-004` partial | partial |
| 17 | For your books · Download CSV | `GLOVE-09` done | done |
| 18 | Next 12 months · Maintenance plans: each visit goes on a list when it is due and stays until it is done; book it yourself or, once Glove is online, give the customer times to choose from | `PLAN-002` done; `PLAN-004` done; `PLAN-008` partial; `PLAN-010` done | partial |
| 19 | Moving in: customers and properties from a Jobber client export or your own spreadsheet, previewed before anything is kept, with an undo | `CUST-003` partial; `MOVE-001` partial | partial |
| 20 | Past jobs from Jobber, Housecall Pro or ServiceTitan, with files someone technical saves through that system's developer access; tested with made-up files only | `MOVE-001` partial; `MOVE-002` partial; `MOVE-003` partial | partial |
| 21 | 9 possible duplicates · you merge them afterwards | `CUST-005` done | done |
| 22 | One command starts Glove on your own computer; your records stay there, only that computer can open them, and a second desk needs Glove online | `DATA-004` partial | partial |
| 23 | Glove online, in your own Cloudflare account, with an email service and your own web domain: it starts empty, what you typed in on your computer does not move over by itself, and no company's online Glove has passed our full check yet | `DATA-003` partial | partial |
| 24 | Email and texts work only once Glove is online: quotes and approved invoices through your email service, texts with your own Twilio number, a US number and each customer's yes. Maps need a Google Maps key | `COMM-001` partial; `COMM-002` partial; `DISP-002` partial | partial |
| 25 | A morning list of what needs you | `AGENT-008` done | done |
| 26 | Your own AI agent can help; prices and payments wait for you | `AGENT-009` partial | partial |
| 27 | Next: card payments through your own Stripe account; today only Stripe's test mode works, so you cannot charge a real card | `PAY-002` partial; `PAY-017` partial; `PAY-018` partial; `PAY-019` partial; `PAY-020` partial | partial |
| 28 | What it doesn't do: answer your phone or your texts, keep your live QuickBooks up to date (you download a CSV), payroll, GPS hardware or marketing campaigns. Glove bills in US, Australian or New Zealand dollars, with US sales tax or GST. It can't bill in euros, pounds or any other currency, and has no VAT | `AGENT-001` missing; `COST-002` partial; `COST-006` partial; `COST-007` done; `DISP-005` done; `DISP-012` partial; `CUST-004` partial; `CUST-006` done; `GLOVE-09` done | partial |
| 29 | Know what's done and what's owed. / Open source field service software for plumbing, HVAC, electrical and home service pros / Free and open source, MIT licensed | `REPORT-001` partial; `REPORT-003` partial; `DATA-004` partial | partial |
| 30 | Closing cards: 31 completed; Receivables · $14,820 | `REPORT-001` partial; `REPORT-003` partial | partial |

Claims: 30; 3 done, 27 partial, 0 missing.
