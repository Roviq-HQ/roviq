import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser } from '@roviq/common-types';
import { UpdatePrivacyContactInput } from './dto/privacy-contact.input.ts';
import { PrivacyContactModel } from './models/privacy-contact.model.ts';
import { PrivacyContactService } from './privacy-contact.service.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver()
export class PrivacyContactResolver {
  constructor(private readonly service: PrivacyContactService) {}

  // No ability: the contact is addressed to every member of the institute.
  @Query(() => PrivacyContactModel, {
    nullable: true,
    description: 'Whom to contact at the institute about personal data; null until it is set',
  })
  privacyContact(@CurrentUser() user: AuthUser): Promise<PrivacyContactModel | null> {
    assertTenantContext(user);
    return this.service.find(user);
  }

  @Mutation(() => PrivacyContactModel, {
    description: 'Set whom to contact at the institute about personal data',
  })
  @CheckAbility({ action: 'update_config', subject: 'Institute' })
  updatePrivacyContact(
    @Args('input') input: UpdatePrivacyContactInput,
    @CurrentUser() user: AuthUser,
  ): Promise<PrivacyContactModel> {
    assertTenantContext(user);
    return this.service.update(user, input);
  }
}
