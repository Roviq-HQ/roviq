import type { NotificationChannel } from '@roviq/common-types';
import type { RecipientAllowList } from '../config/sandbox-allow-list.ts';
import type { ContactReadRepository } from '../repositories/contact-read.repository.ts';
import type { Audience, ContactRecord } from '../repositories/types.ts';

export interface SandboxQuery {
  audience: Audience;
  recipientUserId: string;
  channel: NotificationChannel;
  /** The final addresses the attempt would send to: one phone or e-mail, or device tokens. */
  addresses: readonly string[];
  contact(): Promise<ContactRecord | null>;
}

/**
 * A test institute (`institutes.is_demo`: the sandbox and the demo institute) has made-up people
 * whose numbers and addresses may belong to someone real. Its messages, and messages of no
 * institute to a person of one (sign-in codes, account alerts), reach only the allow-list.
 * Every other message passes untouched.
 */
export class SandboxGate {
  constructor(
    private readonly allowList: RecipientAllowList,
    private readonly contacts: ContactReadRepository,
  ) {}

  async allows(q: SandboxQuery): Promise<boolean> {
    if (!(await this.isTestAudience(q.audience, q.recipientUserId))) return true;
    switch (q.channel) {
      case 'EMAIL':
        return q.addresses.every((address) => this.allowList.allowsEmail(address));
      case 'SMS':
      case 'WHATSAPP':
        return q.addresses.every((address) => this.allowList.allowsPhone(address));
      case 'PUSH': {
        // A device token names no person: the device's owner must be on the list.
        const contact = await q.contact();
        return (
          contact !== null &&
          (this.allowList.allowsEmail(contact.email) ||
            (contact.phone !== null && this.allowList.allowsPhone(contact.phone)))
        );
      }
    }
  }

  private isTestAudience(audience: Audience, recipientUserId: string): Promise<boolean> {
    switch (audience.scope) {
      case 'institute':
        return this.contacts.isTestInstitute(audience.tenantId);
      case 'platform':
        return this.contacts.belongsToTestInstitute(recipientUserId);
      case 'reseller':
        return Promise.resolve(false);
    }
  }
}
