import { z } from 'zod';

export function normalizeEmail(email?: string | null): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizePhone(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  return hasPlus ? `+${digits}` : digits;
}

export function normalizeCompanyName(name?: string | null): string {
  return (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\b(inc|corp|corporation|llc|ltd|limited|co|gmbh)\b\.?/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeDomain(domain?: string | null): string | null {
  if (!domain) return null;
  const cleaned = domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    ?.trim();
  return cleaned && cleaned.length > 0 ? cleaned : null;
}

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  sortBy: z.string().trim().max(60).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  organizationSlug: z.string().trim().min(2).max(64).optional(),
});

export const registerOrgSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  organizationSlug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Slug may contain only lowercase letters, numbers, and hyphens'),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email(),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128)
    .regex(/[A-Z]/, 'Must contain an uppercase letter')
    .regex(/[0-9]/, 'Must contain a number'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
  organizationSlug: z.string().trim().min(2).max(64).optional(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(16),
  newPassword: z.string().min(10).max(128),
});

export const createLeadSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  companyName: z.string().trim().max(150).optional().or(z.literal('')),
  jobTitle: z.string().trim().max(120).optional().or(z.literal('')),
  industry: z.string().trim().max(100).optional().or(z.literal('')),
  companySize: z.string().trim().max(50).optional().or(z.literal('')),
  source: z.string().trim().min(1).max(60).default('MANUAL'),
  status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'UNQUALIFIED', 'CONVERTED', 'LOST']).optional(),
  notes: z.string().max(4000).optional(),
  ownerId: z.string().optional(),
});

export const updateLeadSchema = createLeadSchema.partial().extend({
  version: z.number().int().positive().optional(),
});

export const assignLeadSchema = z.object({
  ownerId: z.string().min(1),
  version: z.number().int().positive().optional(),
});

export const convertLeadSchema = z.object({
  createOpportunity: z.boolean().default(true),
  opportunityName: z.string().trim().min(2).max(150).optional(),
  opportunityAmount: z.coerce.number().min(0).default(25000),
  pipelineId: z.string().optional(),
  stageId: z.string().optional(),
  expectedCloseDate: z.string().datetime().optional(),
});

export const createContactSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  jobTitle: z.string().trim().max(120).optional().or(z.literal('')),
  department: z.string().trim().max(100).optional().or(z.literal('')),
  linkedinUrl: z.string().url().optional().or(z.literal('')),
  companyIds: z.array(z.string()).optional(),
});

export const updateContactSchema = createContactSchema.partial().extend({
  version: z.number().int().positive().optional(),
});

export const associateContactCompanySchema = z.object({
  companyId: z.string().min(1),
  role: z.string().trim().max(80).optional(),
  title: z.string().trim().max(120).optional(),
  isPrimary: z.boolean().default(false),
});

export const createCompanySchema = z.object({
  name: z.string().trim().min(1).max(160),
  domain: z.string().trim().max(160).optional().or(z.literal('')),
  industry: z.string().trim().max(100).optional().or(z.literal('')),
  employeeCount: z.coerce.number().int().min(1).optional(),
  annualRevenue: z.coerce.number().min(0).optional(),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  city: z.string().trim().max(100).optional().or(z.literal('')),
  country: z.string().trim().max(100).optional().or(z.literal('')),
  website: z.string().trim().max(250).optional().or(z.literal('')),
});

export const updateCompanySchema = createCompanySchema.partial().extend({
  version: z.number().int().positive().optional(),
});

export const createOpportunitySchema = z.object({
  name: z.string().trim().min(2).max(180),
  description: z.string().max(4000).optional(),
  pipelineId: z.string().min(1),
  stageId: z.string().min(1),
  amount: z.coerce.number().min(0),
  currency: z.string().length(3).default('USD'),
  probability: z.coerce.number().int().min(0).max(100).optional(),
  expectedCloseDate: z.string().optional(),
  source: z.string().trim().max(80).optional(),
  contactIds: z.array(z.string()).optional(),
  companyIds: z.array(z.string()).optional(),
});

export const updateOpportunitySchema = createOpportunitySchema.partial().extend({
  status: z.enum(['OPEN', 'WON', 'LOST']).optional(),
  lossReason: z.string().max(500).optional(),
  version: z.number().int().positive().optional(),
});

