import { Injectable, Logger } from '@nestjs/common';
import {
  BusinessException,
  ErrorCode,
  INSTITUTE_STATE_MACHINE,
  type InstituteBillingAccess,
  validInstituteLocales,
} from '@roviq/common-types';
import { instituteContactSchema } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS, type EventPattern } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import { IdentityService } from '../../auth/identity.service.ts';
import { FileService } from '../../files/file.service.ts';
import { BRANDING_IMAGES } from './branding-images.ts';
import type {
  CreateInstituteInput,
  InstituteFirstAdminInput,
} from './dto/create-institute.input.ts';
import type { InstituteFilterInput } from './dto/institute-filter.input.ts';
import type { UpdateInstituteBrandingInput } from './dto/update-institute-branding.input.ts';
import type { UpdateInstituteConfigInput } from './dto/update-institute-config.input.ts';
import type { UpdateInstituteInfoInput } from './dto/update-institute-info.input.ts';
import { UpdateInstituteLocalesInput } from './dto/update-institute-locales.input.ts';
import { InstituteRepository } from './repositories/institute.repository.ts';
import { InstituteDetailsRepository } from './repositories/institute-details.repository.ts';
import { OwnInstituteRepository } from './repositories/own-institute.repository.ts';
import type {
  CreateInstituteData,
  DeletedInstituteRecord,
  InstituteRecord,
  UpdateInstituteConfigData,
} from './repositories/types.ts';
import { InstituteSetupService } from './seed/institute-setup.service.ts';
import { assertStatusChanged } from './status-change.ts';

export type NewInstituteData = Omit<CreateInstituteData, 'firstAdminUserId'> & {
  firstAdmin: InstituteFirstAdminInput;
};

@Injectable()
export class InstituteService implements InstituteBillingAccess {
  private readonly logger = new Logger(InstituteService.name);

  constructor(
    private readonly instituteRepo: InstituteRepository,
    private readonly ownRepo: OwnInstituteRepository,
    private readonly detailsRepo: InstituteDetailsRepository,
    private readonly setupService: InstituteSetupService,
    private readonly eventBus: EventBusService,
    private readonly files: FileService,
    private readonly identity: IdentityService,
  ) {}

  private emitEvent(pattern: EventPattern, data: Record<string, unknown>) {
    this.eventBus.emit(pattern, data);
  }

  async search(filter: InstituteFilterInput) {
    const { records, total } = await this.instituteRepo.search({
      search: filter.search,
      status: filter.status,
      type: filter.type,
      first: (filter.first ?? 20) + 1, // Fetch one extra to determine hasNextPage
      after: filter.after,
    });

    const limit = filter.first ?? 20;
    const hasNextPage = records.length > limit;
    const nodes = hasNextPage ? records.slice(0, limit) : records;

    const edges = nodes.map((record) => ({
      node: record,
      cursor: record.cursor,
    }));

    return {
      edges,
      pageInfo: {
        hasNextPage,
        hasPreviousPage: !!filter.after,
        startCursor: edges[0]?.cursor,
        endCursor: edges[edges.length - 1]?.cursor,
      },
      totalCount: total,
    };
  }

