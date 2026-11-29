export type SystemRoleCode =
  | 'CRM_ADMIN'
  | 'SALES_MANAGER'
  | 'SALES_REP'
  | 'MARKETING_USER'
  | 'SUPPORT_USER';

export type LeadStatus =
  | 'NEW'
  | 'CONTACTED'
  | 'QUALIFIED'
  | 'UNQUALIFIED'
  | 'CONVERTED'
  | 'LOST';

export type OpportunityStatus = 'OPEN' | 'WON' | 'LOST';

export type OpportunityTeamRole =
  | 'LEAD_REP'
  | 'CO_OWNER'
  | 'SALES_MANAGER'
  | 'SOLUTIONS_ENGINEER'
  | 'EXECUTIVE_SPONSOR';

export type ShareAccessLevel = 'READ' | 'WRITE';

export type ActivityType = 'CALL' | 'EMAIL' | 'MEETING' | 'NOTE' | 'TASK' | 'SYSTEM';

export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'WAITING' | 'COMPLETED' | 'CANCELLED';

export type ImportJobStatus =
  | 'PENDING'
  | 'VALIDATING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_ERRORS'
  | 'FAILED';

export type DuplicateEntityType = 'LEAD' | 'CONTACT' | 'COMPANY';
export type DuplicateStatus = 'PENDING' | 'MERGED' | 'DISMISSED';

export type AutomationTriggerType =
  | 'LEAD_CREATED'
  | 'LEAD_UPDATED'
  | 'LEAD_ASSIGNED'
  | 'LEAD_STATUS_CHANGED'
  | 'OPPORTUNITY_CREATED'
  | 'OPPORTUNITY_STAGE_CHANGED'
  | 'TASK_OVERDUE'
  | 'ACTIVITY_COMPLETED'
  | 'IMPORT_COMPLETED';

export type IntegrationType =
  | 'EMAIL_SANDBOX'
  | 'CALENDAR_SANDBOX'
  | 'TELEPHONY_MOCK'
  | 'LEAD_CAPTURE_WEBHOOK';

export type ConsentChannel = 'EMAIL' | 'PHONE' | 'SMS' | 'MARKETING';
export type ConsentStatus = 'GRANTED' | 'REVOKED' | 'PENDING';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T, M = PaginationMeta | null> {
  success: true;
  message: string;
  data: T;
  meta: M;
}

export interface ApiValidationIssue {
  field?: string;
  message: string;
  code?: string;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  code: string;
  errors: ApiValidationIssue[];
  requestId?: string;
}

export interface AuthUserDto {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  email: string;
  firstName: string;
  lastName: string;
  jobTitle?: string | null;
  roles: SystemRoleCode[];
  permissions: string[];
}

export interface DashboardSummaryDto {
  totalLeads: number;
  qualifiedLeads: number;
  totalContacts: number;
  totalCompanies: number;
  openOpportunities: number;
  pipelineValue: number;
  weightedPipelineValue: number;
  wonRevenue: number;
  conversionRate: number;
  salesVelocity: number;
  upcomingActivitiesCount: number;
  recentActivities: Array<{
    id: string;
    type: ActivityType;
    subject: string;
    occurredAt: string;
    actorName: string;
  }>;
  stageBreakdown: Array<{
    stageName: string;
    count: number;
    value: number;
    weightedValue: number;
  }>;
}
