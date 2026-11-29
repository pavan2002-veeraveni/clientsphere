import { Router, type Request, type Response } from 'express';
import {
  ActivityType,
  CallDirection,
  CallStatus,
  ConsentChannel,
  ConsentStatus,
  IntegrationType,
  LeadStatus,
  Prisma,
} from '@prisma/client';
import { normalizeEmail, normalizePhone } from '@clientsphere/validation';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { verifyHmacSignature } from '../../utils/crypto.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';
import { dispatchAutomationEvent } from '../automation/routes.js';

export const integrationsRouter = Router();

// --- Public/Webhook Endpoints (API Key or HMAC Signature authenticated) ---

integrationsRouter.post(
  '/webhooks/lead-capture',
  validate({
    body: z.object({
      organizationSlug: z.string().min(2),
      idempotencyKey: z.string().min(4),
      firstName: z.string().min(1),
      lastName: z.string().min(1),
      email: z.string().email(),
      phone: z.string().optional(),
      companyName: z.string().optional(),
      jobTitle: z.string().optional(),
      consentEmail: z.boolean().default(false),
    }),
  }),
  async (req: Request, res: Response) => {
    const apiKey = req.header('x-api-key');
    if (!apiKey || apiKey !== env.LEAD_CAPTURE_API_KEY) {
      throw new UnauthorizedError('Invalid lead capture API key');
    }

    const org = await prisma.organization.findUnique({ where: { slug: req.body.organizationSlug } });
    if (!org) throw new NotFoundError('Organization');

    const existingWebhook = await prisma.webhookEvent.findUnique({
      where: {
        organizationId_source_idempotencyKey: {
          organizationId: org.id,
          source: 'LEAD_CAPTURE',
          idempotencyKey: req.body.idempotencyKey,
        },
      },
    });
    if (existingWebhook) {
      sendSuccess(res, 'Duplicate webhook ignored idempotently', {
        idempotentReplay: true,
        webhookEventId: existingWebhook.id,
      });
      return;
    }

    const defaultOwner = await prisma.user.findFirst({
      where: { organizationId: org.id, status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });
    if (!defaultOwner) throw new NotFoundError('Active organization owner');

    const normEmail = normalizeEmail(req.body.email);
    const normPhone = normalizePhone(req.body.phone);

    const created = await prisma.$transaction(async (tx) => {
      const event = await tx.webhookEvent.create({
        data: {
          organizationId: org.id,
          source: 'LEAD_CAPTURE',
          eventType: 'LEAD_SUBMITTED',
          idempotencyKey: req.body.idempotencyKey,
          signatureValid: true,
          payload: req.body as Prisma.InputJsonValue,
          status: 'PROCESSED',
          processedAt: new Date(),
        },
      });

      const lead = await tx.lead.create({
        data: {
          organizationId: org.id,
          ownerId: defaultOwner.id,
          firstName: req.body.firstName,
          lastName: req.body.lastName,
          email: normEmail,
          normalizedEmail: normEmail,
          phone: req.body.phone || null,
          normalizedPhone: normPhone,
          companyName: req.body.companyName || null,
          jobTitle: req.body.jobTitle || null,
          source: 'LEAD_CAPTURE_WEBHOOK',
          status: LeadStatus.NEW,
        },
      });

      if (req.body.consentEmail) {
        await tx.consentRecord.create({
          data: {
            organizationId: org.id,
            leadId: lead.id,
            email: normEmail,
            channel: ConsentChannel.EMAIL,
            status: ConsentStatus.GRANTED,
            source: 'LEAD_CAPTURE_API',
          },
        });
      }

      return { event, lead };
    });

    void dispatchAutomationEvent({
      organizationId: org.id,
      eventType: 'LEAD_CREATED',
      entityType: 'LEAD',
      entityId: created.lead.id,
      actorId: defaultOwner.id,
      data: created.lead as unknown as Record<string, unknown>,
    });

    sendSuccess(res, 'Lead captured via webhook', created, 201);
  }
);

integrationsRouter.post(
  '/webhooks/telephony',
  validate({
    body: z.object({
      organizationSlug: z.string().min(2),
      externalCallId: z.string().min(3),
      direction: z.enum(['INBOUND', 'OUTBOUND']).default('OUTBOUND'),
      status: z.enum(['RINGING', 'CONNECTED', 'COMPLETED', 'MISSED', 'VOICEMAIL', 'FAILED']).default('COMPLETED'),
      fromNumber: z.string(),
      toNumber: z.string(),
      durationSeconds: z.number().int().min(0).default(0),
      summary: z.string().optional(),
      contactId: z.string().optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const sig = req.header('x-webhook-signature');
    const rawPayload = JSON.stringify(req.body);
    if (!verifyHmacSignature(rawPayload, sig, env.WEBHOOK_SIGNING_SECRET)) {
      throw new UnauthorizedError('Invalid telephony webhook HMAC signature');
    }

    const org = await prisma.organization.findUnique({ where: { slug: req.body.organizationSlug } });
    if (!org) throw new NotFoundError('Organization');

    const actor = await prisma.user.findFirst({
      where: { organizationId: org.id, status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });
    if (!actor) throw new NotFoundError('Actor user');

    const result = await prisma.$transaction(async (tx) => {
      const webhook = await tx.webhookEvent.upsert({
        where: {
          organizationId_source_idempotencyKey: {
            organizationId: org.id,
            source: 'TELEPHONY_MOCK',
            idempotencyKey: req.body.externalCallId,
          },
        },
        update: {},
        create: {
          organizationId: org.id,
          source: 'TELEPHONY_MOCK',
          eventType: 'CALL_EVENT',
          idempotencyKey: req.body.externalCallId,
          signatureValid: true,
          payload: req.body as Prisma.InputJsonValue,
          status: 'PROCESSED',
          processedAt: new Date(),
        },
      });

      const act = await tx.activity.create({
        data: {
          organizationId: org.id,
          actorId: actor.id,
          type: ActivityType.CALL,
          subject: `Telephony (${req.body.direction}): ${req.body.fromNumber} -> ${req.body.toNumber}`,
          description: req.body.summary || 'Simulated telephony call webhook event',
          completedAt: new Date(),
        },
      });

      const call = await tx.call.create({
        data: {
          organizationId: org.id,
          activityId: act.id,
          direction: req.body.direction as CallDirection,
          status: req.body.status as CallStatus,
          fromNumber: req.body.fromNumber,
          toNumber: req.body.toNumber,
          durationSeconds: req.body.durationSeconds,
          externalCallId: req.body.externalCallId,
          summary: req.body.summary || null,
        },
      });

      if (req.body.contactId) {
        await tx.activityAssociation.create({
          data: { organizationId: org.id, activityId: act.id, contactId: req.body.contactId },
        });
      }

      return { webhook, call };
    });

    sendSuccess(res, 'Telephony webhook processed (Mock)', result, 201);
  }
);

// --- Authenticated Integration Management & Sandbox Actions ---
integrationsRouter.use(authenticate, resolveTenant);

integrationsRouter.get('/', requirePermission('integrations', 'read'), async (req: Request, res: Response) => {
  const orgId = req.auth!.organizationId;
  const [integrations, templates, recentEvents, calendarEvents] = await Promise.all([
    prisma.integration.findMany({ where: { organizationId: orgId }, orderBy: { type: 'asc' } }),
    prisma.emailTemplate.findMany({ where: { organizationId: orgId } }),
    prisma.integrationEvent.findMany({
      where: { organizationId: orgId },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
    prisma.calendarEvent.findMany({
      where: { organizationId: orgId },
      orderBy: { startAt: 'desc' },
      take: 20,
    }),
  ]);

  sendSuccess(res, 'Integrations status retrieved', {
    sandboxDisclaimer: 'All email, calendar, and telephony integrations operate in Sandbox / Mock mode with synthetic data.',
    integrations,
    templates,
    recentEvents,
    calendarEvents,
  });
});

integrationsRouter.post(
  '/email/send',
  requirePermission('integrations', 'manage'),
  validate({
    body: z.object({
      toAddress: z.string().email(),
      subject: z.string().min(1),
      bodyText: z.string().min(1),
      leadId: z.string().optional(),
      contactId: z.string().optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const normEmail = normalizeEmail(req.body.toAddress);

    // Enforce explicit consent check when a REVOKED record exists
    const revoked = await prisma.consentRecord.findFirst({
      where: {
        organizationId: orgId,
        email: normEmail,
        channel: ConsentChannel.EMAIL,
        status: ConsentStatus.REVOKED,
      },
      orderBy: { recordedAt: 'desc' },
    });
    if (revoked) {
      throw new ForbiddenError('Cannot send email: recipient has revoked EMAIL consent');
    }

    const emailInteg = await prisma.integration.findUnique({
      where: { organizationId_type: { organizationId: orgId, type: IntegrationType.EMAIL_SANDBOX } },
    });

    const sent = await prisma.$transaction(async (tx) => {
      const act = await tx.activity.create({
        data: {
          organizationId: orgId,
          actorId: req.auth!.userId,
          type: ActivityType.EMAIL,
          subject: `[Sandbox] ${req.body.subject}`,
          description: req.body.bodyText,
          completedAt: new Date(),
        },
      });
      if (req.body.leadId || req.body.contactId) {
        await tx.activityAssociation.create({
          data: {
            organizationId: orgId,
            activityId: act.id,
            leadId: req.body.leadId || null,
            contactId: req.body.contactId || null,
          },
        });
      }

      const email = await tx.email.create({
        data: {
          organizationId: orgId,
          activityId: act.id,
          fromAddress: req.auth!.email,
          toAddress: req.body.toAddress,
          subject: req.body.subject,
          bodyText: req.body.bodyText,
          status: 'DELIVERED',
          isSandbox: true,
          sentAt: new Date(),
        },
      });

      if (emailInteg) {
        await tx.integrationEvent.create({
          data: {
            organizationId: orgId,
            integrationId: emailInteg.id,
            eventType: 'EMAIL_SANDBOX_SENT',
            status: 'DELIVERED',
            payload: { toAddress: req.body.toAddress, subject: req.body.subject },
            response: { sandbox: true, messageId: email.id },
          },
        });
      }
      return email;
    });

    sendSuccess(res, 'Sandbox email delivered', sent, 201);
  }
);

integrationsRouter.post(
  '/calendar/events',
  requirePermission('integrations', 'manage'),
  validate({
    body: z.object({
      title: z.string().min(2),
      description: z.string().optional(),
      startAt: z.string(),
      endAt: z.string(),
      location: z.string().optional(),
      contactId: z.string().optional(),
      opportunityId: z.string().optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const event = await prisma.calendarEvent.create({
      data: {
        organizationId: orgId,
        organizerId: req.auth!.userId,
        contactId: req.body.contactId || null,
        opportunityId: req.body.opportunityId || null,
        title: req.body.title,
        description: req.body.description || null,
        startAt: new Date(req.body.startAt),
        endAt: new Date(req.body.endAt),
        location: req.body.location || 'Virtual Sandbox Room',
        isSandbox: true,
      },
    });
    sendSuccess(res, 'Sandbox calendar event scheduled', event, 201);
  }
);

integrationsRouter.get('/consent', requirePermission('integrations', 'read'), async (req: Request, res: Response) => {
  const records = await prisma.consentRecord.findMany({
    where: { organizationId: req.auth!.organizationId },
    orderBy: { recordedAt: 'desc' },
    take: 100,
  });
  sendSuccess(res, 'Consent records retrieved', records);
});

integrationsRouter.post(
  '/consent',
  requirePermission('integrations', 'manage'),
  validate({
    body: z.object({
      email: z.string().email().optional(),
      leadId: z.string().optional(),
      contactId: z.string().optional(),
      channel: z.enum(['EMAIL', 'PHONE', 'SMS', 'MARKETING']),
      status: z.enum(['GRANTED', 'REVOKED', 'PENDING']),
      source: z.string().min(1),
    }),
  }),
  async (req: Request, res: Response) => {
    const record = await prisma.consentRecord.create({
      data: {
        organizationId: req.auth!.organizationId,
        email: normalizeEmail(req.body.email),
        leadId: req.body.leadId || null,
        contactId: req.body.contactId || null,
        channel: req.body.channel as ConsentChannel,
        status: req.body.status as ConsentStatus,
        source: req.body.source,
      },
    });
    await recordAudit({
      organizationId: req.auth!.organizationId,
      actorId: req.auth!.userId,
      action: 'CONSENT_RECORDED',
      resourceType: 'CONSENT_RECORD',
      resourceId: record.id,
      requestId: req.requestId,
      changes: { channel: req.body.channel, status: req.body.status },
    });
    sendSuccess(res, 'Consent preference persisted', record, 201);
  }
);

integrationsRouter.post(
  '/templates',
  requirePermission('integrations', 'manage'),
  validate({
    body: z.object({
      name: z.string().min(2).max(120),
      subject: z.string().min(1).max(200),
      bodyText: z.string().min(1).max(5000),
      variables: z.array(z.string()).default([]),
    }),
  }),
  async (req: Request, res: Response) => {
    const template = await prisma.emailTemplate.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: req.body.name,
        subject: req.body.subject,
        bodyText: req.body.bodyText,
        variables: req.body.variables,
      },
    });
    sendSuccess(res, 'Email template created', template, 201);
  }
);

integrationsRouter.post(
  '/telephony/simulate',
  requirePermission('integrations', 'manage'),
  validate({
    body: z.object({
      direction: z.enum(['INBOUND', 'OUTBOUND']).default('OUTBOUND'),
      toNumber: z.string().min(3).default('+14155550101'),
      durationSeconds: z.coerce.number().int().min(0).default(240),
      summary: z.string().default('Simulated sandbox call log'),
      contactId: z.string().optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const result = await prisma.$transaction(async (tx) => {
      const act = await tx.activity.create({
        data: {
          organizationId: orgId,
          actorId: req.auth!.userId,
          type: ActivityType.CALL,
          subject: `[Mock Telephony] ${req.body.direction} call to ${req.body.toNumber}`,
          description: req.body.summary,
          completedAt: new Date(),
        },
      });
      if (req.body.contactId) {
        await tx.activityAssociation.create({
          data: { organizationId: orgId, activityId: act.id, contactId: req.body.contactId },
        });
      }
      const call = await tx.call.create({
        data: {
          organizationId: orgId,
          activityId: act.id,
          direction: req.body.direction as CallDirection,
          status: CallStatus.COMPLETED,
          fromNumber: '+18005550100',
          toNumber: req.body.toNumber,
          durationSeconds: req.body.durationSeconds,
          externalCallId: `mock-call-${Date.now()}`,
          summary: req.body.summary,
        },
      });
      return { activity: act, call };
    });
    sendSuccess(res, 'Telephony mock call recorded', result, 201);
  }
);
