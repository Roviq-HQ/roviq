import { Logger } from '@nestjs/common';
import { redactAuditMasked } from '@roviq/audit';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  type AppAbility,
  ErrorCode,
  type InstituteContext,
  type UserIdentifierType,
} from '@roviq/common-types';
import type { IdentityCryptoService } from '@roviq/crypto';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import { SetStudentIdentifierInput } from '../dto/set-student-identifier.input.ts';
import type {
  IdentifierStudent,
  StudentIdentifierRecord,
  StudentIdentifierRepository,
} from '../repositories/student-identifier.repository.ts';
import { StudentIdentifierService } from '../student-identifier.service.ts';

const AADHAAR = '234123412346';
const PAN = 'ABCDE1234F';

const row = (extra: Partial<StudentIdentifierRecord> = {}): StudentIdentifierRecord => ({
  id: 'row-1',
  type: 'AADHAAR',
  valueMasked: 'XXXX-XXXX-2346',
  valuePlain: null,
  isVerified: false,
  issuingAuthority: null,
  validFrom: null,
  validTo: null,
  updatedAt: new Date('2026-11-30T00:00:00Z'),
  ...extra,
});

const studentOf = (callerIsFamily = false): IdentifierStudent => ({
  row: {
    id: 'student-1',
    tenantId: 'tenant-1',
    userId: 'student-user',
    membershipId: 'membership-1',
    sectionId: null,
    standardId: null,
    academicYearId: null,
  },
  callerIsFamily,
});

function setup(
  options: {
    student?: IdentifierStudent | null;
    hiddenUpdateFields?: string[];
    outcome?: 'sensitive' | 'dates_reversed';
    hiddenFields?: string[];
    rows?: StudentIdentifierRecord[];
    duplicate?: boolean;
    removed?: boolean;
  } = {},
) {
  const findStudent = vi.fn(async () =>
    options.student === undefined ? studentOf() : options.student,
  );
  const set = vi.fn<StudentIdentifierRepository['set']>(async (_ctx, data) =>
    options.outcome || options.duplicate
      ? { kind: options.outcome ?? 'duplicate' }
      : { kind: 'ok', row: row({ type: data.type, ...data.value }) },
  );
  const remove = vi.fn(async () => options.removed ?? true);
  const decrypt = vi.fn((): string => {
    throw new Error('decrypt must not be called');
  });
  const encrypt = vi.fn(() => Buffer.from('sealed'));
  const fingerprint = vi.fn(() => 'f'.repeat(64));
  const service = new StudentIdentifierService(
    createMock<StudentIdentifierRepository>({
      findStudent,
      set,
      remove,
      list: async () => options.rows ?? [],
    }),
    createMock<IdentityCryptoService>({ encrypt, decrypt, fingerprint }),
  );
  const access: InstituteReadAccess = {
    user: createMock<InstituteContext>({ tenantId: 'tenant-1', userId: 'clerk-1' }),
    ability: createMock<AppAbility>({
      can: vi.fn(
        (action: string, _subject: unknown, field?: string) =>
          !field ||
          !((action === 'read' ? options.hiddenFields : options.hiddenUpdateFields) ?? []).includes(
            field,
          ),
      ),
    }),
  };
  const run = (input: Partial<SetStudentIdentifierInput> = {}) =>
    service.set(access, {
      studentProfileId: 'student-1',
      type: 'AADHAAR',
      identityNumber: AADHAAR,
      ...input,
    });
  return { service, access, run, set, remove, encrypt, decrypt, fingerprint, findStudent };
}

describe('SetStudentIdentifierInput', () => {
  it('should be masked in the audit log', () => {
    const input = Object.assign(new SetStudentIdentifierInput(), {
      identityNumber: AADHAAR,
      issuingAuthority: AADHAAR,
    });
    expect(redactAuditMasked({ input })).toEqual({
      input: { identityNumber: '[REDACTED]', issuingAuthority: '[REDACTED]' },
    });
  });
});

