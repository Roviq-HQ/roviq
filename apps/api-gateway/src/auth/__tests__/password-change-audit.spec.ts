import { Reflector } from '@nestjs/core';
import { getAuditMaskedFields, NoAudit } from '@roviq/audit';
import { describe, expect, it } from 'vitest';
import { AuthResolver } from '../auth.resolver.ts';
import { ChangePasswordArgs } from '../dto/change-password.args.ts';

describe('password change audit', () => {
  it('masks both passwords and skips raw mutation argument logging', () => {
    expect(getAuditMaskedFields(ChangePasswordArgs)).toEqual(['currentPassword', 'newPassword']);
    expect(new Reflector().get(NoAudit, AuthResolver.prototype.changePassword)).toBeTruthy();
  });
});
