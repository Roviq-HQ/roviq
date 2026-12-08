import {
  BusinessException,
  CAPACITY_OVERRIDE_REASON_MAX,
  DEFAULT_SECTION_STRENGTH_NORMS,
  ErrorCode,
} from '@roviq/common-types';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import type {
  SectionCapacityRecord,
  SectionStrengthChange,
  SectionStrengthNorms,
} from './repositories/types.ts';

/** Used when the institute's configuration has no section strength norms. */
export const DEFAULT_SECTION_NORMS: SectionStrengthNorms = { ...DEFAULT_SECTION_STRENGTH_NORMS };

/**
 * Placing a student in a section at or past its hard maximum needs a typed reason, and only an
 * institute that allows exemptions accepts one. Returns the reason to keep with the placement,
 * null when the section had room.
 */
export function capacityOverrideReason(
  capacity: SectionCapacityRecord,
  overrideReason: string | null | undefined,
): string | null {
  const { currentStrength } = capacity.section;
  const norms = capacity.norms ?? DEFAULT_SECTION_NORMS;
  if (currentStrength < norms.hardMax) return null;
  if (!norms.exemptionAllowed) {
    throw new BusinessException(
      ErrorCode.SECTION_EXEMPTIONS_NOT_ALLOWED,
      `Section at hard maximum capacity (${currentStrength}/${norms.hardMax}) and the institute allows no exemptions`,
    );
  }
  const reason = overrideReason?.trim();
  if (!reason) {
    throw new BusinessException(
      ErrorCode.SECTION_CAPACITY_EXCEEDED,
      `Section at hard maximum capacity (${currentStrength}/${norms.hardMax}). Provide override_reason to proceed.`,
    );
  }
  // Code points, as the column's CHECK counts; `@MaxLength` skips variation selectors.
  if ([...reason].length > CAPACITY_OVERRIDE_REASON_MAX) {
    throw new BusinessException(
      ErrorCode.VALIDATION_FAILED,
      `Reason must be at most ${CAPACITY_OVERRIDE_REASON_MAX} characters`,
    );
  }
  return reason;
}

export interface SectionCapacityWarning {
  tenantId: string;
  sectionId: string;
  currentStrength: number;
  optimal: number;
}

/**
 * Once per crossing: only the placement that takes the section from below its optimal strength
 * to it or past it, so the class teacher is told again only after the section has dropped below
 * and refilled. The counts come from the placement's own transaction, under the section lock.
 */
export function sectionCapacityWarning(
  tenantId: string,
  change: SectionStrengthChange | null,
): SectionCapacityWarning | null {
  if (!change) return null;
  const { optimal } = change.norms ?? DEFAULT_SECTION_NORMS;
  if (change.before >= optimal || change.after < optimal) return null;
  return { tenantId, sectionId: change.sectionId, currentStrength: change.after, optimal };
}

type WarningPattern =
  | typeof EVENT_PATTERNS.SECTION.capacity_warning
  | typeof EVENT_PATTERNS.NOTIFICATION.SECTION_CAPACITY_WARNING;

/** Sends the warning on both subjects when the placement crossed the optimal strength. */
export function emitSectionCapacityWarning(
  emit: (pattern: WarningPattern, payload: SectionCapacityWarning) => void,
  tenantId: string,
  change: SectionStrengthChange | null,
): void {
  const warning = sectionCapacityWarning(tenantId, change);
  if (!warning) return;
  emit(EVENT_PATTERNS.SECTION.capacity_warning, warning);
  emit(EVENT_PATTERNS.NOTIFICATION.SECTION_CAPACITY_WARNING, warning);
}
