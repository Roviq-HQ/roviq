import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType('PrivacyContact', {
  description: 'Whom a family contacts at the institute about personal data',
})
export class PrivacyContactModel {
  @Field()
  name!: string;

  @Field(() => String, { nullable: true, description: 'At least one of e-mail and phone is set' })
  email!: string | null;

  @Field(() => String, { nullable: true })
  phone!: string | null;
}
