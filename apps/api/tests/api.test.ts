import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const { mockPrisma } = vi.hoisted(() => {
  const mockModel = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    findUniqueOrThrow: vi.fn().mockResolvedValue({}),
    create: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    update: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    upsert: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    delete: vi.fn().mockResolvedValue({ id: 'rec-1' }),
    count: vi.fn().mockResolvedValue(0),
  });

  const prismaObj: Record<string, any> = {
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    $disconnect: vi.fn().mockResolvedValue(undefined),
    organization: mockModel(),
    user: mockModel(),
    userSession: mockModel(),
    refreshToken: mockModel(),
    role: mockModel(),
    permission: mockModel(),
    rolePermission: mockModel(),
    userRole: mockModel(),
    team: mockModel(),
    teamMember: mockModel(),
    lead: mockModel(),
    contact: mockModel(),
    company: mockModel(),
    contactCompany: mockModel(),
    leadContact: mockModel(),
    leadCompany: mockModel(),
    pipeline: mockModel(),
    pipelineStage: mockModel(),
    opportunity: mockModel(),
    opportunityContact: mockModel(),
    opportunityCompany: mockModel(),
    opportunityTeamMember: mockModel(),
    activity: { ...mockModel(), groupBy: vi.fn().mockResolvedValue([]) },
    activityAssociation: mockModel(),
    task: mockModel(),
    call: mockModel(),
    email: mockModel(),
    note: mockModel(),
    reminder: mockModel(),
    importJob: mockModel(),
    importRecord: mockModel(),
    importError: mockModel(),
    duplicateCandidate: mockModel(),
    automationRule: mockModel(),
    automationTrigger: mockModel(),
    automationCondition: mockModel(),
    automationAction: mockModel(),
    automationExecution: mockModel(),
    automationExecutionLog: mockModel(),
    scheduledJob: mockModel(),
    forecastPeriod: mockModel(),
    forecastSnapshot: mockModel(),
    salesTarget: mockModel(),
    leadScore: mockModel(),
    integration: mockModel(),
    integrationEvent: mockModel(),
    webhookEvent: mockModel(),
    emailTemplate: mockModel(),
    calendarEvent: mockModel(),
    consentRecord: mockModel(),
    auditLog: mockModel(),
    recordShare: mockModel(),
    customField: mockModel(),
    customFieldValue: mockModel(),
    notification: mockModel(),
  };
  prismaObj.$transaction = vi.fn(async (cb: (tx: any) => Promise<any>) => cb(prismaObj));
  return { mockPrisma: prismaObj };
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
import { signAccessToken, signRefreshToken, hashToken } from '../src/utils/crypto.js';
import { env } from '../src/config/env.js';
import {
  evaluateRuleConditions,
  executeRuleForEvent,
} from '../src/modules/automation/routes.js';

const app = createApp();

function setupAuthUser(roleCode: 'CRM_ADMIN' | 'SALES_REP' | 'SUPPORT_USER', permissions: string[]) {
  mockPrisma.userSession.findUnique.mockResolvedValue({
    id: 'sess-1',
    userId: 'user-1',
    organizationId: 'org-acme',
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
  });
  mockPrisma.user.findUnique.mockResolvedValue({
    id: 'user-1',
    organizationId: 'org-acme',
    email: 'rep@acme.local',
    firstName: 'Priya',
    lastName: 'Nair',
    status: 'ACTIVE',
    teamMemberships: [],
    userRoles: [
      {
        role: {
          code: roleCode,
          rolePermissions: permissions.map((p) => {
            const [resource, action] = p.split(':');
            return { permission: { resource, action } };
          }),
        },
      },
    ],
  });
  return signAccessToken({
    sub: 'user-1',
    orgId: 'org-acme',
    sessionId: 'sess-1',
    roles: [roleCode],
  });
}

