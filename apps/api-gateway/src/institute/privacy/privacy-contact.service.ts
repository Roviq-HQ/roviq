import { Injectable } from '@nestjs/common';
import {
  BusinessException,
  ErrorCode,
  type GrievanceContact,
  grievanceContactSchema,
  grievanceTextProblem,
  type InstituteContext,
} from '@roviq/common-types';
import type { UpdatePrivacyContactInput } from './dto/privacy-contact.input.ts';
import { PrivacyContactRepository } from './repositories/privacy-contact.repository.ts';

@Injectable()
export class PrivacyContactService {
  constructor(private readonly repo: PrivacyContactRepository) {}

  find(ctx: InstituteContext): Promise<GrievanceContact | null> {
    return this.repo.find(ctx);
  }

  async update(ctx: InstituteContext, input: UpdatePrivacyContactInput): Promise<GrievanceContact> {
    const parsed = grievanceContactSchema.safeParse({
      name: input.name,
      email: input.email ?? null,
      phone: input.phone ?? null,
    });
    if (!parsed.success) {
      const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
      throw new BusinessException(
        ErrorCode.PRIVACY_CONTACT_INVALID,
        `Not a valid contact: ${fields}`,
      );
    }
    if (grievanceTextProblem(parsed.data.name, { min: 2, max: 120 })) {
      throw new BusinessException(ErrorCode.PRIVACY_CONTACT_INVALID, 'Not a valid contact: name');
    }
    return this.repo.save(ctx, parsed.data);
  }
}