  async findById(id: string): Promise<InstituteRecord> {
    const record = await this.instituteRepo.findById(id);
    if (!record) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, `Institute ${id} not found`);
    }
    return record;
  }

  /**
   * Inserts the institute with its first admin resolved to a user. A new user stays dormant
   * (no membership, no welcome) until setup; if the insert then fails, the next request with
   * the same email reuses that user.
   */
  async insertWithFirstAdmin(data: NewInstituteData): Promise<InstituteRecord> {
    const { firstAdmin, ...rest } = data;
    const actorId = getRequestContext().userId;
    const resolved = await this.identity.findOrCreateUserByEmail(firstAdmin.email, actorId, {
      phone: firstAdmin.phone ? { countryCode: '+91', number: firstAdmin.phone } : undefined,
    });
    if (resolved.kind === 'unavailable') {
      // One answer for every reason: which one applies would reveal whether an email or a
      // mobile number is registered, and in what state.
      throw new BusinessException(
        ErrorCode.INSTITUTE_ADMIN_UNAVAILABLE,
        'These first admin details cannot be used',
      );
    }
    if (resolved.kind === 'created') {
      await this.identity.ensureUserProfile(
        resolved.userId,
        { firstName: firstAdmin.firstName, lastName: firstAdmin.lastName },
        actorId,
      );
    }
    return this.instituteRepo.create({ ...rest, firstAdminUserId: resolved.userId });
  }

  async create(input: CreateInstituteInput): Promise<InstituteRecord> {
    const record = await this.insertWithFirstAdmin(input);

    // Trigger async setup — runs synchronously for now, will be Temporal workflow later
    this.setupService
      .runSetup({
        instituteId: record.id,
        type: input.type ?? 'SCHOOL',
        departments: input.departments ?? [
          'PRIMARY',
          'UPPER_PRIMARY',
          'SECONDARY',
          'SENIOR_SECONDARY',
        ],
        board: input.board,
        isDemo: input.isDemo,
        actorId: getRequestContext().userId,
      })
      .catch((err) => {
        this.logger.error({ err }, `Setup failed for institute ${record.id}`);
      });

    // Spread the full record so the `adminInstituteCreated` /
    // `resellerInstituteCreated` subscriptions (both typed as InstituteModel)
    // can resolve any selected field. `resellerId` flows through from the
    // record — the reseller-scope filter matches on it.
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.created, {
      ...record,
      tenantId: record.id,
      type: input.type,
    });

    return record;
  }

  /** The caller's own institute, read as the institute role. */
  async findOwn(): Promise<InstituteRecord> {
    const record = await this.ownRepo.find();
    if (!record) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, 'Institute not found');
    }
    return record;
  }

  async updateOwnInfo(input: UpdateInstituteInfoInput): Promise<InstituteRecord> {
    if (input.contact) {
      const result = instituteContactSchema.safeParse(input.contact);
      if (!result.success) {
        throw new BusinessException(ErrorCode.VALIDATION_FAILED, result.error.message);
      }
    }

    const record = await this.ownRepo.updateInfo(input);
    if (!record) {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'Record was modified by another user. Please refresh and try again.',
      );
    }

    // The GraphQL subscription `instituteUpdated` filters on payload.id ===
    // context.user.tenantId, so the payload must carry the institute id.
    // Emit the full record so clients can resolve any selected field.
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.updated, {
      ...record,
      tenantId: record.id,
      changedFields: Object.keys(input),
    });

    return record;
  }

  async updateOwnBranding(input: UpdateInstituteBrandingInput): Promise<InstituteRecord> {
    for (const { column, purpose } of BRANDING_IMAGES) {
      const fileId = input[column];
      if (fileId) await this.files.verifyUploads([fileId], purpose);
    }
    const record = await this.ownRepo.updateBranding(input);
    if (!record) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, 'Institute not found');
    }
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.branding_updated, {
      instituteId: record.id,
      tenantId: record.id,
      branding: input,
    });
    return record;
  }

  async updateOwnLocales(input: UpdateInstituteLocalesInput): Promise<InstituteRecord> {
    if (!validInstituteLocales(input)) {
      throw new BusinessException(
        ErrorCode.INVALID_LOCALE_SETTINGS,
        'Choose supported languages including English and the default language.',
      );
    }
    const record = await this.ownRepo.updateLocales(
      {
        supportedLocales: input.supportedLocales,
        defaultLocale: input.defaultLocale,
      },
      input.version,
    );
    if (!record) {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'Refresh the institute and try again.',
      );
    }
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.config_updated, {
      instituteId: record.id,
      tenantId: record.id,
      changedFields: ['supportedLocales', 'defaultLocale'],
    });
    return record;
  }

  async updateOwnConfig(input: UpdateInstituteConfigInput): Promise<InstituteRecord> {
    const record = await this.ownRepo.updateConfig(input as UpdateInstituteConfigData);
    if (!record) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, 'Institute not found');
    }
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.config_updated, {
      instituteId: record.id,
      tenantId: record.id,
      changedFields: Object.keys(input),
    });
    return record;
  }

  async activate(id: string): Promise<InstituteRecord> {
    const institute = await this.requireInstitute(id);
    INSTITUTE_STATE_MACHINE.assertTransition(institute.status, 'ACTIVE');

    if (institute.setupStatus !== 'COMPLETED') {
      throw new BusinessException(
        ErrorCode.SETUP_NOT_COMPLETE,
        `Cannot activate institute: setup_status is ${institute.setupStatus}, must be COMPLETED`,
      );
    }

    const record = assertStatusChanged(
      await this.instituteRepo.updateStatus(id, institute.status, 'ACTIVE'),
    );
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.activated, {
      instituteId: id,
      tenantId: id,
      previousStatus: institute.status,
    });
    return record;
  }

  async deactivate(id: string): Promise<InstituteRecord> {
    const institute = await this.requireInstitute(id);
    INSTITUTE_STATE_MACHINE.assertTransition(institute.status, 'INACTIVE');
    const record = assertStatusChanged(
      await this.instituteRepo.updateStatus(id, institute.status, 'INACTIVE'),
    );
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.deactivated, {
      instituteId: id,
      tenantId: id,
      previousStatus: institute.status,
    });
    return record;
  }

  async suspend(id: string, reason?: string): Promise<InstituteRecord> {
    const institute = await this.requireInstitute(id);
    // The platform takes over a billing suspension, so that a later payment does not lift it.
    if (institute.status === 'SUSPENDED' && institute.suspensionSource === 'BILLING') {
      return assertStatusChanged(
        await this.instituteRepo.changeSuspensionSource(id, 'BILLING', 'PLATFORM'),
      );
    }
    INSTITUTE_STATE_MACHINE.assertTransition(institute.status, 'SUSPENDED');
    const record = assertStatusChanged(
      await this.instituteRepo.suspend(id, institute.status, 'PLATFORM'),
    );
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.suspended, {
      instituteId: id,
      tenantId: id,
      resellerId: record.resellerId,
      previousStatus: institute.status,
      reason,
      scope: 'institute',
    });
    return record;
  }

  /**
   * Billing's suspension once the grace after the institute's last subscription has passed.
   * Only an ACTIVE institute is suspended: one a person suspended or deactivated stays as it is
   * (`held`), and billing looks again on its next run.
   */
  async suspendForBilling(
    id: string,
  ): Promise<'suspended' | 'already_suspended' | 'held' | 'missing'> {
    const institute = await this.instituteRepo.findById(id);
    if (!institute) return 'missing';
    if (institute.status === 'SUSPENDED' && institute.suspensionSource === 'BILLING') {
      return 'already_suspended';
    }
    if (institute.status !== 'ACTIVE') return 'held';
    const record = await this.instituteRepo.suspend(id, 'ACTIVE', 'BILLING');
    // Changed meanwhile: the next run looks again.
    if (!record) return 'held';
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.suspended, {
      instituteId: id,
      tenantId: id,
      resellerId: record.resellerId,
      previousStatus: 'ACTIVE',
      reason: 'subscription_lapsed',
      scope: 'billing',
    });
    return 'suspended';
  }

  /** Lifts a suspension billing set; a suspension a person set is never lifted here. */
  async liftBillingSuspension(id: string): Promise<'lifted' | 'unchanged'> {
    const record = await this.instituteRepo.liftSuspension(id, 'BILLING');
    if (!record) return 'unchanged';
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.activated, {
      instituteId: id,
      tenantId: id,
      resellerId: record.resellerId,
      previousStatus: 'SUSPENDED',
      scope: 'billing',
    });
    return 'lifted';
  }

  async delete(id: string): Promise<boolean> {
    await this.requireInstitute(id);
    await this.instituteRepo.softDelete(id);
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.deleted, { instituteId: id, tenantId: id });
    return true;
  }

  listDeleted(): Promise<DeletedInstituteRecord[]> {
    return this.instituteRepo.listDeleted();
  }

  async restore(id: string): Promise<InstituteRecord> {
    const record = await this.instituteRepo.restore(id);
    this.emitEvent(EVENT_PATTERNS.INSTITUTE.restored, { instituteId: id, tenantId: id });
    return record;
  }

  async findBranding(instituteId: string) {
    return this.detailsRepo.findBranding(instituteId);
  }

  async findConfig(instituteId: string) {
    return this.detailsRepo.findConfig(instituteId);
  }

  async findIdentifiers(instituteId: string) {
    return this.detailsRepo.findIdentifiers(instituteId);
  }

  async findAffiliations(instituteId: string) {
    return this.detailsRepo.findAffiliations(instituteId);
  }

  private async requireInstitute(id: string): Promise<InstituteRecord> {
    const record = await this.instituteRepo.findById(id);
    if (!record) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, `Institute ${id} not found`);
    }
    return record;
  }
}