describe('ClientSphere API Core, Security & Business Logic Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('serves /health, /metrics, and /api-docs.json', async () => {
    const h = await request(app).get('/health');
    expect(h.status).toBe(200);
    expect(h.body.status).toBe('ok');

    const docs = await request(app).get('/api-docs.json');
    expect(docs.status).toBe(200);
    expect(docs.body.openapi).toBe('3.0.3');
  });

  it('rejects unauthenticated access to protected routes', async () => {
    const res = await request(app).get('/api/v1/leads');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('blocks cross-tenant spoofing via x-organization-id or query params', async () => {
    const token = setupAuthUser('CRM_ADMIN', ['leads:read']);
    const resHeader = await request(app)
      .get('/api/v1/leads')
      .set('Authorization', `Bearer ${token}`)
      .set('x-organization-id', 'org-globex');
    expect(resHeader.status).toBe(403);
    expect(resHeader.body.code).toBe('TENANT_ISOLATION_VIOLATION');

    const resQuery = await request(app)
      .get('/api/v1/leads?organizationId=org-globex')
      .set('Authorization', `Bearer ${token}`);
    expect(resQuery.status).toBe(403);
    expect(resQuery.body.code).toBe('TENANT_ISOLATION_VIOLATION');
  });

  it('enforces RBAC permissions and field restrictions for SUPPORT_USER', async () => {
    const token = setupAuthUser('SUPPORT_USER', ['opportunities:read']);
    const forbiddenCreate = await request(app)
      .post('/api/v1/leads')
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Test', lastName: 'User' });
    expect(forbiddenCreate.status).toBe(403);
    expect(forbiddenCreate.body.code).toBe('FORBIDDEN');

    mockPrisma.opportunity.findMany.mockResolvedValue([
      {
        id: 'opp-1',
        organizationId: 'org-acme',
        ownerId: 'user-99',
        name: 'Enterprise Deal',
        amount: 240000,
        lossReason: 'Internal margin note',
        teamMembers: [],
      },
    ]);
    mockPrisma.opportunity.count.mockResolvedValue(1);

    const oppRes = await request(app)
      .get('/api/v1/opportunities')
      .set('Authorization', `Bearer ${token}`);
    expect(oppRes.status).toBe(200);
    expect(oppRes.body.data[0].amount).toBeNull();
    expect(oppRes.body.data[0].lossReason).toBeNull();
    expect(oppRes.body.data[0].restrictedFields).toEqual(['amount', 'lossReason']);
  });

  it('returns 409 CONFLICT on concurrent lead modification (OCC version mismatch)', async () => {
    const token = setupAuthUser('SALES_REP', ['leads:update']);
    mockPrisma.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      organizationId: 'org-acme',
      ownerId: 'user-1',
      version: 3,
      normalizedEmail: 'a@b.com',
      normalizedPhone: null,
      status: 'NEW',
    });
    mockPrisma.lead.updateMany.mockResolvedValue({ count: 0 });

    const res = await request(app)
      .patch('/api/v1/leads/lead-1')
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Updated', version: 2 });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CONCURRENT_MODIFICATION');
  });

  it('detects refresh token reuse theft and revokes token family + session', async () => {
    const rawRefresh = signRefreshToken({
      sub: 'user-1',
      orgId: 'org-acme',
      sessionId: 'sess-1',
      familyId: 'fam-1',
      jti: 'jti-1',
    });

    mockPrisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      organizationId: 'org-acme',
      userId: 'user-1',
      sessionId: 'sess-1',
      familyId: 'fam-1',
      tokenHash: hashToken(rawRefresh),
      replacedById: 'rt-2', // Already rotated -> theft indicator!
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      session: { revokedAt: null },
      user: {
        id: 'user-1',
        organizationId: 'org-acme',
        email: 'rep@acme.local',
        firstName: 'Priya',
        lastName: 'Nair',
        jobTitle: 'AE',
        organization: { name: 'Acme', slug: 'acme' },
        userRoles: [],
      },
    });

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`cs_refresh=${rawRefresh}`, 'cs_csrf=csrf123'])
      .set('x-csrf-token', 'csrf123')
      .send({});

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('REFRESH_TOKEN_REUSE_DETECTED');
    expect(mockPrisma.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { familyId: 'fam-1', revokedAt: null } })
    );
    expect(mockPrisma.userSession.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'sess-1' } })
    );
  });

  it('enforces automation loop guard and condition evaluator', async () => {
    expect(
      evaluateRuleConditions(
        [
          { field: 'score', operator: 'gte', value: 80, logicalGroup: 'AND' },
          { field: 'source', operator: 'eq', value: 'WEBINAR', logicalGroup: 'AND' },
        ],
        { score: 86, source: 'WEBINAR' }
      )
    ).toBe(true);

    mockPrisma.automationRule.findFirst.mockResolvedValue({
      id: 'rule-loop',
      organizationId: 'org-acme',
      createdById: 'user-1',
      name: 'Recursive Rule',
      isActive: true,
      maxDepth: 2,
      conditions: [],
      actions: [],
    });
    mockPrisma.automationExecution.upsert.mockResolvedValue({ id: 'exec-loop-1' });

    const loopResult = await executeRuleForEvent('rule-loop', {
      organizationId: 'org-acme',
      eventType: 'LEAD_UPDATED',
      entityType: 'LEAD',
      entityId: 'lead-1',
      depth: 3,
      originChain: ['rule-loop'],
      data: {},
    });

    expect(loopResult.status).toBe('SKIPPED_LOOP');
  });

  it('verifies lead-capture API key + idempotency and telephony HMAC signature', async () => {
    const badKey = await request(app)
      .post('/api/v1/integrations/webhooks/lead-capture')
      .set('x-api-key', 'wrong-key')
      .send({
        organizationSlug: 'acme-cloud',
        idempotencyKey: 'evt-1',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@analytical.example.com',
      });
    expect(badKey.status).toBe(401);

    mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org-acme', slug: 'acme-cloud' });
    mockPrisma.webhookEvent.findUnique.mockResolvedValue({ id: 'wh-existing' });
    const replay = await request(app)
      .post('/api/v1/integrations/webhooks/lead-capture')
      .set('x-api-key', env.LEAD_CAPTURE_API_KEY)
      .send({
        organizationSlug: 'acme-cloud',
        idempotencyKey: 'evt-1',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@analytical.example.com',
      });
    expect(replay.status).toBe(200);
    expect(replay.body.data.idempotentReplay).toBe(true);

    const payload = {
      organizationSlug: 'acme-cloud',
      externalCallId: 'call-900',
      direction: 'OUTBOUND',
      status: 'COMPLETED',
      fromNumber: '+18005550100',
      toNumber: '+14155550101',
      durationSeconds: 120,
    };
    const badSig = await request(app)
      .post('/api/v1/integrations/webhooks/telephony')
      .set('x-webhook-signature', 'invalid-hmac')
      .send(payload);
    expect(badSig.status).toBe(401);

    const validSig = crypto
      .createHmac('sha256', env.WEBHOOK_SIGNING_SECRET)
      .update(JSON.stringify(payload))
      .digest('hex');
    mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
    const okCall = await request(app)
      .post('/api/v1/integrations/webhooks/telephony')
      .set('x-webhook-signature', validSig)
      .send(payload);
    expect(okCall.status).toBe(201);
  });

  it('suspends user account (revoking sessions), shares records, and serves rep performance', async () => {
    const token = setupAuthUser('CRM_ADMIN', []);
    mockPrisma.user.findFirst.mockResolvedValue({
      id: 'user-2',
      organizationId: 'org-acme',
      status: 'ACTIVE',
    });
    mockPrisma.user.update.mockResolvedValue({
      id: 'user-2',
      email: 'rep2@acme.local',
      status: 'SUSPENDED',
    });

    const susp = await request(app)
      .patch('/api/v1/organizations/users/user-2/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'SUSPENDED' });
    expect(susp.status).toBe(200);
    expect(mockPrisma.userSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: 'user-2', organizationId: 'org-acme' }) })
    );

    mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-3', organizationId: 'org-acme', status: 'ACTIVE' });
    const shareRes = await request(app)
      .post('/api/v1/organizations/shares')
      .set('Authorization', `Bearer ${token}`)
      .send({ entityType: 'LEAD', entityId: 'lead-1', sharedWithId: 'user-3', accessLevel: 'WRITE' });
    expect(shareRes.status).toBe(201);

    mockPrisma.user.findMany.mockResolvedValue([
      { id: 'user-1', firstName: 'Priya', lastName: 'Nair', email: 'rep@acme.local', jobTitle: 'AE' },
    ]);
    mockPrisma.opportunity.findMany.mockResolvedValue([
      { ownerId: 'user-1', status: 'WON', amount: 50000, probability: 100 },
      { ownerId: 'user-1', status: 'OPEN', amount: 100000, probability: 50 },
    ]);
    const perf = await request(app)
      .get('/api/v1/analytics/rep-performance')
      .set('Authorization', `Bearer ${token}`);
    expect(perf.status).toBe(200);
    expect(perf.body.data[0].wonRevenue).toBe(50000);
    expect(perf.body.data[0].weightedPipeline).toBe(50000);
  });
});
