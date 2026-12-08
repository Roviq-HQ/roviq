import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  DataErasureChannel,
  DataErasureStatus,
  ErasureKeepReason,
  ErasureRowKey,
  ErasureRunStart,
  ErasureStudentState,
} from '@roviq/common-types';
import { DateTimeScalar, I18nTextScalar } from '@roviq/nestjs-graphql';
import { createConnectionType } from '../../../common/pagination/relay-pagination.model.ts';

registerEnumType(DataErasureStatus, {
  name: 'DataErasureStatus',
  description:
    'PENDING → APPROVED, REJECTED or WITHDRAWN; APPROVED → IN_PROGRESS → COMPLETED or FAILED; FAILED can be run again',
});
registerEnumType(DataErasureChannel, {
  name: 'DataErasureChannel',
  description: 'PORTAL: a guardian asked in the portal. WRITTEN: staff recorded it.',
});
registerEnumType(ErasureRunStart, {
  name: 'ErasureRunStart',
  description:
    'STARTED: a run began. ALREADY_RUNNING: one is going. NOT_STARTED: approved, and its run could not be started now.',
});
registerEnumType(ErasureStudentState, { name: 'ErasureStudentState' });
registerEnumType(ErasureRowKey, {
  name: 'ErasureRowKey',
  description: 'A kind of data an institute may choose to erase on request',
});
registerEnumType(ErasureKeepReason, {
  name: 'ErasureKeepReason',
  description:
    'SETUP: not in the institute’s setup. SHARED: also part of another record of the person. OTHER_CHILD: the guardian who asked has another child here. OTHER_GUARDIAN: the details of a guardian who did not ask.',
});

@ObjectType('ErasurePerson', { description: 'A person named on an erasure request' })
export class ErasurePersonModel {
  @Field(() => I18nTextScalar)
  firstName!: Record<string, string>;

  @Field(() => I18nTextScalar, { nullable: true })
  lastName!: Record<string, string> | null;

  @Field(() => String, { nullable: true, description: 'Set when the person is a student' })
  admissionNumber!: string | null;
}

@ObjectType('ErasureReportItem')
export class ErasureReportItemModel {
  @Field(() => ErasureRowKey)
  key!: ErasureRowKey;

  @Field(() => Int, { nullable: true, description: 'Null for whoever may not decide about it' })
  erased!: number | null;

  @Field(() => Int, { nullable: true, description: 'Null for whoever may not decide about it' })
  kept!: number | null;

  @Field(() => ErasureKeepReason, { nullable: true })
  reason!: ErasureKeepReason | null;
}

@ObjectType('ErasureReport', {
  description:
    'Counts of what a run erased and kept, for who may approve every request and has no part in this one. Everyone else gets the rows without counts, and no reason but SETUP.',
})
export class ErasureReportModel {
  @Field(() => [ErasureReportItemModel])
  items!: ErasureReportItemModel[];

  @Field(() => Int, {
    nullable: true,
    description: 'Files removed from storage; null for whoever may not decide',
  })
  filesRemoved!: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Files kept because another record of the person uses them; null for whoever may not decide',
  })
  filesKept!: number | null;
}

@ObjectType('DataErasureRequest')
export class DataErasureRequestModel {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  studentProfileId!: string;

  @Field(() => ErasurePersonModel, {
    nullable: true,
    description: 'Null for a guardian when the student was deleted',
  })
  student!: ErasurePersonModel | null;

  @Field(() => DataErasureChannel)
  channel!: DataErasureChannel;

  @Field(() => DataErasureStatus)
  status!: DataErasureStatus;

  @Field(() => String, {
    nullable: true,
    description: 'Plain text with line breaks. For staff and for whoever wrote it.',
  })
  note!: string | null;

  @Field(() => DateTimeScalar)
  requestedAt!: Date;

  @Field(() => DateTimeScalar, { description: 'The institute answers by this time' })
  dueAt!: Date;

  @Field({ description: 'Not finished, and the due time has passed' })
  overdue!: boolean;

  @Field()
  requestedByCaller!: boolean;

  @Field(() => ErasurePersonModel, { nullable: true, description: 'For staff' })
  requestedBy!: ErasurePersonModel | null;

  @Field(() => ErasurePersonModel, {
    nullable: true,
    description: 'For staff: the guardian a written request came from',
  })
  guardian!: ErasurePersonModel | null;

