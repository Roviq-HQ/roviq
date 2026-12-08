import { Field, ID, ObjectType, registerEnumType } from '@nestjs/graphql';
import { LeaveStatus, LeaveType } from '@roviq/common-types';
import { DateTimeScalar, I18nTextScalar } from '@roviq/nestjs-graphql';
import { FileRefModel } from '../../../files/models/file-ref.model.ts';

registerEnumType(LeaveType, {
  name: 'LeaveType',
  description: 'Category of leave — MEDICAL, CASUAL, BEREAVEMENT, EXAM or OTHER.',
});

registerEnumType(LeaveStatus, {
  name: 'LeaveStatus',
  description: 'Workflow state of a leave application (PENDING → APPROVED/REJECTED/CANCELLED).',
});

@ObjectType('LeaveApplicant', {
  description: 'A person named on a leave application: the one it is for, or who decided it',
})
export class LeaveApplicantModel {
  @Field(() => I18nTextScalar)
  firstName!: Record<string, string>;

  @Field(() => I18nTextScalar, { nullable: true })
  lastName!: Record<string, string> | null;

  @Field(() => String, { nullable: true, description: 'Set when the applicant is a student.' })
  admissionNumber!: string | null;
}

@ObjectType('LeaveViewerActions', {
  description:
    'What the caller may do with a leave now, from the same rules and status checks the mutations apply',
})
export class LeaveViewerActionsModel {
  @Field({ description: 'Approve the pending leave' })
  approve!: boolean;

  @Field({ description: 'Reject the pending leave' })
  reject!: boolean;

  @Field({ description: 'Cancel it as someone who decides leaves' })
  cancel!: boolean;

  @Field({ description: 'Withdraw the pending leave as its applicant or their guardian' })
  withdraw!: boolean;
}

@ObjectType({
  description:
    'A leave application for a student or staff member. When status=APPROVED and the date is in range, attendance seeds LEAVE for the student.',
})
export class LeaveModel {
  @Field(() => ID)
  id!: string;

  @Field(() => ID, { description: 'Membership id the leave belongs to.' })
  userId!: string;

  @Field(() => LeaveApplicantModel, {
    nullable: true,
    description: 'Name of the person the leave is for; null when they have no profile.',
  })
  applicant!: LeaveApplicantModel | null;

  @Field(() => String, { description: 'Inclusive start date as ISO YYYY-MM-DD.' })
  startDate!: string;

  @Field(() => String, { description: 'Inclusive end date as ISO YYYY-MM-DD.' })
  endDate!: string;

  @Field(() => LeaveType)
  type!: LeaveType;

  @Field(() => String)
  reason!: string;

  @Field(() => LeaveStatus)
  status!: LeaveStatus;

  @Field(() => [FileRefModel], {
    description: 'Supporting documents (e.g. medical certificate), oldest first.',
  })
  files!: FileRefModel[];

  @Field(() => ID, { nullable: true, description: 'Membership id that approved or rejected.' })
  decidedBy!: string | null;

  @Field(() => LeaveApplicantModel, {
    nullable: true,
    description: 'Name behind `decidedBy`; null before a decision or when they have no profile.',
  })
  decider!: LeaveApplicantModel | null;

  @Field(() => LeaveViewerActionsModel)
  viewerCan!: LeaveViewerActionsModel;

  @Field(() => DateTimeScalar)
  createdAt!: Date;

  @Field(() => DateTimeScalar)
  updatedAt!: Date;
}
