import { subject } from '@casl/ability';
import { Injectable, Logger } from '@nestjs/common';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  type AppAbility,
  BusinessException,
  ErrorCode,
  holdsSensitiveNumber,
  identifierDisplayValue,
  isSensitiveIdentifierType,
  maskIdentifier,
  normalizeIdentifier,
  type SensitiveIdentifierType,
  type UserIdentifierType,
  validateIdentifier,
} from '@roviq/common-types';
import { IDENTITY_KEY_VERSION, type IdentityBinding, IdentityCryptoService } from '@roviq/crypto';
import type { SetStudentIdentifierInput } from './dto/set-student-identifier.input.ts';
import type { StudentIdentifierModel } from './models/student-identifier.model.ts';
import {
  type IdentifierStudent,
  type StoredIdentifierValue,
  type StudentIdentifierRecord,
  StudentIdentifierRepository,
} from './repositories/student-identifier.repository.ts';

type IdentifierField = 'identifiers' | 'aadhaar' | 'pan';

const FIELD_OF = { AADHAAR: 'aadhaar', PAN: 'pan' } as const satisfies Record<
  SensitiveIdentifierType,
  IdentifierField
>;

/** The `Student` fields that cover a type: `identifiers` for every one, plus the sensitive one's own. */
function fieldsOf(type: UserIdentifierType): IdentifierField[] {
  return isSensitiveIdentifierType(type) ? ['identifiers', FIELD_OF[type]] : ['identifiers'];
}

/** Checked on the row: a rule may grant a field for some students only. */
function allows(
  ability: AppAbility,
  action: 'read' | 'update',
  student: IdentifierStudent,
  fields: readonly IdentifierField[],
): boolean {
  // `subject()` marks the object it is given.
  const row = subject('Student', { ...student.row });
  return fields.every((field) => ability.can(action, row, field));
}

/** Numbers are unique, and comparable, inside one institute. */
const scopeOf = (tenantId: string) => `institute:${tenantId}`;

const sensitiveNumber = () =>
  new BusinessException(
    ErrorCode.IDENTIFIER_HOLDS_SENSITIVE,
    'An Aadhaar or PAN number is recorded as that type only',
  );

function toModel(row: StudentIdentifierRecord): StudentIdentifierModel {
  return {
    id: row.id,
    type: row.type,
    displayValue: identifierDisplayValue(row.type, row.valueMasked, row.valuePlain),
    isSensitive: isSensitiveIdentifierType(row.type),
    isVerified: row.isVerified,
    issuingAuthority: row.issuingAuthority,
    validFrom: row.validFrom,
    validTo: row.validTo,
    updatedAt: row.updatedAt,
  };
}

/** Identity numbers of students. The full number of an encrypted type is never read back here. */
@Injectable()
export class StudentIdentifierService {
  private readonly logger = new Logger(StudentIdentifierService.name);

  constructor(
    private readonly repository: StudentIdentifierRepository,
    private readonly crypto: IdentityCryptoService,
  ) {}

  async list(
    access: InstituteReadAccess,
    studentProfileId: string,
  ): Promise<StudentIdentifierModel[]> {
    const student = await this.student(access, studentProfileId);
    if (!allows(access.ability, 'read', student, ['identifiers'])) {
      throw new BusinessException(ErrorCode.FORBIDDEN, 'Cannot read identity numbers');
    }
    const rows = await this.repository.list(access.user, student.row.userId);
    return rows
      .filter((row) => allows(access.ability, 'read', student, fieldsOf(row.type)))
      .map(toModel);
  }

