import type { AuthUser } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InstituteRejectionLoaders } from '../institute-rejection.loaders.ts';
import { InstituteRejectionFieldResolver } from '../institute-rejection.resolver.ts';
import { InstituteDetailsRepository } from '../repositories/institute-details.repository.ts';

const base = { userId: 'u-1', membershipId: 'm-1', roleId: 'r-1', type: 'access' as const };
const RESELLER: AuthUser = { ...base, _scope: 'reseller', scope: 'reseller', resellerId: 'res-1' };
const PLATFORM: AuthUser = { ...base, _scope: 'platform', scope: 'platform' };
const INSTITUTE: AuthUser = { ...base, _scope: 'institute', scope: 'institute', tenantId: 'i-1' };
const record = (instituteId: string) => ({ instituteId, reason: 'why', rejectedAt: new Date(0) });

describe('InstituteModel.rejection', () => {
  const details = createMock<InstituteDetailsRepository>();
  let resolver: InstituteRejectionFieldResolver;

  beforeEach(() => {
    vi.resetAllMocks();
    details.findRejectionsForReseller.mockImplementation(async (_ctx, ids) => ids.map(record));
    details.findRejectionsForPlatform.mockImplementation(async (_ctx, ids) => ids.map(record));
    resolver = new InstituteRejectionFieldResolver(new InstituteRejectionLoaders(details));
  });

  it('reads for a reseller as that reseller, one query for a page', async () => {
    const page = ['i-1', 'i-2'].map((id) => ({ id, status: 'REJECTED' }));
    const read = await Promise.all(page.map((row) => resolver.rejection(row, RESELLER)));
    expect(read.map((row) => row?.reason)).toEqual(['why', 'why']);
    expect(details.findRejectionsForReseller.mock.calls).toEqual([[RESELLER, ['i-1', 'i-2']]]);
    expect(details.findRejectionsForPlatform).not.toHaveBeenCalled();
  });

  it('reads for the platform as the platform', async () => {
    await resolver.rejection({ id: 'i-1', status: 'REJECTED' }, PLATFORM);
    expect(details.findRejectionsForPlatform.mock.calls).toEqual([[PLATFORM, ['i-1']]]);
  });

  it.each([
    ['an institute', INSTITUTE],
    ['nobody', undefined],
  ])('is null and reads nothing for %s', async (_name, user) => {
    expect(await resolver.rejection({ id: 'i-1', status: 'REJECTED' }, user)).toBeNull();
    expect(details.findRejectionsForReseller).not.toHaveBeenCalled();
    expect(details.findRejectionsForPlatform).not.toHaveBeenCalled();
  });

  it('reads nothing for an institute that was not rejected', async () => {
    expect(await resolver.rejection({ id: 'i-1', status: 'ACTIVE' }, RESELLER)).toBeNull();
    expect(details.findRejectionsForReseller).not.toHaveBeenCalled();
  });
});
