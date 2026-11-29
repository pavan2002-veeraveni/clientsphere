# ClientSphere Codebase Guide

## 1. Project Overview

**ClientSphere** is a multi-tenant, enterprise-grade Customer Relationship Management (CRM), Sales Pipeline, and Workflow Automation platform. It separates interactive UI rendering, transactional CRM business state, asynchronous background jobs, and analytical/CSV intelligence into cohesive services within a single monorepo.

## 2. Technology Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| Frontend (`apps/web`) | Next.js (App Router), React, TypeScript (strict), Tailwind CSS, shadcn/ui patterns, Lucide React, TanStack Query, React Hook Form, Zod, Recharts, Axios | Multi-tenant SaaS CRM UI, Kanban pipeline, forms, analytics dashboards |
| Core Backend (`apps/api`) | Node.js, Express.js, TypeScript (strict), Prisma ORM, PostgreSQL, Zod, JWT + Refresh Token Rotation, Swagger/OpenAPI | Authoritative CRM transactions, RBAC, tenant isolation, REST APIs, BullMQ orchestration |
| Workers (`apps/api/src/workers`) | BullMQ + Redis | CSV import jobs, workflow automation rules, follow-ups, sandbox integration jobs, retries & DLQ |
| Intelligence (`services/intelligence`) | Python 3, FastAPI, Pydantic v2, Pandas, NumPy, HTTPX, Pytest | CSV normalization/validation, duplicate candidate matching, explainable lead scoring, conversion/velocity analytics, forecasting |
| Shared Packages (`packages/*`) | TypeScript workspaces (`shared-types`, `validation`, `api-contracts`) | Single source of truth for DTOs, enums, Zod schemas, and standardized response/error contracts |
| Infrastructure | Docker, Docker Compose, Nginx reverse proxy, PostgreSQL, Redis, GitHub Actions | Reproducible containerized stack, TLS/proxy routing, CI/CD pipelines, backup/restore scripts |

## 3. Repository Structure

```text
clientsphere/
├── apps/
│   ├── web/                  # Next.js App Router frontend
│   └── api/                  # Express.js REST API + Prisma + BullMQ workers
├── services/
│   └── intelligence/         # Python FastAPI intelligence microservice
├── packages/
│   ├── shared-types/         # Shared domain types, enums, pagination & API envelopes
│   ├── validation/           # Reusable Zod schemas shared by web & api
│   └── api-contracts/        # Typed HTTP contract definitions and error codes
├── infrastructure/
│   ├── docker/               # Production/dev Dockerfiles and entrypoint scripts
│   ├── nginx/                # Reverse proxy, security headers, TLS configuration
│   ├── monitoring/           # Health/metrics scrape configs and alert guidelines
│   └── scripts/              # Backup, restore, and smoke verification scripts
├── docs/
│   ├── CODEBASE.md
│   ├── SYSTEM_DESIGN.md
│   ├── DATABASE_DESIGN.md
│   ├── API_DOCUMENTATION.md
│   ├── SECURITY.md
│   ├── DEPLOYMENT.md
│   ├── TESTING.md
│   ├── ASSESSMENT_TRACKER.md
│   ├── INCIDENT_RCA.md
│   └── diagrams/
├── postman/
│   └── ClientSphere.postman_collection.json
├── .github/workflows/        # CI, security scanning, Docker build, staging/prod deploy
├── docker-compose.yml
├── pnpm-workspace.yaml
├── package.json
└── .env.example
```

## 4. Service Responsibilities & Boundaries

- **`apps/web`**: Pure presentation, client routing, client validation, and typed API client calls via TanStack Query. Never enforces security solely on the client; never accesses databases directly.
- **`apps/api`**: Owns all PostgreSQL persistence via Prisma, authentication, tenant resolution, RBAC + record-level authorization, transactional CRM mutations, audit logging, and BullMQ job dispatching.
- **`services/intelligence`**: Stateless analytical and data-processing engine. Never owns or persists authoritative CRM records. Receives validated payloads from `apps/api`, computes results, and returns deterministic, explainable outputs.
- **Shared Packages**: Prevent contract drift between `apps/web` and `apps/api`.

## 5. Module Organization (`apps/api/src/modules/<domain>/`)

Each backend module follows a consistent controller-service-repository layout:
- `routes.ts`: Express router binding auth, tenant, permission, and Zod validation middlewares.
- `controller.ts`: Extracts validated params/body/query and returns standardized `{ success, message, data, meta }` envelopes.
- `service.ts`: Business logic, Prisma transactions, optimistic concurrency checks, audit logging, and event triggers for automation.
- `repository.ts`: Tenant-scoped Prisma queries (`organizationId` enforced on every query).
- `schema.ts` / `types.ts`: Zod validation schemas and module DTO types.
- `*.test.ts`: Unit, authorization, and integration tests.

## 6. Naming Conventions

- **Database tables**: `snake_case` plural (mapped via Prisma `@@map`) with `camelCase` fields in TypeScript/Prisma client.
- **API routes**: `/api/v1/<kebab-case-resource>`.
- **Environment variables**: `UPPER_SNAKE_CASE`.
- **Files**: `kebab-case.ts` / `PascalCase.tsx` for React components, `snake_case.py` for Python modules.

## 7. Development Workflow & Commands

Install workspace dependencies from the repository root:

```bash
pnpm install
```

Generate Prisma client and run migrations (requires `DATABASE_URL`):

```bash
pnpm --filter @clientsphere/api prisma:generate
pnpm --filter @clientsphere/api prisma:migrate
pnpm --filter @clientsphere/api prisma:seed
```

Run services in development:

```bash
pnpm --filter @clientsphere/api dev
pnpm --filter @clientsphere/api worker
pnpm --filter @clientsphere/web dev
# Python FastAPI intelligence service
cd services/intelligence && uvicorn app.main:app --reload --port 8000
```

Run checks and tests:

```bash
pnpm typecheck
pnpm lint
pnpm test
pytest services/intelligence/tests
```
