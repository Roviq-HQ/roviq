ALTER TABLE "subscriptions" ADD COLUMN "grace_warned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "past_due_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_past_due_since_valid" CHECK (("past_due_since" IS NOT NULL) = ("status" = 'PAST_DUE'));