export const moveOpportunityStageSchema = z.object({
  stageId: z.string().min(1),
  lossReason: z.string().max(500).optional(),
  version: z.number().int().positive().optional(),
});

export const opportunityTeamMemberSchema = z.object({
  userId: z.string().min(1),
  teamRole: z
    .enum(['LEAD_REP', 'CO_OWNER', 'SALES_MANAGER', 'SOLUTIONS_ENGINEER', 'EXECUTIVE_SPONSOR'])
    .default('CO_OWNER'),
  accessLevel: z.enum(['READ', 'WRITE']).default('WRITE'),
});

export const createPipelineSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(500).optional(),
  isDefault: z.boolean().default(false),
  stages: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        position: z.number().int().min(1),
        probability: z.number().int().min(0).max(100),
        isWon: z.boolean().default(false),
        isLost: z.boolean().default(false),
        color: z.string().default('#2563eb'),
      })
    )
    .min(2),
});

export const createActivitySchema = z.object({
  type: z.enum(['CALL', 'EMAIL', 'MEETING', 'NOTE', 'TASK', 'SYSTEM']),
  subject: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional(),
  occurredAt: z.string().datetime().optional(),
  leadId: z.string().optional(),
  contactId: z.string().optional(),
  companyId: z.string().optional(),
  opportunityId: z.string().optional(),
  call: z
    .object({
      direction: z.enum(['INBOUND', 'OUTBOUND']).default('OUTBOUND'),
      status: z.enum(['RINGING', 'CONNECTED', 'COMPLETED', 'MISSED', 'VOICEMAIL', 'FAILED']).default('COMPLETED'),
      fromNumber: z.string().optional(),
      toNumber: z.string().optional(),
      durationSeconds: z.number().int().min(0).default(0),
      summary: z.string().optional(),
    })
    .optional(),
  email: z
    .object({
      toAddress: z.string().trim().email(),
      subject: z.string().min(1),
      bodyText: z.string().min(1),
    })
    .optional(),
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000).optional(),
  assigneeId: z.string().min(1).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  status: z.enum(['TODO', 'IN_PROGRESS', 'WAITING', 'COMPLETED', 'CANCELLED']).default('TODO'),
  dueAt: z.string().optional(),
  leadId: z.string().optional(),
  contactId: z.string().optional(),
  companyId: z.string().optional(),
  opportunityId: z.string().optional(),
});

export const updateTaskSchema = createTaskSchema.partial();

export const createAutomationRuleSchema = z.object({
  name: z.string().trim().min(2).max(150),
  description: z.string().max(1000).optional(),
  isActive: z.boolean().default(true),
  delaySeconds: z.coerce.number().int().min(0).max(2592000).default(0),
  maxDepth: z.coerce.number().int().min(1).max(5).default(3),
  triggers: z
    .array(
      z.object({
        eventType: z.enum([
          'LEAD_CREATED',
          'LEAD_UPDATED',
          'LEAD_ASSIGNED',
          'LEAD_STATUS_CHANGED',
          'OPPORTUNITY_CREATED',
          'OPPORTUNITY_STAGE_CHANGED',
          'TASK_OVERDUE',
          'ACTIVITY_COMPLETED',
          'IMPORT_COMPLETED',
        ]),
        config: z.record(z.unknown()).default({}),
      })
    )
    .min(1),
  conditions: z
    .array(
      z.object({
        field: z.string().min(1),
        operator: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'in']),
        value: z.unknown(),
        logicalGroup: z.enum(['AND', 'OR']).default('AND'),
      })
    )
    .default([]),
  actions: z
    .array(
      z.object({
        actionType: z.enum([
          'ASSIGN_LEAD',
          'CREATE_TASK',
          'SEND_SANDBOX_EMAIL',
          'SCHEDULE_FOLLOW_UP',
          'UPDATE_FIELD',
          'NOTIFY_USER',
          'TRIGGER_WORKFLOW',
        ]),
        position: z.number().int().min(0).default(0),
        config: z.record(z.unknown()).default({}),
      })
    )
    .min(1),
});
