CREATE TABLE "messaging_sender_usage_alerts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"sender_id" uuid NOT NULL,
	"institute_id" uuid,
	"day" date NOT NULL,
	"threshold" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messaging_sender_usage_alerts_key" UNIQUE NULLS NOT DISTINCT("sender_id","institute_id","day","threshold"),
	CONSTRAINT "chk_messaging_sender_usage_alerts_threshold" CHECK ("threshold" IN (50, 60, 70, 80, 90, 100))
);
--> statement-breakpoint
ALTER TABLE "messaging_sender_usage_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "messaging_sender_usage_alerts" ADD CONSTRAINT "messaging_sender_usage_alerts_XWLeYVt6OroW_fkey" FOREIGN KEY ("sender_id") REFERENCES "messaging_senders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "messaging_sender_usage_alerts" ADD CONSTRAINT "messaging_sender_usage_alerts_institute_id_institutes_id_fkey" FOREIGN KEY ("institute_id") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
CREATE POLICY "messaging_sender_usage_alerts_admin_select" ON "messaging_sender_usage_alerts" AS PERMISSIVE FOR SELECT TO "roviq_admin" USING (true);--> statement-breakpoint
CREATE POLICY "messaging_sender_usage_alerts_admin_insert" ON "messaging_sender_usage_alerts" AS PERMISSIVE FOR INSERT TO "roviq_admin" WITH CHECK (true);