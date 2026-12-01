# Juniper Legal intake desk

The managing partner and intake coordinator use Glove for first contact at this fictional 25-lawyer Toronto employment firm. The incumbent is the firm's intake spreadsheet. This example moves its client directory. The conflicts register, confidential matter files, CAD billing and trust accounts stay in the firm's existing systems. Glove offers USD and AUD. The client document here is a no-charge introductory call.

## Start a local installation

From the seed checkout with `rer` installed, give Juniper its own worktree and database. In Codex Cloud use the commands below. On a computer with a normal init process, omit `docker-init -s --`. The sample answers contain only a fictional owner mailbox and brand values. [Local runtime instructions](../../RUN-LOCALLY.md)

```sh
git worktree add --detach ../glove-juniper HEAD
cd ../glove-juniper
rer install
mkdir -p .seed
install -m 600 examples/juniper-legal/setup.answers.json .seed/juniper-answers.json
docker-init -s -- rer setup --answers .seed/juniper-answers.json --non-interactive
docker-init -s -- rer dev --foreground
```

Open the private entry on the same computer and finish setup. In **Team**, save **Juniper Legal**, **America/Toronto** and the intake email. Under **Document templates → Quote**, enter the heading, terms and footer from the settings file. A newly issued consultation outline shows the firm's green accent, name and wording. [Firm settings](settings.json)

## Bring in the register

1. Under **Customers → Custom fields**, define **Client side** on **Customers** as a choice with `Employee, Employer`.
2. In **Move in → Import customers from a CSV**, select the [sample register](intake-register.csv). Match the columns below.

   | Glove field | Register column |
   | --- | --- |
   | Customer ID | Contact no. |
   | Name | Client display name |
   | Email | Primary email |
   | Custom field: Client side | Representation |

3. Choose **Preview CSV**. Expect three new customers, zero matched, zero rejected and no unused columns. Review and choose **Commit exactly this preview**. Check the original under **Original files and checksums**. An unchanged repeat preview should show three matches. The register omits customer type. In **Customers**, open Harbour Lantern Studio, select **Business**, and save.
4. For a wrong batch, review **Undo move-in** before editing customers or creating requests. Later edits or dependent work can prevent undo.

## Run intake

- In **Rules**, add **Partner conflict review**. Choose **A request is created → Leave a notice**, recipient **owner**, with the text from the settings file. The partner checks the separate conflicts register before offering a consultation. The notice records a review task. The partner records clearance in the conflicts register.
- In **Team → Custom roles**, add **Intake coordinator** with `customer.save`, `record.custom` and `enquiry.create`. In **People and roles**, invite Morgan Lee with that role. It grants desk reads and custom-value editing. Keep matter files outside this desk. To rehearse, open the private owner entry in a separate local browser profile, sign out there and choose **Sign in as Morgan Lee**. Local mail is suppressed.
- As Morgan, create **Brook Fern** with **Client side → Employee**. Search **employer** and check that Harbour Lantern Studio appears. Log a referral request. As the partner, look for the notice and the completed entry under **Rules → Run log**.
- As the partner, save an **Employee intake** segment under **Customers → Segments**, filtered by **Client side** equal to **Employee**. Its **CSV** should contain Avery Stone, Samir Vale and Brook Fern with the field value. **Export CSV** on the directory downloads the contact/site move-in layout.

Stop with `rer dev --stop`. Back up with `rer export --output exports/juniper.rer`. Start again from this worktree with `rer dev`. Protect the archive as client data. [Restore instructions](../../docs/backup-and-restore.md)

To repeat the browser handoff against a fresh disposable installation, run this in the seed checkout after installing Chromium for Playwright. With system Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable.

```sh
docker-init -s -- node tests/browser/run.mjs tests/browser/juniper-legal.spec.ts
```