describe('StudentIdentifierService', () => {
  it('should store a sensitive number encrypted, fingerprinted and masked, and return the mask', async () => {
    const { run, set, access, encrypt, fingerprint, decrypt } = setup();

    const result = await run({ identityNumber: ' 2341 2341-2346 ', issuingAuthority: ' UIDAI ' });

    expect(encrypt).toHaveBeenCalledExactlyOnceWith(AADHAAR, {
      tenantId: 'tenant-1',
      userId: 'student-user',
      type: 'AADHAAR',
      keyVersion: 1,
    });
    expect(fingerprint).toHaveBeenCalledExactlyOnceWith('institute:tenant-1', 'AADHAAR', AADHAAR);
    expect(set).toHaveBeenCalledExactlyOnceWith(access.user, {
      userId: 'student-user',
      type: 'AADHAAR',
      value: {
        valueEncrypted: Buffer.from('sealed'),
        keyVersion: 1,
        valueHash: 'f'.repeat(64),
        valueMasked: 'XXXX-XXXX-2346',
        valuePlain: null,
      },
      refusedAadhaarHash: null,
      refusedApaar: AADHAAR,
      issuingAuthority: 'UIDAI',
      validFrom: undefined,
      validTo: undefined,
    });
    expect(result).toEqual({
      id: 'row-1',
      type: 'AADHAAR',
      displayValue: 'XXXX-XXXX-2346',
      isSensitive: true,
      isVerified: false,
      issuingAuthority: null,
      validFrom: null,
      validTo: null,
      updatedAt: new Date('2026-11-30T00:00:00Z'),
    });
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('should store another type readable, without touching the key', async () => {
    const { run, set, encrypt, fingerprint } = setup();
    const result = await run({ type: 'APAAR', identityNumber: '1234 5678 9012' });
    expect(set.mock.calls[0]?.[1].value).toEqual({
      valueEncrypted: null,
      keyVersion: null,
      valueHash: null,
      valueMasked: null,
      valuePlain: '123456789012',
    });
    expect(result).toMatchObject({ displayValue: '123456789012', isSensitive: false });
    expect(encrypt).not.toHaveBeenCalled();
    expect(fingerprint).not.toHaveBeenCalled();
  });

  it.each<[string, Parameters<typeof setup>[0], Partial<SetStudentIdentifierInput>, string]>([
    ['a student the caller cannot read', { student: null }, {}, ErrorCode.STUDENT_NOT_FOUND],
    [
      'the student or a guardian',
      { student: studentOf(true) },
      { type: 'APAAR', identityNumber: '123456789012' },
      ErrorCode.IDENTIFIER_OWN_FAMILY,
    ],
    ['Aadhaar without its field', { hiddenFields: ['aadhaar'] }, {}, ErrorCode.FORBIDDEN],
    [
      'PAN without its field',
      { hiddenFields: ['pan'] },
      { type: 'PAN', identityNumber: PAN },
      ErrorCode.FORBIDDEN,
    ],
    ['a wrong format', {}, { identityNumber: '12345' }, ErrorCode.IDENTIFIER_INVALID],
    [
      'a wrong check digit',
      {},
      { identityNumber: '234123412345' },
      ErrorCode.IDENTIFIER_CHECKSUM_INVALID,
    ],
    [
      'any number without the identifiers field',
      { hiddenFields: ['identifiers'] },
      { type: 'PEN', identityNumber: 'PEN1' },
      ErrorCode.FORBIDDEN,
    ],
    [
      'any number without the field to update',
      { hiddenUpdateFields: ['identifiers'] },
      { type: 'PEN', identityNumber: 'PEN1' },
      ErrorCode.FORBIDDEN,
    ],
    [
      'Aadhaar without its field to update',
      { hiddenUpdateFields: ['aadhaar'] },
      {},
      ErrorCode.FORBIDDEN,
    ],
    [
      'PAN without its field to update',
      { hiddenUpdateFields: ['pan'] },
      { type: 'PAN', identityNumber: PAN },
      ErrorCode.FORBIDDEN,
    ],
    [
      'an Aadhaar number as a type stored readable',
      {},
      { type: 'PEN', identityNumber: '2341 2341 2346' },
      ErrorCode.IDENTIFIER_HOLDS_SENSITIVE,
    ],
    [
      'an Aadhaar number in who issued it',
      {},
      { type: 'PEN', identityNumber: 'PEN1', issuingAuthority: 'No. 2341-2341-2346' },
      ErrorCode.IDENTIFIER_HOLDS_SENSITIVE,
    ],
  ])('should refuse %s before anything is written', async (_label, options, input, code) => {
    const { run, set, encrypt } = setup(options);
    await expect(run(input)).rejects.toMatchObject({ code });
    expect(set).not.toHaveBeenCalled();
    expect(encrypt).not.toHaveBeenCalled();
  });

  it('should answer the missing student before the missing field and the wrong number', async () => {
    const { run } = setup({ student: null, hiddenFields: ['aadhaar'] });
    await expect(run({ identityNumber: 'x' })).rejects.toMatchObject({
      code: ErrorCode.STUDENT_NOT_FOUND,
    });
    const field = setup({ hiddenFields: ['aadhaar'] });
    await expect(field.run({ identityNumber: 'x' })).rejects.toMatchObject({
      code: ErrorCode.FORBIDDEN,
    });
  });

  it('should compare an APAAR with the Aadhaar numbers, for a caller who may record Aadhaar only', async () => {
    const apaar = { type: 'APAAR' as const, identityNumber: AADHAAR };
    const clerk = setup();
    await clerk.run(apaar);
    expect(clerk.fingerprint).toHaveBeenCalledExactlyOnceWith(
      'institute:tenant-1',
      'AADHAAR',
      AADHAAR,
    );
    expect(clerk.set.mock.calls[0]?.[1].refusedAadhaarHash).toBe('f'.repeat(64));
    for (const options of [{ hiddenFields: ['aadhaar'] }, { hiddenUpdateFields: ['aadhaar'] }]) {
      const other = setup(options);
      await other.run(apaar);
      expect(other.set.mock.calls[0]?.[1].refusedAadhaarHash).toBeNull();
    }
    expect(clerk.set.mock.calls[0]?.[1].refusedApaar).toBeNull();
    const unlike = setup();
    await unlike.run({ type: 'APAAR', identityNumber: '123456789012' });
    expect(unlike.set.mock.calls[0]?.[1].refusedAadhaarHash).toBeNull();
  });

  it.each([
    ['sensitive', ErrorCode.IDENTIFIER_HOLDS_SENSITIVE],
    ['dates_reversed', ErrorCode.INVALID_DATE_RANGE],
  ] as const)('should answer a stored %s refusal', async (outcome, code) => {
    await expect(setup({ outcome }).run()).rejects.toMatchObject({ code });
  });

  it('should pass on what is left out, cleared and blank', async () => {
    const { run, set } = setup();
    await run({ issuingAuthority: undefined, validFrom: null });
    await run({ issuingAuthority: '  ' });
    await run({ issuingAuthority: null });
    expect(set.mock.calls.map(([, data]) => data.issuingAuthority)).toEqual([
      undefined,
      null,
      null,
    ]);
    expect(set.mock.calls[0]?.[1]).toMatchObject({ validFrom: null, validTo: undefined });
  });

  it('should tell of a duplicate without naming the other person', async () => {
    const { run } = setup({ duplicate: true });
    await expect(run()).rejects.toMatchObject({
      code: ErrorCode.IDENTIFIER_ALREADY_USED,
      message: 'Another person of the institute has this AADHAAR number',
    });
  });

  it('should keep the number out of every error text and log line', async () => {
    const lines: unknown[] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((line: unknown) => void lines.push(line));
    const wrong = '234123412345';
    const attempts = [
      setup().run(),
      setup().run({ identityNumber: wrong }),
      setup({ duplicate: true }).run(),
      setup({ hiddenFields: ['aadhaar'] }).run(),
      setup().run({ type: 'PAN', identityNumber: `${PAN}X` }),
    ];
    for (const attempt of attempts) {
      await attempt.catch((error: Error) => lines.push(error.message));
    }
    expect(lines).toHaveLength(5);
    const text = lines.join('\n');
    for (const secret of [AADHAAR, wrong, PAN, '2346']) expect(text).not.toContain(secret);
  });

  it('should leave out the sensitive types the caller may not see', async () => {
    const rows: StudentIdentifierRecord[] = [
      row(),
      row({ id: 'row-2', type: 'PAN', valueMasked: 'XXXXXX234F' }),
      row({ id: 'row-3', type: 'APAAR', valueMasked: null, valuePlain: '123456789012' }),
    ];
    const typesOf = async (hiddenFields: string[]): Promise<UserIdentifierType[]> => {
      const { service, access } = setup({ rows, hiddenFields });
      return (await service.list(access, 'student-1')).map(({ type }) => type);
    };
    expect(await typesOf([])).toEqual(['AADHAAR', 'PAN', 'APAAR']);
    expect(await typesOf(['aadhaar'])).toEqual(['PAN', 'APAAR']);
    expect(await typesOf(['aadhaar', 'pan'])).toEqual(['APAAR']);
  });

  it('should refuse listing a student the caller cannot read', async () => {
    const { service, access } = setup({ student: null });
    await expect(service.list(access, 'student-1')).rejects.toMatchObject({
      code: ErrorCode.STUDENT_NOT_FOUND,
    });
  });

  it('should refuse listing without the identifiers field', async () => {
    const { service, access } = setup({ hiddenFields: ['identifiers'], rows: [row()] });
    await expect(service.list(access, 'student-1')).rejects.toMatchObject({
      code: ErrorCode.FORBIDDEN,
    });
  });

  it('should let family read the list', async () => {
    const { service, access } = setup({
      student: studentOf(true),
      rows: [row()],
    });
    expect(await service.list(access, 'student-1')).toHaveLength(1);
  });

  it.each<[string, Parameters<typeof setup>[0], string]>([
    ['a student the caller cannot read', { student: null }, ErrorCode.STUDENT_NOT_FOUND],
    ['family', { student: studentOf(true) }, ErrorCode.IDENTIFIER_OWN_FAMILY],
    [
      'a caller without the field to update',
      { hiddenUpdateFields: ['identifiers'] },
      ErrorCode.FORBIDDEN,
    ],
    ['a caller without the field', { hiddenFields: ['aadhaar'] }, ErrorCode.FORBIDDEN],
  ])('should refuse removing for %s', async (_label, options, code) => {
    const { service, access, remove } = setup(options);
    await expect(service.remove(access, 'student-1', 'AADHAAR')).rejects.toMatchObject({ code });
    expect(remove).not.toHaveBeenCalled();
  });

  it('should tell when there is no number to remove', async () => {
    const { service, access } = setup({ removed: false });
    await expect(service.remove(access, 'student-1', 'AADHAAR')).rejects.toMatchObject({
      code: ErrorCode.IDENTIFIER_NOT_FOUND,
    });
  });
});
