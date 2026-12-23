Google, Yelp and your own website can send requests to Glove only when it is
[hosted online](https://run-glove.com/docs/hosting). No request that arrives this way
books a visit or is answered by itself.

Reserve with Google has a bounded **request intake** adapter at
`POST /api/glove/leads/reserve-google`. The owner connects it with
`lead.connect {provider: "reserve-google"}`. An integration the owner controls
can relay a saved Google Actions Center REST `Booking` record using Basic user
`glove` and the password shown once. This password is stored as a SHA-256 hash;
other provider keys are installation-local values, not claimed encrypted.

The format follows Google's [Booking](https://developers.google.com/actions-center/verticals/reservations/e2e/reference/booking-server-api-rest/e2e-definitions/booking-definition),
[Slot](https://developers.google.com/actions-center/verticals/reservations/e2e/reference/booking-server-api-rest/e2e-definitions/slot-definition)
and [UserInformation](https://developers.google.com/actions-center/verticals/reservations/e2e/reference/booking-server-api-rest/e2e-definitions/user-definition)
definitions (checked 22 October 2026):

- `booking_id` is the request's source identity. The first record wins; retries
  do not duplicate customers or requests, including concurrent deliveries.
- `slot.merchant_id`, `slot.service_id`, `slot.start_sec` (UTC Unix seconds) and
  `slot.duration_sec` remain source facts. Positive integral seconds may be JSON
  numbers or decimal strings. A slot is not a notification creation time.
- `user_information` supplies `user_id`, `given_name`, `family_name`, `telephone`
  and `email`. Name, phone and email become the matched or new customer; the
  user's address is not assumed to be the service location.
- `status` must be `CONFIRMED` or `PENDING_MERCHANT_CONFIRMATION`. This is the
  source's status only. The Glove request remains new, with no booked visit.
- Payment information, offers and other optional fields are not retained. A
  booking price is not a lead cost. A person or workflow can set a lead cost.

The generic `200 {ok: true}` response is only a Glove intake receipt. A person’s
acknowledgment task is queued from Glove receipt time (default 60 minutes,
owner-set 5–1,440 minutes); it sends nothing. `enquiry.acknowledged` records
that person's external-send attestation, not confirmed delivery or proof of a
provider response window.

## Integration boundary

Google's [BookingNotification](https://developers.google.com/actions-center/verticals/reservations/e2e/integration-steps/real-time-updates-ready/bookingnotification-ready)
is an **outbound update to Google**, not an inbound lead webhook. This adapter
is not that API, a CreateBooking endpoint, or a complete Google booking server.
Do not configure it as one: it cannot confirm availability or a booking.
Booking-server methods, feeds, updates/cancellations, provider eligibility and
live activation remain unproved/unbuilt. The synthetic fixture in
`tests/fixtures/leads.mjs` proves only this local schema adapter through the
production HTTP door, with no live-provider claim. BOOK-004, BOOK-014, BOOK-015, BOOK-016, BOOK-017 stays PARTIAL;
Replies for the remaining providers remain required.

## Google Local Services pagination

Google reads follow the documented [Google Ads paging protocol](https://developers.google.com/google-ads/api/docs/reporting/paging).
Every page uses the original query and the returned `nextPageToken` as
`pageToken`. Both the desk command and scheduled run finish reading and
validating the pages before landing any request. A repeated token, malformed
lead or failed page reports a provider error and writes no partial lead set.
A later successful read reuses provider lead identities, so previously imported
leads stay single requests. This intake improvement does not send a reply.

## Explicit Yelp acknowledgment

Yelp's [partner integration guide](https://docs.developer.yelp.com/docs/partner-integration-guide)
documents plain-text email to its masked address as a reply channel. Glove keeps
the lead's original reply address and expiry. Only an unscoped owner can check
**I approve this Yelp reply** and choose **Email Yelp acknowledgment**, or call
`enquiry.reply` with `confirm: true`. The existing customer mail connection sends
that one acknowledgment after the command commits. The recipient comes from the
lead, never from a later edit to the customer. Expired addresses refuse a send.
Command replay and a second send do not duplicate it; there is no automatic retry.

The request shows the mail provider's actual acceptance or delivery state.
Glove does not claim that Yelp displayed the message or that a response deadline
was met. The synthetic network-edge flow is not a live Yelp receipt. The
unscoped-owner-only, explicit per-send approval default awaits ct confirmation;
BOOK-004, BOOK-014, BOOK-015, BOOK-016, BOOK-017 remains PARTIAL with the other provider replies and Reserve integration.

## Your company's website

A form sent on your own website can arrive as a request with its customer (BOOK-018).
The owner chooses **Connect the website** under Manage → Team → **Connected tools**,
or calls `tool.connect {tool: "website"}`, and enters the address and the secret
in the website tool. In Pane that is Inquiries → **Sales tool**. The secret is
shown once and stored encrypted; making a new one stops the earlier one at once.

The website posts JSON to `/api/glove/leads/website`:

```json
{"eventId": "a stable id", "type": "form.submitted", "subject": "Website inquiry from Ann",
 "occurredAt": "2030-06-01T02:03:04.000Z", "email": "ann@example.com",
 "data": {"name": "Ann", "phone": "…", "message": "…", "page": "contact", "source": "google",
          "consent": {"text": "…", "at": "…"}, "address": "…", "postcode": "…"}}
```

`X-Orbit-Timestamp` is the time in Unix seconds and `X-Orbit-Signature` the hex
HMAC-SHA256 of `<timestamp>.<exact body>` with the secret. A signature is good for
five minutes, so each attempt signs the identical body again. The same event with
the same body is one request however often it arrives.

- **Customer.** It joins a customer already here only when exactly one has the same
  email or phone. Nothing on that customer is changed. When several match, the
  request gets its own customer and names the possible ones for the office.
- **Fields.** Fields, and `Label: value` lines in the message, named address, street
  address, suburb, city, state, post code, ZIP, wanted or preferred date are put in
  their place. Two different answers to one of them are left in the text. Every
  other field stays readable in the request.
- **Missing.** What the form left out is under `missing` on the request in
  `GET /api/glove/state` and on the request card: the field, what to ask, and the
  command that records the answer. A suburb alone is not a street address. Glove
  never fills one in.
- **Nobody is written to.** The office gets a notice in Glove, and nothing is booked.

`/api/glove/leads/website/outcomes` answers, signed the same way, what became of up to
50 events: `received`; `answered` once a person recorded a contact or a quote was sent;
`booked` once a visit is booked; `won` once a quote is accepted or the work is done;
`lost` once a person closed it; `unknown` when no such request is here, also after erasure.

## Your review tool

A finished job can reach your review tool by itself (COMM-029). The owner enters
the address and signing secret the review tool gives under Manage → Team →
**Connected tools**, or calls `tool.connect {tool: "reviews", address, secret}`.
Glove posts JSON to exactly that public HTTPS address, follows no redirects and
signs with the same two headers as above:

```json
{"eventId": "a stable id", "type": "job.finished", "subject": "Split system service",
 "occurredAt": "2030-06-01T02:03:04.000Z", "email": "ann@example.com",
 "data": {"job": "…", "customer": "…", "name": "Ann", "phone": "…",
          "service": "Split system service", "place": "Balmain", "invoice": "none",
          "openProblem": false, "doNotContact": false}}
```

- **What is known.** What Glove does not know is left out: `place` is there only when
  the address ends in a suburb or town with its state or post code, `service` only
  names price-book services, and `invoice` is `none`, `open` or `paid` when the
  event is made. Prices, notes, access details and photos are never sent.
- **Repeating series.** Each finished visit is one event and `job` is the visit's id.
  Treat `job` as an id only.
- **Changes.** `customer.changed` with `{customer, openProblem, doNotContact, job,
  undone}` follows when a complaint, redo or dispute opens or the last one closes,
  when a person says not to contact them or takes that back, and when a finished job
  is undone. `job` is there when one job is the reason. Only customers the review tool
  was already told about are included.
- **Order.** Events about one customer are sent in order; a failed one does not hold
  back later ones. Use `occurredAt`, not arrival, to decide which is newer.
- **Answer.** Any 2xx within ten seconds means taken. After a 5xx, 408, 425, 429 or no
  answer Glove sends the identical body again, newly signed, for about three days.
  Any other answer is a failure a person or agent can read and send again. The same
  `eventId` is always the same event: count it once.
- **Earlier jobs.** Nothing finished before the connection is sent unless the owner
  asks with a date (`tool.sendEarlier`). Connecting the same address again repeats
  nothing it already has.

`GET /api/glove/tools` lists each event with `state` (`waiting`, `delivered`,
`retrying`, `failed`), the `reason` and what to do `next`. `tool.send {eventId}`
sends a failed or waiting one now. `customer.problem` and `customer.problemClose`
keep a customer's complaints, redos and disputes; the review tool learns only that
something is open. A disputed invoice and an unfinished callback count too.
