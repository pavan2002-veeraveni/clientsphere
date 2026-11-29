-- Enforce active-record deduplication uniqueness while preserving soft-delete history
CREATE UNIQUE INDEX IF NOT EXISTS "uq_leads_active_org_email"
  ON "leads" ("organization_id", "normalized_email")
  WHERE "deleted_at" IS NULL AND "normalized_email" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_contacts_active_org_email"
  ON "contacts" ("organization_id", "normalized_email")
  WHERE "deleted_at" IS NULL AND "normalized_email" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_companies_active_org_domain"
  ON "companies" ("organization_id", "normalized_domain")
  WHERE "deleted_at" IS NULL AND "normalized_domain" IS NOT NULL;
