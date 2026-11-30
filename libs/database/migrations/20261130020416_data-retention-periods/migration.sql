DROP VIEW "admission_applications_live";--> statement-breakpoint
DROP VIEW "enquiries_live";--> statement-breakpoint
DROP VIEW "institute_configs_live";--> statement-breakpoint
ALTER TABLE "admission_applications" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD COLUMN "personal_data_erased_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enquiries" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enquiries" ADD COLUMN "personal_data_erased_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "institute_configs" ADD COLUMN "data_retention" jsonb;--> statement-breakpoint
ALTER TABLE "institute_configs" ADD CONSTRAINT "chk_institute_configs_data_retention" CHECK ("data_retention" IS NULL OR (
        jsonb_typeof("data_retention") = 'object'
        AND "data_retention" - 'closedEnquiryMonths' - 'nonAdmittedApplicationDays' = '{}'::jsonb
        AND CASE
      WHEN jsonb_typeof("data_retention"->'closedEnquiryMonths') = 'null' THEN true
      WHEN jsonb_typeof("data_retention"->'closedEnquiryMonths') = 'number' AND ("data_retention"->'closedEnquiryMonths')::text ~ '^[0-9]{1,5}$'
        THEN ("data_retention"->'closedEnquiryMonths')::text::integer BETWEEN 6 AND 120
      ELSE false
    END
        AND CASE
      WHEN jsonb_typeof("data_retention"->'nonAdmittedApplicationDays') = 'null' THEN true
      WHEN jsonb_typeof("data_retention"->'nonAdmittedApplicationDays') = 'number' AND ("data_retention"->'nonAdmittedApplicationDays')::text ~ '^[0-9]{1,5}$'
        THEN ("data_retention"->'nonAdmittedApplicationDays')::text::integer BETWEEN 90 AND 3650
      ELSE false
    END
      ));--> statement-breakpoint
CREATE VIEW "admission_applications_live" WITH (security_invoker = true) AS (select "id", "enquiry_id", "academic_year_id", "standard_id", "section_id", "form_data", "status", "is_rte_application", "rte_lottery_rank", "test_score", "interview_score", "merit_rank", "offered_at", "offer_expires_at", "offer_accepted_at", "rejection_reason", "rejected_at", "student_profile_id", "closed_at", "personal_data_erased_at", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "admission_applications" where ("admission_applications"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "enquiries_live" WITH (security_invoker = true) AS (select "id", "enquiry_number", "student_name", "date_of_birth", "gender", "class_requested", "academic_year_id", "parent_name", "parent_phone", "parent_email", "parent_relation", "source", "referred_by", "assigned_to", "previous_school", "previous_board", "sibling_in_school", "sibling_admission_no", "special_needs", "notes", "status", "follow_up_date", "last_contacted_at", "converted_to_application_id", "closed_at", "personal_data_erased_at", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "enquiries" where ("enquiries"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "institute_configs_live" WITH (security_invoker = true) AS (select "id", "attendance_type", "opening_time", "closing_time", "shifts", "notification_preferences", "payroll_config", "grading_system", "term_structure", "section_strength_norms", "admission_number_config", "grievance_contact", "data_retention", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "institute_configs" where ("institute_configs"."deleted_at" is null));