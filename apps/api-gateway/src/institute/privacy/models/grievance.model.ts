import { Field, ID, ObjectType, registerEnumType } from '@nestjs/graphql';
import { GrievanceCategory, GrievanceStatus } from '@roviq/common-types';
import { DateTimeScalar, I18nTextScalar } from '@roviq/nestjs-graphql';
import { createConnectionType } from '../../../common/pagination/relay-pagination.model.ts';

registerEnumType(GrievanceCategory, {
  name: 'GrievanceCategory',
  description: 'What a grievance is about: ACCESS, CORRECTION, ERASURE, CONSENT or OTHER',
});

registerEnumType(GrievanceStatus, {
  name: 'GrievanceStatus',
  description: 'OPEN → IN_PROGRESS → RESOLVED; a grievance never moves back',
});

@ObjectType('GrievancePerson', { description: 'A person named on a grievance' })
export class GrievancePersonModel {
  @Field(() => I18nTextScalar)
  firstName!: Record<string, string>;

  @Field(() => I18nTextScalar, { nullable: true })
  lastName!: Record<string, string> | null;

  @Field(() => String, { nullable: true, description: 'Set when the person is a student' })
  admissionNumber!: string | null;
}

@ObjectType({ isAbstract: true })
abstract class GrievanceBase {
  @Field(() => ID)
  id!: string;

  @Field({ description: 'For example `GRV-000001`' })
  grievanceNumber!: string;

  @Field(() => GrievanceCategory)
  category!: GrievanceCategory;

  @Field({ description: 'Plain text with line breaks; never HTML' })
  description!: string;

  @Field(() => GrievanceStatus)
  status!: GrievanceStatus;

  @Field(() => GrievancePersonModel, {
    nullable: true,
    description: 'The student it concerns, when it concerns one who has a profile',
  })
  student!: GrievancePersonModel | null;

  @Field(() => DateTimeScalar)
  raisedAt!: Date;

  @Field(() => DateTimeScalar, { description: 'The institute answers by this time' })
  dueAt!: Date;

  @Field({ description: 'Not answered, and the due time has passed' })
  overdue!: boolean;

  @Field(() => String, {
    nullable: true,
    description: "The institute's answer: plain text with line breaks; null until RESOLVED",
  })
  response!: string | null;

  @Field(() => DateTimeScalar, { nullable: true })
  resolvedAt!: Date | null;
}

@ObjectType('MyGrievance', {
  description: 'A concern about personal data, as the member who raised it sees it',
})
export class MyGrievanceModel extends GrievanceBase {
  @Field({
    description: 'It concerns a child the caller is no longer linked to; `student` is null then',
  })
  studentNoLongerLinked!: boolean;
}

@ObjectType('Grievance', {
  description: 'A concern about personal data, as the staff who answer it see it',
})
export class GrievanceModel extends GrievanceBase {
  @Field(() => GrievancePersonModel, {
    nullable: true,
    description: 'Null when the member has no profile in the institute',
  })
  raisedBy!: GrievancePersonModel | null;

  @Field(() => GrievancePersonModel, {
    nullable: true,
    description: 'Null until RESOLVED, or when the member has no profile in the institute',
  })
  resolvedBy!: GrievancePersonModel | null;
}

export const { ConnectionType: GrievanceConnection } = createConnectionType(
  GrievanceModel,
  'Grievance',
);
