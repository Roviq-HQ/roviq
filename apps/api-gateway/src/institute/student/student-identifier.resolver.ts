import { ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AuditEntity } from '@roviq/audit';
import { GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import {
  AbilityGuard,
  CheckAbility,
  CurrentReadAccess,
  type InstituteReadAccess,
} from '@roviq/casl';
import { UserIdentifierType } from '../../user-profile/user-profile-enums.ts';
import { SetStudentIdentifierInput } from './dto/set-student-identifier.input.ts';
import { StudentIdentifierModel } from './models/student-identifier.model.ts';
import { StudentIdentifierService } from './student-identifier.service.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver()
export class StudentIdentifierResolver {
  constructor(private readonly service: StudentIdentifierService) {}

  @Query(() => [StudentIdentifierModel], {
    description:
      'Identity numbers this institute recorded for a student. Needs the `identifiers` field of `Student` (FORBIDDEN); Aadhaar and PAN are left out for a caller without the `aadhaar` or `pan` field.',
  })
  @CheckAbility({ action: 'read', subject: 'Student', rows: 'scoped' })
  listStudentIdentifiers(
    @Args('studentProfileId', { type: () => ID }, ParseUUIDPipe) studentProfileId: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<StudentIdentifierModel[]> {
    return this.service.list(access, studentProfileId);
  }

  @Mutation(() => StudentIdentifierModel, {
    description:
      'Record or replace an identity number of a student. Needs the `identifiers` field to read and to update, and the `aadhaar` or `pan` field for those; the student and their guardians are refused (IDENTIFIER_OWN_FAMILY). IDENTIFIER_HOLDS_SENSITIVE when an APAAR of the institute is the same number as the Aadhaar. IDENTIFIER_ALREADY_USED when another person of the institute has the same Aadhaar or PAN.',
  })
  @CheckAbility({ action: 'update', subject: 'Student' })
  @AuditEntity({
    entityType: 'Student',
    idFrom: 'input.studentProfileId',
    actionType: 'UPDATE',
  })
  setStudentIdentifier(
    @Args('input') input: SetStudentIdentifierInput,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<StudentIdentifierModel> {
    return this.service.set(access, input);
  }

  @Mutation(() => Boolean, {
    description: 'Remove an identity number of a student; the same rules as recording one.',
  })
  @CheckAbility({ action: 'update', subject: 'Student' })
  @AuditEntity({ entityType: 'Student', idFrom: 'studentProfileId', actionType: 'DELETE' })
  removeStudentIdentifier(
    @Args('studentProfileId', { type: () => ID }, ParseUUIDPipe) studentProfileId: string,
    @Args('type', { type: () => UserIdentifierType }) type: UserIdentifierType,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<boolean> {
    return this.service.remove(access, studentProfileId, type);
  }
}
