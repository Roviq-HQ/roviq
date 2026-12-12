import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecipientAllowList } from '../../config/sandbox-allow-list.ts';
import { ContactReadRepository } from '../../repositories/contact-read.repository.ts';
import type { Audience, ContactRecord } from '../../repositories/types.ts';
import { SandboxGate, type SandboxQuery } from '../sandbox-gate.ts';

const INSTITUTE: Audience = { scope: 'institute', tenantId: 'tenant-1', resellerId: null };
const PLATFORM: Audience = { scope: 'platform', tenantId: null, resellerId: null };
const RESELLER: Audience = { scope: 'reseller', tenantId: null, resellerId: 'reseller-1' };

const TEAM: ContactRecord = {
  email: 'team@example.in',
  phone: '+919800000001',
  preferredLocale: null,
};
const MADE_UP: ContactRecord = {
  email: 'guardian@example.com',
  phone: '+919000000002',
  preferredLocale: null,
};

describe('SandboxGate', () => {
  let contacts: ReturnType<typeof createMock<ContactReadRepository>>;
  let gate: SandboxGate;

  const query = (overrides: Partial<SandboxQuery>): SandboxQuery => ({
    audience: INSTITUTE,
    recipientUserId: 'user-1',
    channel: 'EMAIL',
    addresses: ['guardian@example.com'],
    contact: vi.fn().mockResolvedValue(MADE_UP),
    ...overrides,
  });

  beforeEach(() => {
    contacts = createMock<ContactReadRepository>({
      isTestInstitute: vi.fn().mockResolvedValue(true),
      belongsToTestInstitute: vi.fn().mockResolvedValue(true),
    });
    gate = new SandboxGate(
      new RecipientAllowList(['+919800000001'], ['team@example.in']),
      contacts,
    );
  });

  it('should pass every address of a real institute without reading the list', async () => {
    contacts.isTestInstitute.mockResolvedValue(false);

    await expect(gate.allows(query({}))).resolves.toBe(true);
    expect(contacts.isTestInstitute).toHaveBeenCalledWith('tenant-1');
  });

  it.each([
    ['EMAIL', 'team@example.in', true],
    ['EMAIL', 'guardian@example.com', false],
    ['SMS', '+919800000001', true],
    ['SMS', '+919000000002', false],
    ['WHATSAPP', '+91 98000-00001', true],
    ['WHATSAPP', '+919000000002', false],
  ] as const)('should allow a test institute %s to %s: %s', async (channel, address, allowed) => {
    await expect(gate.allows(query({ channel, addresses: [address] }))).resolves.toBe(allowed);
  });

  it('should allow push only to a person whose own phone or e-mail is on the list', async () => {
    const push = { channel: 'PUSH' as const, addresses: ['device-token'] };

    await expect(gate.allows(query({ ...push, contact: async () => TEAM }))).resolves.toBe(true);
    await expect(gate.allows(query({ ...push, contact: async () => MADE_UP }))).resolves.toBe(
      false,
    );
    await expect(gate.allows(query({ ...push, contact: async () => null }))).resolves.toBe(false);
  });

  it('should hold a message of no institute to a person of a test institute (a sign-in code)', async () => {
    const signIn = query({ audience: PLATFORM, channel: 'WHATSAPP', addresses: ['+919000000002'] });

    await expect(gate.allows(signIn)).resolves.toBe(false);
    expect(contacts.belongsToTestInstitute).toHaveBeenCalledWith('user-1');
  });

  it('should pass a message of no institute to a person of real institutes only', async () => {
    contacts.belongsToTestInstitute.mockResolvedValue(false);

    await expect(gate.allows(query({ audience: PLATFORM }))).resolves.toBe(true);
  });

  it('should pass reseller messages without a lookup', async () => {
    await expect(gate.allows(query({ audience: RESELLER }))).resolves.toBe(true);
    expect(contacts.isTestInstitute).not.toHaveBeenCalled();
    expect(contacts.belongsToTestInstitute).not.toHaveBeenCalled();
  });

  it('should allow nothing of a test institute when the list is empty', async () => {
    const empty = new SandboxGate(new RecipientAllowList([], []), contacts);

    await expect(empty.allows(query({ addresses: ['team@example.in'] }))).resolves.toBe(false);
  });
});
