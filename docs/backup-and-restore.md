Choose the export based on what you need to do with the data.

| I need to… | Use | What it carries |
| --- | --- | --- |
| Read or transform business records in another system | **Activity → Download business export** | JSON of the records and timeline visible to your role and branch, with file metadata |
| Send customer rows with custom fields to another system | **Customers → Segments → CSV** | Matching customers and their active customer fields. Use a segment with no filters for the full list visible to your role. |
| Move customer contacts and sites between Glove installations | **Customers → Export CSV** | The contacts-and-sites format supported by [Move in](/docs/move-in) |
| Recover or relocate the local installation | `rer export` | The supported records and original files with an integrity receipt and an inventory of excluded data |

The Owner and Office can download business JSON. Custom roles need
`export.read`, and their reports permission governs cost visibility. For
a business-wide handoff, use an Owner with access to all branches. The
JSON includes a file list with IDs and hashes. Download the original
attachments you need from their records, or keep the native archive and
restore it to access the original files. The JSON and CSV downloads have no
full-installation import. The single-customer privacy export is a separate,
owner-only operation for a customer data request.

## Take a native backup

From the source checkout, stop the running development or preview server
before exporting.

```sh
rer dev --stop
rer export --output exports/glove.rer
```

Use `rer preview --stop` if you ran preview. Keep the archive in private
storage and retain the source commit and required private configuration
separately. The archive contains sensitive material such as customer
records, staff emails, photos and signatures. It carries business settings,
custom fields, role assignments, original supported attachments, the
timeline, command outcomes and the move-in journal. It also includes
operator records. Sessions, private runtime settings, provider credentials
and customer-link secrets are excluded. Review the export receipt and its
exclusions before you rely on the backup. The CLI's file count is for
separate storage objects. Glove stores document images and other original
bytes in D1 rows, so a receipt can report zero files even when the restore
contains attachments. The checkout ignores `exports/`.

## Restore and check the copy

Start in a separate, empty checkout of the **same adapted source commit**.
If the original version is unavailable, see the migration and upgrade
procedure in the checkout's `UPGRADING.md`. Keep the source
installation intact until you have checked the copy.

```sh
rer import --input /absolute/private/path/glove.rer --yes
rer setup --owner-email you@example.com --non-interactive
rer dev
```

Use the original owner mailbox. Run setup after import so it can prepare
private settings for the restored installation. Use the new local sign-in
link. Each person needs a fresh session. Built-in test personas at
`@dev.localhost` arrive inactive. Review the imported roles and branch access
in **Team → People and roles**, then restore access for the inactive staff
you still want to admit. For restoring an older backup after a customer
erasure, give import the latest trusted post-erasure archive with
`--journal /absolute/private/path/latest.rer`. Import can then refuse a
checkpoint that would bring erased data back.

Check a customer and its custom fields, a document and its original
attachment, a timeline entry and the narrower sign-in you rely on. Reissue
needed customer links from the restored records and reconnect providers
explicitly. Keep the original and restored installations stopped whenever
they are being transferred. If import reports that the destination
already has data, use a new empty checkout for the rehearsal.

`rer reset --yes` removes the local installation. A restore rehearsal can
use a fresh checkout with no reset.
