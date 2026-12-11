import { ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import { type AuthUser, PRODUCT_NAME } from '@roviq/common-types';
import { CertificateTemplateService } from './certificate-template.service.ts';
import {
  CertificateTemplateVersionInput,
  CreateCertificateTemplateInput,
  UpdateCertificateTemplateInput,
} from './dto/certificate-template.input.ts';
import {
  CertificateApproverRoleModel,
  CertificateTemplateDetailsModel,
  CertificateTemplateModel,
} from './models/tc.model.ts';

/**
 * The template editor: reading every template and writing them under `CertificateTemplate`.
 * Requesters read active templates through CertificateResolver (`read Certificate`).
 */
@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => CertificateTemplateDetailsModel)
export class CertificateTemplateResolver {
  constructor(private readonly templates: CertificateTemplateService) {}

  @Query(() => [CertificateTemplateModel], {
    description: 'Every template of the institute, deactivated ones too, for the template editor.',
  })
  @CheckAbility({ action: 'read', subject: 'CertificateTemplate' })
  async certificateTemplatesForEditing(
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateTemplateModel[]> {
    assertTenantContext(user);
    return this.templates.list(user, { includeInactive: true });
  }

  @Query(() => CertificateTemplateDetailsModel, {
    description: 'A template with its wording, fields and approval chain, for the template editor.',
  })
  @CheckAbility({ action: 'read', subject: 'CertificateTemplate' })
  async certificateTemplateForEditing(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateTemplateDetailsModel> {
    assertTenantContext(user);
    return this.templates.findById(user, id);
  }

  @Query(() => [CertificateApproverRoleModel], {
    description:
      "The institute's active roles that may approve and reject every certificate: the roles an approval chain may name.",
  })
  @CheckAbility({ action: 'read', subject: 'CertificateTemplate' })
  async certificateApproverRoles(
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateApproverRoleModel[]> {
    assertTenantContext(user);
    return this.templates.approverRoles(user);
  }

  @Mutation(() => CertificateTemplateDetailsModel, {
    description: `Create a certificate template. Its text may use only ${PRODUCT_NAME} fields and its own fields; every approval step names a role that may approve certificates.`,
  })
  @CheckAbility({ action: 'create', subject: 'CertificateTemplate' })
  async createCertificateTemplate(
    @Args('input') input: CreateCertificateTemplateInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateTemplateDetailsModel> {
    assertTenantContext(user);
    return this.templates.create(user, input);
  }

  @Mutation(() => CertificateTemplateDetailsModel, {
    description:
      'Change the name, text, fields and approval chain of a template. Certificates already requested keep the wording, values and chain they were requested with.',
  })
  @CheckAbility({ action: 'update', subject: 'CertificateTemplate' })
  async updateCertificateTemplate(
    @Args('input') input: UpdateCertificateTemplateInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateTemplateDetailsModel> {
    assertTenantContext(user);
    const { id, version, ...content } = input;
    return this.templates.update(user, id, version, content);
  }

  @Mutation(() => CertificateTemplateDetailsModel, {
    description: 'Let a deactivated template take new certificate requests again.',
  })
  @CheckAbility({ action: 'activate', subject: 'CertificateTemplate' })
  async activateCertificateTemplate(
    @Args('input') input: CertificateTemplateVersionInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateTemplateDetailsModel> {
    assertTenantContext(user);
    return this.templates.activate(user, input.id, input.version);
  }

  @Mutation(() => CertificateTemplateDetailsModel, {
    description:
      'Stop a template taking new requests. Certificates already requested from it are kept and still print.',
  })
  @CheckAbility({ action: 'deactivate', subject: 'CertificateTemplate' })
  async deactivateCertificateTemplate(
    @Args('input') input: CertificateTemplateVersionInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateTemplateDetailsModel> {
    assertTenantContext(user);
    return this.templates.deactivate(user, input.id, input.version);
  }
}
