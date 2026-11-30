import { Field, Int, ObjectType } from '@nestjs/graphql';

@ObjectType('DataRetention', {
  description:
    'How long the institute keeps what did not lead to an admission, and what was erased so far',
})
export class DataRetentionModel {
  @Field(() => Int, { nullable: true, description: 'Null: closed enquiries are kept' })
  closedEnquiryMonths?: number | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Null: applications that did not lead to an admission are kept',
  })
  nonAdmittedApplicationDays?: number | null;

  @Field(() => Int, { description: 'Enquiries whose personal data the daily job erased' })
  erasedEnquiries!: number;

  @Field(() => Int, { description: 'Applications whose form and documents the daily job erased' })
  erasedApplications!: number;
}

@ObjectType('DataRetentionPreview', {
  description: 'What the next daily run would erase under the given periods',
})
export class DataRetentionPreviewModel {
  @Field(() => Int)
  enquiries!: number;

  @Field(() => Int)
  applications!: number;
}
