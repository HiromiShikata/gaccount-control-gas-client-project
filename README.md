# Calendar Hold Mirror

A parameterized Google Apps Script that mirrors free/busy availability between an
account's own calendar and a shared hub calendar using `[HOLD]` placeholder
events, so no event details are exposed. This is the single canonical script for
every account; all environment-specific values are read from Script Properties at
runtime, so the same code runs unmodified everywhere.

## What it does

`sync()` runs on a 15-minute time-based trigger over a window from now to
now + `SYNC_DAYS` days:

- Push: for each of the account's own timed events, skipping all-day events,
  events already tagged `[HOLD]`, and declined events, a placeholder titled
  `[HOLD] {accountEmail} {originalTitle}` is reconciled onto the hub calendar.
  The source event title is copied again so the hub shows what each meeting is;
  own events whose title is the configured meeting-ok title (the pull
  placeholders) are not pushed to the hub.
  events with the same start, end and title collapse to one placeholder.
  Legacy titled placeholders matching one of the account's own eligible events
  are removed by the next run, and the titled placeholder is created in their
  place. Other accounts' legacy titled placeholders are retained unless their
  title and start/end match an eligible event of this account; matching
  placeholders are replaced, and the other account recreates them on its next
  run.
  Hub placeholders are owned by the full account email, so accounts on the same
  domain do not claim one another's current placeholders. Hub
  placeholders are created with visibility private so
  read-only sharees and the public free/busy principal see only busy, not the
  title. Each placeholder is created with reminders off and marked busy
  (opaque).
- Pull: for each hub timed event, skipping all-day events, this account's own
  holds, and declined events, a `[HOLD]` placeholder is reconciled onto the
  account's own calendar. When the hub event title contains the configured
  meeting-ok tag, the configured meeting-ok placeholder title is used instead.
  Pull placeholders on the account's own calendar are unchanged.

`{accountEmail}` is the active user's full email address.
Reconciliation deletes stale placeholders and creates missing ones; the
deduplication key is start time, end time, and title. On the hub, when several
placeholders of this account share one key, the copy with the smallest event id
is kept and every other copy is deleted, whether or not the key is still desired.

Reminders are checked on every run, through the reminders field of each managed
placeholder (its own pull placeholders and this account's hub push
placeholders), read with the advanced Calendar service v3, which the manifest
`src/appsscript.json` enables as `Calendar`. A placeholder is invalid when it has
no `reminders` object, when `useDefault` is not `false`, or when `overrides` is
not empty. Each run deletes every invalid managed placeholder that it is not
already deleting, then recreates it with the same title, start and end. Every
placeholder is created by one `Calendar.Events.insert` whose body sets
`reminders: { useDefault: false, overrides: [] }` and `transparency: 'opaque'`,
so no placeholder is left with default reminders. The manifest also pins `oauthScopes` to the three scopes the client projects already grant (`script.scriptapp`, `userinfo.email` and `calendar`), so Apps Script cannot auto-detect another scope for the advanced service.

Each delete or create that fails is collected rather than skipped silently: the
remaining operations still run, a placeholder whose delete failed is not
recreated, and the run ends by throwing one error that names every failed item,
so the Apps Script execution is recorded as failed.

Each run holds the Apps Script script lock for its whole duration. A run that
cannot acquire the lock within one second logs a message and skips; the next
15-minute run does the work, so overlapping triggers never create duplicates.

## Architecture

- `src/domain/entities` — the reconciliation decision logic as pure entities and
  functions with no Apps Script dependency, exhaustively unit-tested.
- `src/domain/usecases` — orchestrates push then pull through injected ports.
- `src/domain/usecases/adapter-interfaces` — the calendar, config, and log ports.
- `src/adapters` — the ports implemented over `CalendarApp`, `PropertiesService`,
  and the runtime log.
- `src/Code.ts` — the entry file, which exposes `sync` and `createTrigger` on the
  global object.

## Configuration (Script Properties)

Set these on the Apps Script project (Project Settings, Script Properties). A
required value that is absent is logged and the run is skipped; there is no
silent fallback to a hardcoded value.

- `HUB_CALENDAR_ID` — the shared hub calendar id.
- `SYNC_DAYS` — the forward window length in days (a positive integer).
- `MEETING_OK_TAG` — the opt-in meeting-ok tag matched in hub event titles.
- `MEETING_OK_TITLE` — the placeholder title used for meeting-ok hub events.

