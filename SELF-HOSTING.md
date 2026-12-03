# Self-hosting wakacraft: instructions for agents

This file is written for a coding agent that has been asked to set up a self-hosted wakacraft instance. A person can
also follow it by hand. Work through the steps in order and run each step's check before moving on.

If you were given only a link to this file, you don't need the repository yet: start at step 0, and step 1 clones it.
To read this file as plain text, fetch
https://raw.githubusercontent.com/theprinceraj/wakacraft/main/SELF-HOSTING.md.

**The goal:** a wakacraft instance on its own public HTTPS URL. The person can sign in with GitHub, create an API key,
and send heartbeats from their editor to `https://<their-domain>/api/v1`.

## Ground rules

- Never commit secrets. `.env.local` is gitignored; keep it that way.
- Generate secrets yourself and never echo them back in full. Show only the last 4 characters when you confirm a value
  was set.
- Anything that needs the person's identity is theirs to do: signing up or logging in (Vercel, MongoDB Atlas, GitHub,
  Google Cloud, their domain registrar), browser logins such as `vercel login`, accepting terms, the GitHub OAuth app,
  and DNS. Ask them at the step that needs it, say exactly what to click and what to paste back, and wait for their
  reply. Never ask for their account passwords, and don't guess or invent credentials.
- CLI flags change between versions. Before you rely on a flag in this file, run `<command> --help` to confirm it.
  If a flag is missing, run the command interactively and answer its prompts, or ask the person.
- Don't change application code to get a deploy working. If a step fails, use the troubleshooting section, then report
  back to the person.

## Step 0: ask these before starting

Ask all of them in one message:

