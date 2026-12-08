import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { assertTenantContext, CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { ClassTeacherLoaders } from './class-teacher.loaders.ts';
import { ClassTeacherModel } from './models/class-teacher.model.ts';
import { SectionModel } from './models/section.model.ts';

// Field-only: the parent was already read through SectionResolver's guards.
@Resolver(() => SectionModel)
export class SectionFieldResolver {
  constructor(private readonly classTeachers: ClassTeacherLoaders) {}

  @ResolveField(() => ClassTeacherModel, {
    nullable: true,
    description:
      'The person named by `classTeacherId`; null when none is set or the person is not on the staff now.',
  })
  async classTeacher(
    @Parent() section: SectionModel,
    @CurrentUser() user: AuthUser,
  ): Promise<ClassTeacherModel | null> {
    if (!section.classTeacherId) return null;
    assertTenantContext(user);
    return this.classTeachers.byMembershipId(user).load(section.classTeacherId);
  }
}
