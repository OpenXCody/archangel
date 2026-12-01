-- A factory request answered "added" keeps the factory it was answered with: PATCH /api/admin/company-requests/:id
-- { decision: 'add', factoryId } writes it (server/routes/companyRequests.ts). A request for a company, an older
-- request, or one whose factory has since been deleted or merged away has none (record_merges says where a merged
-- factory went). Additive and safe to run again.
ALTER TABLE "company_requests"
  ADD COLUMN IF NOT EXISTS "added_factory_id" uuid REFERENCES "factories"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "company_requests_added_factory_idx" ON "company_requests" ("added_factory_id")
  WHERE "added_factory_id" IS NOT NULL;
