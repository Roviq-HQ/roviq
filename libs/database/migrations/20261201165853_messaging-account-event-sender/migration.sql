-- ROV-334: whose number an event is about; an institute reads those of its own sender.
ALTER TABLE "messaging_account_events" ADD COLUMN "about_number" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_account_events" ADD COLUMN "sender_id" uuid;--> statement-breakpoint
CREATE INDEX "messaging_account_events_sender_id_idx" ON "messaging_account_events" ("sender_id");--> statement-breakpoint
ALTER TABLE "messaging_account_events" ADD CONSTRAINT "messaging_account_events_sender_id_messaging_senders_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "messaging_senders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "messaging_account_events" ADD CONSTRAINT "chk_messaging_account_events_sender" CHECK ("sender_id" IS NULL OR "about_number");--> statement-breakpoint
ALTER POLICY "messaging_account_events_app_select" ON "messaging_account_events" TO "roviq_app" USING (EXISTS (
        SELECT 1 FROM messaging_senders s
         WHERE s.scope = 'institute'
           AND s.deleted_at IS NULL
           AND s.tenant_id = current_setting('app.current_tenant_id', true)::uuid
           AND s.provider_account_id = messaging_account_events.provider_account_id
           AND (NOT messaging_account_events.about_number OR s.id = messaging_account_events.sender_id)
      ));