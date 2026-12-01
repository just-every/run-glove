# Atlas Robotics field service

Atlas Robotics is a fictional 120-person Berlin startup servicing warehouse
robots. Its dispatch desk tracks each customer's fleet support tier and
assigns technicians to their covered districts. Warehouse managers receive
service proposals with Atlas's blue logo, its service contact and instructions
for arranging site access.

## Launch a separate local installation

From an untouched checkout of this revision, create a worktree alongside it.
Use the [local runtime instructions](../../RUN-LOCALLY.md) if `rer` or its
pinned runtimes are missing. If working in a container without an init
process, see the [subreaper launch](../../RUN-LOCALLY.md#when-linux-container-setup-fails-after-claiming-the-owner).

```sh
git worktree add --detach ../glove-atlas HEAD
cd ../glove-atlas
rer install
mkdir -p .seed
install -m 600 examples/atlas-robotics/setup.answers.json .seed/atlas-answers.json
rer setup --answers .seed/atlas-answers.json --non-interactive
rer dev
```

Open the private `RER_OPEN` URL on the same computer and complete first-run
setup. The development Lobby shows **Atlas Robotics Dev** with the
`#2346A0` accent. The example's answers file contains a fictional mailbox and
branding values. Setup generates its own private credentials.

## Apply the business settings

The complete values are in [settings.json](settings.json).

1. In **More → Team**, save **Atlas Robotics** as the business name,
   **Europe/Berlin** as the booking time zone and
   `service@atlas-robotics.test` as the service email. Use USD for this local
   exercise. Future German billing would require EUR and VAT support.
2. In **Business**, upload [logo.png](logo.png), change **Site is outside the
   service area** to **Refuse the booking**, and save. The rule checks a
   recorded postal code against the technician's configured area. Add
   **Mara Klein**, open her **Availability**, and set **Service ZIP codes**
   to `10115`.
3. Under **Document templates**, choose **Quote** and enter the heading,
   terms and footer from the `quote` settings. Save, then issue a fresh
   customer link for a price-approved quote to see the business name,
   blue logo, and warehouse access wording.
4. In **Customers → Custom fields**, set **On** to **Customers**, name the
   field **Fleet support tier**, and add it as a **choice** with
   `Standard, Priority, Launch support`. Create **Spree Fulfilment** as a
   business customer with **Launch support**. Search for `launch support`
   and check that the list shows the field value. Under **Segments** save a
   segment with that field and value, then click its **CSV** link. The
   download has a **Fleet support tier** column.
5. Add the customer's site at `Rotherstraße 8, 10245 Berlin` and create a
   service call there. Try booking it with Mara in **Dispatch**. The
   booking is refused because `10245` is outside her configured area.
   Add `10245` to her service ZIP codes and retry the booking.

The example uses the setup manifest, business settings, document templates,
custom fields, segments and eligibility rules. Its brand, copy, field
definition and dispatch settings are local to this installation.

Run `node tests/browser/run.mjs tests/browser/atlas-robotics.spec.ts` from
the seed checkout to repeat the journey against a fresh local installation.
