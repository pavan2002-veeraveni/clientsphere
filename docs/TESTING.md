# ClientSphere Testing Strategy

## 1. Test Layers & Suites

| Layer | Framework | Location | What It Verifies |
| --- | --- | --- | --- |
| Backend Unit, API & Security | Vitest + Supertest | `apps/api/tests/api.test.ts` | Health/OpenAPI, 401 auth, 403 cross-tenant isolation, RBAC & field masking, OCC 409 conflict, refresh token reuse theft revocation, automation loop guard, webhook API key & HMAC |
| Incident Simulation Regression | Vitest + Supertest | `apps/api/tests/incident-regression.test.ts` | All 5 Assessment 15 incident root-cause regressions |
| Live PostgreSQL Integration | Vitest + Prisma | `apps/api/tests/integration/db.integration.test.ts` | Capstone M2M Contact-Companies, Opportunity Collaboration Teams, and real-DB tenant isolation (`RUN_DB_INTEGRATION_TESTS=1`) |
| Python Intelligence | Pytest + FastAPI TestClient | `services/intelligence/tests/test_intelligence.py` | CSV preview/validation/normalization, explainable duplicate scoring, lead scoring, priority ranking, pipeline conversion, sales velocity, weighted forecasting |
| Frontend Component & UI | Vitest + React Testing Library | `apps/web/tests/ui.test.tsx` | Form validation, login shortcuts, empty & error states |
| End-to-End Browser | Playwright | `apps/web/tests/e2e/crm-journey.spec.ts` | Auth validation, organization onboarding navigation, and full live stack dashboard/contacts/kanban verification |

## 2. Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @clientsphere/api test:integration   # requires DATABASE_URL & RUN_DB_INTEGRATION_TESTS=1
cd services/intelligence && .\.venv\Scripts\python.exe -m pytest -v
pnpm --filter @clientsphere/web test:e2e
```
