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
import { SetStudentIdentifierInput } from '../dto/set-student-identifier.input';
import type {
  StudentIdentifierRecord,
  StudentIdentifierRepository,
} from '../repositories/student-identifier.repository';
import { StudentIdentifierService } from '../student-identifier.service';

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

function setup(
  options: {
    student?: { userId: string; callerIsFamily: boolean } | null;
    hiddenFields?: string[];
    rows?: StudentIdentifierRecord[];
    duplicate?: boolean;
    removed?: boolean;
  } = {},
) {
  const findStudent = vi.fn(async () =>
    options.student === undefined
      ? { userId: 'student-user', callerIsFamily: false }
      : options.student,
  );
  const set = vi.fn<StudentIdentifierRepository['set']>(async (_ctx, data) =>
    options.duplicate
      ? { kind: 'duplicate' }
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
        (_action: string, _subject: string, field?: string) =>
          !field || !(options.hiddenFields ?? []).includes(field),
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
    const input = Object.assign(new SetStudentIdentifierInput(), { identityNumber: AADHAAR });
    expect(redactAuditMasked({ input })).toEqual({ input: { identityNumber: '[REDACTED]' } });
  });
});

describe('StudentIdentifierService', () => {
  it('should store a sensitive number encrypted, fingerprinted and masked, and return the mask', async () => {
    const { run, set, access, encrypt, fingerprint, decrypt } = setup();

    const result = await run({ identityNumber: ' 2341 2341-2346 ', issuingAuthority: ' UIDAI ' });

    expect(encrypt).toHaveBeenCalledExactlyOnceWith(AADHAAR);
    expect(fingerprint).toHaveBeenCalledExactlyOnceWith('institute:tenant-1', 'AADHAAR', AADHAAR);
    expect(set).toHaveBeenCalledExactlyOnceWith(access.user, {
      userId: 'student-user',
      type: 'AADHAAR',
      value: {
        valueEncrypted: Buffer.from('sealed'),
        valueHash: 'f'.repeat(64),
        valueMasked: 'XXXX-XXXX-2346',
        valuePlain: null,
      },
      issuingAuthority: 'UIDAI',
      validFrom: null,
      validTo: null,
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
      { student: { userId: 'u', callerIsFamily: true } },
      { type: 'APAAR', identityNumber: '123456789012' },
      ErrorCode.FORBIDDEN,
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
      'an end before the start',
      {},
      { validFrom: '2026-02-02', validTo: '2026-02-01' },
      ErrorCode.INVALID_DATE_RANGE,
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

  it('should let family read the list', async () => {
    const { service, access } = setup({
      student: { userId: 'u', callerIsFamily: true },
      rows: [row()],
    });
    expect(await service.list(access, 'student-1')).toHaveLength(1);
  });

  it.each<[string, Parameters<typeof setup>[0], string]>([
    ['a student the caller cannot read', { student: null }, ErrorCode.STUDENT_NOT_FOUND],
    ['family', { student: { userId: 'u', callerIsFamily: true } }, ErrorCode.FORBIDDEN],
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
