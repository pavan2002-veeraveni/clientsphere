import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';

const shouldRunLiveDb = Boolean(process.env.RUN_DB_INTEGRATION_TESTS && process.env.DATABASE_URL);

describe.skipIf(!shouldRunLiveDb)('Live PostgreSQL Multi-Tenant & M2M Integration Tests', () => {
  const prisma = new PrismaClient();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('verifies Contact A is associated with 3 companies and Opportunity A has collaborative team', async () => {
    const acme = await prisma.organization.findUnique({ where: { slug: 'acme-cloud' } });
    expect(acme).not.toBeNull();

    const contact = await prisma.contact.findFirst({
      where: { organizationId: acme!.id, normalizedEmail: 'jordan.ellis@helioscloud.example.com' },
      include: { companies: { include: { company: true } } },
    });
    expect(contact).not.toBeNull();
    expect(contact!.companies.length).toBeGreaterThanOrEqual(3);

    const opp = await prisma.opportunity.findFirst({
      where: { organizationId: acme!.id, name: 'Helios Multi-Entity CRM Consolidation' },
      include: { teamMembers: true },
    });
    expect(opp).not.toBeNull();
    expect(opp!.teamMembers.length).toBeGreaterThanOrEqual(3);
  });

  it('verifies strict organization isolation between Acme and Globex records', async () => {
    const [acme, globex] = await Promise.all([
      prisma.organization.findUnique({ where: { slug: 'acme-cloud' } }),
      prisma.organization.findUnique({ where: { slug: 'globex-systems' } }),
    ]);
    expect(acme).not.toBeNull();
    expect(globex).not.toBeNull();

    const leaked = await prisma.lead.findFirst({
      where: { organizationId: acme!.id, normalizedEmail: 'secret@globex.example.com' },
    });
    expect(leaked).toBeNull();
  });
});
