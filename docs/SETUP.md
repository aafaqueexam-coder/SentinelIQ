# SentinelIQ — MDR Platform

Built with:

- **Backend**: Node.js · Express · Drizzle ORM · PostgreSQL · OpenAI or a local model
- **Frontend**: React · Vite · Tailwind CSS · shadcn/ui
- **Login**: Clerk

See the [README](../README.md#-features) for what works today and what is sent
to the AI.

## Quick Start

You need Node.js 22, pnpm 10 (`npm install -g pnpm@10`), Docker (or another
PostgreSQL database) and a free [Clerk](https://clerk.com) account.

1. Start a local database:

   ```bash
   docker run --name sentineliq-db -e POSTGRES_PASSWORD=devpassword -p 5432:5432 -d postgres:17
   ```

2. Copy `.env.example` to `.env`. Fill in your two Clerk keys, and put your own
   email in `PLATFORM_ADMIN_EMAILS` so you can sign in as the first admin.

3. Create `artifacts/soc-platform/.env.local` with your Clerk publishable key:

   ```env
   VITE_CLERK_PUBLISHABLE_KEY=your_clerk_publishable_key
   ```

4. Install, create the database tables, then build and start the API:

   ```bash
   pnpm install
   node --env-file=.env lib/db/node_modules/drizzle-kit/bin.cjs push --config lib/db/drizzle.config.ts
   pnpm --filter @workspace/api-server build
   node --env-file=.env artifacts/api-server/dist/index.mjs
   ```

5. In a second terminal, start the website and open http://localhost:5173:

   ```bash
   pnpm --filter sentineliq-platform dev
   ```

To run it on a server for other people, follow the [hosting guide](HOSTING.md).

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | ✓ | PostgreSQL connection string |
| `CLERK_SECRET_KEY` | ✓ | Clerk backend secret |
| `CLERK_PUBLISHABLE_KEY` | ✓ | Same key as below, read by the API |
| `VITE_CLERK_PUBLISHABLE_KEY` | ✓ | Clerk frontend key |
| `PLATFORM_ADMIN_EMAILS` | ✓ | Comma-separated emails of the first admins |
| `CREDENTIALS_ENCRYPTION_KEY` | For Wazuh and notifications | Encrypts Wazuh passwords and webhook links; create with `openssl rand -hex 32` and back it up |
| `OPENAI_API_KEY` | — | Turns on OpenAI. Security data is sent to it, with known sensitive values [replaced](../README.md#-what-is-sent-to-the-ai) |
| `ABUSEIPDB_API_KEY`, `VIRUSTOTAL_API_KEY` | — | Lets people [check IP addresses](#threat-intelligence) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | — | Lets SentinelIQ [send emails](#email) |
| `DOMAIN`, `POSTGRES_PASSWORD` | On your own server | Used by the [hosting setup](HOSTING.md) only |
| `APP_URL` | — | Address of the website, such as `https://sentineliq.example.com`. Adds links to emails and messages |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | — | [Uses your own AI model](#using-your-own-ai-model) instead of OpenAI |

## Using your own AI model

SentinelIQ can use any server with an OpenAI-compatible API. With
[Ollama](https://ollama.com), for example:

1. Install Ollama and download a model, for example `ollama pull llama3.1`.
2. Add these lines to `.env` and restart the API:

```bash
AI_BASE_URL=http://localhost:11434/v1
AI_MODEL=llama3.1
```

SentinelIQ then no longer uses OpenAI, even if `OPENAI_API_KEY` is set. Small
models are slower and make more mistakes, so check their answers with extra care.
An answer may take up to 5 minutes. This was tested with a stand-in server, not
yet with a real local model.

## Threat intelligence

On the page of an alert, people can check its source IP address with
[AbuseIPDB](https://www.abuseipdb.com) and [VirusTotal](https://www.virustotal.com).
Create a key there and set `ABUSEIPDB_API_KEY`, `VIRUSTOTAL_API_KEY` or both.

- Free keys are limited: about 1,000 checks a day at AbuseIPDB, and 500 a day
  and 4 a minute at VirusTotal. The free VirusTotal key must not be used for
  commercial products or services.
- The server needs HTTPS access to `api.abuseipdb.com` and `www.virustotal.com`.

## Access

Signing in is not enough: people need an invite to the organization, matched by
their verified email. Emails in `PLATFORM_ADMIN_EMAILS` need no invite. They are
platform admins: admins of every organization. On the website they choose one at
the top of the page or under Settings, Organization. The choice applies to that
browser tab. API requests use `?orgId=`.

| Role | Can do |
|------|--------|
| `auditor` | Read only, including the activity log |
| `analyst` | Also work on alerts, incidents and vulnerabilities, use AI, create reports |
| `manager` | Also run rule tuning and decide on its recommendations, delete reports, manage notifications under Settings |
| `admin` | Also manage users, Wazuh connections, settings and organization details, and read the activity log |

Only platform admins can create organizations, or delete empty ones. To fill a
new one, open it and invite its first admin. Admins invite people under Settings.
No email is sent, so tell them to sign up themselves.

## Connecting Wazuh

Under Settings, add the Wazuh server API address (usually port 55000) and a
Wazuh user that can read agents and configuration checks (`agent:read` and
`sca:read`). The Wazuh role `readonly` is enough; `agents_readonly` is not.
`CREDENTIALS_ENCRYPTION_KEY` must be set.

Wazuh creates its own certificate by default. Copy the contents of
`/var/ossec/api/configuration/ssl/server.crt` into the connection so SentinelIQ
trusts that exact certificate. It is valid for one year; update it here when it
is replaced.

### Alerts and vulnerabilities

Wazuh stores these in the Wazuh indexer, a separate server (usually port 9200)
with its own users. Add its address and a user that can read `wazuh-alerts-*`
and `wazuh-states-vulnerabilities-*` to the same connection. Use a read-only user, not `admin`.

The indexer has its own certificate, usually a `.pem` file in
`/etc/wazuh-indexer/certs`. Copy the indexer's certificate into the connection,
never a file with "key" in its name.

The first sync covers the last 7 days. Only alerts of Wazuh level 7 (medium) and
above are collected unless you change that. Alerts that reach the indexer more
than 15 minutes late can be missed.

Vulnerabilities need Wazuh 4.8 or later. The list is read every hour, or at once
with Sync now. When Wazuh no longer reports a vulnerability, it is marked as
fixed. When it reports it again, it is opened again. Vulnerabilities of
computers that were removed from Wazuh are deleted here.

### Compliance

The Compliance page shows the results of Wazuh's Security Configuration
Assessment. It needs no indexer and is on by default in Wazuh. SentinelIQ reads
the results of each computer every six hours, for at most 50 computers per sync.
The Wazuh server itself is not included.

## Notifications

Under Settings, Notifications, add a channel with a webhook link:

- **Slack:** create an app at [api.slack.com/apps](https://api.slack.com/apps),
  turn on Incoming Webhooks and add one to your channel.
- **Microsoft Teams:** in the Workflows app, create a workflow that posts to a
  channel when a webhook request is received. Links from the older Incoming
  Webhook connector do not work.

Press Test and check that the message arrives. If a message cannot be sent,
SentinelIQ tries again every 10 minutes for up to a day and shows the reason in
the list. The server needs HTTPS access to `hooks.slack.com` or to
`*.environment.api.powerplatform.com`.

`CREDENTIALS_ENCRYPTION_KEY` must be set for Slack and Teams.

### Email

SentinelIQ can send notifications and reports by email through a mail server of
yours or of your email provider. Set these and restart the API:

- `SMTP_HOST` and `SMTP_PORT`: address and port of the mail server. The port is
  587 unless you set another.
- `SMTP_USER` and `SMTP_PASSWORD`: its login, if it needs one. Many providers
  want an app password here instead of your normal one. The password is only
  sent over an encrypted connection.
- `EMAIL_FROM`: the address that emails come from. The mail server must allow
  it.

Then add an email channel under Settings, Notifications, and press Test. All
recipients of a message can see each other's addresses.

### Reports on a schedule

On the Reports page, admins and managers can have a report made every day, week
or month. Weekly reports are made on Mondays and monthly ones on the first, and
both cover the week or month before. Recipients are optional, and need email to
be set up. If an email cannot be sent, SentinelIQ tries again every 10 minutes
for up to a day.

## Updating

After updating SentinelIQ, run the database step from Quick Start again. It adds
any new columns.

## Old data

Nothing is deleted unless an admin turns it on under Settings, Data. Each kind of
data has its own setting. Deletion starts a day later and repeats daily.

| Data | Shortest time | Counted from |
|------|---------------|--------------|
| Alerts outside incidents | 30 days | When they happened |
| Fixed vulnerabilities, with their notes | 90 days | When they were fixed |
| Resolved incidents, with their notes and history | 90 days | When they were resolved |
| AI answers and conversations | 30 days | When they were written or last continued |
| Activity log | 365 days | When it was recorded |

## Testing

The tests need the built app, `psql`, `openssl` and a PostgreSQL server. They
create their own databases there, whose names start with `sentineliq_test_`, and
delete them afterwards. They never use your data or call real services.

```bash
pnpm run build
pnpm --filter @workspace/tests exec playwright install chromium
pnpm test
```

By default, they use the database server from Quick Start. Set `TEST_DATABASE_URL`
to use another one, such as `postgresql://user:password@localhost:5432`. To run
only some tests, add part of their names: `pnpm test incidents alerts`. All tests
together take about two minutes. They start many servers at once, so set
`TEST_PARALLEL=2` on a slow computer.

`tests/api` checks the server, `tests/browser` the website, and `tests/support`
has stand-ins for Wazuh, the AI, Slack, Teams and the other services.

## Architecture

```
artifacts/
├── api-server/     Express REST API + AI pipeline + background jobs
└── soc-platform/   React SPA (Vite + Tailwind + shadcn/ui)

lib/
├── db/             Drizzle ORM schema
├── api-zod/        OpenAPI-generated Zod schemas
└── api-client-react/  Orval-generated React Query hooks
```

## License

Apache License 2.0. See [LICENSE](../LICENSE).
