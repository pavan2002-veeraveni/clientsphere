import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { PrismaClient, SystemRoleCode, LeadStatus, OpportunityStatus, OpportunityTeamRole, ShareAccessLevel, ActivityType, TaskPriority, TaskStatus, IntegrationType, ConsentChannel, ConsentStatus, AutomationTriggerType } from '@prisma/client';
import bcrypt from 'bcryptjs';

loadDotenv({ path: path.resolve(process.cwd(), '../../.env') });
loadDotenv();

const prisma = new PrismaClient();

const PERMISSIONS: Array<{ resource: string; action: string; description: string }> = [
  { resource: 'leads', action: 'read', description: 'View leads' },
  { resource: 'leads', action: 'create', description: 'Create leads' },
  { resource: 'leads', action: 'update', description: 'Update leads' },
  { resource: 'leads', action: 'delete', description: 'Delete leads' },
  { resource: 'leads', action: 'assign', description: 'Assign leads to users' },
  { resource: 'leads', action: 'convert', description: 'Convert leads into contacts/opportunities' },
  { resource: 'contacts', action: 'read', description: 'View contacts' },
  { resource: 'contacts', action: 'create', description: 'Create contacts' },
  { resource: 'contacts', action: 'update', description: 'Update contacts' },
  { resource: 'contacts', action: 'delete', description: 'Delete contacts' },
  { resource: 'companies', action: 'read', description: 'View companies' },
  { resource: 'companies', action: 'create', description: 'Create companies' },
  { resource: 'companies', action: 'update', description: 'Update companies' },
  { resource: 'companies', action: 'delete', description: 'Delete companies' },
  { resource: 'opportunities', action: 'read', description: 'View opportunities' },
  { resource: 'opportunities', action: 'create', description: 'Create opportunities' },
  { resource: 'opportunities', action: 'update', description: 'Update opportunities' },
  { resource: 'opportunities', action: 'delete', description: 'Delete opportunities' },
  { resource: 'opportunities', action: 'manage_team', description: 'Manage opportunity collaboration team' },
  { resource: 'pipelines', action: 'read', description: 'View pipelines' },
  { resource: 'pipelines', action: 'manage', description: 'Configure pipelines and stages' },
  { resource: 'activities', action: 'read', description: 'View activities' },
  { resource: 'activities', action: 'create', description: 'Log activities' },
  { resource: 'tasks', action: 'read', description: 'View tasks' },
  { resource: 'tasks', action: 'create', description: 'Create tasks' },
  { resource: 'tasks', action: 'update', description: 'Update tasks' },
  { resource: 'tasks', action: 'delete', description: 'Delete tasks' },
  { resource: 'imports', action: 'read', description: 'View CSV imports' },
  { resource: 'imports', action: 'create', description: 'Upload and run CSV imports' },
  { resource: 'deduplication', action: 'read', description: 'View duplicate candidates' },
  { resource: 'deduplication', action: 'resolve', description: 'Merge or dismiss duplicate candidates' },
  { resource: 'automation', action: 'read', description: 'View automation rules & executions' },
  { resource: 'automation', action: 'manage', description: 'Create, toggle, and retry automation rules' },
  { resource: 'analytics', action: 'read', description: 'View analytics and forecasts' },
  { resource: 'integrations', action: 'read', description: 'View integrations and consent records' },
  { resource: 'integrations', action: 'manage', description: 'Configure and test sandbox integrations' },
  { resource: 'audit', action: 'read', description: 'View audit logs' },
  { resource: 'organization', action: 'read', description: 'View organization settings and teams' },
  { resource: 'organization', action: 'manage', description: 'Manage users, roles, teams, and custom fields' },
];

