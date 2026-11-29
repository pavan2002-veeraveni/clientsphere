# ClientSphere API Documentation (`/api/v1`)

Interactive OpenAPI 3.0.3 Swagger UI is served at `/api-docs` and the machine-readable schema at `/api-docs.json`. A complete Postman collection is available at [ClientSphere.postman_collection.json](../postman/ClientSphere.postman_collection.json).

## 1. Standard Envelopes

**Success Envelope (`200` / `201`)**:
```json
{
  "success": true,
  "message": "Lead created successfully",
  "data": {},
  "meta": { "page": 1, "limit": 20, "total": 42, "totalPages": 3 }
}
```

**Error Envelope (`4xx` / `5xx`)**:
```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "errors": [{ "field": "email", "message": "Invalid email" }],
  "requestId": "uuid"
}
```

## 2. Authentication & Security Headers

- **Access Token**: `Authorization: Bearer <jwt>` (15m lifetime).
- **Refresh Cookie**: `cs_refresh` (`HttpOnly`, `SameSite=Lax`, path `/api/v1/auth`).
- **CSRF Protection**: Requests to `POST /api/v1/auth/refresh` require matching `X-CSRF-Token` header and `cs_csrf` cookie.
- **Tenant Isolation**: `organizationId` is bound to verified JWT/session claims. Any mismatched `x-organization-id`, query `organizationId`, or body `organizationId` returns `403 TENANT_ISOLATION_VIOLATION`.

## 3. Core Endpoints Summary

| Domain | Endpoints | Permissions |
| --- | --- | --- |
| Auth | `POST /auth/login`, `/auth/register-organization`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `GET /auth/me` | Public / Session |
| Leads | `GET/POST /leads`, `GET/PATCH/DELETE /leads/:id`, `POST /leads/:id/assign`, `POST /leads/:id/convert`, `GET /leads/:id/activities` | `leads:*` |
| Contacts | `GET/POST /contacts`, `GET/PATCH/DELETE /contacts/:id`, `POST /contacts/:id/companies`, `DELETE /contacts/:id/companies/:companyId` | `contacts:*` |
| Companies | `GET/POST /companies`, `GET/PATCH/DELETE /companies/:id` | `companies:*` |
| Opportunities | `GET/POST /opportunities`, `GET/PATCH/DELETE /opportunities/:id`, `POST /opportunities/:id/stage`, `POST /opportunities/:id/team`, `DELETE /opportunities/:id/team/:userId` | `opportunities:*` |
| Pipelines | `GET/POST /pipelines`, `PATCH /pipelines/:pipelineId/stages/:stageId` | `pipelines:*` |
| Activities & Tasks | `GET/POST /activities`, `GET/POST /tasks`, `PATCH/DELETE /tasks/:id` | `activities:*`, `tasks:*` |
| Imports & Dedup | `POST /imports/preview`, `GET/POST /imports`, `GET /imports/:id`, `GET /deduplication/candidates`, `POST /deduplication/scan`, `POST /deduplication/candidates/:id/merge`, `/dismiss` | `imports:*`, `deduplication:*` |
| Automation | `GET/POST /automation/rules`, `POST /automation/rules/:id/toggle`, `/execute`, `GET /automation/executions`, `POST /automation/executions/:id/retry` | `automation:*` |
| Analytics & Forecast | `GET /analytics/dashboard`, `/pipeline-conversion`, `/sales-velocity`, `/lead-priority`, `GET /forecasting`, `POST /forecasting/periods` | `analytics:read` |
| Integrations & Consent | `GET /integrations`, `POST /integrations/email/send`, `POST /integrations/calendar/events`, `GET/POST /integrations/consent`, `POST /integrations/webhooks/lead-capture` (`X-API-Key`), `POST /integrations/webhooks/telephony` (`X-Webhook-Signature`) | `integrations:*` / Webhook auth |
| Governance | `GET /audit`, `GET /organizations/current`, `POST /organizations/users`, `POST /organizations/teams`, `POST /organizations/custom-fields` | `audit:read`, `organization:*` |
