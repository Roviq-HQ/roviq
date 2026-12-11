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
import { CertificateService } from './certificate.service.ts';
import { CertificateTemplateService } from './certificate-template.service.ts';
import {
  CancelCertificateInput,
  RejectCertificateInput,
} from './dto/certificate-template.input.ts';
import { PreviewCertificateInput } from './dto/preview-certificate.input.ts';
import {
  ListCertificateFilterInput,
  ListCertificateTemplatesFilterInput,
  RequestCertificateInput,
} from './dto/request-tc.input.ts';
import {
  CertificateModel,
  CertificatePreviewModel,
  CertificateTemplateDetailsModel,
  CertificateTemplateModel,
} from './models/tc.model.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => CertificateModel)
export class CertificateResolver {
  constructor(
    private readonly certService: CertificateService,
    private readonly templates: CertificateTemplateService,
  ) {}

  @Mutation(() => CertificateModel, {
    description: 'Request a certificate from template — auto-populates fields',
  })
  @CheckAbility({ action: 'create', subject: 'Certificate' })
  async requestCertificate(
    @Args('input') input: RequestCertificateInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateModel> {
    assertTenantContext(user);
    return this.certService.requestCertificate(user, input);
  }

  @Mutation(() => CertificateModel, {
    description: 'Render the PDF of an issued certificate that has none',
  })
  @CheckAbility({ action: 'manage', subject: 'Certificate' })
  async generateCertificatePdf(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateModel> {
    assertTenantContext(user);
    return this.certService.generateCertificatePdf(user, id);
  }

  @Mutation(() => CertificateModel, {
    description:
      "Approve the step a certificate waits at; the caller's role must be that step's role. The last step makes it APPROVED.",
  })
  @CheckAbility({ action: 'approve', subject: 'Certificate' })
  async approveCertificate(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateModel> {
    assertTenantContext(user);
    return this.certService.approveCertificate(user, id);
  }

  @Mutation(() => CertificateModel, {
    description:
      "Refuse a certificate at the step it waits at; the caller's role must be that step's role. It is cancelled.",
  })
  @CheckAbility({ action: 'reject', subject: 'Certificate' })
  async rejectCertificate(
    @Args('input') input: RejectCertificateInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateModel> {
    assertTenantContext(user);
    return this.certService.rejectCertificate(user, input.id, input.reason);
  }

  @Mutation(() => CertificateModel, {
    description:
      'Cancel a certificate that is not issued yet (DRAFT, PENDING_APPROVAL or APPROVED), with the reason.',
  })
  @CheckAbility({ action: 'manage', subject: 'Certificate' })
  async cancelCertificate(
    @Args('input') input: CancelCertificateInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateModel> {
    assertTenantContext(user);
    return this.certService.cancelCertificate(user, input.id, input.reason);
  }

  @Mutation(() => CertificateModel, {
    description: 'Issue a DRAFT or APPROVED certificate: marks it issued and renders the PDF',
  })
  @CheckAbility({ action: 'manage', subject: 'Certificate' })
  async issueCertificate(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateModel> {
    assertTenantContext(user);
    return this.certService.issueCertificate(user, id);
  }

  @Query(() => [CertificateModel], { description: 'List certificates with optional filters' })
  @CheckAbility({ action: 'read', subject: 'Certificate' })
  async listCertificates(
    @CurrentUser() user: AuthUser,
    @Args('filter', { nullable: true }) filter?: ListCertificateFilterInput,
  ): Promise<CertificateModel[]> {
    assertTenantContext(user);
    return this.certService.listCertificates(user, filter);
  }

  @Query(() => CertificateModel, { description: 'Get a certificate by id' })
  @CheckAbility({ action: 'read', subject: 'Certificate' })
  async getCertificate(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateModel> {
    assertTenantContext(user);
    return this.certService.findCertificateById(user, id);
  }

  @Query(() => [CertificateTemplateModel], {
    description: "The institute's active certificate templates by English name.",
  })
  @CheckAbility({ action: 'read', subject: 'Certificate' })
  async listCertificateTemplates(
    @CurrentUser() user: AuthUser,
    @Args('filter', { nullable: true }) filter?: ListCertificateTemplatesFilterInput,
  ): Promise<CertificateTemplateModel[]> {
    assertTenantContext(user);
    return this.templates.list(user, { type: filter?.type, includeInactive: false });
  }

  @Query(() => CertificateTemplateDetailsModel, {
    description: 'A certificate template with its wording, fields and approval chain.',
  })
  @CheckAbility({ action: 'read', subject: 'Certificate' })
  async certificateTemplate(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificateTemplateDetailsModel> {
    assertTenantContext(user);
    return this.templates.findById(user, id);
  }

  @Query(() => [String], {
    description: `Placeholder names in a template's text, ${PRODUCT_NAME}'s fields and its own, in order of use.`,
  })
  @CheckAbility({ action: 'read', subject: 'Certificate' })
  async getCertificateTemplateFields(
    @Args('templateId', { type: () => ID }, ParseUUIDPipe) templateId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<string[]> {
    assertTenantContext(user);
    return this.certService.getCertificateTemplateFields(user, templateId);
  }

  @Query(() => CertificatePreviewModel, {
    description:
      'The certificate as it would print for a student, with the facts its text uses and those the record lacks. Writes nothing.',
  })
  @CheckAbility({ action: 'read', subject: 'Certificate' })
  async previewCertificate(
    @Args('input') input: PreviewCertificateInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CertificatePreviewModel> {
    assertTenantContext(user);
    return this.certService.previewCertificate(user, input);
  }
}