1. **Where should it run?**
   - **Vercel** (recommended). The Vercel CLI does most of the work, including creating a free MongoDB Atlas database,
     and the nightly cron works with no extra setup. Follow [Route A](#route-a-vercel-with-the-cli).
   - **Their own server**: any Linux machine with Node 24+ behind a reverse proxy that terminates HTTPS. Follow
     [Route B](#route-b-their-own-server).
2. **Which domain will it use?** A free `<project>.vercel.app` URL (Vercel only), or a domain they own, such as
   `time.example.com`.
3. **Optional extras:** Google sign-in, the public GitHub Wrapped page, a public demo profile, a contact email on the
   privacy and terms pages, and Google Analytics. Default to none of them unless the person asks.

## Step 1: get the code

```bash
git clone https://github.com/theprinceraj/wakacraft.git
cd wakacraft
bun install          # package manager is bun (see packageManager in package.json); Node 24+ is required
```

If bun is missing, install it from https://bun.sh.

**Check:** `bun --version` prints a version, and `node --version` prints v24 or later.

---

## Route A: Vercel, with the CLI

The person does four things here: log in to Vercel, accept MongoDB Atlas's terms, create the GitHub OAuth app, and set
DNS if they use their own domain. You do everything else.

### A1. Install the CLI and log in

```bash
npm i -g vercel        # or run every command below as `bunx vercel …`
vercel whoami
```

If `vercel whoami` says they aren't logged in, ask the person to run `vercel login` and finish the browser step.

**Check:** `vercel whoami` prints their username.

### A2. Create the Vercel project

From the repository folder:

```bash
[ -f .env.local ] && cp .env.local .env.local.backup   # vercel link writes .env.local; keep any existing one
vercel link --yes      # creates a project named after the folder (wakacraft) in their default team
```

To pick the name or team, run `vercel project create <name>` first, then `vercel link --yes --project <name>` (add
`--scope <team>` for a team other than the default). `vercel project ls` shows the names already taken. Never link to
a project that already exists unless the person says it's meant for this instance.

`vercel link` writes a `.env.local` holding a `VERCEL_OIDC_TOKEN` and adds `.env.local` to `.gitignore`. If you made
a backup, tell the person, and restore it with `mv .env.local.backup .env.local` once the setup is done. The
repository's `vercel.json` sets the Next.js framework, so the build works however the project was created.

**Check:** `.vercel/project.json` exists. It's gitignored, so leave it.

### A3. Create the database

```bash
vercel integration add mongodbatlas --no-env-pull --name <project>-db
```

`--no-env-pull` stops the CLI from writing the production connection string into a local `.env.local`, where it
could replace someone's development settings. `--name` gives the database a name that's clearly this instance's.

This installs MongoDB Atlas from the Vercel Marketplace (unless the team already has it) and creates a new database
connected only to the linked project. It creates the database user, opens network access for Vercel, and adds
`MONGODB_URI` to the project's environment variables. The first time a team installs Atlas, the person may have to
accept its terms and choose a plan and region in the terminal or a browser. Ask them to choose the **Free** tier
(512 MB, no credit card) and a region near their users. On a team that already has Atlas, the command runs without
prompts.

Never connect this project to a database another project already uses, such as one listed by `vercel integration
list` for a different project: wakacraft would write into it.

Confirm the plan before going on:

```bash
vercel integration resource inspect <project>-db     # Plan should say Free Plan
```

If it isn't free, stop and ask the person before anything else.

Then turn on transactions, since Atlas is a replica set:

```bash
vercel env add MONGODB_TRANSACTIONS --environment production,preview --value true --no-sensitive --yes
```

**Check:** `vercel env ls` lists `MONGODB_URI` and `MONGODB_TRANSACTIONS`.

### A4. Add the secrets

Generate two secrets and add them without printing them:

```bash
AUTH_SECRET=$(openssl rand -base64 32)
CRON=$(openssl rand -base64 32)
vercel env add BETTER_AUTH_SECRET --environment production,preview --value "$AUTH_SECRET" --sensitive --yes
vercel env add CRON_SECRET --environment production --value "$CRON" --sensitive --yes
unset AUTH_SECRET CRON
```

If openssl is missing, `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` makes one.
Don't change `BETTER_AUTH_SECRET` later, because that signs everyone out. Vercel sends `CRON_SECRET` to the nightly
cron in `vercel.json` (`/api/cron/rollups` at 00:30 UTC) automatically.

**Check:** `vercel env ls` lists both.

### A5. First deploy, to get the URL

```bash
vercel deploy --prod
```

The output lists the deployment URL (with a random hash) and the production domain. Use the **production domain**,
normally `https://<project>.vercel.app`. Don't use the hash URL, because it changes with every deploy. Sign-in won't
work yet; that's expected.

**Own domain:** add it and give the person the DNS record it prints:

```bash
vercel domains add <their-domain> <project>
```

When the domain resolves, use `https://<their-domain>` as the URL from here on.

**Check:** `curl -fsS <url>/api/v1/meta` returns JSON.

### A6. Set the URL and create the GitHub OAuth app

```bash
vercel env add BETTER_AUTH_URL --environment production --value "https://<their-domain>" --no-sensitive --yes
```

Use the exact origin: `https://`, no trailing slash, no path. Then ask the person to create the OAuth app (see
[The GitHub OAuth app](#the-github-oauth-app)) and send you the client ID and secret. Add them:

```bash
vercel env add GITHUB_CLIENT_ID --environment production --value "<id>" --no-sensitive --yes
vercel env add GITHUB_CLIENT_SECRET --environment production --value "<secret>" --sensitive --yes
```

Add any optional variables the person asked for in step 0 (see the [environment variables](#environment-variables)
table) the same way.

### A7. Redeploy

Environment variables apply only to new deployments:

```bash
vercel deploy --prod
```

Then go to [Step 2: verify the instance](#step-2-verify-the-instance).

**Updates later:** to get a newer wakacraft, run `git pull` then `vercel deploy --prod`. If the person deploys from
their own fork, `vercel git connect` makes every push to it redeploy. Never connect the project to the upstream
`theprinceraj/wakacraft` repository.

---

## Route B: their own server

### B1. The database

Use a MongoDB they run, or create a free Atlas cluster at https://cloud.mongodb.com (the person does this: create
the cluster, a database user, network access for the server's IP, then copy the connection string).

- `MONGODB_URI`: the connection string, for example `mongodb+srv://user:pass@cluster.xxxxx.mongodb.net/`
- `MONGODB_TRANSACTIONS=true` for Atlas or any replica set. Leave it unset on a standalone `mongod`.

`bun run db` is a local development database only. Don't use it for production.

### B2. Secrets, OAuth app and the environment file

Generate `BETTER_AUTH_SECRET` and `CRON_SECRET` with `openssl rand -base64 32`. Have the person create the GitHub OAuth
app (see [The GitHub OAuth app](#the-github-oauth-app)). Then write every required variable from the
[environment variables](#environment-variables) table into `.env.local` on the server, and run `chmod 600 .env.local`.
You can also put them in the service's environment, such as a systemd `EnvironmentFile`.

### B3. Build and run

```bash
bun run build
bun run start          # serves on port 3000 (PORT overrides it); keep it running with systemd, pm2 or similar
```

### B4. Reverse proxy

Terminate HTTPS for `<their-domain>` and proxy to `127.0.0.1:3000`. Rate limits identify anonymous callers by
`X-Real-IP`, so have the proxy set it. With Caddy:

```
time.example.com {
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Real-IP {remote_host}
	}
}
```

Set `TRUST_PROXY=true` only if the proxy also overwrites `X-Forwarded-For`; otherwise clients could forge their IP.

### B5. Nightly cron

This host has no Vercel Cron, so add a system cron job:

```
30 0 * * * curl -fsS -H "Authorization: Bearer <CRON_SECRET>" https://<their-domain>/api/cron/rollups > /dev/null
```

There's no Dockerfile in the repository; don't invent one unless the person asks.

**Updates later:** `git pull`, `bun install`, `bun run build`, then restart the process. There are no manual database
migrations.

---

## Step 2: verify the instance

Run these yourself:

```bash
curl -fsS https://<their-domain>/api/v1/meta                                     # 200 with JSON
curl -s -o /dev/null -w "%{http_code}\n" https://<their-domain>/login            # 200
curl -s -o /dev/null -w "%{http_code}\n" https://<their-domain>/api/cron/rollups # 401: the route exists and wants the secret
```

Then ask the person to:

1. Open `https://<their-domain>`, sign in with GitHub, and confirm they land on the dashboard.
2. Open **Settings → API keys**, create a key, and copy it.

If sign-in fails, see troubleshooting before anything else.

## Step 3: connect an editor

**VS Code, Cursor, Windsurf or VSCodium:** install the wakacraft extension from the Marketplace, then run
**wakacraft: Server URL** from the command palette and enter `https://<their-domain>/api/v1`. Run
**wakacraft: API Key** and paste the key.

**Any other editor with a WakaTime plugin:** put this in `~/.wakatime.cfg` (`%USERPROFILE%\.wakatime.cfg` on
Windows), then restart the editor:

```ini
[settings]
api_url = https://<their-domain>/api/v1
api_key = <the key from step 2>
```

**Zed:** the extension isn't in the Zed registry yet. See `extensions/zed/README.md` to install it as a dev
extension. Add `"api-url": "https://<their-domain>/api/v1"` next to `api-key` in Zed's settings.

**Check:** after a couple of minutes of typing in the editor, the dashboard shows time for today.

**Optional:** to bring history over, use **Settings → Import and export → Import from wakatime.com** with a personal
token from https://wakatime.com/oauth.

---

## Reference

### The GitHub OAuth app

Sign-in is OAuth only: there are no passwords and no email service. No CLI creates OAuth apps, so ask the person to:

1. Open https://github.com/settings/developers, then **OAuth Apps → New OAuth App**.
2. Fill in:
   - Application name: anything, for example `wakacraft`
   - Homepage URL: `https://<their-domain>`
   - Authorization callback URL: `https://<their-domain>/api/auth/callback/github`
3. Register the app, click **Generate a new client secret**, and send you the client ID and the secret.

**Optional Google sign-in:** an OAuth client in Google Cloud Console with redirect URI
`https://<their-domain>/api/auth/callback/google` gives `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The Google
button appears once both are set.

### Environment variables

| Variable                                    | Required             | Value                                                                                                                                                                 |
| ------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI`                               | yes                  | the database connection string (on Vercel, set by the Atlas integration)                                                                                              |
| `MONGODB_TRANSACTIONS`                      | Atlas or replica set | `true`                                                                                                                                                                |
| `BETTER_AUTH_SECRET`                        | yes                  | a random secret; never change it once people have signed in                                                                                                           |
| `BETTER_AUTH_URL`                           | yes                  | `https://<their-domain>`, the exact public origin with no trailing slash                                                                                              |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | yes                  | from the GitHub OAuth app                                                                                                                                             |
| `CRON_SECRET`                               | yes                  | a random secret; the nightly rollup cron is refused without it                                                                                                        |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | no                   | Google sign-in                                                                                                                                                        |
| `GITHUB_TOKEN`                              | no                   | switches on `/github-wrapped`. Use a classic token with **no scopes**: a token that can read private repositories would show private activity on public Wrapped pages |
| `DEMO_USERNAME`                             | no                   | for example `demo`; the nightly cron creates a synthetic public profile at `/@demo`                                                                                   |
| `LEGAL_CONTACT_EMAIL`                       | no                   | the contact shown on `/privacy` and `/terms`                                                                                                                          |
| `TRUST_PROXY`                               | own server only      | `true` only if the reverse proxy overwrites `X-Forwarded-For` (see B4)                                                                                                |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`             | no                   | Google Analytics 4 with a consent banner; leave unset to send nothing. Needs a rebuild to change                                                                      |
| `MONGODB_DB`                                | no                   | overrides the database name (default `wakacraft`)                                                                                                                     |

`.env.example` documents every variable in more detail. Indexes are created automatically on first connection, so
there's no migration step.

### Troubleshooting

On Vercel, read the server logs with `vercel logs --since 30m` (add `--json` to filter them). On your own server,
read the process output.

| Symptom                                                            | Likely cause and fix                                                                                                                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub says "redirect_uri is not associated with this application" | The OAuth app's callback URL doesn't match `BETTER_AUTH_URL` + `/api/auth/callback/github` exactly (scheme, domain, no trailing slash)                                            |
| Sign-in loops back to `/login`                                     | `BETTER_AUTH_URL` doesn't match the URL in the browser, or the site isn't served over HTTPS                                                                                       |
| Sign-in returns to `/?error=unable_to_create_user`                 | Look for the cause in the logs. A Mongoose `buffering timed out` error means the instance runs a wakacraft older than December 2026: pull the latest `main` and redeploy          |
| A variable change has no effect on Vercel                          | Variables apply only to new deployments: run `vercel deploy --prod` again                                                                                                         |
| 500 errors, or `MONGODB_URI is not set` in the logs                | A variable is missing in the production environment. On Vercel, check `vercel env ls`, then redeploy                                                                              |
| `MongoServerSelectionError` / timeouts                             | The database doesn't allow the host. The Vercel Atlas integration opens access itself; for a manual Atlas cluster, add the server's IP (or `0.0.0.0/0`) under Network Access      |
| Errors mentioning transactions                                     | Set `MONGODB_TRANSACTIONS=true` on Atlas or a replica set, and unset it on a standalone `mongod`                                                                                  |
| `vercel integration add` fails or asks for something unexpected    | Run it again interactively and let the person complete the prompts, or have them add MongoDB Atlas from https://vercel.com/marketplace/mongodbatlas and connect it to the project |
| `/github-wrapped` says it isn't switched on                        | `GITHUB_TOKEN` isn't set (optional)                                                                                                                                               |
| Editor time never appears                                          | Check that `api_url` ends in `/api/v1` and the key is current. The plugin's log is `~/.wakatime/wakatime.log`, or `~/.wakacraft/wakacraft.log` for wakacraft's extensions         |
| Many 429 responses behind a proxy                                  | Every caller looks like the proxy's IP: set `X-Real-IP` in the proxy (B4)                                                                                                         |
