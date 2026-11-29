CREATE TYPE "GrievanceCategory" AS ENUM('ACCESS', 'CORRECTION', 'ERASURE', 'CONSENT', 'OTHER');--> statement-breakpoint
CREATE TYPE "GrievanceStatus" AS ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED');--> statement-breakpoint
CREATE TABLE "grievances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"grievance_number" varchar(20) NOT NULL,
	"raised_by_membership_id" uuid NOT NULL,
	"student_profile_id" uuid,
	"category" "GrievanceCategory" NOT NULL,
	"description" text NOT NULL,
	"status" "GrievanceStatus" DEFAULT 'OPEN'::"GrievanceStatus" NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"response" text,
	"resolved_at" timestamp with time zone,
	"resolved_by_membership_id" uuid,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "chk_grievance_number" CHECK ("grievance_number" ~ '^GRV-[0-9]{6,}$'),
	CONSTRAINT "chk_grievance_description_length" CHECK (char_length("description") BETWEEN 20 AND 2000),
	CONSTRAINT "chk_grievance_response_length" CHECK ("response" IS NULL OR char_length("response") BETWEEN 1 AND 2000),
	CONSTRAINT "chk_grievance_resolved" CHECK (("status" = 'RESOLVED') = ("response" IS NOT NULL)
        AND ("status" = 'RESOLVED') = ("resolved_at" IS NOT NULL)
        AND ("status" = 'RESOLVED') = ("resolved_by_membership_id" IS NOT NULL)),
	CONSTRAINT "chk_grievance_due_after_raised" CHECK ("due_at" > "created_at")
);
--> statement-breakpoint
ALTER TABLE "grievances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP VIEW "institute_configs_live";--> statement-breakpoint
ALTER TABLE "institute_configs" ADD COLUMN "grievance_contact" jsonb;--> statement-breakpoint
CREATE INDEX "idx_grievances_status_due" ON "grievances" ("tenant_id","status","due_at") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_grievances_tenant_number" ON "grievances" ("tenant_id","grievance_number") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_grievances_raised_by" ON "grievances" ("tenant_id","raised_by_membership_id");--> statement-breakpoint
ALTER TABLE "grievances" ADD CONSTRAINT "grievances_raised_by_membership_id_tenant_fkey" FOREIGN KEY ("raised_by_membership_id","tenant_id") REFERENCES "memberships"("id","tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "grievances" ADD CONSTRAINT "grievances_student_profile_id_tenant_fkey" FOREIGN KEY ("student_profile_id","tenant_id") REFERENCES "student_profiles"("id","tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "grievances" ADD CONSTRAINT "grievances_resolved_by_membership_id_tenant_fkey" FOREIGN KEY ("resolved_by_membership_id","tenant_id") REFERENCES "memberships"("id","tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "grievances" ADD CONSTRAINT "grievances_tenant_id_institutes_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "institutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
CREATE VIEW "grievances_live" WITH (security_invoker = true) AS (select "id", "grievance_number", "raised_by_membership_id", "student_profile_id", "category", "description", "status", "due_at", "response", "resolved_at", "resolved_by_membership_id", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "grievances" where ("grievances"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "institute_configs_live" WITH (security_invoker = true) AS (select "id", "attendance_type", "opening_time", "closing_time", "shifts", "notification_preferences", "payroll_config", "grading_system", "term_structure", "section_strength_norms", "admission_number_config", "grievance_contact", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "institute_configs" where ("institute_configs"."deleted_at" is null));--> statement-breakpoint
CREATE POLICY "grievances_app_select" ON "grievances" AS PERMISSIVE FOR SELECT TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "grievances_app_insert" ON "grievances" AS PERMISSIVE FOR INSERT TO "roviq_app" WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "grievances_app_update" ON "grievances" AS PERMISSIVE FOR UPDATE TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid) WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "grievances_app_delete" ON "grievances" AS PERMISSIVE FOR DELETE TO "roviq_app" USING (false);--> statement-breakpoint
CREATE POLICY "grievances_reseller_read" ON "grievances" AS PERMISSIVE FOR SELECT TO "roviq_reseller" USING (tenant_id IN (
      SELECT id FROM institutes
      WHERE reseller_id = current_setting('app.current_reseller_id', true)::uuid
    ));--> statement-breakpoint
CREATE POLICY "grievances_admin_all" ON "grievances" AS PERMISSIVE FOR ALL TO "roviq_admin" USING (true) WITH CHECK (true);