The values are written by `setup`, so they are not entered by hand. `sync` reads
them at runtime and skips the run when one is absent.

## Client setup

`setup` performs the three project-side operations in one call: it writes the
Script Properties, subscribes the account to the hub calendar, and installs the
15-minute trigger for `sync`. It reads its values from `CLIENT_SETUP_CONFIG`,
which `npm run generate:client-setup-config` writes into `dist` from environment
variables, so no account-specific value is committed to this repository.

`setup` replaces the `sync` triggers the project already has instead of adding to
them, so running it again on a project that is already set up leaves exactly one
15-minute trigger rather than doubling the sync frequency.

Each client account needs its own credentials. One credential cannot serve
several accounts, and no service account is involved, so a client whose
organisation does not allow service accounts is still supported. The credentials
and the client registry are held by a separate private deployment project, never
by this public repository.

The authorization the account grants MUST NOT include the `cloud-platform`
scope. A Google Workspace whose administrator has set a Google Cloud session
length rejects the unattended token refresh of any token carrying that scope,
answering `invalid_grant` with `error_subtype: rapt_required`, which only a human
re-authentication can clear. Requesting `script.projects`, `script.deployments`,
`drive.file` and `userinfo.email` alone keeps the refresh unattended and is
sufficient for the Apps Script content API this project pushes with. Those four
scopes are the ones `scripts/client-authorization.js` fixes in the source, so the
authorization command cannot request a Google Cloud scope. `clasp login` always
requests `cloud-platform`, so its credentials MUST NOT be used for the
deployment.

1. Install dependencies: `npm install`.
2. Signed in as the client account, enable the Apps Script API at
   https://script.google.com/home/usersettings .
3. Print the consent URL with
   `OAUTH_CLIENT_ID=... OAUTH_CLIENT_SECRET=... OAUTH_REDIRECT_PORT=... npm run authorize:client url`,
   open it, and sign in as the client account. The URL can be opened on another
   device, so the sign-in — including the password and the second factor — can be
   completed on a phone; the redirect to the loopback address then fails to load
   and the authorization code is read out of the address bar. Exchange it with
   `npm run authorize:client exchange <code>`, which prints the JSON object to
   store as the deployment project's `CLIENT_{KEY}` secret. The scopes are fixed
   in the source, so the
   `cloud-platform` scope cannot be requested by mistake. The printed object
   contains a refresh token, so it goes straight into the repository secret and
   MUST NOT be written to a file in this repository.
4. Create the Apps Script project for the account and note its script id.
5. Bundle, generate the setup config, and push:
   `npm run bundle && HUB_CALENDAR_ID=... SYNC_DAYS=... MEETING_OK_TAG=... MEETING_OK_TITLE=... npm run generate:client-setup-config && CLIENT_AUTH='{"client_id":"...","client_secret":"...","refresh_token":"..."}' SCRIPT_ID=... npm run push:client`.
6. Run `setup` once from the Apps Script editor and grant the calendar scope on
   the consent screen.
7. Grant the account write access to the hub calendar.
8. Add the account to the deployment project: one entry in its `clients.json`
   and one secret named after the same key, so later updates reach this account
   automatically.

## Updating every client project

`.github/workflows/notify-deployment-project.yml` asks the deployment project to
distribute, on every push to `main` and on manual dispatch. It sends a
`repository_dispatch` and nothing else, so this repository holds no client
credential, no client script id, and no list of clients.

The separate private deployment project checks this repository out at `main`, builds
it, and pushes the bundle to each client Apps Script project listed in its
`clients.json`. Each client is a separate matrix job, so one failing account
does not stop the others.

The push replaces the target project's entire file set with the bundle, so a
file that exists only inside a client project is removed by the next run. This
is what makes every registered account converge on the same script, and it means
a project MUST NOT be edited by hand once it is registered.

## Development

- `npm run build` — type check and build with `tsgo`.
- `npm run bundle` — bundle `src/Code.ts` into `dist/Code.js` for Apps Script.
- `npm run push:client` — push `dist` to one Apps Script project via the REST API.
- `npm run authorize:client url` — print the consent URL for one account.
- `npm run authorize:client exchange <code>` — exchange the authorization code
  and print that account's `CLIENT_{KEY}` secret value.
- `npm run generate:client-setup-config` — write `dist/ClientSetupConfig.js`
  from the four environment variables listed above.
- `npm test` — run the unit tests. The non-interactive form is
  `CI=true npx jest --watchAll=false --ci`.
- `npm run format` — format the sources with Prettier.
