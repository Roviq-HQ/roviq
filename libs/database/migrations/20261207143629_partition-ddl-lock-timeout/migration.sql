-- Partition DDL takes locks on the parent and on every table it references. Without a limit it
-- queues behind a long transaction and everything behind it queues too; with one it gives up and
-- the caller (boot, the daily timer, Temporal) tries again.
ALTER FUNCTION public.ensure_monthly_partition(regclass, timestamp with time zone) SET lock_timeout TO '3s';
--> statement-breakpoint
ALTER FUNCTION public.detach_monthly_partition(regclass, text) SET lock_timeout TO '3s';
