'use client';

import { subject } from '@casl/ability';
import { useAbility } from '@roviq/ui';
import * as React from 'react';

/** Whom the signed-in person may file a leave for. */
export type ApplicantMode = 'anyone' | 'children' | 'self';

/**
 * Read from the `create Leave` rules (placeholders already substituted by the server):
 * an unconditional rule means anyone, a `studentProfileId` rule means linked children
 * (guardians), anything else means only themself.
 */
export function useApplicantMode(): ApplicantMode {
  const ability = useAbility();
  return React.useMemo(() => {
    const rules = ability.rulesFor('create', 'Leave').filter((rule) => !rule.inverted);
    if (rules.some((rule) => !rule.conditions)) return 'anyone';
    if (rules.some((rule) => rule.conditions != null && 'studentProfileId' in rule.conditions)) {
      return 'children';
    }
    return 'self';
  }, [ability]);
}

/**
 * True when some read rule reaches beyond the caller's own leaves and their children's,
 * which is when filtering by applicant means anything.
 */
export function useReadsOthersLeaves(): boolean {
  const ability = useAbility();
  return React.useMemo(
    () =>
      ability
        .rulesFor('read', 'Leave')
        .some(
          (rule) =>
            !rule.inverted &&
            (!rule.conditions ||
              Object.keys(rule.conditions).some(
                (key) => key !== 'userId' && key !== 'studentProfileId',
              )),
        ),
    [ability],
  );
}

/** Filters a student list down to the applicants the caller may file for. */
export function useMayApplyFor(): (student: { id: string; membershipId: string }) => boolean {
  const ability = useAbility();
  return React.useCallback(
    (student) =>
      ability.can(
        'create',
        subject('Leave', { userId: student.membershipId, studentProfileId: student.id }),
      ),
    [ability],
  );
}
