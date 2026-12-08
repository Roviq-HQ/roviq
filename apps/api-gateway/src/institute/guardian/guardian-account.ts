import type { IdentityService } from '../../auth/identity.service.ts';
import type { CreateGuardianInput } from './dto/create-guardian.input.ts';

/**
 * The account of a new guardian. Always a new one: a typed number never picks an existing
 * account, and is stored as unverified contact data, whoever else also holds it.
 */
export async function createGuardianAccount(
  identity: IdentityService,
  params: {
    tenantId: string;
    actorId: string;
    input: Pick<CreateGuardianInput, 'email' | 'phone'>;
  },
) {
  const { tenantId, actorId, input } = params;
  const phone = input.phone ? { countryCode: '+91', number: input.phone } : undefined;
  const suffix = crypto.randomUUID().slice(0, 12);
  const username = `guardian-${tenantId.slice(0, 8)}-${suffix}`;
  const { userId, tempPassword } = await identity.createUser({
    email: input.email ?? `guardian-${suffix}@roviq.placeholder`,
    username,
    phone,
    actorId,
    originTenantId: tenantId,
  });
  return { userId, username, tempPassword, phone };
}
