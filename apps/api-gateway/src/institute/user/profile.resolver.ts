import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser, GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { UpdateMyProfileInput } from './dto/update-my-profile.input.ts';
import { MyGuardianProfile, MyProfileUnion, UserProfileData } from './models/profile.model.ts';
import { ProfileService } from './profile.service.ts';

/**
 * Self-service profile resolver — every authenticated institute user can
 * read and update their own profile. No CASL check required because these
 * operations are scoped to the calling user's own data (userId from JWT).
 */
@UseGuards(GqlAuthGuard, InstituteScopeGuard)
@Resolver()
export class ProfileResolver {
  constructor(private readonly profileService: ProfileService) {}

  /**
   * Returns the current user's profile based on their membership type.
   * Student → student data + academics
   * Staff → staff data + qualifications
   * Guardian → guardian data + linked children
   */
  @Query(() => MyProfileUnion, { description: 'Get current user profile based on membership type' })
  async myProfile(@CurrentUser() user: AuthUser) {
    return this.profileService.getMyProfile(user, user.membershipId);
  }

  /**
   * Self-service update of personal metadata. The phone changes only with a code
   * (`PhoneChangeResolver`).
   * Cannot change name, DOB, or identity documents — those require admin approval.
   */
  @Mutation(() => UserProfileData, {
    description: 'Update own profile (nationality, religion, mother tongue)',
  })
  async updateMyProfile(
    @CurrentUser() user: AuthUser,
    @Args('input') input: UpdateMyProfileInput,
  ): Promise<UserProfileData> {
    return this.profileService.updateMyProfile(user, input) as Promise<UserProfileData>;
  }

  /**
   * For guardians: returns all students linked via student_guardian_links.
   * This is the "myChildren" query for the parent dashboard.
   */
  @Query(() => MyGuardianProfile, {
    nullable: true,
    description: 'Guardian-specific: returns linked children (sibling discovery)',
  })
  async myChildren(@CurrentUser() user: AuthUser) {
    const profile = await this.profileService.getMyProfile(user, user.membershipId);
    if (profile.type !== 'guardian') return null;
    return profile;
  }
}
