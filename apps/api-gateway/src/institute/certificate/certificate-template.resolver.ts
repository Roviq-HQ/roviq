import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser } from '@roviq/common-types';
import { CertificateTemplateService } from './certificate-template.service';
import {
  CertificateTemplateVersionInput,
  CreateCertificateTemplateInput,
  UpdateCertificateTemplateInput,
} from './dto/certificate-template.input';
import { CertificateTemplateDetailsModel } from './models/tc.model';

/** Writing certificate templates; reading them is in CertificateResolver (`read Certificate`). */
@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => CertificateTemplateDetailsModel)
export class CertificateTemplateResolver {
  constructor(private readonly templates: CertificateTemplateService) {}

  @Mutation(() => CertificateTemplateDetailsModel, {
    description:
      'Create a certificate template. Its text may use only Roviq fields and its own fields; every approval step names a role that may approve certificates.',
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
      'Change the name, text, fields and approval chain of a template. Certificates already requested keep their values and chain.',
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
