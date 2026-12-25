# 🛡️ SentinelIQ

> **AI-Powered Security Operations Platform**

SentinelIQ is a free and open-source AI-powered Security Operations Platform that helps SOC analysts investigate alerts faster using explainable AI, MITRE ATT&CK mapping, human-in-the-loop approval, incident management, and audit-ready workflows. Built with security, transparency, and community collaboration at its core.

---

## 🎯 Mission

SentinelIQ aims to make modern Security Operations accessible to everyone.

Instead of replacing security analysts, the platform empowers them with explainable AI that assists in investigations while ensuring every critical decision remains under human control.

---

# ✨ Features

## 🚨 Alert Management
- Alert dashboard
- Alert filtering & search
- Alert investigation
- Related alerts
- Evidence viewer
- IOC extraction

## 🤖 AI-Powered Investigation
- Explainable AI analysis
- Root cause analysis
- AI reasoning
- MITRE ATT&CK mapping
- Investigation checklist
- False positive prediction
- AI confidence score
- Containment recommendations

## 👨‍💻 Human-in-the-Loop
- Approve AI recommendations
- Reject recommendations
- Modify recommendations
- Review comments
- Review history
- Complete audit trail

## 📂 Incident Management
- Convert alerts into incidents
- Incident timeline
- Investigation notes
- Status tracking
- Resolution workflow

## 📊 Dashboard
- Alert statistics
- Critical alerts
- Open incidents
- AI review metrics
- MTTR
- MITRE statistics

## 📋 Reports
- Executive reports
- Daily reports
- Weekly reports
- Compliance reports

## 🛡 Security First
- Least privilege architecture
- Sensitive data redaction
- Audit logging
- Human approval required
- Explainable AI
- Modular design

---

# 🏗 Platform Workflow

```text
Security Alert
      │
      ▼
Context Builder
      │
      ▼
Sensitive Data Redaction
      │
      ▼
AI Investigation
      │
      ▼
Human Review
      │
      ▼
Approve / Modify / Reject
      │
      ▼
Incident Creation
      │
      ▼
Audit Trail
```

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
├── docs/
│   └── SETUP.md           Settings, roles and architecture
├── LICENSE
└── README.md
```

---

# 📂 Folder Overview

### `api-server`
Backend API responsible for:
- AI analysis
- Alert processing
- Incident management
- Authentication
- Audit logging
- Database communication

### `soc-platform`
Frontend application that contains:
- Dashboard
- Alerts
- Incidents
- MITRE ATT&CK
- Reports
- Rule Tuning
- Compliance
- Settings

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

See [docs/SETUP.md](docs/SETUP.md) for all settings and user roles.

---

# 🎯 Use Cases

### SOC Analyst
- Investigate alerts
- Review AI analysis
- Create incidents
- Document investigations

### SOC Manager
- Track SOC performance
- Review incidents
- Generate reports

### Security Engineer
- Improve detection rules
- Review AI accuracy
- Tune detection logic

### Students
- Learn SOC workflows
- Study MITRE ATT&CK
- Practice alert investigations

---

# 🔒 Security Principles

SentinelIQ follows security-by-design principles.

- Human approval before action
- Explainable AI
- AI receives only sanitized context
- Least privilege architecture
- Audit logging
- No autonomous AI actions

---

# 🛣 Roadmap

## Current

- ✅ Dashboard
- ✅ Alert Management
- ✅ AI Investigation
- ✅ Explainable AI
- ✅ Human Approval
- ✅ Incident Management
- ✅ Audit Trail
- ✅ MITRE ATT&CK

## Planned

- Live Wazuh Integration
- Threat Intelligence
- VirusTotal Integration
- AbuseIPDB Integration
- Local LLM Support
- Slack Notifications
- Microsoft Teams Integration
- Email Alerts
- Role-Based Access Control (RBAC)
- Multi-tenancy

---

# 🤝 Contributing

Contributions are welcome!

You can help by:

- Reporting bugs
- Suggesting features
- Improving documentation
- Improving AI prompts
- Creating pull requests

Please open an issue before working on major changes.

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

SentinelIQ is an open-source initiative dedicated to making AI-assisted Security Operations transparent, explainable, and accessible to everyone.

**Empowering Security Analysts with AI — Never Replacing Them.**
