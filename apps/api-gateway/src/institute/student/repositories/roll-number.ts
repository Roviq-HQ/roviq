import { type DrizzleDB, studentAcademicsLive, tenantSequences } from '@roviq/database';
import { and, eq, isNotNull, ne, sql } from 'drizzle-orm';

/** The tenant sequence that holds the last roll number given in a section in a year. */
export function rollNumberSequenceName(sectionId: string, academicYearId: string): string {
  return `roll_no:${sectionId}:${academicYearId}`;
}

/**
 * The next roll number of a section in a year: plain digits from the tenant's sequence, skipping a
 * number a student already holds (one typed in by staff). Call with the section locked
 * (`lockSectionForPlacement`), so no other write gives out a number in it meanwhile.
 */
export async function nextRollNumber(
  tx: DrizzleDB,
  tenantId: string,
  sectionId: string,
  academicYearId: string,
): Promise<string> {
  const sequenceName = rollNumberSequenceName(sectionId, academicYearId);
  await tx
    .insert(tenantSequences)
    .values({ tenantId, sequenceName, currentValue: 0n, formatTemplate: null })
    .onConflictDoNothing();
  for (;;) {
    const result = await tx.execute<{ next_val: string }>(
      sql`SELECT next_val FROM next_sequence_value(${tenantId}::uuid, ${sequenceName})`,
    );
    const candidate = String(result.rows[0].next_val);
    const holder = await findRollNumberHolder(tx, { sectionId, academicYearId }, candidate, null);
    if (!holder) return candidate;
  }
}

/** Sets the section's sequence so the next number given continues after `lastGiven`. */
export async function setRollNumberSequence(
  tx: DrizzleDB,
  tenantId: string,
  sectionId: string,
  academicYearId: string,
  lastGiven: number,
): Promise<void> {
  const currentValue = BigInt(lastGiven);
  await tx
    .insert(tenantSequences)
    .values({
      tenantId,
      sequenceName: rollNumberSequenceName(sectionId, academicYearId),
      currentValue,
      formatTemplate: null,
    })
    .onConflictDoUpdate({
      target: [tenantSequences.tenantId, tenantSequences.sequenceName],
      set: { currentValue, formatTemplate: null },
    });
}

/** The live year record that holds `rollNumber` in the section and year, other than `exceptId`. */
export async function findRollNumberHolder(
  tx: DrizzleDB,
  place: { sectionId: string; academicYearId: string },
  rollNumber: string,
  exceptId: string | null,
): Promise<{ id: string; studentProfileId: string } | null> {
  const [holder] = await tx
    .select({
      id: studentAcademicsLive.id,
      studentProfileId: studentAcademicsLive.studentProfileId,
    })
    .from(studentAcademicsLive)
    .where(
      and(
        eq(studentAcademicsLive.sectionId, place.sectionId),
        eq(studentAcademicsLive.academicYearId, place.academicYearId),
        eq(studentAcademicsLive.rollNumber, rollNumber),
        exceptId ? ne(studentAcademicsLive.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  return holder ?? null;
}

/** True when another live year record of the section and year has a roll number. */
export async function sectionHasRollNumbers(
  tx: DrizzleDB,
  place: { sectionId: string; academicYearId: string },
  exceptId: string,
): Promise<boolean> {
  const [hit] = await tx
    .select({ id: studentAcademicsLive.id })
    .from(studentAcademicsLive)
    .where(
      and(
        eq(studentAcademicsLive.sectionId, place.sectionId),
        eq(studentAcademicsLive.academicYearId, place.academicYearId),
        isNotNull(studentAcademicsLive.rollNumber),
        ne(studentAcademicsLive.id, exceptId),
      ),
    )
    .limit(1);
  return hit !== undefined;
}
