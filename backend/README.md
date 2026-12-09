# Rajagopal Roadways — Fastify Backend (`backend/`, Stage 5B.2-D1)

Isolated Node.js + TypeScript + Fastify backend workspace connecting via pure-JS `pg` to PostgreSQL 16+.

> **Stage 5B.2-D1 Scope:** Workspace, environment validation, pure-JS `pg` connectivity wrapper, `GET /health` + `GET /health/db`, IST/paise utility foundations, and automated Vitest suite. Authentication, business tables, and migrations are scheduled cleanly for subsequent D2+ deliverables.

---

## 1. Prerequisites
- **Node.js:** `22.x` (tested on `v22.22.3` with `npm 10.9.8`)
- **PostgreSQL:** Local `postgresql-x64-16` (or compatible PostgreSQL 16+) for DB connectivity verification

---

## 2. Local Setup (Windows PowerShell)

```powershell
cd D:\AI-PROJECTS\rajagopal-roadways-app\backend
npm install
Copy-Item .env.example .env
```

Edit `backend/.env` when testing with a local PostgreSQL database:

```env
NODE_ENV=development
HOST=127.0.0.1
PORT=3001
CORS_ORIGIN=http://localhost:5173
APP_TIMEZONE=Asia/Kolkata
DATABASE_URL=postgresql://postgres:YOUR_LOCAL_PASSWORD@127.0.0.1:5432/rajagopal_roadways_dev
DB_SSL=false
```

Leave `DATABASE_URL=` blank to verify that missing database configuration is surfaced cleanly on startup and `/health` (`database.status = "not_configured"`).

---

## 3. Available Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Run Fastify in watch mode via `tsx` (`http://127.0.0.1:3001`) |
| `npm run build` | Compile TypeScript into `backend/dist/` |
| `npm run typecheck` | Run strict TypeScript check without emitting files |
| `npm start` | Run compiled production server (`node dist/server.js`) |
| `npm test` | Run Vitest unit & integration test suite |
| `npm run test:watch` | Run Vitest in watch mode |

---

## 4. Health Endpoints

- **`GET /health`** — Always returns HTTP `200` when Fastify is running, reporting UTC/IST timestamps (`Asia/Kolkata`), `istShiftDate` (`YYYY-MM-DD`), and `database.status`:
  - `'not_configured'` when `DATABASE_URL` is blank/unset
  - `'connected'` with latency, database name, and PostgreSQL version when reachable
  - `'error'` with credential-sanitized diagnostics if PostgreSQL is unreachable or rejects login
- **`GET /health/db`** — Strict database readiness probe returning HTTP `200` only when `database.status === 'connected'`, otherwise HTTP `503`.