  @Field(() => ErasurePersonModel, { nullable: true, description: 'For staff' })
  decidedBy!: ErasurePersonModel | null;

  @Field(() => DateTimeScalar, { nullable: true })
  decidedAt!: Date | null;

  @Field(() => String, { nullable: true, description: 'Set when REJECTED' })
  rejectionReason!: string | null;

  @Field(() => ErasureStudentState, { nullable: true, description: 'Fixed at approval' })
  studentState!: ErasureStudentState | null;

  @Field(() => Int, { nullable: true, description: 'Version of the setup, fixed at approval' })
  policyVersion!: number | null;

  @Field(() => [ErasureRowKey], { nullable: true, description: 'Fixed at approval' })
  eraseItems!: ErasureRowKey[] | null;

  @Field(() => DateTimeScalar, { nullable: true })
  startedAt!: Date | null;

  @Field(() => DateTimeScalar, { nullable: true })
  completedAt!: Date | null;

  @Field(() => ErasureReportModel, {
    nullable: true,
    description: 'Grows with the run; names every row once COMPLETED',
  })
  report!: ErasureReportModel | null;

  @Field(() => String, { nullable: true, description: 'For staff: why a run stopped' })
  failureCode!: string | null;

  @Field({ description: 'The caller may take it back now' })
  canWithdraw!: boolean;

  @Field({
    description:
      'The caller asked, is the guardian it came from, is or was linked to the student as a guardian, or is the student: somebody else approves it',
  })
  isOwnRequest!: boolean;

  @Field(() => Boolean, {
    nullable: true,
    description:
      'For staff: the guardian who asked still has access to the student. Null for a written request.',
  })
  requesterStillLinked!: boolean | null;
}

@ObjectType('DataErasureRun', { description: 'A request and whether its run was started' })
export class DataErasureRunModel {
  @Field(() => DataErasureRequestModel)
  request!: DataErasureRequestModel;

  @Field(() => ErasureRunStart)
  run!: ErasureRunStart;
}

export const { ConnectionType: DataErasureRequestConnection } = createConnectionType(
  DataErasureRequestModel,
  'DataErasureRequest',
);

@ObjectType('ErasurePreviewItem')
export class ErasurePreviewItemModel {
  @Field(() => ErasureRowKey)
  key!: ErasureRowKey;

  @Field({ description: 'The institute’s setup erases it for a student in this state' })
  ticked!: boolean;

  @Field(() => Int, {
    nullable: true,
    description:
      'Records an erasure would erase now; null for whoever may not decide about a request',
  })
  erased!: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Records an erasure would keep now; null for whoever may not decide about a request',
  })
  kept!: number | null;

  @Field(() => ErasureKeepReason, { nullable: true })
  reason!: ErasureKeepReason | null;
}

@ObjectType('ErasurePreview', {
  description:
    'What an erasure would erase now. The counts are for who may approve a pending request of the student and has no part in it. Everyone else gets the rows without counts, and no reason but SETUP.',
})
export class ErasurePreviewModel {
  @Field(() => ErasureStudentState)
  studentState!: ErasureStudentState;

  @Field({ description: 'false: the institute has not set up what is erased; no items' })
  policySet!: boolean;

  @Field(() => Int, { nullable: true, description: 'Version of the setup the items come from' })
  policyVersion!: number | null;

  @Field(() => [ErasurePreviewItemModel])
  items!: ErasurePreviewItemModel[];
}

@ObjectType('ErasureRowChoice')
export class ErasureRowChoiceModel {
  @Field(() => ErasureRowKey)
  key!: ErasureRowKey;

  @Field()
  enrolled!: boolean;

  @Field()
  left!: boolean;
}

@ObjectType('ErasurePolicy', { description: 'What an erasure request erases in the institute' })
export class ErasurePolicyModel {
  @Field(() => Int, { description: '1 on the first save, one more on each' })
  version!: number;

  @Field(() => [ErasureRowChoiceModel])
  rows!: ErasureRowChoiceModel[];

  @Field(() => DateTimeScalar)
  savedAt!: Date;

  @Field(() => ErasurePersonModel, { nullable: true, description: 'For staff' })
  savedBy!: ErasurePersonModel | null;
}

@ObjectType('DataErasureAvailability')
export class DataErasureAvailabilityModel {
  @Field({ description: 'Requests can be approved on this server' })
  executionEnabled!: boolean;

  @Field({ description: 'The institute has chosen what an erasure erases' })
  policySet!: boolean;
}
