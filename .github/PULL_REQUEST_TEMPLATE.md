## Summary
Describe the changes implemented and link the relevant assessment/issue.

## Type of Change
- [ ] Feature
- [ ] Bug fix / Incident RCA
- [ ] Database Migration (`apps/api/prisma/migrations/*`)
- [ ] Security / RBAC / Tenant Isolation
- [ ] Infrastructure / CI-CD

## Database Migration Review (Required if schema changed)
- [ ] Verified backward compatibility and non-blocking indexes
- [ ] Confirmed `organization_id` tenant scoping and composite indexes
- [ ] Tested `prisma migrate deploy` and rollback plan

## Verification Evidence
- [ ] `pnpm typecheck` passes
- [ ] `pnpm lint` passes
- [ ] `pnpm test` passes
- [ ] `pytest` passes
- [ ] Relevant Playwright E2E journeys verified
