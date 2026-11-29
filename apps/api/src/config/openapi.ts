export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'ClientSphere Enterprise CRM API',
    version: '1.0.0',
    description:
      'Multi-tenant Enterprise CRM, Sales Pipeline, Workflow Automation, Analytics & Integration REST API.',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      apiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/auth/login': { post: { tags: ['Auth'], summary: 'Authenticate user and issue JWT + refresh cookie' } },
    '/auth/register-organization': { post: { tags: ['Auth'], summary: 'Onboard new tenant organization + CRM Admin' } },
    '/auth/refresh': { post: { tags: ['Auth'], summary: 'Rotate refresh token with reuse theft detection' } },
    '/auth/logout': { post: { tags: ['Auth'], summary: 'Revoke session and clear refresh cookie' } },
    '/auth/forgot-password': { post: { tags: ['Auth'], summary: 'Generate password reset token' } },
    '/auth/reset-password': { post: { tags: ['Auth'], summary: 'Complete password reset' } },
    '/auth/me': { get: { tags: ['Auth'], summary: 'Return current authenticated profile, roles & permissions' } },
    '/leads': {
      get: { tags: ['Leads'], summary: 'List tenant leads with pagination, filtering & sorting' },
      post: { tags: ['Leads'], summary: 'Create lead with scoring & automation dispatch' },
    },
    '/leads/{id}': {
      get: { tags: ['Leads'], summary: 'Get lead profile & score explanation' },
      patch: { tags: ['Leads'], summary: 'Update lead with optimistic concurrency version check' },
      delete: { tags: ['Leads'], summary: 'Soft-delete lead' },
    },
    '/leads/{id}/assign': { post: { tags: ['Leads'], summary: 'Assign lead owner' } },
    '/leads/{id}/convert': { post: { tags: ['Leads'], summary: 'Transactional lead conversion to contact, company & opportunity' } },
    '/leads/{id}/activities': { get: { tags: ['Leads'], summary: 'Get lead activity timeline' } },
    '/contacts': {
      get: { tags: ['Contacts'], summary: 'List contacts with associated companies' },
      post: { tags: ['Contacts'], summary: 'Create contact and associate companies' },
    },
    '/contacts/{id}': {
      get: { tags: ['Contacts'], summary: 'Get contact profile with companies, opportunities & timeline' },
      patch: { tags: ['Contacts'], summary: 'Update contact (OCC version checked)' },
      delete: { tags: ['Contacts'], summary: 'Soft-delete contact' },
    },
    '/contacts/{id}/companies': { post: { tags: ['Contacts'], summary: 'Associate contact with additional company (M2M)' } },
    '/contacts/{id}/companies/{companyId}': { delete: { tags: ['Contacts'], summary: 'Remove contact-company association' } },
    '/companies': {
      get: { tags: ['Companies'], summary: 'List companies' },
      post: { tags: ['Companies'], summary: 'Create company' },
    },
    '/companies/{id}': {
      get: { tags: ['Companies'], summary: 'Get company profile with contacts, opportunities & activities' },
      patch: { tags: ['Companies'], summary: 'Update company (OCC version checked)' },
      delete: { tags: ['Companies'], summary: 'Soft-delete company' },
    },
    '/opportunities': {
      get: { tags: ['Opportunities'], summary: 'List opportunities visible to current user' },
      post: { tags: ['Opportunities'], summary: 'Create opportunity with contacts, companies & team' },
    },
    '/opportunities/{id}': {
      get: { tags: ['Opportunities'], summary: 'Get opportunity details & collaboration team' },
      patch: { tags: ['Opportunities'], summary: 'Update opportunity (OCC version checked)' },
      delete: { tags: ['Opportunities'], summary: 'Soft-delete opportunity' },
    },
    '/opportunities/{id}/stage': { post: { tags: ['Opportunities'], summary: 'Transition opportunity stage with validation & audit' } },
    '/opportunities/{id}/team': {
      post: { tags: ['Opportunities'], summary: 'Add/update sales rep or manager on opportunity collaboration team' },
    },
    '/opportunities/{id}/team/{userId}': {
      delete: { tags: ['Opportunities'], summary: 'Remove opportunity team collaborator' },
    },
    '/pipelines': {
      get: { tags: ['Pipelines'], summary: 'List pipelines and stages' },
      post: { tags: ['Pipelines'], summary: 'Create custom pipeline and stages' },
    },
    '/activities': {
      get: { tags: ['Activities'], summary: 'List CRM activity timeline' },
      post: { tags: ['Activities'], summary: 'Log call, email, meeting, or note activity' },
    },
    '/tasks': {
      get: { tags: ['Tasks'], summary: 'List tasks with priority/status/assignee filters' },
      post: { tags: ['Tasks'], summary: 'Create task & optional reminder' },
    },
    '/tasks/{id}': {
      patch: { tags: ['Tasks'], summary: 'Update task status/priority/assignee' },
      delete: { tags: ['Tasks'], summary: 'Delete task' },
    },
    '/imports/preview': { post: { tags: ['Imports'], summary: 'Preview CSV columns & normalized sample via FastAPI' } },
    '/imports': {
      get: { tags: ['Imports'], summary: 'List CSV import jobs' },
      post: { tags: ['Imports'], summary: 'Start CSV import job' },
    },
    '/imports/{id}': { get: { tags: ['Imports'], summary: 'Get import status, records & error report' } },
    '/deduplication/scan': { post: { tags: ['Deduplication'], summary: 'Scan tenant records for duplicate candidates' } },
    '/deduplication/candidates': { get: { tags: ['Deduplication'], summary: 'List pending duplicate candidates' } },
    '/deduplication/candidates/{id}/merge': { post: { tags: ['Deduplication'], summary: 'Merge duplicate records transactionally' } },
    '/deduplication/candidates/{id}/dismiss': { post: { tags: ['Deduplication'], summary: 'Dismiss duplicate candidate' } },
    '/automation/rules': {
      get: { tags: ['Automation'], summary: 'List workflow automation rules' },
      post: { tags: ['Automation'], summary: 'Create automation rule with triggers, conditions & actions' },
    },
    '/automation/rules/{id}/toggle': { post: { tags: ['Automation'], summary: 'Activate or pause rule' } },
    '/automation/executions': { get: { tags: ['Automation'], summary: 'List rule executions & step logs' } },
    '/automation/executions/{id}/retry': { post: { tags: ['Automation'], summary: 'Retry failed execution' } },
    '/analytics/dashboard': { get: { tags: ['Analytics'], summary: 'Dashboard metrics, conversion & velocity' } },
    '/analytics/pipeline-conversion': { get: { tags: ['Analytics'], summary: 'Pipeline stage conversion rates' } },
    '/analytics/sales-velocity': { get: { tags: ['Analytics'], summary: 'Sales velocity breakdown' } },
    '/analytics/lead-priority': { get: { tags: ['Analytics'], summary: 'Prioritized lead queue' } },
    '/forecasting': { get: { tags: ['Forecasting'], summary: 'Weighted & historical revenue forecasts' } },
    '/integrations': { get: { tags: ['Integrations'], summary: 'List sandbox integrations & health status' } },
    '/integrations/email/send': { post: { tags: ['Integrations'], summary: 'Send sandbox email with consent check' } },
    '/integrations/calendar/events': { post: { tags: ['Integrations'], summary: 'Create sandbox calendar meeting' } },
    '/integrations/webhooks/telephony': { post: { tags: ['Integrations'], summary: 'Verify HMAC signature & ingest mock telephony call' } },
    '/integrations/webhooks/lead-capture': { post: { tags: ['Integrations'], summary: 'External lead capture webhook (API key + idempotency)' } },
    '/integrations/consent': {
      get: { tags: ['Integrations'], summary: 'List consent records' },
      post: { tags: ['Integrations'], summary: 'Record or revoke contact/lead consent' },
    },
    '/audit': { get: { tags: ['Audit'], summary: 'Query immutable tenant audit logs' } },
    '/organizations/current': { get: { tags: ['Organizations'], summary: 'Get org details, users, teams & custom fields' } },
    '/organizations/users': { post: { tags: ['Organizations'], summary: 'Create user with role assignment' } },
    '/organizations/teams': { post: { tags: ['Organizations'], summary: 'Create sales team' } },
    '/organizations/custom-fields': { post: { tags: ['Organizations'], summary: 'Create custom field definition' } },
  },
};
