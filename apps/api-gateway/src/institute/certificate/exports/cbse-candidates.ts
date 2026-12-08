import { isPlaceholderEmail, UserIdentifierType } from '@roviq/common-types';
import {
  type DrizzleDB,
  guardianProfilesLive,
  mkInstituteCtx,
  phoneNumbersLive,
  usersLive,
  withTenant,
} from '@roviq/database';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  boardCodes,
  type ClassSubject,
  type ClassSubjects,
  classSubjects,
  subjectsTaken,
} from '../repositories/class-subjects.ts';
import {
  formatDateDmy,
  fullName,
  genderLabel,
  groupBy,
  identifierMap,
  rupees,
} from './export-helpers.ts';
import {
  type GuardianNameRow,
  guardianNames,
  type PersonIdentifierRow,
  parentsOf,
  personIdentifiers,
  type StudentYearRow,
  studentsInYear,
} from './students-for-year.ts';

export interface CbseCandidateData {
  students: readonly StudentYearRow[];
  guardians: readonly GuardianNameRow[];
  identifiers: readonly PersonIdentifierRow[];
  /** Primary mobile number by user id, for students and their guardians only. */
  phones: ReadonlyMap<string, string>;
  /** Account e-mail by user id, for the same people; a placeholder address is left out. */
  emails: ReadonlyMap<string, string>;
  /** Annual household income in paise by guardian user id. */
  incomes: ReadonlyMap<string, bigint>;
  subjects: ClassSubjects;
}

/** One CBSE candidate, ready to be laid out in a registration or LOC sheet. */
export interface CbseCandidate {
  udiseClassCode: number;
  nameCapitals: string;
  motherName: string;
  fatherOrGuardianName: string;
  dateOfBirth: string;
  gender: string;
  apaarId: string;
  registrationNumber: string;
  cwsnStatus: string;
  mobile: string;
  email: string;
  /** In rupees. */
  annualIncome: string;
  /** The subjects the student certainly takes. */
  subjects: readonly ClassSubject[];
}

/**
 * Students of the given UDISE+ classes in the year (Class 9 = 9), their parents, identifiers
 * mobile numbers, e-mails and income, and the subjects of the classes, all read as the institute.
 */
export async function fetchCbseCandidates(
  db: DrizzleDB,
  tenantId: string,
  academicYearId: string,
  udiseClassCodes: readonly number[],
  origin: `workflow:${string}`,
): Promise<CbseCandidateData> {
  return withTenant(db, mkInstituteCtx(tenantId, origin), async (tx) => {
    const data = {
      students: await studentsInYear(tx, academicYearId, udiseClassCodes),
      guardians: await guardianNames(tx),
      identifiers: await personIdentifiers(tx, [
        UserIdentifierType.APAAR,
        UserIdentifierType.CBSE_REGISTRATION,
      ]),
    };
    const studentIds = new Set(data.students.map((s) => s.id));
    const userIds = [
      ...new Set([
        ...data.students.map((s) => s.userId),
        ...data.guardians.filter((g) => studentIds.has(g.studentProfileId)).map((g) => g.userId),
      ]),
    ];
    const phoneRows =
      userIds.length === 0
        ? []
        : await tx
            .select({ userId: phoneNumbersLive.userId, number: phoneNumbersLive.number })
            .from(phoneNumbersLive)
            .where(
              and(inArray(phoneNumbersLive.userId, userIds), eq(phoneNumbersLive.isPrimary, true)),
            )
            .orderBy(desc(phoneNumbersLive.createdAt));
    const phones = new Map<string, string>();
    for (const row of phoneRows) {
      if (!phones.has(row.userId)) phones.set(row.userId, row.number);
    }
    const emailRows =
      userIds.length === 0
        ? []
        : await tx
            .select({ userId: usersLive.id, email: usersLive.email })
            .from(usersLive)
            .where(inArray(usersLive.id, userIds));
    const incomeRows =
      userIds.length === 0
        ? []
        : await tx
            .select({
              userId: guardianProfilesLive.userId,
              annualIncome: guardianProfilesLive.annualIncome,
            })
            .from(guardianProfilesLive)
            .where(
              and(
                inArray(guardianProfilesLive.userId, userIds),
                isNotNull(guardianProfilesLive.annualIncome),
              ),
            );
    return {
      ...data,
      phones,
      emails: new Map(
        emailRows
          .filter((r) => !isPlaceholderEmail(r.email))
          .map((r): [string, string] => [r.userId, r.email]),
      ),
      incomes: new Map(
        incomeRows.flatMap(
          (r): Array<[string, bigint]> =>
            r.annualIncome === null ? [] : [[r.userId, r.annualIncome]],
        ),
      ),
      subjects: await classSubjects(tx, [...new Set(data.students.map((s) => s.standardId))]),
    };
  });
}

/** The candidates in sheet order, with every value in the format both CBSE sheets share. */
export function cbseCandidates(data: CbseCandidateData): CbseCandidate[] {
  const guardianMap = groupBy(data.guardians, (g) => g.studentProfileId);
  const apaarIds = identifierMap(data.identifiers, UserIdentifierType.APAAR);
  const registrationNumbers = identifierMap(data.identifiers, UserIdentifierType.CBSE_REGISTRATION);

  return data.students.flatMap((student) => {
    if (student.udiseClassCode === null) return [];
    const links = guardianMap.get(student.id) ?? [];
    const { father, mother } = parentsOf(links);
    // The first of father, mother and the other guardians for whom the institute holds a value.
    const ofGuardians = <T>(values: ReadonlyMap<string, T>): T | undefined =>
      [father, mother, ...links]
        .map((g) => (g ? values.get(g.userId) : undefined))
        .find((value) => value !== undefined);
    return [
      {
        udiseClassCode: student.udiseClassCode,
        nameCapitals: fullName(student).toUpperCase(),
        motherName: mother ? fullName(mother) : '',
        fatherOrGuardianName: father ? fullName(father) : '',
        dateOfBirth: formatDateDmy(student.dateOfBirth),
        gender: genderLabel(student.gender),
        apaarId: apaarIds.get(student.userId) ?? '',
        registrationNumber: registrationNumbers.get(student.userId) ?? '',
        cwsnStatus: student.cwsnType ?? '',
        mobile: data.phones.get(student.userId) ?? ofGuardians(data.phones) ?? '',
        email: data.emails.get(student.userId) ?? ofGuardians(data.emails) ?? '',
        annualIncome: rupees(ofGuardians(data.incomes)),
        subjects: subjectsTaken(
          {
            standardId: student.standardId,
            sectionId: student.sectionId,
            udiseClassCode: student.udiseClassCode,
          },
          data.subjects,
        ).subjects,
      },
    ];
  });
}

/** `Subject Code 1` to `Subject Code <count>`; the cells after the last code stay empty. */
export function subjectCodeCells(
  subjects: readonly ClassSubject[],
  count: number,
): Record<string, string> {
  const codes = boardCodes(subjects, count);
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`Subject Code ${i + 1}`, codes[i] ?? '']),
  );
}
