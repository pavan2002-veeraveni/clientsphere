# ClientSphere – Assessment 15: Incident Simulation & Root-Cause Analysis (RCA)

This document records reproducible incident scenarios, diagnostic logs/DB evidence, root causes, permanent code fixes, regression tests (`apps/api/tests/incident-regression.test.ts`), and prevention controls.

---

## Incident 01 – Duplicate CSV Imports Bypassing Uniqueness
- **Symptom**: Re-importing CSV files with uppercase/whitespace emails (`"  Alice.Walker@ACME.com "`) or formatted phones (`"(415) 555-0190"`) created duplicate lead rows.
- **Root Cause**: Case-sensitive raw string matching without canonical normalization (`normalized_email`, `normalized_phone`) or intra-file deduplication checks.
- **Permanent Fix**:
  - Added canonical `normalizeEmail` & `normalizePhone` helpers in `packages/validation` and FastAPI `app/processing/csv_dedup.py`.
  - Enforced normalized lookup indexes `(organization_id, normalized_email)` and `(organization_id, normalized_phone)` in PostgreSQL and `DuplicateCandidate` review records rather than blind inserts or silent merges.
- **Regression Test**: `apps/api/tests/incident-regression.test.ts` (`Scenario 1`) + `services/intelligence/tests/test_intelligence.py` (`test_csv_preview_and_validate_with_duplicates_and_errors`).

## Incident 02 – Incorrect Cross-Tenant / Inactive Lead Assignment
- **Symptom**: A lead assignment request could bind `owner_id` to a disabled user or a user ID belonging to another organization if only `user.findUnique({ id })` was checked.
- **Root Cause**: Missing `organizationId` and `status: 'ACTIVE'` predicates during assignee validation.
- **Permanent Fix**:
  - `POST /api/v1/leads/:id/assign` queries `prisma.user.findFirst({ where: { id: req.body.ownerId, organizationId: orgId, status: 'ACTIVE' } })` and throws `404` if missing, while logging `LEAD_ASSIGNED` in `audit_logs`.
- **Regression Test**: `apps/api/tests/incident-regression.test.ts` (`Scenario 2`).

## Incident 03 – Failed Automation & Infinite Workflow Loop
- **Symptom**: A workflow rule triggering `LEAD_UPDATED` or `TRIGGER_WORKFLOW` re-triggered itself recursively, exhausting queue workers and creating duplicate follow-up tasks.
- **Root Cause**: Absence of execution depth bounds, cycle tracking, and idempotency keys on `automation_executions`.
- **Permanent Fix**:
  - `apps/api/src/modules/automation/routes.ts` enforces `depth > rule.maxDepth`, checks `originChain.includes(rule.id)` -> records `SKIPPED_LOOP` + `LOOP_GUARD` execution log, enforces unique `(organization_id, idempotency_key)`, and exposes `POST /api/v1/automation/executions/:id/retry` for manual recovery.
- **Regression Test**: `apps/api/tests/incident-regression.test.ts` (`Scenario 3`) + `apps/api/tests/api.test.ts`.

## Incident 04 – Inaccurate Weighted Revenue Forecast
- **Symptom**: Out-of-range probabilities (`>100`) or negative deal amounts skewed weighted revenue totals and failed to distinguish closed-won actuals from open pipeline.
- **Root Cause**: Unbounded Zod DTO numeric checks and mixing `WON` deals into weighted open pipeline sums.
- **Permanent Fix**:
  - `createOpportunitySchema` clamps `amount >= 0` and `probability` integer `0..100`.
  - FastAPI `compute_forecast` strictly separates `actual_revenue` (`WON` only), `open_pipeline` (`OPEN` only), `weighted_revenue` ($\sum \text{Amount} \times \text{Probability}/100$ on `OPEN`), and `projected_revenue`, documenting assumptions explicitly.
- **Regression Test**: `apps/api/tests/incident-regression.test.ts` (`Scenario 4`) + `services/intelligence/tests/test_intelligence.py` (`test_sales_intelligence_conversion_velocity_and_forecast`).

## Incident 05 – Slow Reporting & Unbounded List Queries
- **Symptom**: Large `?limit=50000` queries on `/leads` and reporting endpoints caused full-table scans and high memory pressure.
- **Root Cause**: Uncapped query pagination parameters and missing tenant-prefixed composite indexes.
- **Permanent Fix**:
  - `paginationQuerySchema` enforces `limit <= 100` (`400 VALIDATION_ERROR` above 100).
  - Prisma schema adds composite indexes `(organization_id, status, created_at DESC)`, `(organization_id, owner_id)`, `(organization_id, score DESC)`.
- **Regression Test**: `apps/api/tests/incident-regression.test.ts` (`Scenario 5`).
