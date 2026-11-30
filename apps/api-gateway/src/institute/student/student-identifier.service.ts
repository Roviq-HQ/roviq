import { Injectable, Logger } from '@nestjs/common';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  type AppAbility,
  BusinessException,
  ErrorCode,
  identifierDisplayValue,
  isSensitiveIdentifierType,
  isValidDateRange,
  maskIdentifier,
  normalizeIdentifier,
  type SensitiveIdentifierType,
  type UserIdentifierType,
  validateIdentifier,
} from '@roviq/common-types';
import { IdentityCryptoService } from '@roviq/crypto';
import type { SetStudentIdentifierInput } from './dto/set-student-identifier.input';
import type { StudentIdentifierModel } from './models/student-identifier.model';
import {
  type StoredIdentifierValue,
  type StudentIdentifierRecord,
  StudentIdentifierRepository,
} from './repositories/student-identifier.repository';

const FIELD_OF = { AADHAAR: 'aadhaar', PAN: 'pan' } as const satisfies Record<
  SensitiveIdentifierType,
  string
>;

function canSee(ability: AppAbility, type: UserIdentifierType): boolean {
  return !isSensitiveIdentifierType(type) || ability.can('read', 'Student', FIELD_OF[type]);
}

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
    const { userId } = await this.student(access, studentProfileId);
    const rows = await this.repository.list(access.user, userId);
    return rows.filter((row) => canSee(access.ability, row.type)).map(toModel);
  }

  async set(
    access: InstituteReadAccess,
    input: SetStudentIdentifierInput,
  ): Promise<StudentIdentifierModel> {
    const { type } = input;
    const userId = await this.writableUserId(access, input.studentProfileId, type);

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
    const { validFrom = null, validTo = null } = input;
    if (validFrom && validTo && !isValidDateRange(validFrom, validTo)) {
      throw new BusinessException(
        ErrorCode.INVALID_DATE_RANGE,
        'validTo must be on or after validFrom',
      );
    }

    const result = await this.repository.set(access.user, {
      userId,
      type,
      value: this.stored(access.user.tenantId, type, normalized),
      issuingAuthority: input.issuingAuthority?.trim() || null,
      validFrom,
      validTo,
    });
    if (result.kind === 'duplicate') {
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
    const userId = await this.writableUserId(access, studentProfileId, type);
    if (!(await this.repository.remove(access.user, userId, type))) {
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
  private async writableUserId(
    access: InstituteReadAccess,
    studentProfileId: string,
    type: UserIdentifierType,
  ): Promise<string> {
    const student = await this.student(access, studentProfileId);
    if (student.callerIsFamily || !canSee(access.ability, type)) {
      throw new BusinessException(ErrorCode.FORBIDDEN, 'Not allowed to change this number');
    }
    return student.userId;
  }

  private stored(
    tenantId: string,
    type: UserIdentifierType,
    normalized: string,
  ): StoredIdentifierValue {
    if (!isSensitiveIdentifierType(type)) {
      return { valueEncrypted: null, valueHash: null, valueMasked: null, valuePlain: normalized };
    }
    return {
      valueEncrypted: this.crypto.encrypt(normalized),
      valueHash: this.crypto.fingerprint(`institute:${tenantId}`, type, normalized),
      valueMasked: maskIdentifier(type, normalized),
      valuePlain: null,
    };
  }
}