const ROLE_PERMISSION_MATRIX: Record<SystemRoleCode, Array<string>> = {
  CRM_ADMIN: PERMISSIONS.map((p) => `${p.resource}:${p.action}`),
  SALES_MANAGER: [
    'leads:read', 'leads:create', 'leads:update', 'leads:delete', 'leads:assign', 'leads:convert',
    'contacts:read', 'contacts:create', 'contacts:update', 'contacts:delete',
    'companies:read', 'companies:create', 'companies:update', 'companies:delete',
    'opportunities:read', 'opportunities:create', 'opportunities:update', 'opportunities:delete', 'opportunities:manage_team',
    'pipelines:read', 'pipelines:manage',
    'activities:read', 'activities:create',
    'tasks:read', 'tasks:create', 'tasks:update', 'tasks:delete',
    'imports:read', 'imports:create',
    'deduplication:read', 'deduplication:resolve',
    'automation:read', 'automation:manage',
    'analytics:read', 'integrations:read', 'audit:read', 'organization:read',
  ],
  SALES_REP: [
    'leads:read', 'leads:create', 'leads:update', 'leads:convert',
    'contacts:read', 'contacts:create', 'contacts:update',
    'companies:read', 'companies:create', 'companies:update',
    'opportunities:read', 'opportunities:create', 'opportunities:update', 'opportunities:manage_team',
    'pipelines:read',
    'activities:read', 'activities:create',
    'tasks:read', 'tasks:create', 'tasks:update',
    'imports:read', 'deduplication:read', 'analytics:read', 'integrations:read',
  ],
  MARKETING_USER: [
    'leads:read', 'leads:create', 'leads:update',
    'contacts:read', 'companies:read',
    'activities:read', 'activities:create',
    'imports:read', 'imports:create',
    'deduplication:read', 'deduplication:resolve',
    'automation:read', 'automation:manage',
    'analytics:read', 'integrations:read', 'integrations:manage',
  ],
  SUPPORT_USER: [
    'contacts:read', 'companies:read', 'opportunities:read',
    'activities:read', 'activities:create',
    'tasks:read', 'tasks:create', 'tasks:update',
    'integrations:read',
  ],
};

