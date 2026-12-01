-- A member's role can change (ROV-341). Two rules hold on every path that changes one.

-- The institute keeps a member with full control: the rule that guards the end of a membership,
-- for a change of its role. Runs as the caller; the other such members are locked, so two of
-- them cannot lose the role at the same moment.
CREATE FUNCTION public.guard_last_full_control_role() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  full_control constant jsonb := '[{"action":"manage","subject":"all"}]';
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM roles r WHERE r.id = OLD.role_id AND r.abilities @> full_control
     )
     OR EXISTS (
       SELECT 1 FROM roles r
        WHERE r.id = NEW.role_id AND r.deleted_at IS NULL AND r.abilities @> full_control
     )
  THEN
    RETURN NEW;
  END IF;
  PERFORM 1
     FROM memberships m
     JOIN roles r ON r.id = m.role_id
    WHERE m.tenant_id = OLD.tenant_id
      AND m.id <> OLD.id
      AND m.deleted_at IS NULL
      AND m.status = 'ACTIVE'
      AND r.deleted_at IS NULL
      AND r.abilities @> full_control
      FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an institute keeps at least one member with full control'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_keep_full_control_role';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER memberships_keep_full_control_role BEFORE UPDATE OF role_id ON public.memberships
  FOR EACH ROW WHEN (
    OLD.role_id IS DISTINCT FROM NEW.role_id
    AND OLD.deleted_at IS NULL AND OLD.status = 'ACTIVE'
    AND NOT public.is_platform_db_role()
  )
  EXECUTE FUNCTION public.guard_last_full_control_role();
--> statement-breakpoint
-- The membership of a staff record never becomes the default student or parent role.
CREATE FUNCTION public.guard_staff_member_role() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM roles r
        WHERE r.id = NEW.role_id AND r.is_default AND r.name->>'en' IN ('student', 'parent')
     )
     AND EXISTS (
       SELECT 1 FROM staff_profiles s
        WHERE s.membership_id = NEW.id AND s.deleted_at IS NULL
     )
  THEN
    RAISE EXCEPTION 'the membership of a staff member cannot hold a student or parent role'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_staff_member_role';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER memberships_staff_member_role BEFORE UPDATE OF role_id ON public.memberships
  FOR EACH ROW WHEN (OLD.role_id IS DISTINCT FROM NEW.role_id)
  EXECUTE FUNCTION public.guard_staff_member_role();