  async set(
    access: InstituteReadAccess,
    input: SetStudentIdentifierInput,
  ): Promise<StudentIdentifierModel> {
    const { type } = input;
    const student = await this.writableStudent(access, input.studentProfileId, type);

    const normalized = normalizeIdentifier(type, input.identityNumber);
    const problem = validateIdentifier(type, normalized);
    // The messages name the type only: an error text is logged and audited.
    if (problem === 'format') {
      throw new BusinessException(ErrorCode.IDENTIFIER_INVALID, `Not a valid ${type} number`);
    }
    if (problem === 'checksum') {
      throw new BusinessException(
        ErrorCode.IDENTIFIER_CHECKSUM_INVALID,
        `The check digit of the ${type} number does not match`,
      );
    }
    const issuingAuthority =
      input.issuingAuthority === undefined ? undefined : input.issuingAuthority?.trim() || null;
    if (problem === 'sensitive' || (issuingAuthority && holdsSensitiveNumber(issuingAuthority))) {
      throw sensitiveNumber();
    }

    const result = await this.repository.set(access.user, {
      userId: student.row.userId,
      type,
      value: this.stored(student, type, normalized),
      refusedAadhaarHash: this.refusedAadhaarHash(access, student, type, normalized),
      refusedApaar: type === 'AADHAAR' ? normalized : null,
      issuingAuthority,
      validFrom: input.validFrom,
      validTo: input.validTo,
    });
    if (result.kind === 'sensitive') throw sensitiveNumber();
    if (result.kind === 'dates_reversed') {
      throw new BusinessException(
        ErrorCode.INVALID_DATE_RANGE,
        'validTo must be on or after validFrom',
      );
    }
    if (result.kind !== 'ok') {
      throw new BusinessException(
        ErrorCode.IDENTIFIER_ALREADY_USED,
        `Another person of the institute has this ${type} number`,
      );
    }
    this.logger.log(`Identity number set: student=${input.studentProfileId} type=${type}`);
    return toModel(result.row);
  }

  async remove(
    access: InstituteReadAccess,
    studentProfileId: string,
    type: UserIdentifierType,
  ): Promise<boolean> {
    const { row } = await this.writableStudent(access, studentProfileId, type);
    if (!(await this.repository.remove(access.user, row.userId, type))) {
      throw new BusinessException(
        ErrorCode.IDENTIFIER_NOT_FOUND,
        `The student has no ${type} number`,
      );
    }
    this.logger.log(`Identity number removed: student=${studentProfileId} type=${type}`);
    return true;
  }

  private async student(access: InstituteReadAccess, studentProfileId: string) {
    const student = await this.repository.findStudent(
      access.user,
      studentProfileId,
      access.ability,
    );
    if (!student) throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student not found');
    return student;
  }

  /** Staff record numbers: never the student themself or their guardian, whatever role they hold. */
  private async writableStudent(
    access: InstituteReadAccess,
    studentProfileId: string,
    type: UserIdentifierType,
  ): Promise<IdentifierStudent> {
    const student = await this.student(access, studentProfileId);
    const fields = fieldsOf(type);
    if (
      !allows(access.ability, 'read', student, fields) ||
      !allows(access.ability, 'update', student, fields)
    ) {
      throw new BusinessException(ErrorCode.FORBIDDEN, 'Not allowed to change this number');
    }
    if (student.callerIsFamily) {
      throw new BusinessException(
        ErrorCode.IDENTIFIER_OWN_FAMILY,
        'Not allowed to change the numbers of oneself or of a linked child',
      );
    }
    return student;
  }

  /**
   * An APAAR is compared with the Aadhaar numbers of the institute only for a caller who may record
   * Aadhaar: that caller gets the same answer by recording it, and nobody else learns of one.
   */
  private refusedAadhaarHash(
    { ability }: InstituteReadAccess,
    student: IdentifierStudent,
    type: UserIdentifierType,
    normalized: string,
  ): string | null {
    if (type !== 'APAAR' || validateIdentifier('AADHAAR', normalized) !== 'ok') return null;
    const fields = fieldsOf('AADHAAR');
    return allows(ability, 'read', student, fields) && allows(ability, 'update', student, fields)
      ? this.crypto.fingerprint(scopeOf(student.row.tenantId), 'AADHAAR', normalized)
      : null;
  }

  private stored(
    { row: { tenantId, userId } }: IdentifierStudent,
    type: UserIdentifierType,
    normalized: string,
  ): StoredIdentifierValue {
    if (!isSensitiveIdentifierType(type)) {
      return {
        valueEncrypted: null,
        keyVersion: null,
        valueHash: null,
        valueMasked: null,
        valuePlain: normalized,
      };
    }
    const binding: IdentityBinding = { tenantId, userId, type, keyVersion: IDENTITY_KEY_VERSION };
    return {
      valueEncrypted: this.crypto.encrypt(normalized, binding),
      keyVersion: binding.keyVersion,
      valueHash: this.crypto.fingerprint(scopeOf(tenantId), type, normalized),
      valueMasked: maskIdentifier(type, normalized),
      valuePlain: null,
    };
  }
}
