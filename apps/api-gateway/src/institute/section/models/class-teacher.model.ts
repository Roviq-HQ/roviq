import { Field, ID, ObjectType } from '@nestjs/graphql';
import type { I18nContent } from '@roviq/database';
import { I18nTextScalar } from '@roviq/nestjs-graphql';

@ObjectType({ description: 'A class teacher, or a staff member who may become one: names only.' })
export class ClassTeacherModel {
  @Field(() => ID, { description: 'Membership id; matches `SectionModel.classTeacherId`.' })
  membershipId!: string;

  @Field(() => I18nTextScalar)
  firstName!: I18nContent;

  @Field(() => I18nTextScalar, { nullable: true })
  lastName?: I18nContent | null;
}
