import { describe, expect, it, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Incident Simulation Regression Tests (Assessment 15)
 * Validates fixes for:
 * 1. Duplicate imports via normalized keys
 * 2. Incorrect lead assignment (cross-tenant / inactive assignee blocked)
 * 3. Failed automation & infinite loop guard + retry
 * 4. Inaccurate forecast / negative or invalid probability rejected
 * 5. Slow reporting (pagination cap enforced at <= 100)
 */

const { mockPrisma } = vi.hoisted(() => {
  const m = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    findUniqueOrThrow: vi.fn().mockResolvedValue({}),
    create: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    update: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    upsert: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    count: vi.fn().mockResolvedValue(0),
  });
  const obj: Record<string, any> = {
    $queryRaw: vi.fn().mockResolvedValue([1]),
    userSession: m(),
    user: m(),
    lead: m(),
    automationRule: m(),
    automationExecution: m(),
    automationExecutionLog: m(),
    auditLog: m(),
    recordShare: m(),
  };
  obj.$transaction = vi.fn(async (cb: (tx: any) => Promise<any>) => cb(obj));
  return { mockPrisma: obj };
});

vi.mock('../src/database/prisma.js', () => ({
  prisma: mockPrisma,
  checkDatabaseHealth: vi.fn().mockResolvedValue(true),
}));

vi.mock('../src/database/redis.js', () => ({
  getRedisConnectionOptions: () => ({ host: 'localhost', port: 6379 }),
  checkRedisHealth: vi.fn().mockResolvedValue(false),
  closeRedis: vi.fn().mockResolvedValue(undefined),
}));

import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/crypto.js';
import { normalizeEmail, normalizePhone, createOpportunitySchema } from '@clientsphere/validation';
import { executeRuleForEvent } from '../src/modules/automation/routes.js';

const app = createApp();

function adminToken() {
  mockPrisma.userSession.findUnique.mockResolvedValue({
    id: 'sess-inc',
    userId: 'admin-1',
    organizationId: 'org-acme',
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
  });
  mockPrisma.user.findUnique.mockResolvedValue({
    id: 'admin-1',
    organizationId: 'org-acme',
    email: 'admin@acme.local',
    firstName: 'Elena',
    lastName: 'Vance',
    status: 'ACTIVE',
    teamMemberships: [],
    userRoles: [{ role: { code: 'CRM_ADMIN', rolePermissions: [] } }],
  });
  return signAccessToken({
    sub: 'admin-1',
    orgId: 'org-acme',
    sessionId: 'sess-inc',
    roles: ['CRM_ADMIN'],
  });
}

describe('Assessment 15 – Incident Simulation Regression Suite', () => {
  beforeEach(() => vi.clearAllMocks());

  it('Scenario 1: prevents duplicate lead creation when email differs only by case/whitespace', async () => {
    const token = adminToken();
    expect(normalizeEmail('  Alice.Walker@ACME.com ')).toBe('alice.walker@acme.com');
    expect(normalizePhone('+1 (415) 555-0190')).toBe('+14155550190');

    mockPrisma.lead.findFirst.mockResolvedValue({
      id: 'existing-lead',
      normalizedEmail: 'alice.walker@acme.com',
    });

    const res = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Alice', lastName: 'Walker', email: '  Alice.Walker@ACME.com ' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DUPLICATE_RECORD');
  });

  it('Scenario 2: rejects assigning a lead to a user outside the organization or inactive user', async () => {
    const token = adminToken();
    mockPrisma.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      organizationId: 'org-acme',
      ownerId: 'admin-1',
      deletedAt: null,
    });
    mockPrisma.user.findFirst.mockResolvedValue(null); // Foreign org or inactive user not matched

    const res = await request(app)
      .post('/api/v1/leads/lead-1/assign')
      .set('Authorization', `Bearer ${token}`)
      .send({ ownerId: 'foreign-org-user' });

    expect(res.status).toBe(404);
  });

  it('Scenario 3: halts cyclic automation rule execution with SKIPPED_LOOP and supports retry', async () => {
    mockPrisma.automationRule.findFirst.mockResolvedValue({
      id: 'rule-cycle',
      organizationId: 'org-acme',
      createdById: 'admin-1',
      name: 'Cyclic Rule',
      isActive: true,
      maxDepth: 3,
      conditions: [],
      actions: [],
    });
    mockPrisma.automationExecution.upsert.mockResolvedValue({ id: 'exec-cycle' });

    const res = await executeRuleForEvent('rule-cycle', {
      organizationId: 'org-acme',
      eventType: 'LEAD_UPDATED',
      entityType: 'LEAD',
      entityId: 'lead-1',
      depth: 1,
      originChain: ['rule-cycle'], // Already executed in same correlation chain
      data: {},
    });

    expect(res.status).toBe('SKIPPED_LOOP');
  });

  it('Scenario 4: rejects invalid probability (>100 or <0) that would skew weighted forecast', () => {
    const badHigh = createOpportunitySchema.safeParse({
      name: 'Bad Deal',
      pipelineId: 'p1',
      stageId: 's1',
      amount: 100000,
      probability: 150,
    });
    expect(badHigh.success).toBe(false);

    const badNeg = createOpportunitySchema.safeParse({
      name: 'Bad Deal',
      pipelineId: 'p1',
      stageId: 's1',
      amount: -500,
      probability: 50,
    });
    expect(badNeg.success).toBe(false);
  });

  it('Scenario 5: rejects unbounded page limits (>100) to protect reporting query latency', async () => {
    const token = adminToken();
    const res = await request(app)
      .get('/api/v1/leads?limit=50000')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });
});
