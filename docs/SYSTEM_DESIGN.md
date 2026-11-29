# ClientSphere System Design

## 1. High-Level Architecture

ClientSphere follows a decoupled, multi-tier architecture with strict separation of transactional ownership, background execution, analytical intelligence, and client presentation.

```mermaid
flowchart LR
    User["Browser / External Webhooks"] --> Nginx["Nginx Reverse Proxy (HTTPS / Headers)"]
    Nginx --> Web["Next.js Web App (:3000)"]
    Nginx --> Api["Express Core API (:4000)"]
    Web -->|REST /api/v1| Api
    Api -->|Prisma ORM| Postgres[("PostgreSQL (:5432)")]
    Api -->|Cache / Sessions / Locks| Redis[("Redis (:6379)")]
    Api -->|Enqueue Jobs| Redis
    Redis -->|Consume Jobs| Worker["BullMQ Workers"]
    Worker -->|Prisma ORM| Postgres
    Api -->|HTTPX Internal Contract| Intel["FastAPI Intelligence (:8000)"]
    Worker -->|HTTPX Batch Processing| Intel
    Worker -->|Sandbox Providers| Sandbox["Email / Calendar / Telephony Sandbox"]
```

## 2. Service Boundaries

| Component | Authoritative Ownership | Explicit Non-Responsibilities |
| --- | --- | --- |
| **Next.js Frontend** (`apps/web`) | UI state, client form UX, route guards, TanStack Query cache | No direct DB/Redis access, no security enforcement trust |
| **Express Core API** (`apps/api`) | All CRM records, auth/sessions, RBAC, tenant isolation, transactions, audit logs, automation triggers | No heavy dataframe processing or long-running synchronous CSV imports |
| **BullMQ Workers** (`apps/api/src/workers`) | Async CSV imports, workflow automation rules, delayed follow-ups, retry/DLQ, webhook dispatch | No HTTP request handling |
| **FastAPI Intelligence** (`services/intelligence`) | CSV validation/normalization, duplicate scoring, explainable lead scoring, sales velocity, weighted forecasting, priority ranking | Must NOT maintain duplicate authoritative CRM tables or bypass Express |
| **PostgreSQL** | Single source of truth for multi-tenant CRM data | Not used as a message broker |
| **Redis** | Ephemeral rate limits, token revocation/blocklist hints, BullMQ queues, distributed idempotency keys | Not authoritative permanent storage |

## 3. Inter-Service Communication Contracts

Express communicates with FastAPI over internal HTTP JSON endpoints secured by `X-Internal-Service-Token` and bounded by strict request timeouts (`INTELLIGENCE_TIMEOUT_MS`, default 10s) and retry-with-backoff for idempotent calls.

| Caller | Target Endpoint | Purpose | Failure Behavior |
| --- | --- | --- | --- |
| Express `imports` / Worker | `POST /api/v1/processing/csv/preview` & `/validate` | Normalize headers/phones/emails, produce row errors | Fail-closed import validation error or retryable job failure |
| Express `deduplication` / Worker | `POST /api/v1/processing/duplicates` | Compare batch/new records against existing tenant records | Return 503-mapped safe error; never auto-merge |
| Express `leads` / Worker | `POST /api/v1/scoring/leads` | Compute explainable 0-100 score + factor breakdown | Fallback gracefully without blocking lead creation (queue rescore) |
| Express `forecasting` & `analytics` | `POST /api/v1/analytics/*` | Pipeline conversion, sales velocity, weighted/historical forecast, lead priority | Deterministic calculations from Express-supplied tenant snapshots |

## 4. Core Operational Flows

### 4.1 Authentication & Refresh Token Rotation

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Express API
    participant DB as PostgreSQL
    C->>A: POST /api/v1/auth/login (email, password, orgSlug?)
    A->>DB: Verify Argon2/bcrypt hash & active status
    A->>DB: Create UserSession + hashed RefreshToken (tokenFamilyId)
    A-->>C: Access JWT (15m) + HttpOnly Refresh Cookie + CSRF Token
    C->>A: POST /api/v1/auth/refresh (Refresh Cookie + X-CSRF-Token)
    A->>DB: Lookup RefreshToken hash in transaction
    alt Token already revoked / reused (Token Theft)
        A->>DB: Revoke entire tokenFamilyId & UserSession
        A-->>C: 401 REFRESH_TOKEN_REUSE_DETECTED
    else Valid unrevoked token
        A->>DB: Mark old token rotated, issue new RefreshToken in same family
        A-->>C: New Access JWT + New Refresh Cookie
    end
```

### 4.2 Authorization & Multi-Tenant Isolation

Every protected request passes through:
1. `authenticate`: Verifies JWT access token, checks active user & session validity.
2. `resolveTenant`: Extracts `organizationId` exclusively from verified token/session context (rejecting cross-tenant mismatches in headers/query/body).
3. `requirePermission(resource, action)`: Evaluates role permissions from DB/cached RBAC matrix.
4. `authorizeResource`: Repository & service layer checks ownership, team membership (`team_members`), opportunity collaboration (`opportunity_team_members`), or explicit `record_shares` before read/write/delete, plus field-level masking for restricted roles (e.g., Support/Marketing on sensitive financial/internal margin fields).

### 4.3 Lead Creation, Scoring & Automation Flow

1. Client submits `POST /api/v1/leads`.
2. Express validates payload with Zod (`packages/validation`) and checks duplicate keys (`normalizedEmail`, `normalizedPhone`).
3. Inside a Prisma `$transaction`, Express creates the `Lead`, writes `AuditLog`, and optionally inserts `LeadScore` if FastAPI scoring responds synchronously (or queues rescore).
4. Express enqueues a `lead.created` domain event onto BullMQ `automation` queue with `depth = 0`, `correlationId`, and `originChain = []`.
5. Worker evaluates matching active `AutomationRule` entries for that `organizationId`, checks conditions, enforces loop protection (`depth <= MAX_AUTOMATION_DEPTH` and rule-not-in-`originChain`) and idempotency key, executes actions (e.g., assign rep, create task, send sandbox email, schedule delayed follow-up), and writes `AutomationExecution` + `AutomationExecutionLog`.

### 4.4 CSV Import & Deduplication Flow

1. User uploads CSV to `POST /api/v1/imports/preview` -> Express forwards sample rows to FastAPI `/processing/csv/preview` to return detected headers, suggested mappings, and sample normalization.
2. User confirms column mapping -> `POST /api/v1/imports` creates `ImportJob` (`PENDING`) and enqueues BullMQ job.
3. Worker reads staged CSV batches, calls FastAPI `/processing/csv/validate` and `/processing/duplicates` against existing tenant records.
4. Valid non-duplicate rows are persisted in batches inside transactions; invalid rows are logged in `import_errors`; uncertain duplicates are saved as `DuplicateCandidate` (`PENDING_REVIEW`) instead of auto-merged; `import_records` tracks row status.

### 4.5 Analytics & Forecasting Flow

1. Express queries tenant-scoped `opportunities`, `pipeline_stages`, `leads`, and `activities` using indexed queries.
2. Express sends anonymized/scoped dataset DTOs to FastAPI `/api/v1/analytics/*`.
3. FastAPI computes deterministic conversion funnel rates, sales velocity ($V = \frac{N \times A \times W}{L}$), weighted pipeline revenue ($\sum \text{Amount}_i \times \text{Probability}_i$), historical win-rate adjustments, and prioritized lead queues, returning structured factors and assumptions.
4. Express caches short-lived responses in Redis (invalidated on opportunity/lead mutations) or stores periodic `ForecastSnapshot` rows.