async function main() {
  console.log('Seeding ClientSphere synthetic enterprise data...');

  // 1. Upsert global permissions catalog
  const permissionMap = new Map<string, string>();
  for (const p of PERMISSIONS) {
    const rec = await prisma.permission.upsert({
      where: { resource_action: { resource: p.resource, action: p.action } },
      update: { description: p.description },
      create: p,
    });
    permissionMap.set(`${p.resource}:${p.action}`, rec.id);
  }

  const demoPasswordHash = await bcrypt.hash('ClientSphere!2026', 10);

  // 2. Primary Tenant: Acme Enterprise Cloud
  const acme = await prisma.organization.upsert({
    where: { slug: 'acme-cloud' },
    update: {},
    create: {
      name: 'Acme Enterprise Cloud',
      slug: 'acme-cloud',
      plan: 'ENTERPRISE',
      settings: { currency: 'USD', timezone: 'UTC', fiscalYearStartMonth: 1 },
    },
  });

  // Secondary Tenant for strict tenant isolation verification
  const globex = await prisma.organization.upsert({
    where: { slug: 'globex-systems' },
    update: {},
    create: {
      name: 'Globex Systems',
      slug: 'globex-systems',
      plan: 'GROWTH',
      settings: { currency: 'USD', timezone: 'America/New_York' },
    },
  });

  // 3. Seed roles & role_permissions for both organizations
  const seedRolesForOrg = async (orgId: string) => {
    const roleIds = new Map<SystemRoleCode, string>();
    const roleNames: Record<SystemRoleCode, string> = {
      CRM_ADMIN: 'CRM Administrator',
      SALES_MANAGER: 'Sales Manager',
      SALES_REP: 'Sales Representative',
      MARKETING_USER: 'Marketing User',
      SUPPORT_USER: 'Support User',
    };

    for (const code of Object.values(SystemRoleCode)) {
      const role = await prisma.role.upsert({
        where: { organizationId_code: { organizationId: orgId, code } },
        update: { name: roleNames[code] },
        create: {
          organizationId: orgId,
          code,
          name: roleNames[code],
          description: `Standard ${roleNames[code]} system role`,
          isSystem: true,
        },
      });
      roleIds.set(code, role.id);

      const keys = ROLE_PERMISSION_MATRIX[code];
      for (const key of keys) {
        const permId = permissionMap.get(key);
        if (permId) {
          await prisma.rolePermission.upsert({
            where: { roleId_permissionId: { roleId: role.id, permissionId: permId } },
            update: {},
            create: { roleId: role.id, permissionId: permId },
          });
        }
      }
    }
    return roleIds;
  };

  const acmeRoles = await seedRolesForOrg(acme.id);
  const globexRoles = await seedRolesForOrg(globex.id);

  // 4. Seed Users in Acme & Globex
  const upsertUser = async (
    orgId: string,
    email: string,
    firstName: string,
    lastName: string,
    jobTitle: string,
    roleId: string
  ) => {
    const user = await prisma.user.upsert({
      where: { organizationId_email: { organizationId: orgId, email } },
      update: { firstName, lastName, jobTitle },
      create: {
        organizationId: orgId,
        email,
        firstName,
        lastName,
        jobTitle,
        passwordHash: demoPasswordHash,
      },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId } },
      update: {},
      create: { userId: user.id, roleId },
    });
    return user;
  };

  const adminUser = await upsertUser(acme.id, 'admin@acme.clientsphere.local', 'Elena', 'Vance', 'VP RevOps & CRM Admin', acmeRoles.get(SystemRoleCode.CRM_ADMIN)!);
  const managerUser = await upsertUser(acme.id, 'manager@acme.clientsphere.local', 'Marcus', 'Chen', 'Regional Sales Manager', acmeRoles.get(SystemRoleCode.SALES_MANAGER)!);
  const rep1 = await upsertUser(acme.id, 'rep1@acme.clientsphere.local', 'Priya', 'Nair', 'Senior Account Executive', acmeRoles.get(SystemRoleCode.SALES_REP)!);
  const rep2 = await upsertUser(acme.id, 'rep2@acme.clientsphere.local', 'David', 'Kowalski', 'Enterprise Account Executive', acmeRoles.get(SystemRoleCode.SALES_REP)!);
  const marketingUser = await upsertUser(acme.id, 'marketing@acme.clientsphere.local', 'Sofia', 'Alvarez', 'Demand Generation Lead', acmeRoles.get(SystemRoleCode.MARKETING_USER)!);
  const supportUser = await upsertUser(acme.id, 'support@acme.clientsphere.local', 'Noah', 'Bennett', 'Customer Success Specialist', acmeRoles.get(SystemRoleCode.SUPPORT_USER)!);

  const globexAdmin = await upsertUser(globex.id, 'admin@globex.clientsphere.local', 'Victor', 'Stone', 'Globex CRM Admin', globexRoles.get(SystemRoleCode.CRM_ADMIN)!);

  // 5. Teams
  const enterprisePod = await prisma.team.upsert({
    where: { organizationId_name: { organizationId: acme.id, name: 'North America Enterprise' } },
    update: {},
    create: {
      organizationId: acme.id,
      name: 'North America Enterprise',
      description: 'Strategic multi-stakeholder enterprise pipeline team',
    },
  });

  for (const [u, isLead] of [
    [managerUser, true],
    [rep1, false],
    [rep2, false],
  ] as const) {
    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId: enterprisePod.id, userId: u.id } },
      update: { isLead },
      create: { organizationId: acme.id, teamId: enterprisePod.id, userId: u.id, isLead },
    });
  }

  // 6. Pipelines & Stages
  const enterprisePipeline = await prisma.pipeline.upsert({
    where: { organizationId_name: { organizationId: acme.id, name: 'Enterprise B2B Pipeline' } },
    update: {},
    create: {
      organizationId: acme.id,
      name: 'Enterprise B2B Pipeline',
      description: 'Standard 6-stage enterprise deal lifecycle',
      isDefault: true,
    },
  });

  const stagesSpec = [
    { name: 'Discovery', position: 1, probability: 15, isWon: false, isLost: false, color: '#64748b' },
    { name: 'Qualification', position: 2, probability: 30, isWon: false, isLost: false, color: '#3b82f6' },
    { name: 'Solution Demo', position: 3, probability: 50, isWon: false, isLost: false, color: '#6366f1' },
    { name: 'Proposal & Security Review', position: 4, probability: 75, isWon: false, isLost: false, color: '#f59e0b' },
    { name: 'Negotiation', position: 5, probability: 90, isWon: false, isLost: false, color: '#8b5cf6' },
    { name: 'Closed Won', position: 6, probability: 100, isWon: true, isLost: false, color: '#10b981' },
    { name: 'Closed Lost', position: 7, probability: 0, isWon: false, isLost: true, color: '#ef4444' },
  ];

  const stageMap = new Map<string, string>();
  for (const s of stagesSpec) {
    const stage = await prisma.pipelineStage.upsert({
      where: { pipelineId_position: { pipelineId: enterprisePipeline.id, position: s.position } },
      update: { name: s.name, probability: s.probability, isWon: s.isWon, isLost: s.isLost, color: s.color },
      create: { organizationId: acme.id, pipelineId: enterprisePipeline.id, ...s },
    });
    stageMap.set(s.name, stage.id);
  }

  // 7. Capstone Many-to-Many Scenario:
  // Contact A (Jordan Ellis) associated with Company X, Company Y, Company Z
  const existingContactsCount = await prisma.contact.count({ where: { organizationId: acme.id } });
  if (existingContactsCount === 0) {
    const companyX = await prisma.company.create({
      data: {
        organizationId: acme.id,
        ownerId: rep1.id,
        name: 'Helios Cloud Corp',
        normalizedName: 'helios cloud corp',
        domain: 'helioscloud.example.com',
        normalizedDomain: 'helioscloud.example.com',
        industry: 'Cloud Infrastructure',
        employeeCount: 850,
        annualRevenue: 145000000,
        city: 'San Francisco',
        country: 'USA',
      },
    });
    const companyY = await prisma.company.create({
      data: {
        organizationId: acme.id,
        ownerId: rep1.id,
        name: 'Helios Security Labs',
        normalizedName: 'helios security labs',
        domain: 'heliossec.example.com',
        normalizedDomain: 'heliossec.example.com',
        industry: 'Cybersecurity',
        employeeCount: 240,
        annualRevenue: 42000000,
        city: 'Austin',
        country: 'USA',
      },
    });
    const companyZ = await prisma.company.create({
      data: {
        organizationId: acme.id,
        ownerId: rep2.id,
        name: 'Aurora Fintech Ventures',
        normalizedName: 'aurora fintech ventures',
        domain: 'aurorafintech.example.com',
        normalizedDomain: 'aurorafintech.example.com',
        industry: 'Financial Services',
        employeeCount: 410,
        annualRevenue: 78000000,
        city: 'New York',
        country: 'USA',
      },
    });

    const contactA = await prisma.contact.create({
      data: {
        organizationId: acme.id,
        ownerId: rep1.id,
        firstName: 'Jordan',
        lastName: 'Ellis',
        email: 'jordan.ellis@helioscloud.example.com',
        normalizedEmail: 'jordan.ellis@helioscloud.example.com',
        phone: '+14155550101',
        normalizedPhone: '+14155550101',
        jobTitle: 'Chief Information Officer & Board Advisor',
        department: 'Executive',
      },
    });

    const contactB = await prisma.contact.create({
      data: {
        organizationId: acme.id,
        ownerId: rep2.id,
        firstName: 'Hannah',
        lastName: 'Morales',
        email: 'hannah.morales@aurorafintech.example.com',
        normalizedEmail: 'hannah.morales@aurorafintech.example.com',
        phone: '+12125550188',
        normalizedPhone: '+12125550188',
        jobTitle: 'VP of Platform Engineering',
        department: 'Engineering',
      },
    });

    // Contact A belongs to Company X, Company Y, and Company Z
    await prisma.contactCompany.createMany({
      data: [
        { organizationId: acme.id, contactId: contactA.id, companyId: companyX.id, role: 'CIO', title: 'Chief Information Officer', isPrimary: true },
        { organizationId: acme.id, contactId: contactA.id, companyId: companyY.id, role: 'Executive Sponsor', title: 'Board Advisor', isPrimary: false },
        { organizationId: acme.id, contactId: contactA.id, companyId: companyZ.id, role: 'Technical Advisor', title: 'Advisory Board Member', isPrimary: false },
        { organizationId: acme.id, contactId: contactB.id, companyId: companyZ.id, role: 'Decision Maker', title: 'VP Platform Engineering', isPrimary: true },
      ],
    });

    // Opportunity A with collaborative team: Rep 1, Rep 2, Sales Manager
    const oppA = await prisma.opportunity.create({
      data: {
        organizationId: acme.id,
        ownerId: rep1.id,
        pipelineId: enterprisePipeline.id,
        stageId: stageMap.get('Proposal & Security Review')!,
        name: 'Helios Multi-Entity CRM Consolidation',
        description: 'Enterprise-wide CRM and workflow automation rollout across Helios Cloud & Security Labs.',
        amount: 240000,
        probability: 75,
        status: OpportunityStatus.OPEN,
        expectedCloseDate: new Date(Date.now() + 21 * 86400000),
        source: 'Executive Referral',
      },
    });

    const oppB = await prisma.opportunity.create({
      data: {
        organizationId: acme.id,
        ownerId: rep2.id,
        pipelineId: enterprisePipeline.id,
        stageId: stageMap.get('Solution Demo')!,
        name: 'Aurora Fintech Compliance Automation Suite',
        amount: 135000,
        probability: 50,
        status: OpportunityStatus.OPEN,
        expectedCloseDate: new Date(Date.now() + 35 * 86400000),
        source: 'Inbound Demo Request',
      },
    });

    const oppWon = await prisma.opportunity.create({
      data: {
        organizationId: acme.id,
        ownerId: rep1.id,
        pipelineId: enterprisePipeline.id,
        stageId: stageMap.get('Closed Won')!,
        name: 'Helios Security Labs Phase 1 Expansion',
        amount: 95000,
        probability: 100,
        status: OpportunityStatus.WON,
        closedAt: new Date(Date.now() - 10 * 86400000),
        expectedCloseDate: new Date(Date.now() - 12 * 86400000),
        source: 'Existing Customer Expansion',
      },
    });

    await prisma.opportunityContact.createMany({
      data: [
        { organizationId: acme.id, opportunityId: oppA.id, contactId: contactA.id, role: 'Economic Buyer', isPrimary: true },
        { organizationId: acme.id, opportunityId: oppB.id, contactId: contactB.id, role: 'Champion', isPrimary: true },
        { organizationId: acme.id, opportunityId: oppB.id, contactId: contactA.id, role: 'Advisor', isPrimary: false },
      ],
    });

    await prisma.opportunityCompany.createMany({
      data: [
        { organizationId: acme.id, opportunityId: oppA.id, companyId: companyX.id, isPrimary: true },
        { organizationId: acme.id, opportunityId: oppA.id, companyId: companyY.id, isPrimary: false },
        { organizationId: acme.id, opportunityId: oppB.id, companyId: companyZ.id, isPrimary: true },
        { organizationId: acme.id, opportunityId: oppWon.id, companyId: companyY.id, isPrimary: true },
      ],
    });

    await prisma.opportunityTeamMember.createMany({
      data: [
        { organizationId: acme.id, opportunityId: oppA.id, userId: rep1.id, teamRole: OpportunityTeamRole.LEAD_REP, accessLevel: ShareAccessLevel.WRITE },
        { organizationId: acme.id, opportunityId: oppA.id, userId: rep2.id, teamRole: OpportunityTeamRole.CO_OWNER, accessLevel: ShareAccessLevel.WRITE },
        { organizationId: acme.id, opportunityId: oppA.id, userId: managerUser.id, teamRole: OpportunityTeamRole.SALES_MANAGER, accessLevel: ShareAccessLevel.WRITE },
        { organizationId: acme.id, opportunityId: oppB.id, userId: rep2.id, teamRole: OpportunityTeamRole.LEAD_REP, accessLevel: ShareAccessLevel.WRITE },
        { organizationId: acme.id, opportunityId: oppB.id, userId: managerUser.id, teamRole: OpportunityTeamRole.SALES_MANAGER, accessLevel: ShareAccessLevel.READ },
      ],
    });

    // Leads
    const lead1 = await prisma.lead.create({
      data: {
        organizationId: acme.id,
        ownerId: rep1.id,
        firstName: 'Liam',
        lastName: 'OConnor',
        email: 'liam.oconnor@veridianbio.example.com',
        normalizedEmail: 'liam.oconnor@veridianbio.example.com',
        phone: '+16175550142',
        normalizedPhone: '+16175550142',
        companyName: 'Veridian BioSystems',
        jobTitle: 'VP of Commercial Operations',
        industry: 'Biotechnology',
        companySize: '501-1000',
        source: 'WEBINAR',
        status: LeadStatus.QUALIFIED,
        score: 86,
        scoreCategory: 'HOT',
      },
    });

    const lead2 = await prisma.lead.create({
      data: {
        organizationId: acme.id,
        ownerId: rep2.id,
        firstName: 'Amara',
        lastName: 'Okafor',
        email: 'amara.okafor@nimbuslogistics.example.com',
        normalizedEmail: 'amara.okafor@nimbuslogistics.example.com',
        phone: '+13125550199',
        normalizedPhone: '+13125550199',
        companyName: 'Nimbus Global Logistics',
        jobTitle: 'Director of Revenue Systems',
        industry: 'Logistics',
        companySize: '201-500',
        source: 'WEBSITE_FORM',
        status: LeadStatus.CONTACTED,
        score: 72,
        scoreCategory: 'WARM',
      },
    });

    await prisma.leadScore.createMany({
      data: [
        {
          organizationId: acme.id,
          leadId: lead1.id,
          score: 86,
          category: 'HOT',
          factors: [
            { factor: 'job_title', points: 25, reason: 'VP-level commercial decision maker' },
            { factor: 'company_size', points: 22, reason: 'Mid-enterprise band 501-1000' },
            { factor: 'email_validity', points: 15, reason: 'Verified corporate domain' },
            { factor: 'source', points: 14, reason: 'High-intent webinar attendee' },
            { factor: 'engagement', points: 10, reason: 'Active qualification stage' },
          ],
          explanation: 'High-intent VP buyer at a 501-1000 employee biotech firm with verified corporate email.',
        },
        {
          organizationId: acme.id,
          leadId: lead2.id,
          score: 72,
          category: 'WARM',
          factors: [
            { factor: 'job_title', points: 20, reason: 'Director-level buyer' },
            { factor: 'company_size', points: 17, reason: '201-500 employees' },
            { factor: 'email_validity', points: 15, reason: 'Verified corporate domain' },
            { factor: 'source', points: 20, reason: 'Inbound website demo form' },
          ],
          explanation: 'Inbound Director-level prospect with strong website form intent.',
        },
      ],
    });

    // Activities & Tasks
    const callActivity = await prisma.activity.create({
      data: {
        organizationId: acme.id,
        actorId: rep1.id,
        type: ActivityType.CALL,
        subject: 'Executive Architecture Discovery Call with Jordan Ellis',
        description: 'Reviewed multi-entity reporting and SSO requirements across Helios entities.',
        completedAt: new Date(Date.now() - 86400000),
      },
    });
    await prisma.activityAssociation.create({
      data: {
        organizationId: acme.id,
        activityId: callActivity.id,
        contactId: contactA.id,
        companyId: companyX.id,
        opportunityId: oppA.id,
      },
    });
    await prisma.call.create({
      data: {
        organizationId: acme.id,
        activityId: callActivity.id,
        fromNumber: '+18005550100',
        toNumber: '+14155550101',
        durationSeconds: 1840,
        summary: 'Strong technical alignment; security questionnaire requested.',
      },
    });

    const taskActivity = await prisma.activity.create({
      data: {
        organizationId: acme.id,
        actorId: rep1.id,
        type: ActivityType.TASK,
        subject: 'Deliver SOC-2 security packet & pricing schedule',
      },
    });
    await prisma.activityAssociation.create({
      data: {
        organizationId: acme.id,
        activityId: taskActivity.id,
        opportunityId: oppA.id,
        contactId: contactA.id,
      },
    });
    await prisma.task.create({
      data: {
        organizationId: acme.id,
        activityId: taskActivity.id,
        assigneeId: rep1.id,
        creatorId: managerUser.id,
        title: 'Deliver SOC-2 security packet & pricing schedule',
        priority: TaskPriority.HIGH,
        status: TaskStatus.IN_PROGRESS,
        dueAt: new Date(Date.now() + 2 * 86400000),
      },
    });

    // Consent Records
    await prisma.consentRecord.createMany({
      data: [
        { organizationId: acme.id, leadId: lead1.id, email: lead1.email, channel: ConsentChannel.EMAIL, status: ConsentStatus.GRANTED, source: 'WEBINAR_REGISTRATION' },
        { organizationId: acme.id, contactId: contactA.id, email: contactA.email, channel: ConsentChannel.EMAIL, status: ConsentStatus.GRANTED, source: 'CONTRACT_OPT_IN' },
      ],
    });
  }

  // 8. Globex isolated seed record (for tenant isolation verification)
  const globexLeadCount = await prisma.lead.count({ where: { organizationId: globex.id } });
  if (globexLeadCount === 0) {
    await prisma.lead.create({
      data: {
        organizationId: globex.id,
        ownerId: globexAdmin.id,
        firstName: 'Confidential',
        lastName: 'GlobexLead',
        email: 'secret@globex.example.com',
        normalizedEmail: 'secret@globex.example.com',
        companyName: 'Globex Secret Subsidiary',
        source: 'PARTNER',
        status: LeadStatus.QUALIFIED,
        score: 91,
        scoreCategory: 'HOT',
      },
    });
  }

  // 9. Forecast Period & Sales Target
  const q4Period = await prisma.forecastPeriod.upsert({
    where: { organizationId_name: { organizationId: acme.id, name: '2026-Q4' } },
    update: {},
    create: {
      organizationId: acme.id,
      name: '2026-Q4',
      startDate: new Date('2026-10-01T00:00:00Z'),
      endDate: new Date('2026-12-31T23:59:59Z'),
    },
  });
  const targetExists = await prisma.salesTarget.findFirst({ where: { organizationId: acme.id, forecastPeriodId: q4Period.id } });
  if (!targetExists) {
    await prisma.salesTarget.create({
      data: {
        organizationId: acme.id,
        forecastPeriodId: q4Period.id,
        teamId: enterprisePod.id,
        targetAmount: 500000,
      },
    });
  }

  // 10. Sandbox Integrations & Email Templates
  for (const integ of [
    { type: IntegrationType.EMAIL_SANDBOX, name: 'ClientSphere Sandbox SMTP' },
    { type: IntegrationType.CALENDAR_SANDBOX, name: 'ClientSphere Sandbox Calendar' },
    { type: IntegrationType.TELEPHONY_MOCK, name: 'ClientSphere Telephony Webhook Simulator' },
    { type: IntegrationType.LEAD_CAPTURE_WEBHOOK, name: 'Inbound Lead Capture Webhook' },
  ]) {
    await prisma.integration.upsert({
      where: { organizationId_type: { organizationId: acme.id, type: integ.type } },
      update: {},
      create: {
        organizationId: acme.id,
        type: integ.type,
        name: integ.name,
        isSandbox: true,
        config: { sandboxNotice: 'Synthetic sandbox adapter — no external third-party provider connected.' },
        lastHealthAt: new Date(),
      },
    });
  }

  await prisma.emailTemplate.upsert({
    where: { organizationId_name: { organizationId: acme.id, name: 'Welcome High-Score Lead' } },
    update: {},
    create: {
      organizationId: acme.id,
      name: 'Welcome High-Score Lead',
      subject: 'Welcome to {{company}}, {{firstName}}',
      bodyText: 'Hi {{firstName}}, thanks for connecting with our enterprise team. Let us schedule a walkthrough.',
      variables: ['firstName', 'company'],
    },
  });

  // 11. Sample Automation Rule (High-Score Lead Follow-Up)
  const existingRule = await prisma.automationRule.findFirst({
    where: { organizationId: acme.id, name: 'Auto-Task for Hot Inbound Leads' },
  });
  if (!existingRule) {
    await prisma.automationRule.create({
      data: {
        organizationId: acme.id,
        createdById: adminUser.id,
        name: 'Auto-Task for Hot Inbound Leads',
        description: 'Creates a high-priority follow-up task and notification whenever a lead scores >= 80.',
        isActive: true,
        delaySeconds: 0,
        maxDepth: 3,
        triggers: {
          create: {
            organizationId: acme.id,
            eventType: AutomationTriggerType.LEAD_CREATED,
          },
        },
        conditions: {
          create: {
            organizationId: acme.id,
            field: 'score',
            operator: 'gte',
            value: 80,
          },
        },
        actions: {
          create: [
            {
              organizationId: acme.id,
              actionType: 'CREATE_TASK',
              position: 1,
              config: { title: 'Follow up with hot lead within 2 hours', priority: 'HIGH', dueInHours: 2 },
            },
            {
              organizationId: acme.id,
              actionType: 'NOTIFY_USER',
              position: 2,
              config: { title: 'Hot Lead Alert', message: 'A high-scoring lead has been assigned to you.' },
            },
          ],
        },
      },
    });
  }

  // Ensure marketing & support users referenced cleanly
  void marketingUser;
  void supportUser;

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
