# Upgrade an adapted Glove installation

Record the Glove release your business started from and keep your business
commits on a branch that shares that history. Put site-specific source and
setup notes in one directory, such as `examples/<business>/`. Keep real
business settings and examples with synthetic data separate. Glove settings
saved in the app live in D1. App branding set by the installer is written to
`src/branding.json`, so review it with the source diff.

## Rehearse the upgrade

1. On the running version, confirm the exact source commit and the most recent
   Glove tag you incorporated. Stop the app and take a [native
   backup](docs/backup-and-restore.md). Keep the matching source and a record
   of the private configuration required to run it. A fresh checkout used for
   rehearsal needs the same adapted commit for the initial restore.
2. Fetch tags from the Glove seed Git remote. Inspect the target tag, its
   [changelog](CHANGELOG.md) and `RELEASE.json`. For a release that adds
   migrations, inspect the new SQL and compare the bytes and names of
   migrations you already applied.
3. Make the merge on a separate local branch in the rehearsal checkout after
   restoring and checking the old version. For example, with the upstream
   remote named `glove` and a copy based on `v0.1.1`:

   ```sh
   git fetch glove --tags
   git log --oneline v0.1.1..v0.1.2
   git diff --stat v0.1.1..v0.1.2
   git switch -c rehearsal/glove-v0.1.2
   git merge --no-commit --no-ff v0.1.2
   git status --short
   ```

4. Review the staged result, including any files Git merged automatically.
   Business-only files and settings in D1 can carry over without a source
   conflict. Shared source, `src/branding.json`, release metadata and lock
   files can conflict when both sides change them. Preserve your business
   behavior where it still applies and integrate the upstream changes.
   Keep applied migrations byte-for-byte. If two branches added a migration
   with the same filename, an upgrade needs a deliberate forward migration
   plan for both histories before setup. Abort an unresolved rehearsal
   merge with `git merge --abort`.

   If contract changes merge, regenerate the views with
   `node scripts/contract-docs.mjs write` and run
   `node scripts/contract-docs.mjs check`. Once all source changes are staged,
   run `node scripts/edition-authoring/cli.mjs lock` if the merged source
   changes invalidate the lock, then run `node scripts/edition-authoring/cli.mjs check`.
   Commit the resolved merge in the rehearsal checkout.

5. With the rehearsal server stopped, run `rer install`, then `rer setup`
   with the rehearsal installation's saved owner and origin. Setup applies
   the pending local migrations. Start with `rer dev` and check the owner's
   business settings, a customer-facing document, a saved field and its
   export, and a narrower team member's allowed and refused actions. Stop
   the server and run `rer verify`. Take a new archive on the upgraded release.

## Apply and recover

Repeat the verified merge and setup in the business checkout during a
maintenance window, after taking a current backup there. If you need to
roll back after setup applies migrations, stop the upgraded copy and restore
the pre-upgrade archive into a fresh checkout of the pre-upgrade adapted
commit. Resume from that installation after checking it. The archive
represents the moment it was exported, so reconcile any work accepted after
that point. Keep the upgraded copy and its archive while investigating.
