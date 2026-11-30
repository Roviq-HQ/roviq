CREATE TYPE "DataErasureChannel" AS ENUM('PORTAL', 'WRITTEN');--> statement-breakpoint
CREATE TYPE "DataErasureStatus" AS ENUM('PENDING', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'REJECTED', 'WITHDRAWN');--> statement-breakpoint
CREATE TYPE "ErasureStudentState" AS ENUM('ENROLLED', 'LEFT');--> statement-breakpoint
CREATE TABLE "data_erasure_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"student_profile_id" uuid NOT NULL,
	"requested_by_membership_id" uuid NOT NULL,
	"guardian_profile_id" uuid,
	"channel" "DataErasureChannel" NOT NULL,
	"note" varchar(1000),
	"status" "DataErasureStatus" DEFAULT 'PENDING'::"DataErasureStatus" NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"decided_by_membership_id" uuid,
	"decided_at" timestamp with time zone,
	"rejection_reason" varchar(500),
	"student_state" "ErasureStudentState",
	"policy_version" integer,
	"erase_items" jsonb,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"report" jsonb,
	"pending_file_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"failure_code" varchar(60),
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "chk_erasure_due_after_created" CHECK ("due_at" > "created_at"),
	CONSTRAINT "chk_erasure_decided" CHECK (("status" NOT IN ('PENDING', 'WITHDRAWN')) = ("decided_at" IS NOT NULL)
        AND ("decided_at" IS NULL) = ("decided_by_membership_id" IS NULL)),
	CONSTRAINT "chk_erasure_rejection_reason" CHECK (("status" = 'REJECTED') = ("rejection_reason" IS NOT NULL)
        AND ("rejection_reason" IS NULL OR char_length("rejection_reason") BETWEEN 10 AND 500)),
	CONSTRAINT "chk_erasure_fixed_at_approval" CHECK (("status" NOT IN ('PENDING', 'REJECTED', 'WITHDRAWN')) = ("student_state" IS NOT NULL)
        AND ("student_state" IS NULL) = ("policy_version" IS NULL)
        AND ("student_state" IS NULL) = ("erase_items" IS NULL)),
	CONSTRAINT "chk_erasure_items" CHECK ("erase_items" IS NULL OR CASE WHEN jsonb_typeof("erase_items") = 'array' THEN jsonb_array_length("erase_items") > 0 ELSE false END),
	CONSTRAINT "chk_erasure_started" CHECK (("status" IN ('IN_PROGRESS', 'COMPLETED', 'FAILED')) = ("started_at" IS NOT NULL)),
	CONSTRAINT "chk_erasure_completed" CHECK (("status" = 'COMPLETED') = ("completed_at" IS NOT NULL)
        AND ("status" <> 'COMPLETED' OR ("report" IS NOT NULL AND cardinality("pending_file_ids") = 0))),
	CONSTRAINT "chk_erasure_failed" CHECK (("status" = 'FAILED') = ("failure_code" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "data_erasure_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP VIEW "institute_configs_live";--> statement-breakpoint
ALTER TABLE "institute_configs" ADD COLUMN "erasure_policy" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_data_erasure_requests_open" ON "data_erasure_requests" ("tenant_id","student_profile_id") WHERE "status" IN ('PENDING', 'APPROVED', 'IN_PROGRESS', 'FAILED') AND "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_data_erasure_requests_status_due" ON "data_erasure_requests" ("tenant_id","status","due_at") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_data_erasure_requests_student" ON "data_erasure_requests" ("tenant_id","student_profile_id");--> statement-breakpoint
ALTER TABLE "data_erasure_requests" ADD CONSTRAINT "data_erasure_requests_student_profile_id_tenant_fkey" FOREIGN KEY ("student_profile_id","tenant_id") REFERENCES "student_profiles"("id","tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "data_erasure_requests" ADD CONSTRAINT "data_erasure_requests_requested_by_tenant_fkey" FOREIGN KEY ("requested_by_membership_id","tenant_id") REFERENCES "memberships"("id","tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "data_erasure_requests" ADD CONSTRAINT "data_erasure_requests_guardian_profile_id_tenant_fkey" FOREIGN KEY ("guardian_profile_id","tenant_id") REFERENCES "guardian_profiles"("id","tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "data_erasure_requests" ADD CONSTRAINT "data_erasure_requests_decided_by_tenant_fkey" FOREIGN KEY ("decided_by_membership_id","tenant_id") REFERENCES "memberships"("id","tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "data_erasure_requests" ADD CONSTRAINT "data_erasure_requests_tenant_id_institutes_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "institutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "institute_configs" ADD CONSTRAINT "chk_institute_configs_erasure_policy" CHECK ("erasure_policy" IS NULL OR jsonb_typeof("erasure_policy") = 'object');--> statement-breakpoint
CREATE VIEW "data_erasure_requests_live" WITH (security_invoker = true) AS (select "id", "student_profile_id", "requested_by_membership_id", "guardian_profile_id", "channel", "note", "status", "due_at", "decided_by_membership_id", "decided_at", "rejection_reason", "student_state", "policy_version", "erase_items", "started_at", "completed_at", "report", "pending_file_ids", "failure_code", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "data_erasure_requests" where ("data_erasure_requests"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "institute_configs_live" WITH (security_invoker = true) AS (select "id", "attendance_type", "opening_time", "closing_time", "shifts", "notification_preferences", "payroll_config", "grading_system", "term_structure", "section_strength_norms", "admission_number_config", "grievance_contact", "data_retention", "erasure_policy", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "institute_configs" where ("institute_configs"."deleted_at" is null));--> statement-breakpoint
CREATE POLICY "data_erasure_requests_app_select" ON "data_erasure_requests" AS PERMISSIVE FOR SELECT TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "data_erasure_requests_app_insert" ON "data_erasure_requests" AS PERMISSIVE FOR INSERT TO "roviq_app" WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "data_erasure_requests_app_update" ON "data_erasure_requests" AS PERMISSIVE FOR UPDATE TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid) WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "data_erasure_requests_app_delete" ON "data_erasure_requests" AS PERMISSIVE FOR DELETE TO "roviq_app" USING (false);--> statement-breakpoint
CREATE POLICY "data_erasure_requests_reseller_read" ON "data_erasure_requests" AS PERMISSIVE FOR SELECT TO "roviq_reseller" USING (tenant_id IN (
      SELECT id FROM institutes
      WHERE reseller_id = current_setting('app.current_reseller_id', true)::uuid
    ));--> statement-breakpoint
CREATE POLICY "data_erasure_requests_admin_all" ON "data_erasure_requests" AS PERMISSIVE FOR ALL TO "roviq_admin" USING (true) WITH CHECK (true);