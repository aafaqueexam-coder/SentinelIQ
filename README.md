# 🛡️ SentinelIQ

> **AI-Powered Security Operations Platform**

SentinelIQ is a free and open-source Security Operations Platform, in early development. It aims to help SOC analysts investigate alerts faster with explainable AI, MITRE ATT&CK mapping and incident management.

> **Early version:** it is not yet tested in daily use, and some features are unfinished. See [Features](#-features) before relying on it.

![The dashboard, with a security score, open alerts and alerts per day](docs/images/dashboard.png)

<details>
<summary>More pictures</summary>

An incident with its alerts:

![An incident with its status, alerts and AI analysis](docs/images/incident.png)

The attack techniques seen in alerts:

![Alerts by MITRE ATT&CK technique](docs/images/mitre.png)

</details>

The pictures show made-up data.

---

## 🎯 Mission

SentinelIQ aims to make modern Security Operations accessible to everyone.

Instead of replacing security analysts, the platform gives them AI suggestions to work with. It takes no action on its own.

---

# ✨ Features

## Working now
- **Dashboard:** unresolved alert, active incident and vulnerable machine counts, and a security score that shows how it was worked out, alerts per day and the latest alerts
- **Alerts:** list with filters, and a page per alert to read the log, change its status, link it to an incident and request an analysis. Collected from the Wazuh indexer every few minutes. Tested on a small Wazuh 4.14.0 test server, not yet in daily use
- **Threat intelligence:** check the source IP address of an alert with AbuseIPDB and VirusTotal, when you ask for it and have a key. Not yet tried with the real services
- **Incidents:** create, edit, assign, prioritize, resolve and reopen, with notes, a history of changes and AI analysis on request
- **Vulnerabilities:** list with filters, statistics, notes and AI remediation guidance. Collected from the Wazuh indexer every hour, and marked as fixed when Wazuh no longer reports them. Tested on a small Wazuh 4.14.0 test server, not yet in daily use
- **Agents:** list and status, collected from Wazuh every few minutes. Tested on a small Wazuh 4.14.0 test server, not yet in daily use
- **MITRE ATT&CK:** heatmap of the techniques seen in your alerts, and AI analysis per technique
- **Compliance:** results of the Wazuh configuration checks for frameworks such as PCI DSS, ISO 27001, SOC 2, NIST and CIS, with what failed, where and how to fix it. Tested on a small Wazuh 4.14.0 test server, not yet in daily use
- **AI Assistant:** private chat for security questions. It can look up alerts, incidents, vulnerabilities and computers, but not log text or incident notes, and cannot change anything. Some local models cannot look things up, and it then says so. Without an AI service it cannot answer questions
- **Reports:** daily, weekly and monthly summaries of alerts, incidents and vulnerabilities, to read, print or save as a PDF, also on a schedule and by email. They say when data is missing
- **Notifications (admins and managers):** Slack, Microsoft Teams or email messages about new critical or high alerts and new incidents. Not yet tried with a real Slack or Teams workspace or mail provider
- **Rule tuning:** recommendations on demand and daily at 02:00 for every organization with recent alerts, which managers can approve, change or reject. SentinelIQ does not change Wazuh itself
- **Access:** Clerk login, invites, four roles and separate organizations
- **Activity log (admins and auditors):** who changed what in SentinelIQ, and when
- **Settings (admins):** invite people, change roles, save Wazuh connections with encrypted passwords, choose how long data is kept, and rename the organization. Platform admins can also add, open and delete organizations

AI features use OpenAI when a key is set, or [a model of your own](docs/SETUP.md#using-your-own-ai-model),
such as one in Ollama. Without either, they return general, rule-based text.

## Limits
- The security score is a rough guide, not a recognized standard. It needs agents, alerts and vulnerabilities from Wazuh
- Compliance results cover only computer settings that Wazuh can check. They do not show that you comply with a framework
- The activity log records changes, not who only looked at something, asked the AI, or tested or synced a connection. Someone with access to the database itself can still alter it
- The MITRE heatmap shows what was seen, not which techniques Wazuh could detect
- All data is kept forever until an admin turns on automatic deletion in Settings. Open vulnerabilities and unresolved incidents are always kept, and the activity log for at least a year
- Only empty organizations can be deleted
- Notifications go out up to a minute after SentinelIQ has an alert, which it collects every few minutes. Alerts older than a day are not sent

---

# 🔐 What is sent to the AI

If you set `OPENAI_API_KEY`, the AI features send security data to OpenAI. If you
set `AI_BASE_URL`, they send it to that server instead, and nothing to OpenAI.
Before that, sensitive values are replaced with stand-ins such as `COMPUTER_1`.
The real values are put back when the answer arrives.

**Replaced:**
- Names of your computers, your organization and the people in SentinelIQ
- IP addresses (the AI only learns whether one is internal or external), MAC addresses and email addresses
- Your email domains, your Wazuh server addresses and internal host names such as `db.corp.local`
- Usernames in common forms such as `user=anna`, `/home/anna` or `Failed password for anna from`
- Passwords and keys in common forms such as `password=...`. These are not put back

**Free text is not fully protected.** Descriptions, incident titles and chat
messages can contain names or secrets in a form SentinelIQ does not recognize,
such as "Anna's laptop". Those are sent as they are.

**Sent, with the values above replaced:**
- **Alerts:** rule, severity, description, computer, source IP address, MITRE details and time
- **Incidents:** title, description, priority, status and related MITRE techniques
- **Vulnerabilities:** CVE, the start of its description, score, package name and versions, and number of affected machines
- **MITRE analysis:** technique details and detection counts
- **Rule tuning:** rule names and alert statistics, **including automatically every day at 02:00**, for every organization with alerts in the last 30 days
- **AI Assistant:** the latest messages of the conversation, counts of open alerts, incidents and vulnerabilities, and what it looks up to answer: the details listed above for alerts, incidents and vulnerabilities, who is assigned to incidents, and the name, system, IP address and status of computers

Leave `OPENAI_API_KEY` and `AI_BASE_URL` empty to send nothing.

**Other services:** pressing "Check address" on an alert sends its source IP
address to AbuseIPDB and VirusTotal, if they are set up. Internal addresses are
never sent.

---

# 📁 Project Structure

```
SentinelIQ/
├── artifacts/
│   ├── api-server/        Backend API (routes, middlewares, jobs)
│   └── soc-platform/      Website (pages, components, hooks)
├── lib/
│   ├── db/                Database tables
│   ├── api-spec/          API definition (OpenAPI)
│   ├── api-zod/           Generated validation schemas
│   └── api-client-react/  Generated API client
├── scripts/
├── tests/                 Automatic tests
├── deploy/                Web server settings and database backups
├── docs/
│   ├── SETUP.md           Settings, roles and architecture
│   └── HOSTING.md         Running it on your own server
├── Dockerfile, compose.yaml
├── SECURITY.md            How to report security problems
├── LICENSE
└── README.md
```

---

# 📂 Folder Overview

### `api-server`
Backend API responsible for:
- AI analysis
- Alerts and incidents
- Login, roles and organizations
- Database communication

### `soc-platform`
Frontend application that contains:
- Dashboard
- Alerts
- Incidents
- MITRE ATT&CK
- Rule Tuning

### `lib`
Shared modules:
- Database models
- API client
- Shared schemas
- Validation

---

# 🚀 Getting Started

```bash
git clone https://github.com/aafaqueexam-coder/SentinelIQ.git
cd SentinelIQ
```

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

See [docs/SETUP.md](docs/SETUP.md) for all settings and user roles, and
[docs/HOSTING.md](docs/HOSTING.md) to run SentinelIQ on your own server with HTTPS
and daily backups.

---

# 🎯 Who It Is For

- **SOC analysts:** review alerts, incidents and AI suggestions
- **SOC managers:** see open work at a glance
- **Security engineers:** find noisy detection rules
- **Students:** learn SOC workflows and MITRE ATT&CK

---

# 🔒 Security

- Every API route except the health check requires a login and an invite
- Four roles limit what each person can do
- Each organization only sees its own data
- The AI only makes suggestions and takes no action on its own

---

# 🛣 Roadmap

Everything planned so far is built. What still needs work is listed under
[Limits](#limits). Ideas are welcome as issues.

---

# 🤝 Contributing

Contributions are welcome!

You can help by:

- Reporting bugs
- Suggesting features
- Improving documentation
- Improving AI prompts
- Creating pull requests

Please report security problems [privately](SECURITY.md), not in an issue.

Please open an issue before working on major changes. GitHub builds and tests
every pull request. [docs/SETUP.md](docs/SETUP.md#testing) says how to run the
tests yourself.

---

# ⭐ Support the Project

If you find SentinelIQ useful:

⭐ Star this repository

🍴 Fork the project

🐛 Report bugs

💡 Suggest new features

🤝 Contribute to development

---

# 📜 License

Licensed under the **Apache License 2.0**. See [LICENSE](LICENSE).

---

# ❤️ Built for the Cybersecurity Community

SentinelIQ is an open-source initiative working to make AI-assisted Security Operations transparent, explainable, and accessible to everyone.

**Empowering Security Analysts with AI — Never Replacing Them.**
