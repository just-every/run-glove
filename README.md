<p><img src="public/brand/mark-stitched.svg" alt="" width="72" height="72"></p>

# Glove

Glove runs a small trade company's day: requests and quotes, the day board, the technician's phone, sign-offs, invoices and who still owes you. It is a 100% free, open source alternative to **Jobber**, **Housecall Pro** and **ServiceTitan**. Website: [run-glove.com](https://run-glove.com).

The steps below run Glove on one computer, and only that computer can open it. Technicians' phones and the links you give customers need Glove hosted online: `rer deploy` puts it on your own Cloudflare account, and [the hosting page](https://run-glove.com/docs/hosting) has the steps and the other choices. Once it is online and you connect an email service, you can email quotes and approved invoices from Glove. With your own Twilio number, a hosted Glove also rings your phones for every caller and keeps the calls nobody took until you call back. Twilio bills you for the number and the minutes. Calls have only been tested with a stand-in for Twilio, never with a real provider or a real call. [Calls on your business number](docs/voice.md) says how to set them up. No hosted installation has been accepted yet.

What Glove does not do: no assistant answers your phone, it takes no live card payments, it does not keep a live QuickBooks up to date (you download a CSV), and it has no payroll, GPS hardware or marketing campaigns. Glove bills in US, Australian or New Zealand dollars, with US sales tax or GST. It can't bill in euros, pounds or any other currency, and has no VAT. [What Glove does not do](docs/limits.md) has the details.

# Run it locally

Glove is an MIT-licensed, owner-run field-service seed for a 2–10 technician trade business (HVAC, plumbing, electrical, recurring commercial service). A dispatcher turns a customer-approved quote into a booked and assigned visit; the technician records arrival, checklist, notes, photos, materials and the customer's sign-off on a phone (once Glove is hosted), and what they record waits on the phone when the signal drops; the office prepares, approves and exports the invoice for the business's own accounting system, with a correction trail. An agent can prepare quotes, dispatch proposals and invoices for a person to approve. The owner can let their own agent, such as Claude Code or Codex, in with a key made under **Team → Your own agent**: see [Glove for agents](docs/agents.md). **Move in** reads files you saved from ServiceM8, Housecall Pro, Jobber, FieldPulse, Workiz, ServiceTitan or Service Fusion, or a customer spreadsheet; how much comes across depends on the system, and [the move-in page](docs/move-in.md) says what. [CONTRACT.md](CONTRACT.md) has the twelve first-release clauses; [ACCEPTANCE.md](ACCEPTANCE.md) records how each is proven.

Glove starts with no business records. Local operation uses the real Worker and a persistent local D1 with Base's development sign-in. No maps, SMS, payment, accounting or model account is needed, and Glove sends no email or text from your own computer. The checkout pins its published `@runeditrun/rer` version in `package.json`, alongside Node 22.20.0 and pnpm 10.12.4.

One line installs the shared command, clones Glove and starts it:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-glove
```

macOS, Linux or Windows with WSL2. git is required; rer brings Node and pnpm.

Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-glove` does the same. To start it again later, run `cd run-glove && rer dev`. To choose the owner yourself, run `npx -y @runeditrun/rer install just-every/run-glove`, then from the checkout:

```sh
rer setup
rer dev
```

To open Glove already filled for a company, pass a `company` object (`name`, `timeZone`, `address`, `offers`, `people`, `hours`) in `rer setup --answers FILE --non-interactive` (see `src/first-run.json`).
On its first start Glove saves those business details, publishes the service catalogue for online booking at `/book`, and adds the technicians and weekly hours without overwriting anything the owner sets. Customers can open `/book` only once Glove is hosted.

If you already cloned the checkout, run `rer dev` from its root. If the CLI is
missing, run `npx -y @runeditrun/rer cli install` and add `$HOME/.local/bin`
to this shell's PATH. If either pinned runtime download fails while npm is
reachable, follow the [runtime fallback](RUN-LOCALLY.md#when-automatic-runtime-downloads-fail).
In a Linux container without a reaping init process, start under Tini from the first setup.
Use the [subreaper command](RUN-LOCALLY.md#when-linux-container-setup-fails-after-claiming-the-owner) if setup stopped after claiming the owner.

Open the private sign-in URL printed by `rer dev` on this computer and confirm
first-run setup at `/setup` if prompted. Glove lives at `/app` under the
installed Lobby at `/`. Both the `RER_OPEN` line and its human-readable
equivalent carry the development sign-in key. Choose **Team** in the app navigation to set the business name and booking time zone,
then add the price book and staff. On a narrow screen, open the current screen’s menu button. Stop the server
with `rer dev --stop`.

`rer verify` builds, typechecks and runs every flow test, the export/restore proof and the desktop and phone browser journeys. `rer check` checks the declared operations; `rer describe` reports what each command does.

Back up the installation from its own checkout:

```sh
rer dev --stop
rer export --output exports/glove.rer
```

In a separate empty checkout of the same revision, run `rer import --input /absolute/private/path/glove.rer --yes`, then set up with the original owner and branding answers and sign in again. The archive keeps people, roles, records, timeline, photos and the move-in journal, never sessions. Moving in from another system is a different path, described in [IMPORT.md](IMPORT.md). `rer reset --yes` removes the local installation and is destructive; export first.

Read [the contract](CONTRACT.md), [the API](API.md), [the move-in kit](IMPORT.md) and [operations](OPERATIONS.md) before changing behavior.

To adapt the seed for a business, follow the [adaptation guide](ADAPT.md)
for settings and the [Atlas Robotics example](examples/atlas-robotics/README.md).
The [Juniper Legal runbook](examples/juniper-legal/RUNBOOK.md) takes a Toronto firm from an intake spreadsheet to classified clients, a partner review notice and a staff sign-in.

The source code is public at [just-every/run-glove](https://github.com/just-every/run-glove).


## Commands and the shared runtime

From the checkout root, `rer dev` alone launches it for review: it installs pinned
dependencies, sets up a local owner on a free port, starts the real app and
prints `RER_READY` and a sign-in link. To choose the owner in an existing fresh checkout, run these commands from its root:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Commands that run project work select the exact Node version declared by the
project. They use an exact matching installed runtime or a checksum-verified
copy cached at `~/.rer/node/node-vVERSION-PLATFORM-ARCH/`; when needed on
supported platforms, the runner retrieves the official Node release and checks
its SHA-256 against `SHASUMS256.txt`. It does not change global Node installations.
Set `RER_NODE_AUTO=0` to disable automatic selection. If selection is disabled
or acquisition fails, the command reports a repair invocation in this form:
`npm exec --yes --package=node@VERSION -- node SCRIPT VERB --cwd PROJECT`.
Help, check, describe, doctor and stop do not select or acquire Node.

After `RER_READY`, `dev` prints `RER_SIGNED_IN EMAIL` and `RER_OPEN URL`.
Open that URL on this computer: the app opens signed in as the owner and
finishes first-run setup at `/setup`. Treat the line as a credential.
`dev --as PERSONA` starts as a persona or signed out. Local mail is suppressed
silently. Until first-run
completion is stored durably, app routes send the signed-in owner to `/setup`;
signed-out visitors sign in and return there. Once complete, `/setup` opens the
app or settings.

The saved local port is used; a first setup saves the first free port from 8787. Explicit ports are decimal
integers from 1 through 65535 and must be free; a busy requested port fails
instead of silently moving. Only `127.0.0.1`, `localhost` and `::1` are allowed.
Dev applies the selected host and port to both the listener and runtime bindings;
readiness is bounded and failure stops the owned processes.

Missing non-interactive setup answers exit 3 and name the manifest fields.
Read `rer-setup.json` and pass a private, mode-0600 JSON object keyed by those
names using `rer setup --answers PATH --non-interactive`,
for example `{"OWNER_EMAIL":"owner@example.com"}`. Secret values stay in
private inputs and never go in command arguments. A setup rerun with the saved
owner and origin preserves existing owner/data and exact private settings.
Conflicting saved identity or origin reports an actionable recovery path.
Review reset's exact removal inventory before confirmation; export domain data
first if it should be restored, and import only into an empty destination.

Queue waits report immediately with a reason and numeric one-based position,
then refresh about every 15 seconds while waiting. Package mode has no queue status command; a waiting command reports its live position.

Use the setup prompt instead of `--owner-email` when entering the real owner
mailbox. Open the `RER_OPEN` URL printed by `dev` on this computer; the app opens
signed in as the owner. No email is sent. `dev` serves
live editing with HMR and stays in the foreground on its first invocation; a
compatible repeated invocation reuses the server and exits. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

```sh
rer verify
rer reset --yes
rer export --output exports/installation.rer
rer import --input exports/installation.rer --yes
rer deploy
rer describe
```

`verify` ends by loading each public page of the production build in Chromium to
prove its sections hydrate as separate units (`src/base/hydration/README.md`); run
`pnpm exec playwright install chromium` once on a new machine.

Reset is destructive local cleanup. Import requires an empty destination and
explicit confirmation. Use `rer describe` to inspect the
checkout's actual commands and flags. The maintained pins are Node 22.20.0 and
pnpm 10.12.4. Read `RUN-LOCALLY.md` for data custody, deploy requirements and
remote-transfer support.

## Stack

Glove runs on Base's foundation: Hono, TanStack Start, Vite, React, Cloudflare
Workers and D1, with real owner/operator authentication and no precreated
owner. The edition owns its product experience and may change its source,
schema, UI, framework, infrastructure and integration method.

Private HTTP routes and Start functions must authorize native sessions inside
every server function, including direct transport calls. Route guards alone are
insufficient. Keep server-only modules and secrets out of client bundles.
Unknown documents and missing assets return real 404s. Keep Queue/Cron handlers
and named Worker exports in `src/server.ts`; the dispatcher only selects HTTP
ownership.

The edition has two homepages. An installed instance's `/` is the Lobby, served
by `src/server.ts` from `src/base/lobby.ts` with `GET /setup/state`: Sign in, or
Finish setup until the owner confirms first-run setup. `src/identity.ts` holds
its edition identity (the name from `src/branding.json`, its purpose, tagline,
sign-in route and run site origin). The run site (`src/site/pages.tsx`, every Run
page string in `src/site/run.json`, the domain in `deploy-site.json`) is Glove's
homepage, whose action is Run Glove, `/run`, the docs built from `docs/*.md`
(listed in `docs/site.json`) and a not-found page: `rer build --site` writes it to
`dist/site`, `rer dev` serves it as `RER_SITE`, and `rer deploy --site` publishes
it (`--dry-run` prints the plan; `.github/workflows/run-site.yml` deploys it only
when the repository variable `RUN_SITE_DEPLOY` is `true`). See `HOMEPAGE-VARIANTS.md`.

The edition owns `rer-setup.json`, application branding and its installer
adapter. Keep one setup manifest and declare actual answers, defaults, managed
secrets, migrations, build targets, health checks and owner behavior there and
in the adapter. Setup must preserve existing local owner/data and exact private
settings on reruns. Never create a second owner or rotate secrets implicitly.

Local durable data lives in `.wrangler/state`; private settings default to
`.dev.vars` with mode 0600. Local export/import includes declared business
records, owner and team identities, and roles. Sessions, private settings and
transient runtime state are excluded. Every first-party seed verifies local export/import/export
equivalence across its supported resources. Preserve applied migration history
and require forward migrations for schema changes. Remote transfer is supported
only when the adapter covers all required resources.

`deploy --dry-run` builds and validates locally without provider requests. Real
deployment uses the owner-account procedure and requires its private account
credentials, declared migrations and a real verified mail configuration. Local
verification does not establish hosted acceptance, remote health or mail
delivery. See `OPERATIONS.md`, `ONBOARDING.md`, `SEED-COMMAND-CONTRACT.md` and
`RUN-LOCALLY.md` for the implemented requirements.
