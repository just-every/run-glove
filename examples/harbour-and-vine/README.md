# Harbour & Vine

Harbour & Vine is a fictional Melbourne wine bar and bottle shop with venues
in Fitzroy and Carlton. Its 18 staff are one owner, two venue managers, three
shift leads and twelve casual staff. This example uses Glove for private
tasting quotes and invoicing, and to record where customers prefer to collect
case orders. The venues are pickup choices so the team can search both from
one customer directory.

## Try the example

Start a fresh local installation with `rer dev`, open the private owner entry
and go to `/app`. Apply the values in [settings.json](settings.json) through the
screens below. Use invented contact details when trying the example.

1. **Brand the customer quote.** Open **Team**, enter the business settings
   and save. Select **AUD** on the first save because the installation keeps
   its original currency. Leave **Tax ID (EIN)** blank for this example.
   Under **Document templates**, choose **Quote** and
   save the heading, terms and footer from the example. Create a customer
   and site, then draft and approve a quote for a private tasting. Use
   **Create customer link** on the approved quote. Open it to see Harbour &
   Vine, the plum accent and the tasting copy. A quote link captures the look
   and copy when issued. Future edits apply to new quotes or newly issued
   links for undecided quotes.
2. **Record the pickup venue.** In Customers → Custom fields, set **On** to
   **Customers**, **Field name** to **Preferred pickup venue**, **Type** to
   **choice** and **Choices** to `Fitzroy, Carlton`. Add the field, then use
   **New customer** to enter a sample customer and select **Fitzroy** before
   saving. The directory row shows the choice. Search for `fitzroy` to find
   it again. Under **Segments**, save a segment named **Pickup accounts**,
   select **Preferred pickup venue** and leave the field value blank to
   include customers with either venue. Use **Show members** to check the
   list, then **CSV** to export the pickup column. Partners who need a
   single venue can save a segment with that choice as the field value.
3. **Use seven-day invoice terms.** The **Invoice payment terms (days)**
   field under **Business** was set to 7 at setup. After a tasting job is
   complete, prepare and approve its invoice. The due date is seven calendar
   days after issue for an ordinary invoice. Check it in **Invoices**. Glove
   freezes the date and terms at first approval.

The settings JSON is a reference for the UI and normal API commands. To apply
it with an owner session, send `business.save` with `business`, then
`document.template` with `quoteTemplate` plus the returned business version.
Send `field.save` with `customerField` and use its returned field ID in
`customer.save {name, customValues: {<fieldId>: "Fitzroy"}}` and
`segment.save` with filter `{fields: [{fieldId, op: "set"}]}`. See the
[command API](../../API.md) for requests and permissions.

This example lives in the installation's business records. Keep its settings
and sample data in that installation when reusing the seed for another business.
