import type { GrievanceContact, InstituteContext } from '@roviq/common-types';

export abstract class PrivacyContactRepository {
  abstract find(ctx: InstituteContext): Promise<GrievanceContact | null>;
  abstract save(ctx: InstituteContext, contact: GrievanceContact): Promise<GrievanceContact>;
}
