# ClientSphere Database Design

## 1. Overview

ClientSphere uses **PostgreSQL** managed via **Prisma ORM** (`apps/api/prisma/schema.prisma`). Every tenant-owned table includes `organization_id` referencing `organizations(id)` with composite indexes starting on `organization_id` to guarantee tenant-isolated query performance and prevent cross-tenant data leakage.

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    organizations ||--o{ users : contains
    organizations ||--o{ roles : defines
    organizations ||--o{ teams : has
    organizations ||--o{ leads : owns
    organizations ||--o{ contacts : owns
    organizations ||--o{ companies : owns
    organizations ||--o{ opportunities : owns
    organizations ||--o{ pipelines : configures

    users ||--o{ user_sessions : authenticates
    users ||--o{ refresh_tokens : rotates
    users ||--o{ user_roles : assigned
    roles ||--o{ user_roles : grants
    roles ||--o{ role_permissions : maps
    permissions ||--o{ role_permissions : defines
    teams ||--o{ team_members : includes
    users ||--o{ team_members : joins

    contacts ||--o{ contact_companies : affiliates
    companies ||--o{ contact_companies : employs
    leads ||--o{ lead_contacts : links
    contacts ||--o{ lead_contacts : converted_from
    leads ||--o{ lead_companies : links
    companies ||--o{ lead_companies : associated_with

    pipelines ||--o{ pipeline_stages : contains
    pipelines ||--o{ opportunities : tracks
    pipeline_stages ||--o{ opportunities : currently_in
    opportunities ||--o{ opportunity_contacts : involves
    contacts ||--o{ opportunity_contacts : participates
    opportunities ||--o{ opportunity_companies : targets
    companies ||--o{ opportunity_companies : associated
    opportunities ||--o{ opportunity_team_members : collaborates
    users ||--o{ opportunity_team_members : member_of

    activities ||--o{ activity_associations : links
    activities ||--o| tasks : specializes
    activities ||--o| calls : specializes
    activities ||--o| emails : specializes
    activities ||--o| notes : specializes
    activities ||--o{ reminders : triggers

    import_jobs ||--o{ import_records : processes
    import_jobs ||--o{ import_errors : logs
    organizations ||--o{ duplicate_candidates : reviews
    organizations ||--o{ deduplication_rules : configures

    automation_rules ||--o{ automation_triggers : fires_on
    automation_rules ||--o{ automation_conditions : filters_by
    automation_rules ||--o{ automation_actions : executes
    automation_rules ||--o{ automation_executions : runs
    automation_executions ||--o{ automation_execution_logs : records
```

## 3. Domain Entities & Table Inventory

### Identity & Tenancy
- `organizations`: Tenant root (`id`, `name`, `slug` unique, `plan`, `status`, `settings` JSONB).
- `users`: Belongs to `organizations` (`email` unique per org `[organization_id, email]`, `password_hash`, `status`, `failed_login_attempts`).
- `user_sessions`: Active login sessions (`id`, `user_id`, `organization_id`, `ip_address`, `user_agent`, `revoked_at`, `expires_at`).
- `refresh_tokens`: Rotating token storage (`token_hash` unique, `family_id`, `replaced_by_id`, `revoked_at`, `expires_at`).
- `roles`, `permissions`, `role_permissions`, `user_roles`: RBAC model supporting system roles (`CRM Administrator`, `Sales Manager`, `Sales Representative`, `Marketing User`, `Support User`) and custom tenant extensions.
- `teams`, `team_members`: Sales pods/territories with manager/member roles.

### CRM Core & Capstone Many-to-Many Model
- `leads`: `organization_id`, `owner_id`, `first_name`, `last_name`, `email`, `normalized_email`, `phone`, `normalized_phone`, `company_name`, `job_title`, `source`, `status`, `score`, `version`, `converted_at`, `deleted_at`.
- `contacts`: `organization_id`, `owner_id`, `first_name`, `last_name`, `email`, `normalized_email`, `phone`, `normalized_phone`, `job_title`, `version`, `deleted_at`.
- `companies`: `organization_id`, `owner_id`, `name`, `normalized_name`, `domain`, `normalized_domain`, `industry`, `size_band`, `annual_revenue`, `version`, `deleted_at`.
- `contact_companies`: **M2M Capstone** — `[contact_id, company_id]` unique constraint, `role`, `title`, `is_primary`, `started_at`, `ended_at`. Prevents duplicate links while letting Contact A belong to Companies X, Y, Z.
- `lead_contacts`, `lead_companies`: Conversion and relationship linkage preserving provenance.
- `pipelines`, `pipeline_stages`: Ordered stages (`position` unique per pipeline, `probability` 0..100, `is_won`, `is_lost`).
- `opportunities`: `organization_id`, `owner_id`, `pipeline_id`, `stage_id`, `name`, `amount` (Decimal 14,2), `probability`, `expected_close_date`, `status`, `closed_at`, `version`, `deleted_at`.
- `opportunity_contacts`: M2M `[opportunity_id, contact_id]` unique, `role`, `is_primary`.
- `opportunity_companies`: M2M `[opportunity_id, company_id]` unique, `is_primary`.
- `opportunity_team_members`: **M2M Capstone** — `[opportunity_id, user_id]` unique, `team_role` (`LEAD_REP`, `CO_OWNER`, `SALES_MANAGER`, `SOLUTIONS_ENGINEER`), `access_level` (`READ`, `WRITE`). Enforces collaboration visibility.

### Activities & Tasks
- `activities`: Timeline anchor (`organization_id`, `actor_id`, `type`, `subject`, `description`, `occurred_at`, `status`).
- `tasks`, `calls`, `emails`, `notes`, `reminders`: Strongly typed operational entities linked to `activities` and CRM owners.
- `activity_associations`: Connects an `activity_id` to `lead_id`, `contact_id`, `company_id`, and/or `opportunity_id`.

### Import & Deduplication
- `import_jobs`: CSV upload tracking (`status`, `total_rows`, `processed_rows`, `success_count`, `error_count`, `duplicate_count`, `column_mapping` JSONB).
- `import_records`: Per-row audit (`row_number`, `raw_payload`, `normalized_payload`, `status`, `created_lead_id`).
- `import_errors`: Row-level error codes, field names, and validation messages.
- `duplicate_candidates`: `entity_type`, `source_record_id`, `target_record_id`, `confidence_score`, `match_reasons` JSONB, `status` (`PENDING`, `MERGED`, `DISMISSED`).
- `deduplication_rules`: Configurable per-tenant match keys and thresholds.

### Automation, Forecasting, Integrations & Governance
- `automation_rules`, `automation_triggers`, `automation_conditions`, `automation_actions`, `automation_executions`, `automation_execution_logs`, `scheduled_jobs`.
- `forecast_periods`, `forecasts`, `forecast_snapshots`, `sales_targets`, `lead_scores`, `scoring_rules`.
- `integrations`, `integration_credentials` (encrypted payload), `integration_events`, `webhook_events` (with `idempotency_key` unique per org), `email_templates`, `calendar_events`, `consent_records`.
- `audit_logs`, `record_shares`, `custom_fields`, `custom_field_values`, `notifications`.

## 4. Indexing, Constraints & Uniqueness Strategy

- **Tenant Composite Indexes**: `(organization_id, created_at DESC)`, `(organization_id, owner_id)`, `(organization_id, status)` across high-volume tables (`leads`, `contacts`, `companies`, `opportunities`, `activities`, `audit_logs`).
- **Deduplication Unique Constraints**:
  - `leads`: partial/scoped uniqueness via normalized keys indexed on `(organization_id, normalized_email)` and `(organization_id, normalized_phone)`.
  - `contacts`: unique active `(organization_id, normalized_email)` where email is present (enforced via PostgreSQL partial unique index in SQL migration + service checks).
  - `companies`: unique active `(organization_id, normalized_domain)` where domain is present.
  - Junction tables (`contact_companies`, `opportunity_contacts`, `opportunity_companies`, `opportunity_team_members`) carry strict composite `UNIQUE` keys to forbid duplicate relationship edges.
- **Referential Integrity**: Explicit foreign keys on every link; `ON DELETE CASCADE` for pure join/owned sub-records (`user_roles`, `contact_companies`, `automation_conditions`) and `ON DELETE RESTRICT` for authoritative business history (`organizations`, `opportunities` -> `pipeline_stages`).

## 5. Transaction & Optimistic Concurrency Control (OCC)

- **Transactions**: Lead conversion (`lead` -> `contact` + `company` + `opportunity` + junction rows + `audit_logs`), record merges, stage transitions with activity/audit generation, and refresh token rotation execute inside `prisma.$transaction`.
- **Optimistic Concurrency Control**: Mutable core entities (`leads`, `contacts`, `companies`, `opportunities`) include an integer `version` column (default `1`). Updates match `WHERE id = $id AND organization_id = $orgId AND version = $expectedVersion` and atomically increment `version`. If `count === 0` while the record exists, the API returns `409 CONFLICT` (`CONCURRENT_MODIFICATION`), preventing silent lost updates.

## 6. Tenant Isolation & Migration Strategy

- **Application-level Enforcement**: All repository functions accept `TenantContext` (`organizationId`, `userId`, `roles`, `permissions`, `teamIds`) and explicitly inject `organizationId` into every `where` clause and `create` payload.
- **Migration Workflow**: Prisma schema changes generate deterministic SQL migrations under `apps/api/prisma/migrations/` reviewed before merging (`prisma migrate deploy` in staging/production; `prisma migrate dev` locally).
