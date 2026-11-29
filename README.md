# ClientSphere

Enterprise-grade, multi-tenant **CRM, Sales Pipeline & Workflow Automation Platform** built with Next.js (App Router), Express.js, Prisma ORM, PostgreSQL, Redis/BullMQ, and a Python FastAPI Intelligence microservice.

## Architecture at a Glance

- **Frontend (`apps/web`)**: Next.js 15 App Router, React 19, TypeScript (strict), Tailwind CSS, shadcn/ui-aligned components, TanStack Query, React Hook Form + Zod, Recharts, Axios.
- **Core Backend (`apps/api`)**: Node.js + Express.js + TypeScript, Prisma ORM on PostgreSQL, JWT + rotating refresh token cookies, CSRF protection, RBAC + team/ownership/record-share authorization, Swagger/OpenAPI, BullMQ background workers.
- **Intelligence Service (`services/intelligence`)**: Python 3 + FastAPI + Pydantic v2 + Pandas + NumPy for CSV normalization & validation, explainable duplicate matching, configurable lead scoring, pipeline conversion, sales velocity, weighted/historical forecasting, and lead prioritization.
- **Shared Packages (`packages/*`)**: `@clientsphere/shared-types`, `@clientsphere/validation`, `@clientsphere/api-contracts`.

## Documentation

- [Codebase Guide](docs/CODEBASE.md)
- [System Design](docs/SYSTEM_DESIGN.md)
- [Database Design](docs/DATABASE_DESIGN.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Security Architecture](docs/SECURITY.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Testing Strategy](docs/TESTING.md)
- [Incident RCAs](docs/INCIDENT_RCA.md)
- [15 Assessments Tracker](docs/ASSESSMENT_TRACKER.md)

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` and set PostgreSQL, Redis, and JWT secrets.
2. Install Node workspace packages:
   ```bash
   pnpm install
   ```
3. Generate Prisma client, apply migrations, and load synthetic seed data:
   ```bash
   pnpm prisma:generate
   pnpm prisma:migrate
   pnpm prisma:seed
   ```
4. Set up the Python Intelligence service:
   ```bash
   cd services/intelligence
   python -m venv .venv
   pip install -r requirements.txt
   uvicorn app.main:app --reload --port 8000
   ```
5. Start API, BullMQ workers, and Web UI:
   ```bash
   pnpm dev:api
   pnpm dev:worker
   pnpm dev:web
   ```

## Docker Compose Stack

```bash
cp .env.example .env
docker compose up --build
```
