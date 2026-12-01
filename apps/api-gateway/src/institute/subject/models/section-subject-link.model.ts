import { Field, ID, ObjectType } from '@nestjs/graphql';

@ObjectType({ description: 'A subject taught in a section.' })
export class SectionSubjectLinkModel {
  @Field(() => ID)
  subjectId!: string;

  @Field(() => ID)
  sectionId!: string;
}
