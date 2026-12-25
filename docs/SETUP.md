# SentinelIQ — MDR Platform

A full-stack Managed Detection and Response (MDR) platform built with:

- **Backend**: Node.js · Express · Drizzle ORM · PostgreSQL · OpenAI
- **Frontend**: React · Vite · Tailwind CSS · shadcn/ui
- **Integrations**: Wazuh SIEM · Clerk Auth · Web Push · SMTP

## Features

| Domain | Capabilities |
|--------|-------------|
| Alert Management | Advanced filtering, bulk actions, AI investigation pipeline, pagination |
| AI Pipeline | Prompt versioning, token tracking, response caching, retry logic |
| Incident Management | Full workflow (Open → Assigned → Investigating → Resolved), timeline, evidence |
| Threat Intelligence | IP/domain/hash enrichment, GeoIP, ASN, threat feeds, IOC database |
| Compliance | PCI DSS · ISO 27001 · CIS Controls · NIST CSF · HIPAA — live scoring |
| Rule Optimization | AI-driven tuning suggestions, risk scoring, approve/reject workflow |
| Wazuh Integration | Agents, live alerts, rules, MITRE mapping, FIM, vulnerabilities, active response |
| Notifications | Slack · Teams · Email · Browser Push · Daily Digest |
| RBAC | 4 roles: auditor, analyst, manager, admin (see Access) |
| Audit Logs | Immutable event log across all platform actions |
| Reports | 7 report types, PDF / CSV / Excel export |
| Dashboards | Executive KPI + Analyst queue views |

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

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | ✓ | PostgreSQL connection string |
| `CLERK_SECRET_KEY` | ✓ | Clerk backend secret |
| `CLERK_PUBLISHABLE_KEY` | ✓ | Same key as below, read by the API |
| `VITE_CLERK_PUBLISHABLE_KEY` | ✓ | Clerk frontend key |
| `PLATFORM_ADMIN_EMAILS` | ✓ | Comma-separated emails of the first admins |
| `CREDENTIALS_ENCRYPTION_KEY` | For Wazuh | Encrypts Wazuh passwords; create with `openssl rand -hex 32` and back it up |
| `OPENAI_API_KEY` | — | GPT-4o-mini for AI pipeline (falls back to rule-based) |
| `REDIS_URL` | — | Redis for caching + queue dedup (optional) |
| `VAPID_PUBLIC_KEY` | — | Web Push public key |
| `VAPID_PRIVATE_KEY` | — | Web Push private key |
| `VAPID_SUBJECT` | — | Web Push contact (mailto:) |

## Access

Signing in is not enough: people need an invite to the organization, matched by
their verified email. Emails in `PLATFORM_ADMIN_EMAILS` need no invite. They are
admins of every organization and pick one by adding `?orgId=` to API requests.

| Role | Can do |
|------|--------|
| `auditor` | Read only |
| `analyst` | Also work on alerts, incidents and vulnerabilities, use AI, create reports |
| `manager` | Also run rule tuning, delete reports, manage notification channels |
| `admin` | Also manage users, Wazuh connections and organization details |

Only platform admins can create or delete organizations. There is no invite page
yet; send `POST /api/users/invite` with `email` and `role`.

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
