# ClientSphere Security Architecture

## 1. Authentication & Session Controls
- **Password Hashing**: `bcryptjs` (salt rounds 10) for user passwords; SHA-256 cryptographic digests for stored refresh tokens and password reset tokens (`refresh_tokens.token_hash`, `users.reset_token_hash`).
- **Brute-Force Lockout**: Tracks `failed_login_attempts` per user; locks account for 15 minutes after 5 consecutive invalid logins and records `LOGIN_FAILED` in `audit_logs`.
- **Refresh Token Rotation & Theft Detection**: Refresh tokens belong to a `family_id`. Rotating a token links `replaced_by_id` and revokes the previous token. Reusing a rotated/revoked token triggers immediate revocation of the entire token family and active `user_sessions` row (`REFRESH_TOKEN_REUSE_DETECTED`), emitting a sensitive security audit event.
- **CSRF Protection**: `cs_refresh` uses `HttpOnly` + `SameSite=Lax`, paired with double-submit `cs_csrf` cookie verified against `X-CSRF-Token`.

## 2. Multi-Tenant Isolation & Authorization
- **Server-Side Enforcement Only**: All authorization checks run in Express middleware and Prisma repositories. Frontend permission checks only hide UI affordances.
- **Tenant Binding**: Every query scopes by `req.auth.organizationId` extracted from the verified JWT + active DB session. Supplying a foreign `organizationId` in headers, query, or body fails immediately with `403 TENANT_ISOLATION_VIOLATION`.
- **5-Role RBAC + Resource-Level Visibility**:
  - `CRM_ADMIN`, `SALES_MANAGER`, `SALES_REP`, `MARKETING_USER`, `SUPPORT_USER`.
  - `SALES_REP` opportunity access requires ownership (`ownerId`), explicit `opportunity_team_members` membership, or `record_shares`.
  - **Field-Level Restrictions**: `SUPPORT_USER` receives masked `amount: null` and `lossReason: null` (`restrictedFields: ["amount", "lossReason"]`) on opportunity payloads.

## 3. Secrets, Credentials & Webhooks
- **Zero Committed Secrets**: `.env` is gitignored; `env.ts` blocks production startup if default development secrets are present.
- **Encrypted Integration Credentials**: `utils/crypto.ts` provides AES-256-GCM encryption/decryption (`CREDENTIALS_ENCRYPTION_KEY`) for `integration_credentials`.
- **Webhook Verification**: Lead-capture webhook enforces `X-API-Key` + `(organization_id, source, idempotency_key)` uniqueness; Telephony webhook verifies constant-time HMAC-SHA256 (`X-Webhook-Signature`).
- **Log Redaction**: `pino` logger redacts `authorization`, `cookie`, `password`, `token`, `secret`, and `encryptedPayload`.

## 4. Automated Security Checks
- `apps/api/tests/api.test.ts` verifies unauthenticated `401`, cross-tenant `403 TENANT_ISOLATION_VIOLATION`, RBAC `403 FORBIDDEN`, field masking, refresh token reuse revocation, OCC `409 CONFLICT`, and webhook API key/HMAC verification.
