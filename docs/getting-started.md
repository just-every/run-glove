Glove runs on your own computer with the `rer` command, on macOS, Linux or Windows with WSL2. Git is required; rer brings Node and pnpm. No account with any service is needed.

## Install and start Glove

One line installs `rer`, gets Glove into `run-glove` and starts it:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-glove
```

Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-glove` does the same. If the installer prints a line that puts `rer` on your PATH, run that line too. To start it again later, run the same line from the same folder, or `cd run-glove && rer dev`. `rer dev` installs everything, sets up a local owner and prints a link (`RER_OPEN`) that opens Glove signed in. Keep that link private: it carries this computer's sign-in key. Stop Glove with `rer dev --stop`; start it again with `rer dev`.

To use your own email address as the owner instead of the local one, run `npx -y @runeditrun/rer install just-every/run-glove`, then from the checkout:

```sh
rer setup --owner-email you@example.com
rer dev
```

## Finish setup

The first time you open Glove it asks you to confirm the owner of this installation. Check the name and email, tick **I confirm this owner account is ready to use** and choose **Finish setup**. Glove then opens at `/app`.

The installation's own front page (`/`) is its Lobby: one **Sign in** button for everyone you invite. While Glove runs on your own computer, only that computer can open it.

## Set up your business

Glove shows **Set up Glove** with four steps until the business exists:

1. **Add your business name and booking timezone** under Manage → Team. Visits are booked in this timezone. A US business also enters its sales tax rates there; until then no sales tax is added.
2. **Add your price book and technicians, and invite your team.** Each service has a price before tax and a checklist; start a checklist line with `*` to make it required before a job can be completed.
3. **Add a customer and site**, or [move your records in](/docs/move-in) from ServiceM8, Housecall Pro, Jobber, FieldPulse, Workiz, ServiceTitan, Service Fusion or a customer spreadsheet.
4. **Say how customers pay you** under Manage → Team. Set your payment terms in days under **Business**, and put a bank account or payment link in the terms under **Document templates** → Invoice; every invoice then shows it.

## Invite your team

Under Manage → Team → **People and roles**, enter a name and email, choose a role and **Send invitation**. On your own computer no email is sent, and nobody can sign in from another computer or phone. Once Glove is [hosted online](https://run-glove.com/docs/hosting) with an email provider set up, each person gets a sign-in link by email.

For a technician, add them under **Technicians** with the name shown on the board and link the person they sign in as. On a hosted Glove their phone then shows their visits.

If you do the work yourself, link your own technician to your own sign-in there. **My visits** then opens your visits, where you record your arrival, photos and materials and complete the job. You need a signal to open it on your phone, and Glove hosted online: only a Technician's phone keeps the day.

## Next

- [Requests and quotes](/docs/quotes)
- [Dispatch and visits](/docs/dispatch)
- [Calls on your business number](/docs/calls), once Glove is hosted online
- [Back up and restore](/docs/backup-and-restore) before you rely on it
