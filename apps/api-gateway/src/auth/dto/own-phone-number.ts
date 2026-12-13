import { Field, ID, ObjectType } from '@nestjs/graphql';

@ObjectType({ description: 'A mobile number of the signed-in person’s own account.' })
export class OwnPhoneNumber {
  @Field(() => ID)
  id!: string;

  @Field({ description: 'With the plus sign, for example `+91`.' })
  countryCode!: string;

  @Field({ description: 'The national number, digits only.' })
  number!: string;

  @Field()
  isPrimary!: boolean;

  @Field({
    description:
      'True once the person typed back a code sent to this number. A number the person typed on their own profile signs them in with a code only when verified; any change of the number makes it unverified again.',
  })
  isVerified!: boolean;
}
