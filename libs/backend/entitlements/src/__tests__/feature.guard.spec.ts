import type { ExecutionContext, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { EntitlementService } from '../entitlement.service.ts';
import { FeatureGuard } from '../feature.guard.ts';
import { RequiresFeature } from '../requires-feature.decorator.ts';

const TENANT_ID = '00000000-0000-7000-a000-000000000001';
const KEY = 'examination.report_cards';

class OpenResolver {
  @RequiresFeature(KEY)
  gated() {}

  basic() {}
}

@RequiresFeature(KEY)
class GatedResolver {
  anyHandler() {}
}

interface FixtureRequest {
  user?: { tenantId?: string };
}

function buildContext(
  handler: () => void,
  resolverClass: Type,
  req: FixtureRequest,
): ExecutionContext {
  return createMock<ExecutionContext>({
    getHandler: () => handler,
    getClass: () => resolverClass,
    getArgs: () => [undefined, {}, { req }, undefined],
    getType: () => 'graphql',
  });
}

function buildGuard(assertFeature = vi.fn(async () => undefined)) {
  const guard = new FeatureGuard(
    new Reflector(),
    createMock<EntitlementService>({ assertFeature }),
  );
  return { guard, assertFeature };
}

const open = new OpenResolver();
const gated = new GatedResolver();

describe('FeatureGuard', () => {
  it("should ask for the handler's key with the token's institute", async () => {
    const { guard, assertFeature } = buildGuard();

    await expect(
      guard.canActivate(buildContext(open.gated, OpenResolver, { user: { tenantId: TENANT_ID } })),
    ).resolves.toBe(true);
    expect(assertFeature).toHaveBeenCalledWith(TENANT_ID, KEY);
  });

  it("should ask for the class's key when the handler names none", async () => {
    const { guard, assertFeature } = buildGuard();

    await expect(
      guard.canActivate(
        buildContext(gated.anyHandler, GatedResolver, { user: { tenantId: TENANT_ID } }),
      ),
    ).resolves.toBe(true);
    expect(assertFeature).toHaveBeenCalledWith(TENANT_ID, KEY);
  });

  it('should allow an operation without a key and not look up the institute', async () => {
    const { guard, assertFeature } = buildGuard();

    await expect(guard.canActivate(buildContext(open.basic, OpenResolver, {}))).resolves.toBe(true);
    expect(assertFeature).not.toHaveBeenCalled();
  });

  it('should refuse a gated operation when the token carries no institute', async () => {
    const { guard, assertFeature } = buildGuard();

    const refusal = guard.canActivate(buildContext(open.gated, OpenResolver, { user: {} }));

    await expect(refusal).rejects.toBeInstanceOf(BusinessException);
    await expect(refusal).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
    expect(assertFeature).not.toHaveBeenCalled();
  });

  it('should refuse a gated operation when the request has no user', async () => {
    const { guard } = buildGuard();

    await expect(
      guard.canActivate(buildContext(open.gated, OpenResolver, {})),
    ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
  });

  it("should pass on the entitlement service's refusal", async () => {
    const refusal = new BusinessException(ErrorCode.FEATURE_NOT_AVAILABLE, 'not in plan', {
      feature: KEY,
    });
    const { guard } = buildGuard(vi.fn(async () => Promise.reject(refusal)));

    await expect(
      guard.canActivate(buildContext(open.gated, OpenResolver, { user: { tenantId: TENANT_ID } })),
    ).rejects.toBe(refusal);
  });
});
