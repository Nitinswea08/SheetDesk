# SheetDesk
<<<<<<< HEAD

SheetDesk is a mobile-first, full-stack Google Sheets workspace with live two-way editing, Primary Sheet pinning, automated Follow-Up routines & reminders, TiDB Cloud persistence, and separate Date-Wise User and Admin Audit Logs.

## Architecture Overview

- **Frontend**: React 19, TypeScript, Tailwind CSS v4 (Unified Calm Medium Mode theme — no harsh glare or pitch-black contrast), `motion/react` animations, Lucide icons, PWA (`vite-plugin-pwa`).
- **Live Google Sheets & Formula Engine**: Virtualized Google-Sheets-grade grid (`src/components/spreadsheet/SpreadsheetEditor.tsx`) with full editing enabled by default, real-time Google Sheets write-back auto-sync (`valueInputOption=USER_ENTERED`), recursive-descent formula evaluator (`src/utils/formulaEngine.ts`) supporting 45+ functions (`SUM`, `AVERAGE`, `IF`, `VLOOKUP`, `XLOOKUP`, `INDEX`, `MATCH`, `SUMIFS`, `COUNTIFS`, `PROPER`, `SUBSTITUTE`, `LARGE`, `SMALL`, `DATE`, etc.), and a 12-rule conditional formatting engine.
- **Primary Sheet & Follow-Up Routine Dashboard**: Pin any linked sheet as your **Primary Working Sheet**, select Row 1 column headers (Contact Name, Follow-Up Date/Time, Status, Phone, Notes) and reminder lead time inside the spreadsheet or Follow-Up Dashboard, and act on Overdue / Due Soon / Today / Upcoming follow-ups with one-tap **Done**, **Reschedule**, or **Add Follow-Up** (automatically syncing changes to the sheet & Google Sheets).
- **TiDB Cloud Persistence & Security**: Express + Vite server (`server.ts`) on port `3000`, `crypto.scrypt` salted password hashing (never plaintext), SHA-256 hashed bearer sessions kept strictly in client JS memory, login rate limiting, and automatic TLS persistence to **TiDB Cloud** (`server/tidb.ts` with parameterized `mysql2` queries) storing `sd_users`, `sd_sessions`, `sd_linked_sheets`, `sd_user_audit_logs`, `sd_admin_audit_logs`, and `sd_workspace_settings`.
- **Separate Date-Wise Audit Logs**: Dedicated **User Audit Logs** (`sd_user_audit_logs`) and **Admin Audit Logs** (`sd_admin_audit_logs`) with From/To date filters, quick presets (Today, 7 Days, 30 Days), and Date-Wise CSV exports, plus a personal Date-Wise Activity Log in every user's profile.

## Setup & Environment Variables

Copy `.env.example` to `.env` or add server secrets in your hosting environment:

```bash
# Optional: Bootstrap a managed admin account via environment variables
# If omitted, SheetDesk displays a one-time "Initialize Workspace Admin" setup screen.
ADMIN_EMAIL="admin@company.com"
ADMIN_PASSWORD="StrongPassword!123"

# Optional: TiDB Cloud (MySQL-Compatible) Persistence over TLS
# When set, all user accounts, login credentials (scrypt hashes), linked sheets,
# follow-up routines, and separate User/Admin audit logs persist directly in TiDB.
TIDB_HOST="gateway01.us-east-1.prod.aws.tidbcloud.com"
TIDB_PORT="4000"
TIDB_USER="your_tidb_user"
TIDB_PASSWORD="your_tidb_password"
TIDB_DATABASE="sheetdesk"
TIDB_SSL="true"

# Session & Retention Defaults
SESSION_TTL_HOURS="12"
LOG_RETENTION_DAYS="90"
PORT="3000"
```

### Firebase & Google Cloud OAuth 2.0

1. Firebase Auth (Google provider) & Firestore rules (`firestore.rules`) are configured and validated with `npm run lint:rules`.
2. Google Sheets OAuth scope (`https://www.googleapis.com/auth/spreadsheets`) runs client-side with tokens stored strictly in JavaScript memory and passed via `X-Google-Access-Token` for live Google Sheets read/write sync.

## Running & Testing

```bash
npm install
npm run dev
npm run lint
npm run build
npx --yes tsx --test src/utils/*.test.ts server/*.test.ts firestore.rules.test.ts
```
=======
Creating For Office Work Space
>>>>>>> fe22d973ffd0f968b15197fb35ae0d8f68820827
